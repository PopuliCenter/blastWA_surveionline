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
  // dibuang: setelah dinormalisasi isinya kosong dan tidak akan pernah cocok.
  tambahan: z
    .array(z.string().trim().max(40))
    .max(100)
    .default([])
    .transform((a) => [...new Set(a.map(normalizeMessage).filter(Boolean))]),
  sebelumSurvei: templat,
  adaSurvei: templat,
  sudahMengisi: templat,
  tanpaSurvei: templat,
});
export type PengaturanSapaan = z.output<typeof skemaSapaan>;

export async function bacaPengaturanSapaan(): Promise<PengaturanSapaan> {
  const cfg = await prisma.botConfig.findUnique({ where: { id: ID }, select: { balasanSapaan: true } });
  const hasil = skemaSapaan.safeParse(cfg?.balasanSapaan ?? {});
  return hasil.success ? hasil.data : skemaSapaan.parse({});
}

export async function simpanPengaturanSapaan(p: PengaturanSapaan): Promise<PengaturanSapaan> {
  await prisma.botConfig.upsert({
    where: { id: ID },
    create: { id: ID, balasanSapaan: p },
    update: { balasanSapaan: p },
  });
  return bacaPengaturanSapaan();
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
