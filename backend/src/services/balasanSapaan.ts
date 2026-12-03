import { z } from "zod";
import { prisma } from "../db.js";
import { isOptInMessage, isOptOutMessage, normalizeMessage } from "../lib/optOut.js";
import { isSetuju } from "../lib/kosakata.js";
import { cocokkanPemicu } from "../lib/pemicu.js";
import { kenaliSapaan } from "../lib/sapaan.js";

// Pengaturan "Balasan sapaan" (halaman Auto Reply) — tersimpan di BotConfig "default" sebagai
// JSON. Kolom kosong atau isian lama yang tidak lagi sah dibaca sebagai bawaan, tidak pernah galat:
// pesan masuk tidak boleh gagal diproses karena pengaturan ini.
const ID = "default";

const templat = z.string().max(1000).default("");
export const skemaSapaan = z.object({
  aktif: z.boolean().default(true),
  // Sapaan khas responden di luar kamus bawaan (lib/sapaan.ts). Yang seluruhnya tanda baca/emoji
  // dibuang: setelah dinormalisasi isinya kosong dan tidak akan pernah cocok. Yang berhuruf tetapi
  // bukan huruf Latin ditolak dengan penjelasan, bukan dibuang diam-diam.
  tambahan: z
    .array(z.string().trim().max(40, "Sapaan tambahan paling panjang 40 karakter."))
    .max(100, "Sapaan tambahan paling banyak 100.")
    .superRefine((a, ctx) => {
      const asing = a.find((t) => /\p{L}/u.test(t) && !normalizeMessage(t));
      if (asing)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Sapaan tambahan "${asing}" harus memakai huruf Latin.` });
    })
    .default([])
    .transform((a) => [...new Set(a.map(normalizeMessage).filter(Boolean))]),
  sebelumSurvei: templat,
  adaSurvei: templat,
  formulirMenunggu: templat,
  sudahMengisi: templat,
  tanpaSurvei: templat,
});
export type PengaturanSapaan = z.output<typeof skemaSapaan>;

export async function bacaPengaturanSapaan(): Promise<PengaturanSapaan> {
  const cfg = await prisma.botConfig.findUnique({ where: { id: ID }, select: { balasanSapaan: true } });
  const hasil = skemaSapaan.safeParse(cfg?.balasanSapaan ?? {});
  return hasil.success ? hasil.data : skemaSapaan.parse({});
}

// Hanya kolom yang dikirim yang berubah: sakelar dan jendela teks disimpan terpisah, dan layar yang
// sudah lama terbuka tidak boleh mengembalikan templat yang baru disunting operator lain. Dikunci
// supaya dua penyimpanan bersamaan tidak saling menimpa. Galat validasi = pesan untuk layar.
export async function simpanPengaturanSapaan(
  ubahan: Record<string, unknown>,
): Promise<{ data: PengaturanSapaan } | { galat: string }> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('balasan-sapaan', 0))`;
    const cfg = await tx.botConfig.findUnique({ where: { id: ID }, select: { balasanSapaan: true } });
    const lama = skemaSapaan.safeParse(cfg?.balasanSapaan ?? {});
    const hasil = skemaSapaan.safeParse({ ...(lama.success ? lama.data : {}), ...ubahan });
    if (!hasil.success) return { galat: hasil.error.issues[0]?.message ?? "Pengaturan sapaan tidak sah." };
    await tx.botConfig.upsert({
      where: { id: ID },
      create: { id: ID, balasanSapaan: hasil.data },
      update: { balasanSapaan: hasil.data },
    });
    return { data: hasil.data };
  });
}

// Pesan pembuka pendek yang sering dikirim responden tetapi belum dikenali sebagai apa pun — bahan
// untuk menambah kosakata. Yang dihitung hanya pesan PEMBUKA (pertama, atau setelah jeda 12 jam),
// supaya jawaban survei chat ("Laki-laki", "Jawa Barat") tidak membanjiri daftarnya, dan hanya yang
// dikirim sedikitnya 3 orang berbeda: pesan khas satu orang bisa memuat data pribadinya.
const HARI_SARAN = 60;
export async function saranSapaan(): Promise<{ teks: string; orang: number }[]> {
  const sejak = new Date(Date.now() - HARI_SARAN * 24 * 60 * 60 * 1000);
  const baris = await prisma.$queryRaw<{ teks: string; contactId: string }[]>`
    SELECT DISTINCT lower(trim("text")) AS teks, "contactId"
    FROM (
      SELECT "text", "contactId", "createdAt",
             lag("createdAt") OVER (PARTITION BY "contactId" ORDER BY "createdAt") AS sebelumnya
      FROM "Message"
      WHERE direction = 'in' AND "createdAt" >= ${sejak} AND "contactId" IS NOT NULL
    ) m
    WHERE (sebelumnya IS NULL OR "createdAt" - sebelumnya > interval '12 hours')
      AND "text" IS NOT NULL AND length("text") <= 40 AND "text" NOT LIKE '[%'`;
  const orang = new Map<string, Set<string>>();
  for (const b of baris) {
    const t = normalizeMessage(b.teks);
    if (!t || /\d/.test(t) || t.split(" ").length > 4) continue;
    if (!orang.has(t)) orang.set(t, new Set());
    orang.get(t)!.add(b.contactId);
  }
  const { tambahan } = await bacaPengaturanSapaan();
  const surveys = await prisma.survey.findMany({ select: { triggerKeywords: true } });
  return [...orang]
    .map(([teks, o]) => ({ teks, orang: o.size }))
    .filter(
      ({ teks, orang: n }) =>
        n >= 3 &&
        !kenaliSapaan(teks, tambahan) &&
        !isOptOutMessage(teks) &&
        !isOptInMessage(teks) &&
        !isSetuju(teks) &&
        !cocokkanPemicu(teks, surveys),
    )
    .sort((a, b) => b.orang - a.orang || a.teks.localeCompare(b.teks))
    .slice(0, 20);
}
