import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Bahan Story dari ujung ke ujung: buat tautan lewat API → kirim pesan bawaannya → respons tercatat
// dengan penandanya dan terhitung di daftar. Dilewati kecuali KUOTA_DB_URL diisi.
const URL_UJI = process.env.KUOTA_DB_URL;

let nomorPesan = 0;
const idUnik = () => `uji-${Date.now()}-${++nomorPesan}-${Math.random().toString(36).slice(2, 8)}`;

vi.mock("../src/providers/registry.js", () => ({
  getProvider: () => ({
    async sendText() {
      return { status: "sent", vendorMessageId: idUnik(), raw: {} };
    },
  }),
}));
vi.mock("../src/queue/sheetQueue.js", () => ({ enqueueSheetSync: async () => {}, enqueueSheetLokasi: async () => {} }));
vi.mock("../src/services/autoResponder.js", () => ({ findAutoResponse: async () => null }));

describe.skipIf(!URL_UJI)("bahan story", () => {
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let engine: typeof import("../src/services/surveyEngine.js");
  let app: import("fastify").FastifyInstance;
  const dibuat: string[] = [];
  const nomor: string[] = [];
  const acak = Math.random().toString(36).slice(2, 7);

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_UJI;
    prisma = (await import("../src/db.js")).prisma;
    engine = await import("../src/services/surveyEngine.js");
    const { storyRoutes } = await import("../src/routes/story.js");
    app = (await import("fastify")).default();
    app.decorate("authenticate", async () => {});
    app.decorate("requireWriter", async () => {});
    await app.register(storyRoutes);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.survey.deleteMany({ where: { id: { in: dibuat } } });
    await prisma.contact.deleteMany({ where: { phone: { in: nomor } } });
    await app.close();
    await prisma.$disconnect();
  });

  const survei = async (data: object = {}) => {
    const s = await prisma.survey.create({
      data: {
        title: `uji-story-${idUnik()}`,
        status: "active",
        triggerEnabled: true,
        questions: { create: [{ order: 0, text: "Nama Anda?", type: "text", required: true }] },
        ...data,
      },
    });
    dibuat.push(s.id);
    return s;
  };
  const buat = (surveyId: string, nama: string, jalur = "wa") =>
    app.inject({ method: "POST", url: "/api/story", payload: { surveyId, jalur, nama } });
  type Tautan = { kata: string; label: string; mulai: number; selesai: number };
  const daftar = async (id: string) => {
    const semua = (await app.inject({ url: "/api/story" })).json() as { id: string; tautan: Tautan[] }[];
    return semua.find((s) => s.id === id)?.tautan;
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
  const hp = () => {
    const n = `62877${String(Date.now()).slice(-7)}${Math.floor(Math.random() * 900 + 100)}`;
    nomor.push(n);
    return n;
  };

  it("pesan bawaan tautan memulai survei dan terhitung di tautannya sendiri", async () => {
    // Survei lain yang lebih lama dengan kata umum — tidak boleh merebut respondennya.
    await survei({ triggerKeywords: [`survei`, "ikut survei"] });
    const s = await survei({ triggerKeywords: ["kata tanpa label"] });
    const [a, b] = [(await buat(s.id, `Budi ${acak}`)).json(), (await buat(s.id, `Sari ${acak}`, "ig")).json()];
    expect(a).toEqual({
      kata: `Ikut survei dari Story WA Budi ${acak}`,
      label: `Story WA Budi ${acak}`,
      mulai: 0,
      selesai: 0,
    });
    const orang = hp();
    await kirim(orang, a.kata);
    await kirim(orang, "Siti");
    await kirim(hp(), a.kata);
    const r = await prisma.surveyResponse.findMany({ where: { surveyId: s.id } });
    expect(r.map((x) => [x.jalurMasuk, x.penanda])).toEqual([
      ["kata-pemicu", a.label],
      ["kata-pemicu", a.label],
    ]);
    // Kata pemicu tanpa label bukan tautan sebar, jadi tidak ikut di daftar.
    expect(await daftar(s.id)).toEqual([{ ...a, mulai: 2, selesai: 1 }, b]);

    await app.inject({ method: "POST", url: "/api/story/hapus", payload: { surveyId: s.id, kata: a.kata } });
    expect(await daftar(s.id)).toEqual([b]);
    const kini = await prisma.survey.findUniqueOrThrow({ where: { id: s.id } });
    expect(kini.triggerKeywords).toEqual(["kata tanpa label", b.kata]);
    expect(Object.values(kini.labelPemicu as object)).toEqual([b.label]);
    expect(await prisma.surveyResponse.count({ where: { surveyId: s.id, penanda: a.label } })).toBe(2);
  });

  it("menolak nama kembar, survei tertutup, dan daftar yang penuh — dengan pesan yang bisa dibaca", async () => {
    const [s, lain] = [await survei(), await survei()];
    const nama = `Dewi ${acak}`;
    expect((await buat(s.id, nama)).statusCode).toBe(201);
    expect((await buat(s.id, nama.toUpperCase())).json().error).toMatch(/sudah ada di daftar/);
    expect((await buat(lain.id, nama)).json().error).toContain(`sudah dipakai survei "${s.title}"`);
    // Setelah surveinya ditutup, orang yang sama boleh dipakai lagi.
    await prisma.survey.update({ where: { id: s.id }, data: { status: "closed" } });
    expect((await buat(lain.id, nama)).statusCode).toBe(201);
    expect((await buat(s.id, `Baru ${acak}`)).json().error).toMatch(/sudah ditutup/);
    expect((await buat(lain.id, "Budi?")).statusCode).toBe(400);
    expect((await buat("tidak-ada", "Budi")).statusCode).toBe(404);
    const penuh = await survei({ triggerKeywords: Array.from({ length: 50 }, (_, i) => `k${i} ${acak}`) });
    expect((await buat(penuh.id, `Eko ${acak}`)).json().error).toMatch(/50 kata pemicu/);
  });

  it("dua tautan dibuat bersamaan: keduanya tersimpan; yang sama persis hanya sekali", async () => {
    const s = await survei();
    await Promise.all(["Satu", "Dua", "Tiga", "Empat"].map((n) => buat(s.id, `${n} ${acak}`)));
    expect(await daftar(s.id)).toHaveLength(4);
    await Promise.all([1, 2, 3].map(() => buat(s.id, `Kembar ${acak}`)));
    expect(await daftar(s.id)).toHaveLength(5);
  });

  it("QR tautan berupa gambar PNG; teks kosong ditolak", async () => {
    const r = await app.inject({ url: `/api/story/qr?teks=${encodeURIComponent("https://wa.me/628?text=a%20b")}` });
    expect(r.json().gambar).toMatch(/^data:image\/png;base64,/);
    expect((await app.inject({ url: "/api/story/qr?teks=" })).statusCode).toBe(400);
  });
});
