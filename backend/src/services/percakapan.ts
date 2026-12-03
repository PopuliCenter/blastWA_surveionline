import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";

// ===== Kotak masuk (halaman Chat, lencana menu, Dashboard) =====
//
// Satu kueri untuk satu halaman daftar. Versi lama menjalankan tiga kueri PER percakapan — sekitar
// 600 untuk 200 baris, diulang tiap 5 detik oleh setiap tab Chat yang terbuka — dan hanya menyaring
// baris yang kebetulan termuat, sehingga tab "Belum dibalas (173)" menampilkan sebagian kecilnya.
//
// Arti tiap saringan:
//   • unread   — pesan masuk terakhir lebih baru daripada pesan keluar terakhir (bot pun dihitung);
//   • reply    — unread DAN masih dalam 24 jam, jadi masih bisa dibalas dengan pesan biasa;
//   • active   — pesan masuk terakhir kurang dari 24 jam;
//   • resolved — ditandai selesai dan BELUM ada pesan masuk sesudahnya. Orang yang menulis lagi
//     membuka percakapannya kembali dengan sendirinya. Dihitung saat dibaca, bukan ditulis saat pesan
//     masuk, supaya penandaan operator dan pesan yang datang bersamaan tidak saling menimpa.
// Yang selesai tidak masuk saringan lain selain "all".
export const SARINGAN_PERCAKAPAN = ["all", "reply", "unread", "active", "resolved"] as const;
export type SaringanPercakapan = (typeof SARINGAN_PERCAKAPAN)[number];

export const bacaSaringan = (v: unknown): SaringanPercakapan => SARINGAN_PERCAKAPAN.find((s) => s === v) ?? "all";

const SESI_MS = 24 * 60 * 60 * 1000;

const SYARAT: Record<SaringanPercakapan, Prisma.Sql> = {
  all: Prisma.sql`TRUE`,
  reply: Prisma.sql`s.belum AND s.sesi`,
  unread: Prisma.sql`s.belum`,
  active: Prisma.sql`s.sesi`,
  resolved: Prisma.sql`s.selesai`,
};

// chatResolved/chatResolvedAt dibandingkan sebagai TEKS, tanpa cast: atribut kontak bisa datang dari
// berkas impor, dan satu nilai yang tidak bisa di-cast akan menggagalkan seluruh kotak masuk.
// Waktunya ISO 8601 UTC, jadi urutan teksnya sama dengan urutan waktunya.
const statusSemua = (hanyaId?: string): Prisma.Sql => Prisma.sql`
  SELECT d.*,
    d.masuk IS NOT NULL AND (d.keluar IS NULL OR d.masuk > d.keluar) AND NOT d.selesai AS belum,
    d.masuk IS NOT NULL AND d.masuk > (now() AT TIME ZONE 'UTC') - interval '24 hours' AND NOT d.selesai AS sesi
  FROM (
    SELECT a.*, c.phone, c.name, c."igUsername", c."createdAt" AS dibuat,
      COALESCE(c.attributes ->> 'chatResolved' = 'true'
        AND (a.masuk IS NULL OR c.attributes ->> 'chatResolvedAt' IS NULL
          OR to_char(a.masuk, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') COLLATE "C" <= c.attributes ->> 'chatResolvedAt'
        ), FALSE) AS selesai
    FROM (
      SELECT "contactId" AS id,
        MAX("createdAt") AS terakhir,
        MAX("createdAt") FILTER (WHERE direction = 'in') AS masuk,
        MAX("createdAt") FILTER (WHERE direction = 'out') AS keluar
      FROM "Message"
      WHERE ${hanyaId ? Prisma.sql`"contactId" = ${hanyaId}` : Prisma.sql`"contactId" IS NOT NULL`}
      GROUP BY "contactId"
    ) a
    JOIN "Contact" c ON c.id = a.id
  ) d`;

const ANGKA = Prisma.sql`
  COUNT(*)::int AS "all",
  COUNT(*) FILTER (WHERE ${SYARAT.reply})::int AS reply,
  COUNT(*) FILTER (WHERE ${SYARAT.unread})::int AS unread,
  COUNT(*) FILTER (WHERE ${SYARAT.active})::int AS active,
  COUNT(*) FILTER (WHERE ${SYARAT.resolved})::int AS resolved`;

export type AngkaPercakapan = Record<SaringanPercakapan, number>;

// Hanya angkanya, dari SELURUH percakapan: lencana menu Chat dan Dashboard.
export async function ringkasPercakapan(): Promise<AngkaPercakapan> {
  const [r] = await prisma.$queryRaw<AngkaPercakapan[]>`
    SELECT ${ANGKA} FROM (${statusSemua()}) s`;
  return r!;
}

type Baris = {
  id: string | null;
  phone: string;
  name: string | null;
  igUsername: string | null;
  dibuat: Date;
  terakhir: Date;
  masuk: Date | null;
  selesai: boolean;
  teks: string | null;
  arah: string | null;
  vendor: string | null;
  belumDibalas: number;
};

const keItem = (b: Baris) => ({
  id: b.id!,
  phone: b.phone,
  name: b.name,
  igUsername: b.igUsername,
  lastMessage: b.teks ?? "",
  lastDirection: b.arah,
  lastAt: b.terakhir,
  firstAt: b.dibuat,
  vendor: b.vendor,
  lastInboundAt: b.masuk,
  sessionExpiresAt: b.masuk ? new Date(b.masuk.getTime() + SESI_MS) : null,
  unread: b.belumDibalas,
  resolved: b.selesai,
});
export type Percakapan = ReturnType<typeof keItem>;

