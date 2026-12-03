import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";

// Balasan sapaan di mesin survei (lib/sapaan.ts, services/balasanSapaan.ts). Penyedia pesan dan
// Agen AI ditiru; basis datanya Postgres sungguhan. Dilewati kecuali KUOTA_DB_URL diisi.
const URL_UJI = process.env.KUOTA_DB_URL;

const terkirim: { to: string; text: string }[] = [];
const panggilanAi: string[] = [];
let jedaFlow = 0; // meniru vendor yang lambat mengirim formulir
let n = 0;
const idUnik = () => `sapa-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`;

vi.mock("../src/providers/registry.js", () => ({
  getProvider: () => ({
    async sendText({ to, text }: { to: string; text: string }) {
      terkirim.push({ to, text });
      return { status: "sent", vendorMessageId: idUnik(), raw: {} };
    },
    async sendFlow({ to }: { to: string }) {
      await new Promise((r) => setTimeout(r, jedaFlow));
      terkirim.push({ to, text: "[flow]" });
      return { status: "sent", vendorMessageId: idUnik(), raw: {} };
    },
  }),
}));
vi.mock("../src/queue/sheetQueue.js", () => ({ enqueueSheetSync: async () => {}, enqueueSheetLokasi: async () => {} }));
vi.mock("../src/services/autoResponder.js", () => ({
  findAutoResponse: async (_c: string, text: string, opsi: { tanpaAi?: boolean } = {}) => {
    if (text === "punten") return { text: "Balasan aturan", source: "autoreply" };
    if (opsi.tanpaAi) return null;
    panggilanAi.push(text);
    return { text: "Jawaban AI", source: "ai" };
  },
}));

const ISLAM = "Wa'alaikumsalam warahmatullahi wabarakatuh";

