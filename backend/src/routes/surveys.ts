import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { gandakanSurvei } from "../services/salinSurvei.js";
import { tabBertabrakan, teksPertanyaanGanda } from "../lib/salinSurvei.js";
import { galatAturanDurasi, menitDari } from "../lib/asesmenDurasi.js";
import {
  galatAturanKonsistensi,
  idPertanyaanAturan,
  penilaiKonsistensi,
  petakanAturan,
  rapikanAturanKonsistensi,
  type AturanKonsistensi,
} from "../lib/asesmenKonsistensi.js";
import { buildSurveyFlow } from "../lib/flowJson.js";
import { PROVINSI } from "../lib/wilayah.js";
import { SALURAN_PERTANYAAN, pertanyaanBerlaku } from "../lib/saluranPertanyaan.js";
import { SALURAN_SURVEI, rapikanLabelPemicu } from "../lib/pemicu.js";
import { ALASAN_DITUTUP, DIHITUNG_KE_KUOTA } from "../services/kuotaSurvei.js";
import { TANPA_PROVINSI, pulihkanDitolakSurvei, ringkasDitolak } from "../services/pulihKuota.js";

// Ditolak karena kuota penuh — BUKAN yang masuk setelah survei ditutup. OR dengan null:
// `not` saja di SQL membuang baris yang alasannya kosong.
const DITOLAK_KARENA_KUOTA = {
  ditolakKuotaPada: { not: null },
  OR: [{ alasanDitolakKuota: null }, { alasanDitolakKuota: { not: ALASAN_DITUTUP } }],
};
import { statusLokasi } from "../lib/lokasi.js";
import { labelAsal } from "../lib/jalurRespons.js";
import { batasTerpasang, provinsiDariTitik } from "../services/petaProvinsi.js";

// Diekspor agar daftar tipenya bisa diuji terhadap daftar yang ditawarkan UI. Keduanya
// pernah berbeda isi, dan selisihnya baru ketahuan dari pemakai yang gagal menyimpan.
export const questionSchema = z.object({
  id: z.string().optional(), // id pertanyaan yang sudah ada (untuk edit non-destruktif)
  // Sebutan pertanyaan ini di layar editor, termasuk yang belum pernah disimpan. Tidak disimpan —
  // hanya supaya aturan konsistensi bisa menunjuk pertanyaan yang idnya baru lahir saat disimpan.
  kunci: z.string().max(60).optional(),
  text: z.string().min(1),
  type: z
    // "wilayah" WAJIB ada di sini. Tipe itu sudah ditawarkan di pemilih tipe jawaban dan
    // sudah didukung mesin survei, tapi sempat tidak masuk daftar ini — akibatnya setiap
    // survei yang memakainya ditolak saat disimpan, dan karena galat Zod dikirim sebagai
    // objek, layarnya hanya menampilkan "[object Object]" tanpa menyebut sebabnya.
    .enum([
      "text",
      "rating",
      "number",
      "choice",
      "multichoice",
      "boolean",
      "image",
      "date",
      "consent",
      "wilayah",
      // Nomor HP / e-wallet, mis. untuk mengirim imbalan. Disimpan baku "62…".
      "phone",
    ])
    .default("text"),
  required: z.boolean().default(true),
  // rating {min,max,minLabel?,maxLabel?} | choice/multichoice {choices:[...]} | branches:[...]
  // mode flow: newScreen (mulai layar baru di sini) & screenTitle (judul seksi)
  // saluran: "semua" | "instagram" | "whatsapp" — ditanyakan ke saluran mana (lib/saluranPertanyaan.ts)
  options: z
    .any()
    .optional()
    // Isi options lain sengaja tetap bebas, tetapi `saluran` diperiksa: nilai salah ketik
    // ("ig", "Instagram") akan dibaca mesin sebagai "semua", sehingga pertanyaan nomor HP
    // yang dimaksudkan khusus Instagram diam-diam ikut ditanyakan ke responden WhatsApp.
    .superRefine((o, ctx) => {
      const s = o && typeof o === "object" ? (o as { saluran?: unknown }).saluran : undefined;
      if (s === undefined || s === null || (SALURAN_PERTANYAAN as readonly unknown[]).includes(s)) return;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Pengaturan "Ditanyakan ke" harus semua, instagram, atau whatsapp.',
      });
    })
    // "semua" adalah bawaan, jadi tidak ditulis: options yang hanya berisi nilai bawaan
    // menambah derau pada data tanpa mengubah perilaku apa pun.
    .transform((o) => {
      if (!o || typeof o !== "object" || !("saluran" in o)) return o;
      const { saluran, ...lain } = o as { saluran?: unknown };
      if (saluran === "instagram" || saluran === "whatsapp") return o;
      return Object.keys(lain).length ? lain : undefined;
    }),
});