// Pesan terakhir dan jumlah pesan yang belum dibalas, hanya untuk baris yang ditampilkan.
const RINCIAN = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT m.text AS teks, m.direction::text AS arah, m.vendor
    FROM "Message" m WHERE m."contactId" = h.id
    ORDER BY m."createdAt" DESC, m.id DESC LIMIT 1
  ) t ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS "belumDibalas" FROM "Message" m
    WHERE m."contactId" = h.id AND m.direction = 'in' AND (h.keluar IS NULL OR m."createdAt" > h.keluar)
  ) u ON TRUE`;

// `syaratCari` = pencarian kontak milik rute (nama, nomor, username); isi pesan mana pun ikut dicari.
export async function daftarPercakapan(opsi: {
  saringan: SaringanPercakapan;
  terlama?: boolean;
  page: number;
  pageSize: number;
  cari?: { teks: string; syaratKontak: Prisma.ContactWhereInput[] };
}): Promise<{ items: Percakapan[]; total: number; counts: AngkaPercakapan }> {
  let cocok: string[] | null = null;
  if (opsi.cari) {
    const kontak = await prisma.contact.findMany({
      where: {
        OR: [
          ...opsi.cari.syaratKontak,
          { messages: { some: { text: { contains: opsi.cari.teks, mode: "insensitive" } } } },
        ],
      },
      select: { id: true },
    });
    cocok = kontak.map((k) => k.id);
  }
  const syarat = cocok ? Prisma.sql`${SYARAT[opsi.saringan]} AND s.id = ANY(${cocok})` : SYARAT[opsi.saringan];
  const urut = opsi.terlama ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  // Angka tab dari seluruh percakapan; baris halaman menempel padanya. Halaman kosong tetap
  // menghasilkan satu baris (id NULL) yang membawa angkanya.
  const baris = await prisma.$queryRaw<(Baris & AngkaPercakapan & { total: number })[]>`
    WITH s AS MATERIALIZED (${statusSemua()}),
    angka AS (SELECT ${ANGKA}, COUNT(*) FILTER (WHERE ${syarat})::int AS total FROM s),
    h AS (
      SELECT * FROM s WHERE ${syarat}
      ORDER BY s.terakhir ${urut}, s.id ${urut}
      LIMIT ${opsi.pageSize} OFFSET ${(opsi.page - 1) * opsi.pageSize}
    )
    SELECT angka.*, h.id, h.phone, h.name, h."igUsername", h.dibuat, h.terakhir, h.masuk, h.selesai,
      t.teks, t.arah, t.vendor, u."belumDibalas"
    FROM angka LEFT JOIN h ON TRUE ${RINCIAN}
    ORDER BY h.terakhir ${urut}, h.id ${urut}`;
  const { all, reply, unread, active, resolved, total } = baris[0]!;
  return {
    items: baris.filter((b) => b.id).map(keItem),
    total,
    counts: { all, reply, unread, active, resolved },
  };
}

// Percakapan yang sedang dibuka operator, walaupun sudah keluar dari saringan (baru saja dibalas,
// atau baru ditandai selesai): tanpa ini panelnya menutup sendiri saat operator masih mengetik.
export async function satuPercakapan(contactId: string): Promise<Percakapan | null> {
  const [b] = await prisma.$queryRaw<Baris[]>`
    WITH h AS (${statusSemua(contactId)})
    SELECT h.id, h.phone, h.name, h."igUsername", h.dibuat, h.terakhir, h.masuk, h.selesai,
      t.teks, t.arah, t.vendor, u."belumDibalas"
    FROM h ${RINCIAN}`;
  return b ? keItem(b) : null;
}

// Keadaan survei orang ini untuk panel detail Chat, terbaru dulu.
//   selesai | menolak (tidak setuju di pertanyaan persetujuan) | kuota | ditutup (jawabannya masuk
//   sesudah survei ditutup) | berlangsung | terhenti (belum selesai dan surveinya tak lagi aktif)
export type StatusSurveiKontak = "selesai" | "menolak" | "kuota" | "ditutup" | "berlangsung" | "terhenti";

export function statusSurveiKontak(r: {
  completedAt: Date | null;
  consentDitolak: boolean;
  ditolakKuotaPada: Date | null;
  alasanDitolakKuota: string | null;
  survey: { status: string };
}): StatusSurveiKontak {
  if (r.ditolakKuotaPada) return r.alasanDitolakKuota === "ditutup" ? "ditutup" : "kuota";
  if (r.completedAt) return r.consentDitolak ? "menolak" : "selesai";
  return r.survey.status === "active" ? "berlangsung" : "terhenti";
}

export async function surveiKontak(contactId: string) {
  const respons = await prisma.surveyResponse.findMany({
    where: { contactId },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: 5,
    select: {
      id: true,
      startedAt: true,
      completedAt: true,
      consentDitolak: true,
      ditolakKuotaPada: true,
      alasanDitolakKuota: true,
      survey: { select: { title: true, status: true } },
    },
  });
  return respons.map((r) => ({
    id: r.id,
    judul: r.survey.title,
    status: statusSurveiKontak(r),
    mulai: r.startedAt,
    selesai: r.completedAt,
  }));
}
