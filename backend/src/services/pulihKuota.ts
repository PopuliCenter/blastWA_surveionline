// ===== Pemulihan respons yang ditolak kuota, untuk satu survei =====
//
// Dipakai DUA pintu dengan aturan yang sama persis: skrip pulihkan:kuota dan tombol
// "Pulihkan" di layar Kuota. Bila keduanya punya hitungan sendiri, angka di layar dan
// angka di terminal cepat atau lambat berbeda — dan operator tidak tahu mana yang benar.
//
// Yang bisa dipulihkan hanya respons berjawaban LENGKAP. Respons chat yang dihentikan
// begitu provinsinya ketahuan penuh berhenti di pertanyaan wilayah; jawabannya tidak
// lengkap, jadi dibiarkan. Orangnya tetap bisa mengisi ulang lewat kata pemicu.
//
// Tiap respons tetap tunduk pada kuota yang BERLAKU (pulihkanRespons memeriksa di bawah
// kunci yang sama dengan mesin survei). Filter provinsi membatasi respons mana yang
// DICOBA — itulah cara memulihkan wilayah tertentu saja tanpa ikut mengisi provinsi lain
// yang kebetulan masih punya sisa jatah.
import { prisma } from "../db.js";
import { PROVINSI } from "../lib/wilayah.js";
import { TANPA_PROVINSI, simulasiPulih } from "../lib/kuota.js";
import { enqueueSheetSync } from "../queue/sheetQueue.js";
import { ALASAN_DITUTUP, DIHITUNG_KE_KUOTA, pulihkanRespons, type HasilPulih } from "./kuotaSurvei.js";

// Pembaca filter murni tinggal di lib/kuota.ts supaya bisa diuji tanpa basis data.
export { TANPA_PROVINSI, bacaFilterProvinsi } from "../lib/kuota.js";

const NAMA_TANPA_PROVINSI = "Tanpa data provinsi";

const namaProvinsi = (kode: string | null): string =>
  kode ? (PROVINSI.find((p) => p.kode === kode)?.nama ?? kode) : NAMA_TANPA_PROVINSI;

// Kunci peta per provinsi: kode, atau TANPA_PROVINSI untuk yang tak diketahui.
const kunci = (kode: string | null): string => kode ?? TANPA_PROVINSI;

export type BarisProvinsiDitolak = {
  kodeProvinsi: string | null;
  nama: string;
  ditolak: number; // semua yang ditolak di provinsi ini
  bisaDipulihkan: number; // berjawaban lengkap, tidak tertahan survei ditutup, orangnya belum diterima
  // Perkiraan yang lolos kuota sekarang bila HANYA provinsi ini yang dipulihkan — persis
  // yang dilakukan tombol per provinsi. Angka antar-provinsi tidak bisa dijumlahkan: bila
  // target global yang membatasi, semua provinsi berebut jatah global yang sama.
  muat: number;
  target: number | null; // kuota provinsi (null = tanpa batas / tak diketahui)
  terisi: number;
};

export type RingkasanDitolak = {
  surveyId: string;
  title: string;
  status: string;
  ditolak: number;
  batasGlobal: number;
  batasProvinsi: number;
  masukSetelahDitutup: number;
  bisaDipulihkan: number;
  tertahanTutup: number; // lengkap, tapi masuk setelah ditutup dan survei MASIH ditutup
  dihentikan: number; // jawabannya tidak lengkap — tidak bisa dipulihkan
  // Orangnya sudah punya respons lain yang DITERIMA (mengisi ulang) — pulihkanRespons
  // selalu melewatinya, berapa pun kuotanya, jadi tidak dihitung "bisa dipulihkan".
  sudahDiterima: number;
  muat: number; // perkiraan total yang lolos bila SEMUA dipulihkan (memperhitungkan batas global)
  targetGlobal: number | null;
  terisiGlobal: number;
  perProvinsi: BarisProvinsiDitolak[];
};

type Calon = {
  id: string;
  contactId: string;
  kodeProvinsi: string | null;
  alasanDitolakKuota: string | null;
  consentDitolak: boolean;
  lengkap: boolean;
};

