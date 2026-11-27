import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Skrip periksa:sheets dari ujung ke ujung: basis data PostgreSQL sungguhan, Google Sheets
// ditiru di memori. Membuktikan rangkaian baca → rencana → tulis di skrip — termasuk judul
// kolom baru, pelebaran grid, dan penulisan per bagian — dan bahwa jalan kedua tidak menulis
// apa pun.
//
// Dilewati kecuali KUOTA_DB_URL diisi (lihat kuotaTerkunci.db.test.ts). Lambat (~beberapa
// detik): skrip memberi jeda 1,5 detik antar-panggilan Google.
const URL_UJI = process.env.KUOTA_DB_URL;

vi.mock("../src/lib/crypto.js", async (asli) => ({
  ...(await asli<typeof import("../src/lib/crypto.js")>()),
  decryptJson: () => "{}",
}));
vi.mock("../src/lib/googleAuth.js", async (asli) => ({
  ...(await asli<typeof import("../src/lib/googleAuth.js")>()),
  parseServiceAccount: () => ({}),
  getAccessToken: async () => "token",
}));

const TAB = "Uji Periksa Kolom";
type Lembar = { kolom: number; sel: unknown[][] };
const lembar: Lembar = { kolom: 0, sel: [] };
let tulisan = 0;
// Bila diisi: dijalankan sekali, tepat sebelum skrip memeriksa ulang urutan baris — meniru tim
// yang menyortir tab selama --apply berjalan.
let ubahSaatPeriksa: (() => void) | null = null;

// Indeks kolom dari huruf A1 ("AB" → 27).
const indeksKolom = (h: string) => [...h].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
function tulisSel(a1: string, nilai: unknown[][]) {
  const m = a1.match(/!([A-Z]+)(\d+)/)!;
  const c0 = indeksKolom(m[1]!);
  const r0 = Number(m[2]) - 1;
  nilai.forEach((baris, dr) =>
    baris.forEach((v, dc) => {
      const r = (lembar.sel[r0 + dr] ??= []);
      r[c0 + dc] = v;
    }),
  );
}

function tiruGoogle() {
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const u = decodeURIComponent(String(url));
    const metode = init?.method ?? "GET";
    const jawab = (b: unknown) => new Response(JSON.stringify(b));
    if (u.includes("gridProperties"))
      return jawab({
        sheets: [{ properties: { sheetId: 0, title: TAB, gridProperties: { columnCount: lembar.kolom } } }],
      });
    if (metode === "GET" && u.includes("values:batchGet")) {
      if (ubahSaatPeriksa) {
        ubahSaatPeriksa();
        ubahSaatPeriksa = null;
      }
      const rentang = [...u.matchAll(/ranges='[^']*'!([^&]+)/g)].map((m) => m[1]!);
      return jawab({
        valueRanges: rentang.map((r) => {
          if (r === "1:1") return { values: [lembar.sel[0] ?? []] };
          const c = indeksKolom(r.match(/^([A-Z]+)/)![1]!);
          return { values: lembar.sel.slice(1).map((b) => [b[c] ?? ""]) };
        }),
      });
    }
    if (metode === "GET" && u.includes("/values/"))
      return jawab({ values: lembar.sel.map((b) => Array.from(b, (v) => v ?? "")) });
    if (metode === "POST" && u.includes(":batchUpdate") && !u.includes("values:")) {
      const body = JSON.parse(String(init!.body));
      lembar.kolom += body.requests[0].appendDimension.length;
      return jawab({});
    }
    if (metode === "POST" && u.includes("values:batchUpdate")) {
      const body = JSON.parse(String(init!.body));
      for (const d of body.data) {
        tulisSel(d.range, d.values);
        tulisan++;
      }
      return jawab({});
    }
    if (metode === "PUT") {
      tulisSel(u.slice(u.indexOf("/values/") + 8, u.indexOf("?")), JSON.parse(String(init!.body)).values);
      tulisan++;
      return jawab({});
    }
    return jawab({});
  }) as never;
}

