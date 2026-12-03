import { describe, it, expect, beforeAll, afterAll } from "vitest";

// Aturan konsistensi lewat API survei sungguhan: menunjuk pertanyaan yang baru dibuat, penjagaan
// sebelum menghapus, label di daftar respons, dan penggandaan. Dilewati kecuali KUOTA_DB_URL diisi.
const URL_UJI = process.env.KUOTA_DB_URL;

type Survei = {
  id: string;
  questions: { id: string; text: string }[];
  aturanKonsistensi: { pertanyaan: string }[] | null;
};

describe.skipIf(!URL_UJI)("aturan konsistensi — API & Postgres", () => {
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let app: import("fastify").FastifyInstance;
  const dibuat: string[] = [];
  const nomor: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_UJI;
    prisma = (await import("../src/db.js")).prisma;
    const { surveyRoutes } = await import("../src/routes/surveys.js");
    app = (await import("fastify")).default();
    app.decorate("authenticate", async () => {});
    app.decorate("requireWriter", async () => {});
    await app.register(surveyRoutes);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.survey.deleteMany({ where: { id: { in: dibuat } } });
    await prisma.contact.deleteMany({ where: { phone: { in: nomor } } });
    await app.close();
    await prisma.$disconnect();
  });

  const judul = () => `konsistensi ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const rentang = (id: string, pertanyaan: string, min = 17) => ({
    id,
    nama: id,
    bobot: "kuat",
    jenis: "rentang",
    pertanyaan,
    min,
    maks: 100,
  });
  const kirim = async (method: "POST" | "PUT", url: string, payload: object) => {
    const r = await app.inject({ method, url, payload });
    const isi = r.json() as Survei & { error?: string };
    if (r.statusCode === 201) dibuat.push(isi.id);
    return { kode: r.statusCode, isi };
  };
  const buat = () =>
    kirim("POST", "/api/surveys", {
      title: judul(),
      status: "active",
      questions: [
        { kunci: "t1", text: "Nama?", type: "text" },
        { kunci: "t2", text: "Umur?", type: "number" },
      ],
      aturanKonsistensi: [rentang("Umur", "t2")],
    });

  it("survei baru: aturan menunjuk id tersimpan; pertanyaan tambahan bisa langsung ditunjuk", async () => {
    const { kode, isi } = await buat();
    expect(kode).toBe(201);
    const umur = isi.questions.find((q) => q.text === "Umur?")!;
    expect(isi.aturanKonsistensi).toMatchObject([{ pertanyaan: umur.id }]);

    const ubah = await kirim("PUT", `/api/surveys/${isi.id}`, {
      questions: [
        { kunci: "t9", text: "Lama tinggal?", type: "number" },
        ...isi.questions.map((q) => ({ kunci: q.id, id: q.id, text: q.text, type: "number" })),
      ],
      aturanKonsistensi: [rentang("Umur", umur.id), rentang("Tinggal", "t9", 0)],
    });
    expect(ubah.kode).toBe(200);
    const tinggal = ubah.isi.questions.find((q) => q.text === "Lama tinggal?")!;
    expect(ubah.isi.aturanKonsistensi!.map((a) => a.pertanyaan)).toEqual([umur.id, tinggal.id]);

    // PUT yang tidak menyebut aturannya (mis. ganti status) tidak mengubahnya; null menghapusnya.
    expect((await kirim("PUT", `/api/surveys/${isi.id}`, { status: "closed" })).isi.aturanKonsistensi).toHaveLength(2);
    expect(
      (await kirim("PUT", `/api/surveys/${isi.id}`, { aturanKonsistensi: null })).isi.aturanKonsistensi,
    ).toBeNull();
  });

  it("rujukan tak dikenal ditolak SEBELUM ada pertanyaan yang terhapus", async () => {
    const { isi } = await buat();
    const r = await kirim("PUT", `/api/surveys/${isi.id}`, {
      questions: [{ kunci: "t5", text: "Baru?", type: "text" }],
      aturanKonsistensi: [rentang("Umur", isi.questions[1]!.id)],
    });
    expect(r.kode).toBe(400);
    expect(r.isi.error).toContain("Umur");
    expect(await prisma.question.count({ where: { surveyId: isi.id } })).toBe(2);
  });

  it("daftar respons memberi label, dan berubah begitu aturannya diubah", async () => {
    const { isi } = await buat();
    const umur = isi.questions.find((q) => q.text === "Umur?")!;
    const respons = async (value: string, data: Record<string, unknown>) => {
      const phone = `62877${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 9000 + 1000)}`;
      nomor.push(phone);
      const k = await prisma.contact.create({ data: { phone } });
      const r = await prisma.surveyResponse.create({
        data: { surveyId: isi.id, contactId: k.id, ...data, answers: { create: { questionId: umur.id, value } } },
      });
      return r.id;
    };
    const selesai = await respons("15", { completedAt: new Date() });
    const belum = await respons("15", {});
    const menolak = await respons("15", { completedAt: new Date(), consentDitolak: true });
    const label = async () => {
      const d = (await app.inject({ url: `/api/surveys/${isi.id}/responses` })).json() as {
        id: string;
        asesmenKonsistensi: string;
        catatanKonsistensi: string;
      }[];
      return Object.fromEntries(d.map((r) => [r.id, [r.asesmenKonsistensi, r.catatanKonsistensi]]));
    };
    expect(await label()).toEqual({ [selesai]: ["Perlu dicek", "Umur"], [belum]: ["", ""], [menolak]: ["", ""] });
    await kirim("PUT", `/api/surveys/${isi.id}`, { aturanKonsistensi: [rentang("Umur", umur.id, 12)] });
    expect((await label())[selesai]).toEqual(["Konsisten", ""]);
  });

  it("menggandakan survei: aturannya menunjuk pertanyaan salinan", async () => {
    const { isi } = await buat();
    const salinan = await kirim("POST", `/api/surveys/${isi.id}/gandakan`, {});
    const umur = salinan.isi.questions.find((q) => q.text === "Umur?")!;
    expect(umur.id).not.toBe(isi.questions[1]!.id);
    expect(salinan.isi.aturanKonsistensi).toMatchObject([{ pertanyaan: umur.id }]);
  });
});
