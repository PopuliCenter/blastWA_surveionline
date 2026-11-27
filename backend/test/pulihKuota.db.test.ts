import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Pemulihan respons yang ditolak kuota — semua sekaligus dan per provinsi — terhadap
// PostgreSQL SUNGGUHAN. Antrean Google Sheets ditiru: yang diuji adalah respons mana yang
// dipulihkan dan diantrekan, bukan penulisan ke Google.
//
// Dilewati kecuali KUOTA_DB_URL diisi (lihat kuotaTerkunci.db.test.ts).
const URL_UJI = process.env.KUOTA_DB_URL;

const keSheets: string[] = [];
vi.mock("../src/queue/sheetQueue.js", () => ({
  enqueueSheetSync: async (id: string) => {
    keSheets.push(id);
  },
  enqueueSheetLokasi: async () => {},
}));

type Db = typeof import("../src/db.js");
type Pulih = typeof import("../src/services/pulihKuota.js");

describe.skipIf(!URL_UJI)("pulihkan respons ditolak kuota — per provinsi", () => {
  let prisma: Db["prisma"];
  let pulih: Pulih;
  const surveiDibuat: string[] = [];
  const kontakDibuat: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_UJI;
    prisma = (await import("../src/db.js")).prisma;
    pulih = await import("../src/services/pulihKuota.js");
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.survey.deleteMany({ where: { id: { in: surveiDibuat } } });
    await prisma.contact.deleteMany({ where: { id: { in: kontakDibuat } } });
    await prisma.$disconnect();
  });

  let urut = 0;
  async function kontak() {
    const c = await prisma.contact.create({
      data: { phone: `62877${Date.now().toString().slice(-7)}${String(++urut).padStart(3, "0")}` },
    });
    kontakDibuat.push(c.id);
    return c.id;
  }

  // Survei dua pertanyaan; Jawa Barat (32) dan Jawa Tengah (33) masing-masing berkuota 1 dan
  // sudah terisi satu. Yang ditolak: dua Jawa Barat dan satu Jawa Tengah berjawaban lengkap,
  // satu Jawa Barat yang dihentikan di tengah, dan satu tanpa provinsi.
  async function siapkan(opsi: { targetGlobal?: number | null } = {}) {
    const s = await prisma.survey.create({
      data: {
        title: `uji-pulih-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        status: "active",
        targetResponden: opsi.targetGlobal ?? null,
        questions: {
          create: [
            { order: 0, text: "Provinsi?", type: "wilayah", required: true },
            { order: 1, text: "Pendapat?", type: "text", required: true },
          ],
        },
        kuotaProvinsi: {
          create: [
            { kodeProvinsi: "32", target: 1 },
            { kodeProvinsi: "33", target: 1 },
          ],
        },
      },
    });
    surveiDibuat.push(s.id);
    let menit = 0;
    const respons = async (kodeProvinsi: string | null, data: { ditolak: boolean; currentStep?: number }) =>
      (
        await prisma.surveyResponse.create({
          data: {
            surveyId: s.id,
            contactId: await kontak(),
            kodeProvinsi,
            currentStep: data.currentStep ?? 2,
            completedAt: new Date(),
            ...(data.ditolak
              ? {
                  // Waktu ditolak berurutan: pemulihan berjalan dari yang paling lama menunggu.
                  ditolakKuotaPada: new Date(Date.UTC(2026, 10, 1, 8, ++menit)),
                  alasanDitolakKuota: kodeProvinsi ? "provinsi" : "global",
                }
              : {}),
          },
        })
      ).id;
    await respons("32", { ditolak: false });
    await respons("33", { ditolak: false });
    const jabar1 = await respons("32", { ditolak: true });
    const jabar2 = await respons("32", { ditolak: true });
    const jateng = await respons("33", { ditolak: true });
    const jabarSetengah = await respons("32", { ditolak: true, currentStep: 0 });
    const tanpa = await respons(null, { ditolak: true });
    return { surveyId: s.id, jabar1, jabar2, jateng, jabarSetengah, tanpa };
  }

  const naikkan = (surveyId: string, kode: string, target: number) =>
    prisma.kuotaProvinsi.update({
      where: { surveyId_kodeProvinsi: { surveyId, kodeProvinsi: kode } },
      data: { target },
    });

  const masihDitolak = async (id: string) =>
    (await prisma.surveyResponse.findUnique({ where: { id }, select: { ditolakKuotaPada: true } }))
      ?.ditolakKuotaPada !== null;

  it("ringkasan: perkiraan muat per provinsi mengikuti kuota yang tersimpan", async () => {
    const r = await siapkan();
    await naikkan(r.surveyId, "32", 2); // satu jatah lagi untuk Jawa Barat
    const s = await pulih.ringkasDitolak(r.surveyId);
    expect(s).not.toBeNull();
    expect(s!.ditolak).toBe(5);
    expect(s!.bisaDipulihkan).toBe(4); // yang dihentikan di tengah tidak ikut
    expect(s!.dihentikan).toBe(1);
    const jabar = s!.perProvinsi.find((p) => p.kodeProvinsi === "32")!;
    expect(jabar).toMatchObject({ ditolak: 3, bisaDipulihkan: 2, muat: 1, target: 2, terisi: 1 });
    expect(s!.perProvinsi.find((p) => p.kodeProvinsi === "33")).toMatchObject({ bisaDipulihkan: 1, muat: 0 });
    // Tanpa provinsi hanya tunduk pada batas global (di sini tanpa batas), dan tercantum paling bawah.
    expect(s!.perProvinsi.at(-1)).toMatchObject({ kodeProvinsi: null, muat: 1 });
    expect(s!.muat).toBe(2);
  });

  it("filter provinsi: hanya Jawa Barat yang dicoba, provinsi lain yang punya sisa jatah tidak tersentuh", async () => {
    const r = await siapkan();
    await naikkan(r.surveyId, "32", 2);
    await naikkan(r.surveyId, "33", 5); // Jawa Tengah juga longgar, tetapi tidak diminta
    keSheets.length = 0;

    const h = await pulih.pulihkanDitolakSurvei(r.surveyId, ["32"]);

    expect(h).toMatchObject({ dicoba: 2, dipulihkan: 1, masihPenuh: 1 });
    // Yang paling lama ditolak yang dipulihkan, dan hanya dia yang dikirim ke Sheets.
    expect(await masihDitolak(r.jabar1)).toBe(false);
    expect(await masihDitolak(r.jabar2)).toBe(true);
    expect(keSheets).toEqual([r.jabar1]);
    expect(await masihDitolak(r.jateng)).toBe(true);
    expect(await masihDitolak(r.tanpa)).toBe(true);
    expect(await masihDitolak(r.jabarSetengah)).toBe(true);
  });

  it("tanpa filter: semua yang muat dipulihkan, batas global tetap dihormati", async () => {
    // Terisi 2; target global 4 → hanya dua jatah tersisa untuk tiga calon yang muat provinsinya.
    const r = await siapkan({ targetGlobal: 4 });
    await naikkan(r.surveyId, "32", 5);
    await naikkan(r.surveyId, "33", 5);
    const s = await pulih.ringkasDitolak(r.surveyId);
    expect(s!.muat).toBe(2);
    keSheets.length = 0;

    const h = await pulih.pulihkanDitolakSurvei(r.surveyId);

    expect(h.dipulihkan).toBe(2);
    expect(h.masihPenuh).toBe(2);
    expect(keSheets).toEqual([r.jabar1, r.jabar2]);
    // Perkiraan di layar sama dengan hasil sungguhan.
    expect(h.dipulihkan).toBe(s!.muat);
  });

  it("aman diulang: pemulihan kedua tidak menyentuh yang sudah dipulihkan", async () => {
    const r = await siapkan();
    await naikkan(r.surveyId, "32", 2);
    await pulih.pulihkanDitolakSurvei(r.surveyId, ["32"]);
    keSheets.length = 0;

    const h = await pulih.pulihkanDitolakSurvei(r.surveyId, ["32"]);

    expect(h).toMatchObject({ dicoba: 1, dipulihkan: 0, masihPenuh: 1 });
    expect(keSheets).toEqual([]);
  });

  it("muat per provinsi dihitung sendiri-sendiri — target global tidak dihabiskan provinsi lain di perkiraan", async () => {
    // Terisi 2, target global 4: dua jatah global. Jawa Barat ditolak lebih dulu, jadi di
    // simulasi GABUNGAN ia menghabiskan keduanya dan Jawa Tengah tampak 0 — padahal tombol
    // Jawa Tengah hanya memulihkan Jawa Tengah, dan itu muat.
    const r = await siapkan({ targetGlobal: 4 });
    await naikkan(r.surveyId, "32", 5);
    await naikkan(r.surveyId, "33", 5);
    const s = await pulih.ringkasDitolak(r.surveyId);
    expect(s!.muat).toBe(2);
    expect(s!.perProvinsi.find((p) => p.kodeProvinsi === "32")!.muat).toBe(2);
    expect(s!.perProvinsi.find((p) => p.kodeProvinsi === "33")!.muat).toBe(1);

    const h = await pulih.pulihkanDitolakSurvei(r.surveyId, ["33"]);
    expect(h.dipulihkan).toBe(1);
    expect(await masihDitolak(r.jateng)).toBe(false);
    expect(await masihDitolak(r.jabar1)).toBe(true);
  });

  it("orang yang sudah mengisi ulang dan diterima tidak dihitung 'bisa dipulihkan'", async () => {
    const r = await siapkan();
    await naikkan(r.surveyId, "32", 5);
    const lama = await prisma.surveyResponse.findUniqueOrThrow({ where: { id: r.jabar2 } });
    await prisma.surveyResponse.create({
      data: {
        surveyId: r.surveyId,
        contactId: lama.contactId,
        kodeProvinsi: "32",
        currentStep: 2,
        completedAt: new Date(),
      },
    });

    const s = await pulih.ringkasDitolak(r.surveyId);
    expect(s!.sudahDiterima).toBe(1);
    expect(s!.perProvinsi.find((p) => p.kodeProvinsi === "32")).toMatchObject({ bisaDipulihkan: 1, muat: 1 });

    const h = await pulih.pulihkanDitolakSurvei(r.surveyId, ["32"]);
    expect(h).toMatchObject({ dipulihkan: 1, sudahDiterima: 1 });
    expect(await masihDitolak(r.jabar2)).toBe(true);
  });

  it("penolak consent yang masuk setelah survei ditutup dipulihkan tanpa menunggu jatah", async () => {
    const r = await siapkan({ targetGlobal: 2 }); // terisi 2 — target global penuh
    await prisma.surveyResponse.update({
      where: { id: r.jateng },
      data: { consentDitolak: true, alasanDitolakKuota: "ditutup" },
    });
    const s = await pulih.ringkasDitolak(r.surveyId);
    expect(s!.muat).toBe(1); // hanya si penolak consent

    const h = await pulih.pulihkanDitolakSurvei(r.surveyId);
    expect(h.dipulihkan).toBe(1);
    expect(await masihDitolak(r.jateng)).toBe(false);
    expect(await masihDitolak(r.jabar1)).toBe(true);
  });

  it('"tanpa" memulihkan respons yang provinsinya tidak diketahui saja', async () => {
    const r = await siapkan();
    await naikkan(r.surveyId, "32", 5);
    const h = await pulih.pulihkanDitolakSurvei(r.surveyId, [pulih.TANPA_PROVINSI]);
    expect(h.dipulihkan).toBe(1);
    expect(await masihDitolak(r.tanpa)).toBe(false);
    expect(await masihDitolak(r.jabar1)).toBe(true);
  });
});