describe.skipIf(!URL_UJI)("balasan sapaan", () => {
  let engine: typeof import("../src/services/surveyEngine.js");
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let S: typeof import("../src/services/balasanSapaan.js");
  const surveiDibuat: string[] = [];
  const nomor: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_UJI;
    prisma = (await import("../src/db.js")).prisma;
    engine = await import("../src/services/surveyEngine.js");
    S = await import("../src/services/balasanSapaan.js");
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.survey.deleteMany({ where: { id: { in: surveiDibuat } } });
    await prisma.contact.deleteMany({ where: { phone: { in: nomor } } });
    await prisma.optOutNumber.deleteMany({ where: { phone: { in: nomor } } });
    await prisma.$disconnect();
  });
  beforeEach(() => {
    terkirim.length = 0;
    panggilanAi.length = 0;
  });
  afterEach(async () => {
    await prisma.botConfig.updateMany({ data: { balasanSapaan: {} } });
    await prisma.survey.updateMany({ where: { id: { in: surveiDibuat } }, data: { status: "closed" } });
  });

  const nomorBaru = () => {
    const x = `62878${String(Date.now()).slice(-7)}${Math.floor(Math.random() * 900 + 100)}`;
    nomor.push(x);
    return x;
  };
  const kirim = (from: string, text: string) =>
    engine.handleInboundEvents([
      {
        vendor: "meta",
        kind: "message",
        from,
        text,
        messageId: idUnik(),
        timestamp: new Date().toISOString(),
        raw: {},
      },
    ]);
  const ke = (hp: string) => terkirim.filter((t) => t.to === hp).map((t) => t.text);
  async function survei(data: Record<string, unknown> = {}) {
    const s = await prisma.survey.create({
      data: {
        title: `sapa ${idUnik()}`,
        status: "active",
        mode: "flow",
        flowId: "1",
        triggerEnabled: true,
        triggerKeywords: ["isi survey"],
        questions: { create: [{ order: 0, text: "Nama?", type: "text", required: true }] },
        ...data,
      },
    });
    surveiDibuat.push(s.id);
    return s;
  }
  const kontak = (hp: string) => prisma.contact.findUniqueOrThrow({ where: { phone: hp } });
  const mundurkan = async (hp: string, jam: number) =>
    prisma.message.updateMany({
      where: { contactId: (await kontak(hp)).id },
      data: { createdAt: new Date(Date.now() - jam * 60 * 60 * 1000) },
    });

  it("ada survei: salam + ajakan, lalu 'ya' mengirim formulir; AI tidak dipanggil", async () => {
    const s = await survei();
    const hp = nomorBaru();
    await kirim(hp, "Assalamualaikum selamat siang");
    expect(ke(hp)).toHaveLength(1);
    expect(ke(hp)[0]).toContain(`${ISLAM}, selamat siang.`);
    expect(ke(hp)[0]).toContain(`*${s.title}*. Balas *YA* atau *isi survey*`);
    await kirim(hp, "ya");
    expect(ke(hp)[1]).toBe("[flow]");
    expect(panggilanAi).toEqual([]);
  });

  it("sapaan yang juga kata pemicu: salam dulu, formulir langsung menyusul; diulang = formulir saja", async () => {
    await survei({ triggerKeywords: ["assalamualaikum", "halo"] });
    const hp = nomorBaru();
    await kirim(hp, "Assalamualaikum selamat siang");
    expect(ke(hp)).toEqual([expect.stringMatching(/^Wa'alaikumsalam.*Berikut survei kami:$/s), "[flow]"]);
    await kirim(hp, "halo");
    expect(ke(hp).slice(2)).toEqual(["[flow]"]);
  });

  it("salam Islam disertai kata pemicu dijawab salamnya; 'halo, isi survey' langsung formulir", async () => {
    await survei();
    const [a, b] = [nomorBaru(), nomorBaru()];
    await kirim(a, "Assalamualaikum, mau isi survey");
    expect(ke(a)).toEqual([expect.stringContaining(ISLAM), "[flow]"]);
    await kirim(b, "Halo, mau isi survey");
    expect(ke(b)).toEqual(["[flow]"]);
  });

  it("sudah mengisi (juga survei boleh-ulang): terima kasih, tidak diajak lagi", async () => {
    const s = await survei({ oncePerContact: false });
    const hp = nomorBaru();
    const k = await prisma.contact.create({ data: { phone: hp } });
    await prisma.surveyResponse.create({
      data: { surveyId: s.id, contactId: k.id, completedAt: new Date(), currentStep: 1 },
    });
    await kirim(hp, "selamat pagi");
    expect(ke(hp)).toEqual([expect.stringMatching(/^Selamat pagi\. .*sudah kami terima/s)]);
    expect(ke(hp)[0]).not.toContain("YA");
  });

  it("sapaan kata pemicu survei 'sekali saja' yang sudah diisi: disapa balik, bukan formulir", async () => {
    const s = await survei({ oncePerContact: true, triggerKeywords: ["halo"] });
    const hp = nomorBaru();
    const k = await prisma.contact.create({ data: { phone: hp } });
    await prisma.surveyResponse.create({
      data: { surveyId: s.id, contactId: k.id, completedAt: new Date(), currentStep: 1 },
    });
    await kirim(hp, "halo");
    expect(ke(hp)).toEqual([expect.stringMatching(/^Halo\. .*sudah kami terima/s)]);
  });

  it("tidak ada survei: kabar belum ada survei — juga bila sapaannya kata pemicu survei lama", async () => {
    expect(await prisma.survey.count({ where: { status: "active" } })).toBe(0);
    await survei({ status: "closed", triggerKeywords: ["halo"], pesanSurveiBerakhir: "Sudah berakhir." });
    const hp = nomorBaru();
    await kirim(hp, "halo");
    expect(ke(hp)).toEqual([expect.stringContaining("belum ada survei yang bisa diikuti")]);
  });

  it("formulir survei lama yang belum dikirim: tetap dikabari berakhir, dan sapaan berikutnya tidak mengulang", async () => {
    const s = await survei({ triggerKeywords: ["halo"], pesanSurveiBerakhir: "Sudah berakhir." });
    const hp = nomorBaru();
    await kirim(hp, "halo");
    await prisma.survey.update({ where: { id: s.id }, data: { status: "closed" } });
    terkirim.length = 0;
    await kirim(hp, "halo");
    expect(ke(hp)).toEqual(["Sudah berakhir."]);
    await kirim(hp, "selamat sore");
    expect(ke(hp)).toHaveLength(1);
  });

  it("sekali per 12 jam — juga untuk dua sapaan beruntun — lalu dibalas lagi", async () => {
    await survei();
    const hp = nomorBaru();
    await Promise.all([kirim(hp, "Assalamualaikum"), kirim(hp, "selamat siang")]);
    await kirim(hp, "halo?");
    expect(ke(hp)).toHaveLength(1);
    expect(panggilanAi).toEqual([]);
    await mundurkan(hp, 13);
    await kirim(hp, "selamat malam");
    expect(ke(hp)).toHaveLength(2);
  });

  it("menjawab operator, orang yang berhenti, aturan Auto Reply, dan fitur mati: jalur biasa", async () => {
    await survei();
    const a = nomorBaru();
    const k = await prisma.contact.create({ data: { phone: a } });
    await prisma.message.create({
      data: {
        contactId: k.id,
        direction: "out",
        vendor: "meta",
        text: "Selamat pagi, Pak. Hadiahnya sudah kami kirim.",
      },
    });
    await kirim(a, "pagi kak");
    expect(ke(a)).toEqual(["Jawaban AI"]);

    const b = nomorBaru();
    await prisma.contact.create({ data: { phone: b, subscribed: false, optOutAt: new Date() } });
    await kirim(b, "halo");
    expect(ke(b)).toEqual(["Jawaban AI"]);

    const c = nomorBaru();
    await kirim(c, "punten");
    expect(ke(c)).toEqual(["Balasan aturan"]);

    await S.simpanPengaturanSapaan({ aktif: false });
    const d = nomorBaru();
    await kirim(d, "halo");
    expect(ke(d)).toEqual(["Jawaban AI"]);
  });

  it.each(["Ya, selamat siang", "Assalamualaikum, saya mau ikut", "pagi kak, mau isi surveinya"])(
    "persetujuan bersama salam setelah diajak: '%s' → formulir",
    async (balas) => {
      await survei();
      const hp = nomorBaru();
      await kirim(hp, "halo");
      await kirim(hp, balas);
      expect(ke(hp).at(-1)).toBe("[flow]");
      expect(panggilanAi).toEqual([]);
    },
  );

  it("salam biasa setelah diajak bukan persetujuan", async () => {
    const s = await survei();
    const hp = nomorBaru();
    await kirim(hp, "halo");
    for (const t of ["selamat siang ya kak", "halo, boleh?", "halo, tidak mau"]) await kirim(hp, t);
    expect(await prisma.surveyResponse.count({ where: { surveyId: s.id } })).toBe(0);
  });

  it("menyapa saat formulirnya masih ditunggu: diingatkan formulir itu, bukan 'belum ada survei' atau survei lain", async () => {
    const lama = await survei({ triggerKeywords: ["isi lama"] });
    await survei({ triggerKeywords: ["isi baru"] });
    const hp = nomorBaru();
    await kirim(hp, "isi lama");
    await prisma.survey.update({ where: { id: lama.id }, data: { triggerEnabled: false } });
    await prisma.surveyResponse.updateMany({
      where: { surveyId: lama.id },
      data: { startedAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
    await kirim(hp, "selamat siang");
    expect(ke(hp)[1]).toContain(`Formulir *${lama.title}* yang kami kirim sebelumnya`);
    await kirim(hp, "ya");
    expect(ke(hp)[2]).toBe("[flow]");
    const respons = await prisma.surveyResponse.findMany({ where: { contact: { phone: hp } } });
    expect(respons).toMatchObject([{ surveyId: lama.id, kataPemicu: "isi lama" }]);
  });

  it("dikabari survei berakhir tanpa ajakan, lalu survei baru dibuka: sapaannya dijawab ajakan", async () => {
    const tutup = await survei({ status: "closed", triggerKeywords: ["isi tutup"], pesanSurveiBerakhir: "Berakhir." });
    const hp = nomorBaru();
    await kirim(hp, "isi tutup");
    expect(ke(hp)).toEqual(["Berakhir."]);
    expect(tutup.status).toBe("closed");
    await survei();
    await kirim(hp, "halo");
    expect(ke(hp)[1]).toContain("Balas *YA*");
  });

  it("salam dan kata pemicu yang tiba bersamaan: satu respons, dan ajakan tidak menyusul surveinya", async () => {
    for (let i = 0; i < 5; i++) {
      terkirim.length = 0;
      const s = await survei({ mode: "chat", flowId: null });
      const hp = nomorBaru();
      await prisma.contact.create({ data: { phone: hp } });
      await Promise.all([kirim(hp, "Assalamualaikum"), kirim(hp, "isi survey")]);
      const iMulai = ke(hp).findIndex((t) => t.includes("Nama?"));
      expect(iMulai).toBeGreaterThanOrEqual(0);
      expect(
        ke(hp)
          .slice(iMulai + 1)
          .join(),
      ).not.toContain("Balas *YA*");
      expect(await prisma.surveyResponse.count({ where: { surveyId: s.id, contact: { phone: hp } } })).toBe(1);
      await prisma.survey.update({ where: { id: s.id }, data: { status: "closed" } });
    }
  });

  it("salam yang tiba selagi formulirnya dikirim tidak disusul 'kami kirim sebelumnya'", async () => {
    await survei();
    const hp = nomorBaru();
    await prisma.contact.create({ data: { phone: hp } });
    jedaFlow = 300;
    try {
      const formulir = kirim(hp, "isi survey");
      await new Promise((r) => setTimeout(r, 150));
      await kirim(hp, "Assalamualaikum");
      await formulir;
    } finally {
      jedaFlow = 0;
    }
    expect(ke(hp)).toEqual(["[flow]"]);
  });

  it("pemicu dimatikan sesudah ajakan: 'ya' tidak lagi memulai surveinya", async () => {
    const s = await survei();
    const hp = nomorBaru();
    await kirim(hp, "halo");
    await prisma.survey.update({ where: { id: s.id }, data: { triggerEnabled: false } });
    await kirim(hp, "ya");
    expect(await prisma.surveyResponse.count({ where: { surveyId: s.id } })).toBe(0);
  });

  it("yang baru ditolak kuota provinsinya tidak diajak ke survei yang sama", async () => {
    const s = await survei();
    await prisma.kuotaProvinsi.create({ data: { surveyId: s.id, kodeProvinsi: "32", target: 0 } });
    const hp = nomorBaru();
    const k = await prisma.contact.create({ data: { phone: hp } });
    await prisma.surveyResponse.create({
      data: {
        surveyId: s.id,
        contactId: k.id,
        kodeProvinsi: "32",
        completedAt: new Date(),
        ditolakKuotaPada: new Date(),
        alasanDitolakKuota: "provinsi",
        currentStep: 1,
      },
    });
    await kirim(hp, "selamat siang");
    expect(ke(hp)[0]).toContain("belum ada survei yang bisa diikuti");
  });

  it("pertanyaan yang diawali sapaan tetap ke Agen AI", async () => {
    await survei();
    const hp = nomorBaru();
    await kirim(hp, "halo kak, hadiahnya kapan?");
    expect(ke(hp)).toEqual(["Jawaban AI"]);
  });

  it("templat dan sapaan tambahan dari pengaturan dipakai; pengaturan rusak dibaca bawaan", async () => {
    await survei();
    await S.simpanPengaturanSapaan({ tambahan: ["Tabik Pun!", "tabik pun", "👍"], adaSurvei: "{salam}, balas {kata}" });
    // Menyimpan sakelarnya saja tidak mengembalikan teks dan kosakata ke keadaan lama.
    await S.simpanPengaturanSapaan({ aktif: true });
    expect(await S.simpanPengaturanSapaan({ tambahan: ["привет"] })).toEqual({
      galat: expect.stringContaining("huruf Latin"),
    });
    expect((await S.bacaPengaturanSapaan()).tambahan).toEqual(["tabik pun"]);
    const hp = nomorBaru();
    await kirim(hp, "tabik pun kak");
    expect(ke(hp)).toEqual(["Halo, balas isi survey"]);
    await prisma.botConfig.update({ where: { id: "default" }, data: { balasanSapaan: { tambahan: 5 } } });
    expect(await S.bacaPengaturanSapaan()).toMatchObject({ aktif: true, tambahan: [] });
  });

  it("saran sapaan: pesan pembuka dari ≥3 orang yang belum dikenali, tanpa jawaban survei", async () => {
    const kata = `tabe ${Math.random()
      .toString(36)
      .replace(/[^a-z]/g, "")
      .slice(0, 5)}`;
    for (let i = 0; i < 3; i++) {
      const k = await prisma.contact.create({ data: { phone: nomorBaru() } });
      const pesan = [kata, "halo", "Laki-laki uji"];
      for (const [j, text] of pesan.entries())
        await prisma.message.create({
          data: {
            contactId: k.id,
            direction: "in",
            vendor: "meta",
            text: j === 0 ? `${text}!` : text,
            createdAt: new Date(Date.now() - 3600_000 + j * 1000),
          },
        });
    }
    const saran = await S.saranSapaan();
    expect(saran).toContainEqual({ teks: kata, orang: 3 });
    expect(saran.map((s) => s.teks)).not.toContain("laki laki uji");
    expect(saran.map((s) => s.teks)).not.toContain("halo");
  });
});