async function muat(surveyId: string) {
  const survey = await prisma.survey.findUnique({
    where: { id: surveyId },
    select: { id: true, title: true, status: true, targetResponden: true, _count: { select: { questions: true } } },
  });
  if (!survey) return null;
  const jml = survey._count.questions;
  const semua = await prisma.surveyResponse.findMany({
    where: { surveyId, ditolakKuotaPada: { not: null } },
    // Urut waktu ditolak: yang paling lama menunggu dipulihkan lebih dulu — sama dengan
    // urutan pemulihan sungguhan, supaya perkiraan di layar memakai urutan yang sama.
    orderBy: [{ ditolakKuotaPada: "asc" }, { id: "asc" }],
    select: {
      id: true,
      contactId: true,
      kodeProvinsi: true,
      alasanDitolakKuota: true,
      consentDitolak: true,
      currentStep: true,
    },
  });
  // Layar Kuota memanggil ini setiap kali dibuka; survei tanpa penolakan tidak perlu
  // menghitung apa pun lagi.
  if (!semua.length)
    return {
      survey,
      calon: [] as Calon[],
      targetProvinsi: new Map<string, number>(),
      terisiProvinsi: new Map<string, number>(),
      terisiGlobal: 0,
      sudahDiterima: new Set<string>(),
    };
  const [kuotaProv, terisiProv, terisiGlobal, diterima] = await Promise.all([
    prisma.kuotaProvinsi.findMany({ where: { surveyId }, select: { kodeProvinsi: true, target: true } }),
    prisma.surveyResponse.groupBy({
      by: ["kodeProvinsi"],
      where: { surveyId, ...DIHITUNG_KE_KUOTA },
      _count: { _all: true },
    }),
    prisma.surveyResponse.count({ where: { surveyId, ...DIHITUNG_KE_KUOTA } }),
    // Kontak yang sudah punya respons DITERIMA — pulihkanRespons melewatinya ("sudah-diterima").
    // Hanya kontak para calon yang diperiksa, bukan seluruh responden survei.
    prisma.surveyResponse.findMany({
      where: {
        surveyId,
        completedAt: { not: null },
        ditolakKuotaPada: null,
        contactId: { in: [...new Set(semua.map((r) => r.contactId))] },
      },
      select: { contactId: true },
    }),
  ]);
  const calon: Calon[] = semua.map((r) => ({
    id: r.id,
    contactId: r.contactId,
    kodeProvinsi: r.kodeProvinsi,
    alasanDitolakKuota: r.alasanDitolakKuota,
    consentDitolak: r.consentDitolak,
    lengkap: r.currentStep >= jml,
  }));
  return {
    survey,
    calon,
    targetProvinsi: new Map(kuotaProv.map((k) => [k.kodeProvinsi, k.target])),
    terisiProvinsi: new Map(
      terisiProv.filter((t) => t.kodeProvinsi).map((t) => [t.kodeProvinsi as string, t._count._all]),
    ),
    terisiGlobal,
    sudahDiterima: new Set(diterima.map((d) => d.contactId)),
  };
}

// Yang masuk SETELAH survei ditutup baru bisa dipulihkan bila surveinya dibuka lagi.
const tertahanTutup = (c: Calon, status: string) => status === "closed" && c.alasanDitolakKuota === ALASAN_DITUTUP;
const bisaDicoba = (c: Calon, status: string) => c.lengkap && !tertahanTutup(c, status);

// filter: daftar kunci provinsi (kode atau TANPA_PROVINSI); kosong/undefined = semua.
const lolosFilter = (c: Calon, filter?: readonly string[]) => !filter?.length || filter.includes(kunci(c.kodeProvinsi));