export const surveySchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  status: z.enum(["draft", "active", "closed"]).default("draft"),
  triggerEnabled: z.boolean().default(false),
  oncePerContact: z.boolean().default(false),
  triggerKeywords: z.array(z.string().min(1)).max(50).default([]),
  // Label penanda per kata pemicu (lib/pemicu.ts), kunci = kata pemicu huruf kecil.
  labelPemicu: z.record(z.string(), z.string().max(80)).optional(),
  // Saluran yang boleh memulai survei ini; kata pemicu dari saluran lain tidak dijawab.
  saluranSurvei: z.enum(SALURAN_SURVEI).optional(),
  mode: z.enum(["chat", "flow"]).default("chat"),
  flowId: z.string().optional().nullable(),
  flowCta: z.string().optional().nullable(),
  flowPerScreen: z.coerce.number().int().min(1).max(20).default(4),
  privacyUrl: z.string().url().or(z.literal("")).optional().nullable(),
  bannerUrl: z.string().url().or(z.literal("")).optional().nullable(),
  closingMessage: z.string().max(2000).optional().nullable(),
  pembukaInstagram: z.string().max(2000).optional().nullable(),
  penutupInstagram: z.string().max(2000).optional().nullable(),
  // Wajib terdaftar di sini: z.object membuang kunci yang tak dikenal TANPA galat, jadi
  // tanpa baris ini builder menyimpan dengan HTTP 200 dan pesannya tak pernah tersimpan.
  pesanKuotaPenuh: z.string().max(1000).optional().nullable(),
  // Balasan untuk orang yang mencoba ikut setelah survei ditutup; kosong = teks bawaan.
  pesanSurveiBerakhir: z.string().max(1000).optional().nullable(),
  // Minta lokasi setelah responden selesai (lihat kirimPenutup di mesin survei). Teksnya
  // kosong = teks bawaan, yang menyebut tujuan, ketelitian, dan bahwa boleh dilewati.
  mintaLokasi: z.boolean().default(false),
  pesanMintaLokasi: z.string().max(900).optional().nullable(),
  // Opsional: permintaan lokasi sebagai pesan terpisah, dan balasan setelah lokasi diterima.
  lokasiPesanTerpisah: z.boolean().default(false),
  balasanLokasi: z.string().max(500).optional().nullable(),
  // null = kembali ke aturan bawaan. Diperiksa dengan aturan yang SAMA dengan yang dipakai
  // saat membaca (lib/asesmenDurasi.ts), supaya yang lolos disimpan pasti terpakai.
  aturanDurasi: z
    .object({
      // Angka atau teks ("2,5" maupun "2.5") — dibaca menitDari, sama dengan saat dipakai.
      batas: z.array(z.object({ sampai: z.union([z.number(), z.string()]), label: z.string() })),
      selebihnya: z.string(),
    })
    .superRefine((a, ctx) => {
      const e = galatAturanDurasi(a);
      if (e) ctx.addIssue({ code: z.ZodIssueCode.custom, message: e });
    })
    // Spasi dirapikan di sini, sekali: ekspor Excel merapikan spasi ganda saat menulis sel,
    // Google Sheets tidak — tanpa ini "Terlalu  cepat" tampil berbeda di keduanya.
    .transform((a) => ({
      batas: a.batas.map((b) => ({ sampai: menitDari(b.sampai), label: b.label.trim().replace(/\s+/g, " ") })),
      selebihnya: a.selebihnya.trim().replace(/\s+/g, " "),
    }))
    .optional()
    .nullable(),
  // Aturan asesmen konsistensi (lib/asesmenKonsistensi.ts). null atau [] = tanpa aturan.
  aturanKonsistensi: z
    .any()
    .superRefine((a, ctx) => {
      const e = a === undefined || a === null ? null : galatAturanKonsistensi(a);
      if (e) ctx.addIssue({ code: z.ZodIssueCode.custom, message: e });
    })
    .transform((a): AturanKonsistensi[] | null | undefined =>
      a === undefined || a === null ? a : rapikanAturanKonsistensi(a),
    )
    .optional(),
  questions: z.array(questionSchema).default([]),
});

