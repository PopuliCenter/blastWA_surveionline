import type { FastifyInstance } from "fastify";
import { z } from "zod";
import qrcode from "qrcode";
import { prisma } from "../db.js";
import { kunciPemicu, labelPemicu } from "../lib/pemicu.js";
import { galatNama, susunStory } from "../lib/pemicuStory.js";
import { DIHITUNG_KE_KUOTA } from "../services/kuotaSurvei.js";

// Sama dengan batas triggerKeywords di surveySchema (routes/surveys.ts).
const MAKS_KATA_PEMICU = 50;

// Bahan Story: tautan berpenanda untuk disebar lewat Status WhatsApp / Instagram Story, dan jumlah
// responden dari tiap tautan. Tidak ada tabel sendiri — satu tautan adalah satu kata pemicu berlabel
// di surveinya, jadi ia juga tampil dan bisa disunting di builder.
export async function storyRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("onRequest", app.authenticate);
  app.addHook("onRequest", app.requireWriter);

  app.get("/api/story", async () => {
    const surveys = await prisma.survey.findMany({
      where: { diarsipkanPada: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        status: true,
        saluranSurvei: true,
        triggerEnabled: true,
        triggerKeywords: true,
        labelPemicu: true,
      },
    });
    const milik = { surveyId: { in: surveys.map((s) => s.id) }, kataPemicu: { not: null } };
    const hitung = async (tambahan: object) => {
      const baris = await prisma.surveyResponse.groupBy({
        by: ["surveyId", "kataPemicu"],
        where: { ...milik, ...tambahan },
        _count: { _all: true },
      });
      const peta = new Map<string, number>();
      for (const b of baris) {
        const k = `${b.surveyId} ${kunciPemicu(b.kataPemicu ?? "")}`;
        peta.set(k, (peta.get(k) ?? 0) + b._count._all);
      }
      return peta;
    };
    const [mulai, selesai] = await Promise.all([hitung({}), hitung(DIHITUNG_KE_KUOTA)]);
    return surveys.map(({ triggerKeywords, labelPemicu: label, ...s }) => ({
      ...s,
      tautan: triggerKeywords.flatMap((kata) => {
        const l = labelPemicu(label, kata);
        const k = `${s.id} ${kunciPemicu(kata)}`;
        return l ? [{ kata, label: l, mulai: mulai.get(k) ?? 0, selesai: selesai.get(k) ?? 0 }] : [];
      }),
    }));
  });

  app.post("/api/story", async (req, reply) => {
    const parsed = z
      .object({ surveyId: z.string(), jalur: z.enum(["wa", "ig"]), nama: z.string().default("") })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Pilih survei dan tempat pasangnya." });
    const { surveyId, jalur, nama } = parsed.data;
    const galat = galatNama(nama);
    if (galat) return reply.code(400).send({ error: galat });
    const { kata, label } = susunStory(jalur, nama);

    const kunci = kunciPemicu(kata);
    const lain = await prisma.survey.findMany({
      where: { OR: [{ id: surveyId }, { status: { not: "closed" } }] },
      select: { id: true, title: true, status: true, triggerKeywords: true },
    });
    const survei = lain.find((s) => s.id === surveyId);
    if (!survei) return reply.code(404).send({ error: "Survei tidak ditemukan." });
    if (survei.status === "closed")
      return reply.code(400).send({ error: "Survei ini sudah ditutup. Aktifkan dulu sebelum membuat tautan story." });
    // Kata yang sama di dua survei berjalan: yang lebih lama merebut semua respondennya. Survei yang
    // sudah ditutup tidak dihitung — orang yang sama boleh memasang story lagi untuk survei berikutnya.
    const bentrok = lain.find((s) => s.triggerKeywords.some((k) => kunciPemicu(k) === kunci));
    if (bentrok)
      return reply.code(409).send({
        error:
          bentrok.id === surveyId
            ? `"${label}" sudah ada di daftar.`
            : `"${label}" sudah dipakai survei "${bentrok.title}" yang belum ditutup. Bedakan namanya, mis. tambahkan angka.`,
      });
    if (survei.triggerKeywords.length >= MAKS_KATA_PEMICU)
      return reply
        .code(400)
        .send({ error: `Survei ini sudah punya ${MAKS_KATA_PEMICU} kata pemicu. Hapus yang tidak dipakai dulu.` });

    // Satu UPDATE, bukan baca-ubah-tulis: dua orang yang membuat tautan bersamaan tidak saling menimpa.
    const n = await prisma.$executeRaw`
      UPDATE "Survey"
      SET "triggerKeywords" = array_append("triggerKeywords", ${kata}::text),
          "labelPemicu" = "labelPemicu" || jsonb_build_object(${kunci}::text, ${label}::text)
      WHERE "id" = ${surveyId}
        AND NOT (${kata}::text = ANY("triggerKeywords"))
        AND cardinality("triggerKeywords") < ${MAKS_KATA_PEMICU}::int`;
    if (!n) return reply.code(409).send({ error: `"${label}" baru saja dibuat orang lain. Muat ulang halaman.` });
    return reply.code(201).send({ kata, label, mulai: 0, selesai: 0 });
  });

  // Respons yang sudah masuk tidak berubah: kata dan labelnya tercatat di masing-masing respons.
  app.post("/api/story/hapus", async (req, reply) => {
    const parsed = z.object({ surveyId: z.string(), kata: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Pilih tautan yang akan dihapus." });
    const { surveyId, kata } = parsed.data;
    await prisma.$executeRaw`
      UPDATE "Survey"
      SET "triggerKeywords" = array_remove("triggerKeywords", ${kata}::text),
          "labelPemicu" = "labelPemicu" - ${kunciPemicu(kata)}::text
      WHERE "id" = ${surveyId}`;
    return { ok: true };
  });

  // QR tautan sebagai gambar, untuk digambar ke bahan story di browser.
  app.get("/api/story/qr", async (req, reply) => {
    const parsed = z.object({ teks: z.string().min(1).max(500) }).safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "Tautan kosong atau terlalu panjang." });
    return { gambar: await qrcode.toDataURL(parsed.data.teks, { errorCorrectionLevel: "M", margin: 0, width: 960 }) };
  });
}