describe.skipIf(!URL_UJI)("skrip periksa:sheets — ujung ke ujung", () => {
  let prisma: typeof import("../src/db.js").prisma;
  let surveyId = "";
  const keluaran: string[] = [];
  let awal: Lembar = { kolom: 0, sel: [] };

  beforeAll(async () => {
    process.env.DATABASE_URL = URL_UJI;
    prisma = (await import("../src/db.js")).prisma;
    await prisma.sheetConfig.upsert({
      where: { id: "default" },
      update: { enabled: true, spreadsheetId: "uji", serviceAccountJson: "x" },
      create: { id: "default", enabled: true, spreadsheetId: "uji", serviceAccountJson: "x" },
    });
    const s = await prisma.survey.create({
      data: {
        title: TAB,
        questions: {
          create: [
            { order: 0, text: "Q1", type: "text" },
            { order: 1, text: "Q2", type: "text" },
            { order: 2, text: "Q3", type: "text" },
            { order: 3, text: "Kota", type: "text" },
          ],
        },
      },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    surveyId = s.id;
    const c = await prisma.contact.create({ data: { phone: `62877${Date.now().toString().slice(-8)}` } });
    const mulai = new Date("2026-11-20T02:00:00Z");
    const selesai = new Date("2026-11-20T02:04:18Z"); // 4,3 menit
    await prisma.surveyResponse.create({
      data: {
        surveyId: s.id,
        contactId: c.id,
        startedAt: mulai,
        completedAt: selesai,
        currentStep: 4,
        sheetSyncedAt: new Date(),
        answers: {
          create: s.questions.map((q, i) => ({ questionId: q.id, value: ["Ya", "Tidak", "Ya", "Jakarta"][i]! })),
        },
      },
    });
    // Tab dibuat saat survei masih Q1..Q3; "Kota" ditambahkan lalu worker LAMA menulis menurut
    // urutan: "Jakarta" mendarat di kolom Durasi.
    const { sheetHeader, fmtJakarta } = await import("../src/lib/sheetRows.js");
    const judul = sheetHeader(s.questions.slice(0, 3));
    lembar.kolom = judul.length;
    lembar.sel = [
      judul,
      [
        c.phone,
        "",
        "(tidak diketahui)",
        fmtJakarta(mulai),
        fmtJakarta(selesai),
        "Ya",
        "Tidak",
        "Ya",
        "Jakarta",
        "Normal",
        "4 menit 18 detik",
      ],
    ];
    awal = { kolom: lembar.kolom, sel: lembar.sel.map((b) => [...b]) };
    tiruGoogle();
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void keluaran.push(a.join(" ")));
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (!prisma) return;
    await prisma.survey.deleteMany({ where: { id: surveyId } });
  });

  async function jalankan(argumen: string[]): Promise<void> {
    process.argv = ["node", "periksa", ...argumen];
    keluaran.length = 0;
    vi.resetModules();
    await import("../src/scripts/periksa-sheets-kolom.js");
    // main() berjalan saat modul dimuat; tunggu kalimat penutupnya.
    for (let i = 0; i < 300 && !keluaran.some((l) => /Selesai:|Belum ada yang ditulis/.test(l)); i++)
      await new Promise((r) => setTimeout(r, 100));
    if (process.env.TAMPIL_KELUARAN) process.stderr.write(["----", ...keluaran, ""].join("\n"));
  }

  it("membetulkan baris yang bergeser, lalu jalan kedua tidak menulis apa pun", async () => {
    await jalankan([`--survei=${surveyId}`, "--apply"]);
    expect(keluaran.join("\n")).toMatch(/Salah tempat\s*: 1 baris/);
    const [judul, baris] = lembar.sel as unknown[][];
    expect(judul![judul!.length - 1]).toBe("Kota");
    expect(baris![8]).toBe(4.3); // Durasi kembali
    expect(baris![judul!.length - 1]).toBe("Jakarta"); // jawaban Kota di kolomnya sendiri

    tulisan = 0;
    await jalankan([`--survei=${surveyId}`, "--apply"]);
    expect(tulisan).toBe(0);
    expect(keluaran.join("\n")).toMatch(/semua sudah benar/);
  }, 120_000);

  it("tab disortir tim selama --apply: penulisan dihentikan, tidak ada yang ditimpa", async () => {
    lembar.kolom = awal.kolom;
    lembar.sel = awal.sel.map((b) => [...b]);
    // Baris tim disisipkan di atas: nomor baris dari pembacaan awal kini menunjuk baris lain.
    ubahSaatPeriksa = () => lembar.sel.splice(1, 0, ["6280000", "Baris tim", "", "2026-01-01 00:00"]);
    tulisan = 0;
    await jalankan([`--survei=${surveyId}`, "--apply"]);
    expect(keluaran.join("\n")).toMatch(/Dihentikan/);
    // Paling banyak judul kolom baru yang sempat ditulis — tidak ada nilai sel.
    expect(tulisan).toBeLessThanOrEqual(1);
    expect(lembar.sel[1]).toEqual(["6280000", "Baris tim", "", "2026-01-01 00:00"]);
    expect(lembar.sel[2]![8]).toBe("Jakarta"); // baris responden tidak disentuh
  }, 120_000);
});
