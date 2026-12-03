import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Kotak masuk dari ujung ke ujung (rute + SQL). Dilewati kecuali KUOTA_DB_URL diisi.
const URL_UJI = process.env.KUOTA_DB_URL;
const kirim = vi.hoisted(() => ({ status: "sent" }));
vi.mock("../src/providers/registry.js", () => ({
  getProvider: () => ({
    async sendText() {
      return { status: kirim.status, vendorMessageId: "", raw: {} };
    },
  }),
}));

const MENIT = 60_000;
const JAM = 60 * MENIT;

describe.skipIf(!URL_UJI)("kotak masuk", () => {
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let app: import("fastify").FastifyInstance;
  const acak = Math.random().toString(36).slice(2, 8);
  const kontak: string[] = [];
  const survei: string[] = [];
  let n = 0;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_UJI;
    prisma = (await import("../src/db.js")).prisma;
    const { contactRoutes } = await import("../src/routes/contacts.js");
    app = (await import("fastify")).default();
    app.decorate("authenticate", async () => {});
    app.decorate("requireWriter", async () => {});
    await app.register(contactRoutes);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.contact.deleteMany({ where: { id: { in: kontak } } });
    await prisma.survey.deleteMany({ where: { id: { in: survei } } });
    await app.close();
    await prisma.$disconnect();
  });

  // pesan: ["in" | "out", umur dalam ms, teks?][]
  const orang = async (nama: string, pesan: ["in" | "out", number, string?][], attributes?: object) => {
    const c = await prisma.contact.create({
      data: { phone: `6289${Date.now()}${++n}`, name: `${nama} ${acak}`, ...(attributes ? { attributes } : {}) },
    });
    kontak.push(c.id);
    await prisma.message.createMany({
      data: pesan.map(([direction, umur, text]) => ({
        contactId: c.id,
        direction,
        vendor: "meta",
        text: text ?? `${direction} ${umur}`,
        createdAt: new Date(Date.now() - umur),
      })),
    });
    return c.id;
  };
  type Item = { id: string; resolved: boolean; unread: number; lastMessage: string; sessionExpiresAt: string | null };
  type Daftar = { items: Item[]; total: number; counts: Record<string, number>; terbuka: Item | null };
  const daftar = async (query: Record<string, string> = {}) => {
    const r = await app.inject({ url: "/api/conversations", query: { page: "1", search: acak, ...query } });
    expect(r.statusCode).toBe(200);
    return r.json() as Daftar;
  };
  const id = (d: Daftar) => d.items.map((i) => i.id);

  it("tiap saringan memuat percakapan yang tepat, dan angkanya sama dengan daftarnya", async () => {
    const perlu = await orang("perlu", [
      ["out", 3 * JAM],
      ["in", 2 * JAM],
      ["in", JAM, "tanya"],
    ]);
    const lewat = await orang("lewat", [
      ["out", 50 * JAM],
      ["in", 49 * JAM],
    ]);
    const dijawab = await orang("dijawab", [
      ["in", 5 * JAM],
      ["out", 4 * JAM],
    ]);
    const keluarSaja = await orang("keluar", [["out", 6 * JAM]]);
    const beres = await orang("beres", [["in", 7 * JAM]], {
      chatResolved: true,
      chatResolvedAt: new Date(Date.now() - 6.5 * JAM).toISOString(),
    });

    expect(id(await daftar())).toEqual([perlu, dijawab, keluarSaja, beres, lewat]);
    expect(id(await daftar({ urut: "terlama" }))).toEqual([lewat, beres, keluarSaja, dijawab, perlu]);
    expect(id(await daftar({ filter: "reply" }))).toEqual([perlu]);
    expect(id(await daftar({ filter: "unread" }))).toEqual([perlu, lewat]);
    expect(id(await daftar({ filter: "active" }))).toEqual([perlu, dijawab]);
    expect(id(await daftar({ filter: "resolved" }))).toEqual([beres]);
    expect(id(await daftar({ filter: "ngawur" }))).toHaveLength(5);
    expect((await daftar({ filter: "unread" })).total).toBe(2);

    const p = (await daftar({ filter: "reply" })).items[0]!;
    expect(p).toMatchObject({ unread: 2, lastMessage: "tanya", resolved: false });
    expect(new Date(p.sessionExpiresAt!).getTime() - Date.now()).toBeGreaterThan(22.9 * JAM);

    // Angka tab dari seluruh percakapan, bukan dari hasil pencarian. Dibandingkan di dalam satu
    // jawaban: berkas tes lain bisa menambah pesan di antara dua permintaan.
    const semua = await daftar();
    expect(semua.counts.all).toBeGreaterThanOrEqual(5);
    for (const f of ["all", "reply", "unread", "active", "resolved"]) {
      const d = await daftar({ filter: f, search: "" });
      expect(d.total).toBe(d.counts[f]);
    }
    const ringkas = (await app.inject({ url: "/api/conversations/ringkas" })).json();
    expect(Object.keys(ringkas).sort()).toEqual(Object.keys(semua.counts).sort());
    expect(ringkas.reply).toBeGreaterThanOrEqual(1);
  });

  it("orang yang menulis lagi sesudah ditandai selesai membuka percakapannya kembali", async () => {
    const c = await orang("balik", [["in", 2 * JAM]]);
    await app.inject({ method: "POST", url: `/api/contacts/${c}/resolve`, payload: { resolved: true } });
    expect(id(await daftar({ filter: "resolved", search: `balik ${acak}` }))).toEqual([c]);
    expect(id(await daftar({ filter: "reply", search: `balik ${acak}` }))).toEqual([]);
    await prisma.message.create({
      data: { contactId: c, direction: "out", vendor: "meta", text: "penutup", createdAt: new Date(Date.now() + 1000) },
    });
    expect(id(await daftar({ filter: "resolved", search: `balik ${acak}` }))).toEqual([c]);
    await prisma.message.create({
      data: { contactId: c, direction: "in", vendor: "meta", text: "lagi", createdAt: new Date(Date.now() + 2000) },
    });
    expect(id(await daftar({ filter: "resolved", search: `balik ${acak}` }))).toEqual([]);
    expect(id(await daftar({ filter: "reply", search: `balik ${acak}` }))).toEqual([c]);
  });

  it("atribut impor yang janggal tidak menggagalkan kotak masuk", async () => {
    const a = await orang("janggal", [["in", JAM]], { chatResolved: "mungkin", chatResolvedAt: "kemarin" });
    const b = await orang("janggal", [["in", 2 * JAM]], { chatResolved: true, chatResolvedAt: 12 });
    const d = await daftar({ search: `janggal ${acak}` });
    expect(id(d)).toEqual([a, b]);
    expect(d.items[0]!.resolved).toBe(false);
  });

  it("percakapan yang sedang dibuka tetap dikirim walau keluar dari saringan atau halaman", async () => {
    const c = await orang("terbuka", [
      ["in", 2 * JAM],
      ["out", JAM, "sudah dijawab"],
    ]);
    const d = await daftar({ filter: "reply", search: `terbuka ${acak}`, buka: c });
    expect(d.items).toEqual([]);
    expect(d.terbuka).toMatchObject({ id: c, lastMessage: "sudah dijawab", unread: 0 });
    expect((await daftar({ search: `terbuka ${acak}`, buka: c })).terbuka).toBeNull();
    expect((await daftar({ search: `terbuka ${acak}`, buka: "tidak-ada" })).terbuka).toBeNull();
  });

  it("pencarian menjangkau isi pesan lama, dan halaman di luar batas tetap membawa angkanya", async () => {
    const c = await orang("cari", [
      ["in", 9 * JAM, `kata-${acak}-langka`],
      ["out", JAM, "lain"],
    ]);
    const d = await daftar({ search: `KATA-${acak}` });
    expect(id(d)).toEqual([c]);
    expect(d.items[0]!.lastMessage).toBe("lain");
    const jauh = await daftar({ page: "9", search: `KATA-${acak}` });
    expect(jauh).toMatchObject({ items: [], total: 1 });
    expect(jauh.counts.all).toBeGreaterThan(0);
  });

  it("tanpa `page` tetap berupa larik, untuk layar versi lama", async () => {
    expect(Array.isArray((await app.inject({ url: "/api/conversations" })).json())).toBe(true);
  });

  it("percakapan panjang memuat pesan TERBARU, urut lama ke baru", async () => {
    const c = await orang(
      "panjang",
      Array.from({ length: 230 }, (_, i): ["in" | "out", number, string] => [
        i % 2 ? "out" : "in",
        (230 - i) * MENIT,
        `p${i}`,
      ]),
    );
    const ambil = async (batas?: string) =>
      (await app.inject({ url: `/api/contacts/${c}/messages`, ...(batas ? { query: { batas } } : {}) })).json() as {
        text: string;
      }[];
    const m = await ambil();
    expect([m.length, m[0]!.text, m.at(-1)!.text]).toEqual([200, "p30", "p229"]);
    expect((await ambil("500")).length).toBe(230);
    expect((await ambil("999999")).length).toBe(200);
  });

  it("balasan operator yang ditolak vendor tercatat gagal", async () => {
    const c = await orang("gagal", [["in", JAM]]);
    const balas = (text: string) =>
      app.inject({ method: "POST", url: `/api/contacts/${c}/messages`, payload: { text } });
    kirim.status = "failed";
    expect((await balas("tes gagal")).statusCode).toBe(502);
    kirim.status = "sent";
    expect((await balas("tes sampai")).statusCode).toBe(201);
    const m = (await app.inject({ url: `/api/contacts/${c}/messages` })).json() as Record<string, unknown>[];
    expect(m.find((x) => x.text === "tes gagal")).toMatchObject({ deliveryStatus: "failed" });
    expect(m.find((x) => x.text === "tes sampai")).toMatchObject({ deliveryStatus: null, failedReason: null });
  });

  it("panel detail: keadaan survei orang ini, terbaru dulu", async () => {
    const c = await orang("survei", [["in", JAM]]);
    const buat = async (judul: string, status: "active" | "closed", r: object, umur: number) => {
      const s = await prisma.survey.create({ data: { title: `${judul} ${acak}`, status } });
      survei.push(s.id);
      await prisma.surveyResponse.create({
        data: { surveyId: s.id, contactId: c, startedAt: new Date(Date.now() - umur), ...r },
      });
    };
    const kini = new Date();
    await buat("selesai", "closed", { completedAt: kini }, 6 * JAM);
    await buat("menolak", "active", { completedAt: kini, consentDitolak: true }, 5 * JAM);
    await buat("kuota", "active", { completedAt: kini, ditolakKuotaPada: kini, alasanDitolakKuota: "global" }, 4 * JAM);
    await buat(
      "ditutup",
      "closed",
      { completedAt: kini, ditolakKuotaPada: kini, alasanDitolakKuota: "ditutup" },
      3 * JAM,
    );
    await buat("terhenti", "closed", {}, 2 * JAM);
    await buat("berlangsung", "active", {}, JAM);
    const r = (await app.inject({ url: `/api/contacts/${c}/survei` })).json() as { judul: string; status: string }[];
    expect(r.map((x) => x.status)).toEqual(["berlangsung", "terhenti", "ditutup", "kuota", "menolak"]);
    expect(r.every((x) => x.judul === `${x.status} ${acak}`)).toBe(true);
  });
});