export async function ringkasDitolak(surveyId: string, filter?: readonly string[]): Promise<RingkasanDitolak | null> {
  const d = await muat(surveyId);
  if (!d) return null;
  const { survey, calon } = d;
  const status = survey.status;

  const dipilih = calon.filter((c) => lolosFilter(c, filter));
  const sudahDiterima = (c: Calon) => d.sudahDiterima.has(c.contactId);
  const coba = dipilih.filter((c) => bisaDicoba(c, status) && !sudahDiterima(c));
  const batas = {
    targetGlobal: survey.targetResponden,
    terisiGlobal: d.terisiGlobal,
    targetProvinsi: d.targetProvinsi,
    terisiProvinsi: d.terisiProvinsi,
    sudahDiterima: d.sudahDiterima,
  };
  const jumlahLolos = (daftar: Calon[]) => simulasiPulih(daftar, batas).filter(Boolean).length;

  const per = new Map<string, BarisProvinsiDitolak>();
  for (const c of dipilih) {
    const k = kunci(c.kodeProvinsi);
    let b = per.get(k);
    if (!b) {
      b = {
        kodeProvinsi: c.kodeProvinsi,
        nama: namaProvinsi(c.kodeProvinsi),
        ditolak: 0,
        bisaDipulihkan: 0,
        muat: 0,
        target: c.kodeProvinsi ? (d.targetProvinsi.get(c.kodeProvinsi) ?? null) : null,
        terisi: c.kodeProvinsi ? (d.terisiProvinsi.get(c.kodeProvinsi) ?? 0) : 0,
      };
      per.set(k, b);
    }
    b.ditolak++;
    if (bisaDicoba(c, status) && !sudahDiterima(c)) b.bisaDipulihkan++;
  }
  // "Muat" per provinsi disimulasikan sendiri-sendiri, sama dengan pemulihan berfilter satu
  // provinsi. Simulasi gabungan keliru untuk tombol per provinsi: bila target global yang
  // membatasi, provinsi yang ditolak lebih dulu menghabiskan jatah global di simulasi, dan
  // provinsi lain tampak "Kuota penuh" padahal memulihkannya sendirian masih muat.
  for (const [k, b] of per) b.muat = jumlahLolos(coba.filter((c) => kunci(c.kodeProvinsi) === k));
  // Provinsi dengan respons terpulihkan terbanyak di atas; "tanpa provinsi" paling bawah.
  const perProvinsi = [...per.values()].sort(
    (a, b) =>
      Number(a.kodeProvinsi === null) - Number(b.kodeProvinsi === null) ||
      b.bisaDipulihkan - a.bisaDipulihkan ||
      a.nama.localeCompare(b.nama, "id"),
  );

  const global = dipilih.filter((c) => c.alasanDitolakKuota === "global").length;
  const ditutup = dipilih.filter((c) => c.alasanDitolakKuota === ALASAN_DITUTUP).length;
  const lengkap = dipilih.filter((c) => c.lengkap);
  return {
    surveyId: survey.id,
    title: survey.title,
    status,
    ditolak: dipilih.length,
    batasGlobal: global,
    batasProvinsi: dipilih.length - global - ditutup,
    masukSetelahDitutup: ditutup,
    bisaDipulihkan: coba.length,
    tertahanTutup: lengkap.filter((c) => tertahanTutup(c, status)).length,
    dihentikan: dipilih.length - lengkap.length,
    sudahDiterima: lengkap.filter((c) => !tertahanTutup(c, status) && sudahDiterima(c)).length,
    muat: jumlahLolos(coba),
    targetGlobal: survey.targetResponden,
    terisiGlobal: d.terisiGlobal,
    perProvinsi,
  };
}

export type HasilPulihSurvei = {
  dicoba: number;
  dipulihkan: number;
  masihPenuh: number;
  sudahDiterima: number;
  masihDitutup: number;
  perProvinsi: { kodeProvinsi: string | null; nama: string; dipulihkan: number; masihPenuh: number }[];
};

// Pulihkan sungguhan. Baris yang dipulihkan diantrekan ke Google Sheets; antreannya sendiri
// yang memeriksa apakah integrasinya aktif, dan penjaga sheetSyncedAt di worker menjamin
// satu respons tidak pernah jadi dua baris — jadi aman dijalankan berulang.
export async function pulihkanDitolakSurvei(surveyId: string, filter?: readonly string[]): Promise<HasilPulihSurvei> {
  const hasil: HasilPulihSurvei = {
    dicoba: 0,
    dipulihkan: 0,
    masihPenuh: 0,
    sudahDiterima: 0,
    masihDitutup: 0,
    perProvinsi: [],
  };
  const d = await muat(surveyId);
  if (!d) return hasil;
  const coba = d.calon.filter((c) => lolosFilter(c, filter) && bisaDicoba(c, d.survey.status));
  hasil.dicoba = coba.length;

  const per = new Map<string, HasilPulihSurvei["perProvinsi"][number]>();
  for (const c of coba) {
    const h: HasilPulih = await pulihkanRespons(c.id);
    const k = kunci(c.kodeProvinsi);
    let b = per.get(k);
    if (!b) {
      b = { kodeProvinsi: c.kodeProvinsi, nama: namaProvinsi(c.kodeProvinsi), dipulihkan: 0, masihPenuh: 0 };
      per.set(k, b);
    }
    if (h === "dipulihkan") {
      hasil.dipulihkan++;
      b.dipulihkan++;
      await enqueueSheetSync(c.id);
    } else if (h === "masih-penuh") {
      hasil.masihPenuh++;
      b.masihPenuh++;
    } else if (h === "sudah-diterima") hasil.sudahDiterima++;
    else if (h === "masih-ditutup") hasil.masihDitutup++;
  }
  hasil.perProvinsi = [...per.values()].sort(
    (a, b) => b.dipulihkan - a.dipulihkan || a.nama.localeCompare(b.nama, "id"),
  );
  return hasil;
}