// Kolom Json di Prisma tidak menerima null polos: "kembali ke bawaan" ditulis sebagai DbNull.
function dataSurvei<
  T extends {
    aturanDurasi?: unknown;
    aturanKonsistensi?: AturanKonsistensi[] | null | undefined;
    labelPemicu?: Record<string, string>;
    triggerKeywords?: string[];
  },
>(data: T) {
  const { aturanDurasi, aturanKonsistensi, labelPemicu, ...lain } = data;
  // Label hanya untuk kata pemicu yang masih ada di daftar: label kata yang sudah dihapus dibuang.
  const label =
    labelPemicu === undefined
      ? {}
      : { labelPemicu: rapikanLabelPemicu(labelPemicu, lain.triggerKeywords ?? Object.keys(labelPemicu)) };
  return {
    ...lain,
    ...label,
    ...(aturanDurasi === undefined
      ? {}
      : { aturanDurasi: aturanDurasi === null ? Prisma.DbNull : (aturanDurasi as Prisma.InputJsonValue) }),
    ...(aturanKonsistensi === undefined
      ? {}
      : { aturanKonsistensi: aturanKonsistensi?.length ? aturanKonsistensi : Prisma.DbNull }),
  };
}

// Aturan konsistensi yang menunjuk pertanyaan di luar survei ini. Diperiksa SEBELUM apa pun ditulis:
// menyimpan survei bisa menghapus pertanyaan beserta jawabannya, dan galat sesudah itu terlambat.
export function galatRujukanAturan(
  aturan: AturanKonsistensi[] | null | undefined,
  dikenal: ReadonlySet<string>,
): string | null {
  const salah = aturan?.find((a) => !idPertanyaanAturan(a).every((p) => dikenal.has(p)));
  return salah ? `Aturan konsistensi "${salah.nama}" menunjuk pertanyaan yang tidak ada di survei ini.` : null;
}

// Id sementara pertanyaan di layar editor → id tersimpannya. Pertanyaan selalu ditulis dengan order =
// urutannya di daftar, jadi keduanya dipasangkan menurut urutan.
const petaKunci = (
  questions: readonly { id?: string | undefined; kunci?: string | undefined }[],
  tersimpan: readonly { id: string }[],
): Map<string, string> =>
  new Map(
    questions.flatMap((q, i) => {
      const baru = tersimpan[i]?.id;
      const sebutan = [q.kunci, q.id].filter((k): k is string => Boolean(k));
      return baru ? sebutan.map((k): [string, string] => [k, baru]) : [];
    }),
  );

// Dua penjaga yang dulu tidak perlu, dan menjadi perlu sejak survei serta pertanyaan bisa
// digandakan — menggandakan membuat judul dan teks kembar jauh lebih mudah terjadi.
//
//   • Judul yang berbagi tab Google Sheets dengan survei lain: baris kedua survei akan
//     bercampur di satu tab di bawah satu header.
//   • Teks pertanyaan kembar: ekspor dan Laporan mencocokkan jawaban lewat teks, jadi
//     jawabannya bertumpuk di satu kolom.
//
// Keduanya hanya menolak yang BARU. Survei lama yang terlanjur berjudul kembar, atau yang
// sudah punya pertanyaan bertulisan sama, tetap bisa disunting — termasuk sekadar ditutup
// untuk menahan biaya — tanpa dipaksa mengubah instrumen di tengah pengumpulan data. Di
// mode chat, teks yang diubah langsung terkirim ke responden yang sedang mengisi.
export async function galatSimpanSurvei(
  id: string | null,
  judul: string | undefined,
  pertanyaan: readonly { text?: string | null }[] | undefined,
): Promise<string | null> {
  if (judul !== undefined) {
    const kini = id ? await prisma.survey.findUnique({ where: { id }, select: { title: true } }) : null;
    if (!kini || kini.title !== judul) {
      const lain = await prisma.survey.findMany({ where: id ? { id: { not: id } } : {}, select: { title: true } });
      if (
        tabBertabrakan(
          judul,
          lain.map((s) => s.title),
        )
      )
        return `Judul "${judul}" sudah dipakai survei lain. Google Sheets menyimpan tiap survei di tab bernama sama dengan judulnya, jadi data kedua survei akan bercampur. Pakai judul lain.`;
    }
  }
  let ganda = pertanyaan ? teksPertanyaanGanda(pertanyaan) : [];
  if (ganda.length && id) {
    const lama = await prisma.question.findMany({ where: { surveyId: id }, select: { text: true } });
    const sudahKembar = new Set(teksPertanyaanGanda(lama));
    ganda = ganda.filter((t) => !sudahKembar.has(t));
  }
  if (ganda.length)
    return `Ada pertanyaan yang tulisannya sama persis: "${ganda[0]}". Jawabannya akan bertumpuk di satu kolom ekspor — bedakan tulisannya.`;
  return null;
}

