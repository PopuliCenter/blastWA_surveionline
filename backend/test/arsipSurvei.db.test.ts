import { describe, it, expect, beforeAll, afterAll } from "vitest";

// Arsip survei lewat API sungguhan. Dilewati kecuali KUOTA_DB_URL diisi (lihat kuotaTerkunci.db.test.ts).
const URL_UJI = process.env.KUOTA_DB_URL;

describe.skipIf(!URL_UJI)("arsip survei", () => {
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let app: import("fastify").FastifyInstance;
  const dibuat: string[] = [];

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
    await app.close();
    await prisma.$disconnect();
  });

  const buat = async (status: "active" | "closed" | "draft") => {
    const s = await prisma.survey.create({ data: { title: `arsip ${Math.random()}`, status } });
    dibuat.push(s.id);
    return s.id;
  };
  const arsip = async (ids: string[], nilai: boolean) =>
    (await app.inject({ method: "POST", url: "/api/surveys/arsip", payload: { ids, arsip: nilai } })).json();
  const terarsip = async (id: string) =>
    Boolean((await prisma.survey.findUniqueOrThrow({ where: { id } })).diarsipkanPada);

  it("banyak sekaligus; yang berjalan dilewati; status dan data tidak berubah", async () => {
    const [tutup, draf, jalan] = [await buat("closed"), await buat("draft"), await buat("active")];
    expect(await arsip([tutup, draf, jalan], true)).toEqual({ ok: true, jumlah: 2 });
    expect([await terarsip(tutup), await terarsip(draf), await terarsip(jalan)]).toEqual([true, true, false]);
    expect((await prisma.survey.findUniqueOrThrow({ where: { id: tutup } })).status).toBe("closed");
    expect(await arsip([tutup, draf], false)).toEqual({ ok: true, jumlah: 2 });
    expect(await terarsip(tutup)).toBe(false);
  });

  it("diaktifkan lagi → keluar dari arsip; disunting biasa → tetap; salinannya tidak terarsip", async () => {
    const id = await buat("closed");
    await arsip([id], true);
    const ubah = (payload: object) => app.inject({ method: "PUT", url: `/api/surveys/${id}`, payload });
    await ubah({ description: "catatan" });
    expect(await terarsip(id)).toBe(true);
    const salinan = (await app.inject({ method: "POST", url: `/api/surveys/${id}/gandakan` })).json() as { id: string };
    dibuat.push(salinan.id);
    expect(await terarsip(salinan.id)).toBe(false);
    await ubah({ status: "active" });
    expect(await terarsip(id)).toBe(false);
  });

  it("tanpa survei terpilih ditolak dengan pesan yang bisa dibaca", async () => {
    const r = await app.inject({ method: "POST", url: "/api/surveys/arsip", payload: { ids: [], arsip: true } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe("Pilih survei yang akan diarsipkan.");
  });
});