export async function surveyRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("onRequest", app.authenticate);
  app.addHook("onRequest", app.requireWriter); // viewer = hanya-baca

  app.get("/api/surveys", async () => {
    const surveys = await prisma.survey.findMany({
      orderBy: { createdAt: "desc" },
      include: { questions: { orderBy: { order: "asc" } }, _count: { select: { responses: true } } },
    });
    // `responses` tetap SELURUH baris — Biaya memakainya, dan pesannya memang sudah
    // ditagih. Yang ditolak kuota dikirim terpisah untuk layar yang menampilkan data terpakai.
    // responsesDitolakKuota = SEMUA yang tidak dihitung (kuota penuh maupun masuk setelah
    // survei ditutup) — layar memakainya untuk mengurangi jumlah respons terpakai.
    // responsesDitolakDitutup = bagian yang masuk setelah ditutup, untuk labelnya.
    const ditolak = await prisma.surveyResponse.groupBy({
      by: ["surveyId", "alasanDitolakKuota"],
      where: { surveyId: { in: surveys.map((s) => s.id) }, ditolakKuotaPada: { not: null } },
      _count: { _all: true },
    });
    const ditolakPer = new Map<string, number>();
    const ditutupPer = new Map<string, number>();
    for (const d of ditolak) {
      ditolakPer.set(d.surveyId, (ditolakPer.get(d.surveyId) ?? 0) + d._count._all);
      if (d.alasanDitolakKuota === ALASAN_DITUTUP)
        ditutupPer.set(d.surveyId, (ditutupPer.get(d.surveyId) ?? 0) + d._count._all);
    }
    return surveys.map((s) => ({
      ...s,
      responses: s._count.responses,
      responsesDitolakKuota: ditolakPer.get(s.id) ?? 0,
      responsesDitolakDitutup: ditutupPer.get(s.id) ?? 0,
    }));
  });

  app.post("/api/surveys", async (req, reply) => {
    const parsed = surveySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const { questions, ...data } = parsed.data;
    const galat =
      (await galatSimpanSurvei(null, data.title, questions)) ??
      galatRujukanAturan(data.aturanKonsistensi, new Set(questions.flatMap((q) => q.kunci ?? [])));
    if (galat) return reply.code(400).send({ error: galat });
    const { aturanKonsistensi, ...lain } = data;
    const pertanyaan = { questions: { orderBy: { order: "asc" } } } as const;
    const survey = await prisma.$transaction(async (tx) => {
      const baru = await tx.survey.create({
        data: {
          ...dataSurvei(lain),
          questions: {
            create: questions.map((q, i) => ({
              text: q.text,
              type: q.type,
              required: q.required,
              order: i,
              options: q.options ?? undefined,
            })),
          },
        },
        include: pertanyaan,
      });
      if (!aturanKonsistensi?.length) return baru;
      return tx.survey.update({
        where: { id: baru.id },
        data: { aturanKonsistensi: petakanAturan(aturanKonsistensi, petaKunci(questions, baru.questions)) },
        include: pertanyaan,
      });
    });
    return reply.code(201).send(survey);
  });

  app.put("/api/surveys/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const parsed = surveySchema.partial().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const { questions, ...data } = parsed.data;
    const galat =
      (await galatSimpanSurvei(id, data.title, questions)) ??
      (data.aturanKonsistensi?.length
        ? galatRujukanAturan(
            data.aturanKonsistensi,
            new Set(
              questions
                ? questions.flatMap((q) => [q.kunci, q.id].filter((k): k is string => Boolean(k)))
                : (await prisma.question.findMany({ where: { surveyId: id }, select: { id: true } })).map((q) => q.id),
            ),
          )
        : null);
    if (galat) return reply.code(400).send({ error: galat });

    // Perbarui pertanyaan secara non-destruktif: pertanyaan lama di-update (id tetap →
    // jawaban responden tidak ikut terhapus), pertanyaan baru dibuat, yang dihapus saja yang dibuang.
    if (questions) {
      const existing = await prisma.question.findMany({ where: { surveyId: id }, select: { id: true } });
      const existingIds = new Set(existing.map((e) => e.id));
      const keepIds = new Set(questions.filter((q) => q.id && existingIds.has(q.id)).map((q) => q.id as string));

      const toDelete = [...existingIds].filter((eid) => !keepIds.has(eid));
      if (toDelete.length) await prisma.question.deleteMany({ where: { id: { in: toDelete } } });

      for (let i = 0; i < questions.length; i++) {
        const q = questions[i]!;
        const data = { text: q.text, type: q.type, required: q.required, order: i, options: q.options ?? null };
        if (q.id && existingIds.has(q.id)) await prisma.question.update({ where: { id: q.id }, data });
        else await prisma.question.create({ data: { surveyId: id, ...data } });
      }
      // Aturan konsistensi boleh menunjuk pertanyaan yang baru saja dibuat.
      if (data.aturanKonsistensi?.length) {
        const tersimpan = await prisma.question.findMany({
          where: { surveyId: id },
          orderBy: { order: "asc" },
          select: { id: true },
        });
        data.aturanKonsistensi = petakanAturan(data.aturanKonsistensi, petaKunci(questions, tersimpan));
      }
    }
    const survey = await prisma.survey.update({
      where: { id },
      // Survei yang dijalankan lagi tidak boleh tersembunyi di arsip.
      data: { ...dataSurvei(data), ...(data.status === "active" ? { diarsipkanPada: null } : {}) },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    return survey;
  });

  // Arsipkan / keluarkan dari arsip, satu atau banyak sekaligus. Survei yang berjalan dilewati —
  // diperiksa di kueri yang sama, jadi survei yang baru saja diaktifkan orang lain tidak ikut.
  app.post("/api/surveys/arsip", async (req, reply) => {
    const parsed = z.object({ ids: z.array(z.string()).min(1).max(500), arsip: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Pilih survei yang akan diarsipkan." });
    const { ids, arsip } = parsed.data;
    const r = await prisma.survey.updateMany({
      where: arsip
        ? { id: { in: ids }, status: { not: "active" }, diarsipkanPada: null }
        : { id: { in: ids }, diarsipkanPada: { not: null } },
      data: { diarsipkanPada: arsip ? new Date() : null },
    });
    return { ok: true, jumlah: r.count };
  });

  // Gandakan survei sebagai draf baru — pertanyaan dan pengaturannya ikut, respons tidak.
  // Rinciannya (apa yang disalin dan apa yang sengaja dikosongkan) di services/salinSurvei.ts.
  app.post("/api/surveys/:id/gandakan", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const baru = await gandakanSurvei(id);
    if (!baru) return reply.code(404).send({ error: "survei tidak ditemukan" });
    // Bentuknya disamakan dengan butir daftar GET /api/surveys, supaya layar bisa langsung
    // membuka builder untuk salinan ini tanpa memuat ulang.
    return reply.code(201).send({ ...baru, responses: 0, responsesDitolakKuota: 0 });
  });

  // Flow JSON dari survei tersimpan (untuk ditempel ke Meta Flow Builder).
  // Dibuat dari pertanyaan tersimpan agar nama field cocok saat memetakan balasan flow.
  app.get("/api/surveys/:id/flow-json", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const survey = await prisma.survey.findUnique({
      where: { id },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    if (!survey) return reply.code(404).send({ error: "survei tidak ditemukan" });
    return buildSurveyFlow({
      title: survey.title,
      description: survey.description,
      questions: survey.questions as any,
      flowPerScreen: survey.flowPerScreen,
      privacyUrl: survey.privacyUrl,
    });
  });

  app.delete("/api/surveys/:id", async (req) => {
    const id = (req.params as { id: string }).id;
    await prisma.survey.delete({ where: { id } });
    return { ok: true };
  });

  // Hapus banyak respons survei (responden) sekaligus — beserta jawabannya.
  app.post("/api/surveys/responses/bulk-delete", async (req, reply) => {
    const parsed = z.object({ ids: z.array(z.string()).min(1).max(5000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const r = await prisma.surveyResponse.deleteMany({ where: { id: { in: parsed.data.ids } } });
    return { ok: true, deleted: r.count };
  });

  // Ambil data jawaban survei (per responden).
  app.get("/api/surveys/:id/responses", async (req) => {
    const id = (req.params as { id: string }).id;
    // Dinilai saat dibaca: aturan yang baru disunting langsung berlaku untuk semua respons.
    const survei = await prisma.survey.findUnique({
      where: { id },
      select: {
        aturanKonsistensi: true,
        questions: { orderBy: { order: "asc" }, select: { id: true, type: true, options: true, text: true } },
      },
    });
    const nilai = penilaiKonsistensi(survei?.aturanKonsistensi, survei?.questions ?? []);
    // Teks dan urutan pertanyaan diambil dari sini, bukan lewat include di tiap jawaban: 1.300 respons ×
    // 35 pertanyaan berarti 45 ribu salinan data yang sama, dan itulah sebagian besar waktu muat Laporan.
    const pertanyaan = new Map((survei?.questions ?? []).map((q, urutan) => [q.id, { teks: q.text, urutan }]));
    const responses = await prisma.surveyResponse.findMany({
      where: { surveyId: id },
      orderBy: { startedAt: "desc" },
      include: {
        // consentSource ikut ditarik untuk kolom "Sumber Kontak" di ekspor: kolom Nama
        // tidak bisa membedakan rekrutan surveyor (impor) dari responden organik
        // (pesan masuk), padahal komposisi itulah yang dilaporkan di metodologi.
        // igUsername: kolom "Username IG" di ekspor & tampilan "@username" untuk kontak IG.
        contact: { select: { phone: true, name: true, igUsername: true, attributes: true, consentSource: true } },
        answers: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { questionId: true, value: true },
        },
        survey: { select: { mode: true } },
      },
    });
    // Lokasi yang masuk SEBELUM data batas provinsi dipasang tersimpan tanpa provinsi.
    // Begitu datanya ada, provinsinya dihitung di sini dari titik yang tersimpan — tanpa
    // menunggu skrip lengkapi:lokasi dijalankan (skrip itu yang menyimpannya permanen).
    const terpasang = await batasTerpasang();
    const provinsiLokasi = new Map<string, string | null>();
    for (const r of responses) {
      if (r.kodeProvinsiLokasi || !terpasang || !r.lokasiDiterimaPada) continue;
      if (r.lokasiLat == null || r.lokasiLng == null) continue;
      provinsiLokasi.set(r.id, await provinsiDariTitik({ lat: r.lokasiLat, lng: r.lokasiLng }));
    }
    return responses.map((r) => {
      const [asesmenKonsistensi, catatanKonsistensi] = nilai ? nilai(r) : ["", ""];
      const kodeProvinsiLokasi = r.kodeProvinsiLokasi ?? provinsiLokasi.get(r.id) ?? null;
      return {
        id: r.id,
        phone: r.contact.phone,
        name: r.contact.name,
        igUsername: r.contact.igUsername,
        consentSource: r.contact.consentSource,
        attributes: r.contact.attributes ?? {},
        startedAt: r.startedAt,
        completedAt: r.completedAt,
        // Asal responden, sudah berupa label: layar dan berkas ekspor memakai teks yang sama
        // dengan kolom Google Sheets.
        ...labelAsal(r, r.survey.mode),
        iklanJudul: r.iklanJudul,
        // Dikirim, bukan disaring di query: operator perlu MELIHAT respons yang ditolak
        // kuota untuk menjawab "kenapa baris Excel lebih sedikit", dan masih bisa
        // menghapusnya. Ekspor dan analitik di klien yang mengecualikannya.
        ditolakKuotaPada: r.ditolakKuotaPada,
        alasanDitolakKuota: r.alasanDitolakKuota,
        // Lokasi yang dibagikan sesudah selesai: titiknya sudah dibulatkan (±1 km) saat
        // disimpan. statusLokasi membandingkan provinsi titik itu dengan provinsi yang
        // DISEBUT responden — itulah pemeriksaan "benar-benar di wilayahnya".
        statusLokasi: statusLokasi({ ...r, kodeProvinsiLokasi }, terpasang),
        lokasi:
          r.lokasiDiterimaPada && r.lokasiLat != null && r.lokasiLng != null
            ? {
                lat: r.lokasiLat,
                lng: r.lokasiLng,
                kodeProvinsi: kodeProvinsiLokasi,
                provinsi: PROVINSI.find((p) => p.kode === kodeProvinsiLokasi)?.nama ?? null,
              }
            : null,
        kodeProvinsi: r.kodeProvinsi,
        asesmenKonsistensi,
        catatanKonsistensi,
        answers: r.answers
          .flatMap((a) => {
            const q = pertanyaan.get(a.questionId);
            return q ? [{ ...q, value: a.value }] : [];
          })
          .sort((a, b) => a.urutan - b.urutan)
          .map((a) => ({ question: a.teks, value: a.value })),
      };
    });
  });

  // ===== Kuota responden =====
  //
  // Dua tingkat: batas global untuk seluruh survei, dan batas per provinsi. Dipakai klien
  // untuk membatasi sebaran sekaligus menahan biaya — tiap responden berbiaya pesan.

  app.get("/api/surveys/:id/kuota", async (req) => {
    const id = (req.params as { id: string }).id;
    const [survey, kuota, perProvinsi, terisiGlobal, wilayah, penolakConsent, ditolakKuota] = await Promise.all([
      prisma.survey.findUnique({
        where: { id },
        select: { targetResponden: true, questionProvinsiId: true },
      }),
      prisma.kuotaProvinsi.findMany({ where: { surveyId: id }, orderBy: { kodeProvinsi: "asc" } }),
      // Keterisian dihitung dari responden SELESAI yang BUKAN penolak consent — syaratnya
      // sama persis dengan yang dipakai mesin untuk menutup survei, supaya angka di layar
      // tidak pernah berbeda dari angka yang menentukan.
      prisma.surveyResponse.groupBy({
        by: ["kodeProvinsi"],
        where: { surveyId: id, ...DIHITUNG_KE_KUOTA },
        _count: { _all: true },
      }),
      prisma.surveyResponse.count({ where: { surveyId: id, ...DIHITUNG_KE_KUOTA } }),
      // Tanpa pertanyaan wilayah, provinsi HANYA bisa datang dari atribut kontak hasil
      // impor — responden organik tak pernah terhitung, dan kuota provinsinya diam-diam
      // tak pernah penuh. Dilaporkan agar layar bisa memperingatkan, bukan dibiarkan
      // ketahuan belakangan saat datanya sudah timpang.
      prisma.question.findMany({ where: { surveyId: id, type: "wilayah" }, select: { options: true } }),
      // Ditampilkan, bukan sekadar dikecualikan diam-diam: selisih antara "respons selesai"
      // dan "terhitung kuota" harus bisa dijelaskan ke klien tanpa membuka database.
      // Penolak consent yang masuk setelah survei ditutup sudah terhitung di tab "Ditolak".
      prisma.surveyResponse.count({
        where: { surveyId: id, completedAt: { not: null }, consentDitolak: true, ditolakKuotaPada: null },
      }),
      // Kategori pengecualian KEDUA, dilaporkan dengan asas yang sama.
      // Yang masuk setelah survei DITUTUP tidak termasuk: itu bukan penolakan kuota, dan
      // menaikkan target tidak memulihkannya.
      prisma.surveyResponse.count({ where: { surveyId: id, ...DITOLAK_KARENA_KUOTA } }),
    ]);
    // Dari yang ditolak, berapa yang jawabannya LENGKAP — hanya itu yang bisa dipulihkan
    // bila kuotanya dinaikkan. Respons chat yang dihentikan begitu provinsinya ketahuan
    // penuh berhenti di pertanyaan wilayah, jadi currentStep-nya belum sampai akhir.
    const jmlPertanyaan = await prisma.question.count({ where: { surveyId: id } });
    const ditolakKuotaLengkap = ditolakKuota
      ? await prisma.surveyResponse.count({
          where: { surveyId: id, ...DITOLAK_KARENA_KUOTA, currentStep: { gte: jmlPertanyaan } },
        })
      : 0;
    const terisi = new Map(perProvinsi.map((r) => [r.kodeProvinsi ?? "", r._count._all]));
    return {
      targetResponden: survey?.targetResponden ?? null,
      terisiGlobal,
      // Provinsi bisa diketahui lewat pertanyaan bertipe wilayah ATAU pertanyaan lain yang
      // ditunjuk survei. Dilaporkan sebagai satu jawaban supaya layar tidak memperingatkan
      // survei yang sebenarnya sudah punya sumber provinsi.
      punyaPertanyaanWilayah: wilayah.length > 0,
      sumberProvinsi: wilayah.length > 0 ? "wilayah" : survey?.questionProvinsiId ? "pertanyaan" : null,
      // Saluran yang respondennya tidak pernah ditanya provinsinya: pertanyaan Wilayah yang ada
      // hanya untuk saluran lain (mis. "Instagram saja"), dan tak ada pertanyaan lain yang
      // ditunjuk sebagai sumber provinsi. Responden saluran ini masuk "tanpa provinsi".
      saluranTanpaSumberProvinsi:
        wilayah.length && !survey?.questionProvinsiId
          ? (["whatsapp", "instagram"] as const).filter((sal) => !wilayah.some((q) => pertanyaanBerlaku(q, sal)))
          : [],
      teksPertanyaanProvinsi: survey?.questionProvinsiId
        ? ((
            (await prisma.question.findUnique({
              where: { id: survey.questionProvinsiId },
              select: { text: true },
            })) ?? null
          )?.text ?? null)
        : null,
      penolakConsent,
      ditolakKuota,
      ditolakKuotaLengkap,
      // Rincian untuk tombol "Pulihkan": berapa yang tertahan per provinsi dan berapa yang
      // muat dengan kuota sekarang. Hitungannya sama dengan skrip pulihkan:kuota.
      // Termasuk yang masuk setelah survei ditutup: begitu surveinya dibuka lagi, respons itu
      // ikut bisa dipulihkan walau tidak terhitung di ditolakKuota.
      pemulihan: await ringkasDitolak(id).then((r) => (r?.ditolak ? r : null)),
      // Tanpa provinsi = responden selesai yang provinsinya tidak diketahui. Ditampilkan
      // apa adanya: menyembunyikannya membuat jumlah per provinsi tampak tidak menjumlah.
      tanpaProvinsi: terisi.get("") ?? 0,
      provinsi: PROVINSI.map((p) => ({
        kodeProvinsi: p.kode,
        nama: p.nama,
        target: kuota.find((k) => k.kodeProvinsi === p.kode)?.target ?? null,
        terisi: terisi.get(p.kode) ?? 0,
      })),
    };
  });

  app.put("/api/surveys/:id/kuota", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const parsed = z
      .object({
        targetResponden: z.coerce.number().int().min(0).nullable().optional(),
        provinsi: z
          .array(
            z.object({ kodeProvinsi: z.string().min(2).max(2), target: z.coerce.number().int().min(0).nullable() }),
          )
          .max(40)
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    if (parsed.data.targetResponden !== undefined)
      await prisma.survey.update({ where: { id }, data: { targetResponden: parsed.data.targetResponden } });

    for (const p of parsed.data.provinsi ?? []) {
      // target null/0 dihapus, bukan disimpan sebagai 0 — 0 berarti "tak seorang pun boleh",
      // yang hampir pasti bukan maksud pemakai saat ia mengosongkan kolomnya.
      if (p.target === null || p.target === undefined) {
        await prisma.kuotaProvinsi
          .delete({ where: { surveyId_kodeProvinsi: { surveyId: id, kodeProvinsi: p.kodeProvinsi } } })
          .catch(() => {});
        continue;
      }
      await prisma.kuotaProvinsi.upsert({
        where: { surveyId_kodeProvinsi: { surveyId: id, kodeProvinsi: p.kodeProvinsi } },
        update: { target: p.target },
        create: { surveyId: id, kodeProvinsi: p.kodeProvinsi, target: p.target },
      });
    }
    return { ok: true };
  });

  // Pulihkan respons yang ditolak kuota, setelah targetnya dinaikkan. Pintu yang sama dengan
  // skrip pulihkan:kuota — lihat services/pulihKuota.ts. `provinsi` membatasi respons mana
  // yang dicoba (kode provinsi, atau "tanpa" untuk yang provinsinya tak diketahui); kosong
  // berarti semua. Viewer sudah ditolak penjaga tulis global.
  app.post("/api/surveys/:id/kuota/pulihkan", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const parsed = z
      .object({
        provinsi: z
          .array(z.string().refine((k) => k === TANPA_PROVINSI || PROVINSI.some((p) => p.kode === k)))
          .max(40)
          .optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "Daftar provinsi tidak sah." });
    if (!(await prisma.survey.findUnique({ where: { id }, select: { id: true } })))
      return reply.code(404).send({ error: "Survei tidak ditemukan." });
    // Dua kali tekan (atau dua admin bersamaan) tidak berbahaya — tiap respons dipulihkan di
    // bawah kunci dan yang sudah dipulihkan tidak tersentuh lagi — tetapi pemulihan kedua
    // hanya mengulang pemeriksaan yang sama dan laporannya membingungkan. Ditolak saja.
    if (pemulihanBerjalan.has(id))
      return reply.code(409).send({ error: "Pemulihan survei ini sedang berjalan. Tunggu sampai selesai." });
    pemulihanBerjalan.add(id);
    try {
      const hasil = await pulihkanDitolakSurvei(id, parsed.data.provinsi);
      const sheet = await prisma.sheetConfig.findUnique({ where: { id: "default" }, select: { enabled: true } });
      req.log.info(
        { surveyId: id, provinsi: parsed.data.provinsi ?? "semua", ...hasil, perProvinsi: undefined },
        "pulihkan kuota",
      );
      return { ...hasil, sheetsAktif: Boolean(sheet?.enabled) };
    } finally {
      pemulihanBerjalan.delete(id);
    }
  });
}

// Survei yang sedang dipulihkan — satu proses backend, jadi cukup di memori.
const pemulihanBerjalan = new Set<string>();
