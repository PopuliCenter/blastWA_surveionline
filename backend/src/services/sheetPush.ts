import { getAccessToken, type ServiceAccount } from "../lib/googleAuth.js";
import { logError } from "../lib/errorLog.js";
import { judulYangKurang, lebarTerisi } from "../lib/sheetRows.js";

export { lebarTerisi };

// ===== Penulis Google Sheets (REST v4, tanpa dependensi baru) =====
//
// Dipakai worker antrean "sheets": satu baris per respons survei selesai.
// Semua galat dilempar apa adanya (dengan potongan body respons Google) supaya
// BullMQ me-retry dan penyebabnya terbaca di log — bukan ditelan diam-diam.

const API = "https://sheets.googleapis.com/v4/spreadsheets";

async function call<T>(sa: ServiceAccount, method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const token = await getAccessToken(sa);
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    // 1000 karakter — cukup untuk pesan galat Google yang menyebut sebab (403 belum
    // di-share, 404 ID salah, dst). Pemotongan terlalu pendek pernah menyembunyikan
    // bagian diagnostiknya (pelajaran dari galat Gemini).
    const detail = (await res.text()).slice(0, 1000);
    throw new Error(`Sheets API ${res.status} ${method} ${path}: ${detail}`);
  }
  return (await res.json()) as T;
}

// Notasi A1 membutuhkan kutip tunggal bila nama tab berspasi; kutip di dalam nama
// sudah dibuang sheetTabName, tapi tetap di-escape untuk berjaga.
const rangeOf = (tab: string, cells: string): string => encodeURIComponent(`'${tab.replace(/'/g, "''")}'!${cells}`);

type SpreadsheetMeta = { properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] };

export async function readSpreadsheetMeta(
  sa: ServiceAccount,
  spreadsheetId: string,
): Promise<{ title: string; tabs: string[] }> {
  const meta = await call<SpreadsheetMeta>(
    sa,
    "GET",
    `/${spreadsheetId}?fields=properties.title,sheets.properties.title`,
  );
  return {
    title: meta.properties?.title ?? "(tanpa judul)",
    tabs: (meta.sheets ?? []).map((s) => s.properties?.title ?? "").filter(Boolean),
  };
}

// Grid sebuah tab punya jumlah kolom tetap. Menulis ke sel yang MULAI di luar batas itu
// ditolak Google ("exceeds grid limits") — penulisan nilai tidak menambah kolom sendiri.
// Kejadian nyata: tab survei 27 pertanyaan berhenti di kolom AI, dan judul kolom berikutnya
// gagal ditulis di AJ. Tambahkan kolom di kanan bila kurang dari `minKolom`.
type MetaGrid = {
  sheets?: { properties?: { sheetId?: number; title?: string; gridProperties?: { columnCount?: number } } }[];
};
// Ukuran grid SEMUA tab dalam satu permintaan: nama, sheetId, dan jumlah kolomnya.
export async function daftarGrid(
  sa: ServiceAccount,
  spreadsheetId: string,
): Promise<{ tab: string; sheetId: number; kolom: number }[]> {
  const fields = encodeURIComponent("sheets.properties(sheetId,title,gridProperties.columnCount)");
  const meta = await call<MetaGrid>(sa, "GET", `/${spreadsheetId}?fields=${fields}`);
  return (
    (meta.sheets ?? [])
      .map((s) => s.properties)
      // sheetId 0 itu sah (tab pertama) — yang dicek "tidak ada", bukan "falsy".
      .filter((p): p is NonNullable<typeof p> => !!p?.title && p.sheetId !== undefined)
      .map((p) => ({ tab: p.title!, sheetId: p.sheetId!, kolom: p.gridProperties?.columnCount ?? 0 }))
  );
}

// Ukuran grid satu tab. null bila tabnya tidak ada.
export async function gridTab(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
): Promise<{ sheetId: number; kolom: number } | null> {
  const g = (await daftarGrid(sa, spreadsheetId)).find((x) => x.tab === tab);
  return g ? { sheetId: g.sheetId, kolom: g.kolom } : null;
}

export async function lebarkanKolom(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  minKolom: number,
  grid?: { sheetId: number; kolom: number } | null,
): Promise<void> {
  const g = grid === undefined ? await gridTab(sa, spreadsheetId, tab) : grid;
  if (!g || g.kolom >= minKolom) return;
  await call(sa, "POST", `/${spreadsheetId}:batchUpdate`, {
    requests: [{ appendDimension: { sheetId: g.sheetId, dimension: "COLUMNS", length: minKolom - g.kolom } }],
  });
}

// Tab yang sudah dipastikan ada, beserta judul kolomnya yang SEBENARNYA — worker berjalan
// serial (concurrency 1), jadi Map sederhana cukup; kalau tab dihapus orang saat proses
// berjalan, append gagal dan retry BullMQ memaksa pemeriksaan ulang (cache di-invalidate).
//
// Disimpan sebentar saja: skrip lengkapi:sheets bisa menambah judul kolom selagi worker
// berjalan, dan judul yang basi membuat kolom itu tidak terisi sampai worker dimulai ulang.
//
// `harapan`: header yang diharapkan yang SUDAH diperiksa terhadap judul ini. Header harapan
// lain (pertanyaan ditambah atau diubah teksnya, survei mulai meminta lokasi) memaksa judul
// dibaca ulang dan dilengkapi — tanpa ini kolom pertanyaan baru baru mendapat judulnya
// setelah cache habis, dan jawaban di antaranya tidak tertulis.
const ensured = new Map<string, { header: string[]; harapan: Set<string>; sampai: number }>();
const UMUR_JUDUL_MS = 10 * 60 * 1000;
const GAGAL_JUDUL_MS = 60 * 1000;

export function invalidateEnsuredTabs(): void {
  ensured.clear();
}

// Indeks kolom (0-based) → huruf A1. Bijektif, jadi benar melewati Z: 26 → AA.
// Survei 27 pertanyaan sudah melampaui kolom Z, dan pemetaan naif akan menulis judul
// ke tempat yang salah persis pada survei terbesar.
export function kolomA1(i: number): string {
  let s = "";
  for (let x = i + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

// judulYangKurang tinggal di lib/sheetRows.ts (murni); diekspor ulang untuk pemakai lama.
export { judulYangKurang };

// Mengembalikan judul kolom tab yang SEBENARNYA, supaya setiap nilai bisa ditaruh menurut
// JUDULNYA — lihat petaKolomSheet di lib/sheetRows.ts.
export async function ensureTab(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  header: string[],
): Promise<string[]> {
  const key = `${spreadsheetId}::${tab}`;
  const tandaHarapan = JSON.stringify(header);
  const tersimpan = ensured.get(key);
  if (tersimpan && tersimpan.sampai > Date.now() && tersimpan.harapan.has(tandaHarapan)) return tersimpan.header;
  const simpan = (h: string[]): string[] => {
    // Judul yang sama dengan yang tersimpan: cukup catat bahwa harapan ini sudah diperiksa.
    const sama = tersimpan && tersimpan.sampai > Date.now() && JSON.stringify(tersimpan.header) === JSON.stringify(h);
    ensured.set(key, {
      header: h,
      harapan: sama ? new Set([...tersimpan.harapan, tandaHarapan]) : new Set([tandaHarapan]),
      sampai: sama ? tersimpan.sampai : Date.now() + UMUR_JUDUL_MS,
    });
    return h;
  };

  const { tabs } = await readSpreadsheetMeta(sa, spreadsheetId);
  if (!tabs.includes(tab)) {
    await call(sa, "POST", `/${spreadsheetId}:batchUpdate`, {
      requests: [{ addSheet: { properties: { title: tab } } }],
    });
    // Header hanya ditulis saat KITA yang membuat tabnya. Tab yang sudah ada tidak
    // ditimpa — bisa jadi tim sudah mengatur lebar kolom/filter di sana.
    await call(sa, "PUT", `/${spreadsheetId}/values/${rangeOf(tab, "A1")}?valueInputOption=RAW`, {
      values: [header],
    });
    return simpan(header);
  }

  // Judul sebenarnya WAJIB terbaca. Galatnya dilempar supaya BullMQ mencoba lagi: tanpa
  // judul, satu-satunya pilihan adalah menebak menurut urutan — persis cara baris mendarat
  // di bawah judul yang salah pada tab yang pertanyaannya sudah berubah.
  const r = await call<{ values?: string[][] }>(sa, "GET", `/${spreadsheetId}/values/${rangeOf(tab, "1:1")}`);
  const ada = (r.values?.[0] ?? []).map((v) => String(v ?? ""));

  // Tab lama: kolom yang ditambahkan belakangan (pertanyaan baru, asesmen durasi, lokasi,
  // asal) belum punya judul di sana. Judulnya ditambahkan di kanan — tanpa itu nilainya
  // tidak punya tempat.
  //
  // Gagal melengkapi judul TIDAK boleh menggagalkan penulisan barisnya: datanya jauh lebih
  // penting daripada labelnya, dan baris yang hilang tidak bisa dipulihkan.
  const kurang = judulYangKurang(ada, header);
  if (!kurang) return simpan(ada);
  try {
    // Kolom di kanan judul terakhir bisa berisi data tanpa judul (diketik tim). Judul baru
    // diletakkan SESUDAH data itu, bukan di atasnya — memberi data tim judul pertanyaan
    // jauh lebih berbahaya daripada kolom tanpa judul.
    const grid = await gridTab(sa, spreadsheetId, tab);
    let mulai = kurang.mulai;
    if (grid && grid.kolom > kurang.mulai) {
      // Dibaca APA ADANYA (rumus tetap rumus): kolom rumus tim yang hasilnya tampak kosong
      // tetap terhitung berisi.
      const isi = await readRangeMentah(sa, spreadsheetId, tab, `${kolomA1(kurang.mulai)}2:${kolomA1(grid.kolom - 1)}`);
      mulai = kurang.mulai + lebarTerisi(isi);
    }
    await lebarkanKolom(sa, spreadsheetId, tab, mulai + kurang.nilai.length, grid);
    await call(sa, "PUT", `/${spreadsheetId}/values/${rangeOf(tab, `${kolomA1(mulai)}1`)}?valueInputOption=RAW`, {
      values: [kurang.nilai],
    });
    return simpan([...ada, ...Array<string>(mulai - ada.length).fill(""), ...kurang.nilai]);
  } catch (err) {
    // Judulnya tetap yang lama: nilai yang belum punya kolom dilewati baris ini. Disimpan
    // SEBENTAR saja — kini yang menunggu judulnya bisa jawaban pertanyaan baru, bukan hanya
    // kolom tambahan — supaya baris berikutnya segera mencoba lagi tanpa menghabiskan kuota.
    logError("worker", err, { scope: "ensureTab-lengkapi-judul", tab, judul: kurang.nilai });
    ensured.set(key, { header: ada, harapan: new Set([tandaHarapan]), sampai: Date.now() + GAGAL_JUDUL_MS });
    return ada;
  }
}

// Baca & tulis rentang sembarang. Dipakai skrip pelengkap kolom; alur sinkron normal
// hanya pernah menambah baris di bawah, jadi keduanya sengaja tidak dipakai di sana.
export async function readRange(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  a1: string,
): Promise<string[][]> {
  const r = await call<{ values?: string[][] }>(sa, "GET", `/${spreadsheetId}/values/${rangeOf(tab, a1)}`);
  return r.values ?? [];
}

// Beberapa rentang satu tab dalam SATU permintaan (values:batchGet) — mis. judul segar dan
// kolom kunci sekaligus, tanpa menghabiskan dua jatah baca per menit.
export async function readRanges(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  a1: string[],
): Promise<string[][][]> {
  const q = a1.map((r) => `ranges=${rangeOf(tab, r)}`).join("&");
  const r = await call<{ valueRanges?: { values?: string[][] }[] }>(
    sa,
    "GET",
    `/${spreadsheetId}/values:batchGet?${q}`,
  );
  return a1.map((_, i) => r.valueRanges?.[i]?.values ?? []);
}

// Galat Sheets karena tab yang dirujuk tidak ada (dihapus/diganti nama).
export const galatTabTidakAda = (err: unknown): boolean => /Unable to parse range/i.test(String(err));

// Baca rentang APA ADANYA: rumus tetap berupa rumus ("=COUNTA(…)"), angka tetap angka.
// readRange memberi nilai yang DITAMPILKAN, dan menulis balik nilai itu mengubah rumus
// menjadi angka mati — yang ini dipakai bila hasilnya akan ditulis kembali.
export async function readRangeMentah(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  a1: string,
): Promise<unknown[][]> {
  const r = await call<{ values?: unknown[][] }>(
    sa,
    "GET",
    `/${spreadsheetId}/values/${rangeOf(tab, a1)}?valueRenderOption=FORMULA`,
  );
  return r.values ?? [];
}

// Tulis banyak sel terpisah dalam satu permintaan (values:batchUpdate). Dipakai supaya yang
// ditulis hanya sel yang berubah — bukan kolom penuh — tanpa satu panggilan API per sel.
export async function writeCells(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  sel: { a1: string; nilai: string | number }[],
): Promise<void> {
  const PER_PERMINTAAN = 500;
  for (let i = 0; i < sel.length; i += PER_PERMINTAAN) {
    const data = sel.slice(i, i + PER_PERMINTAAN).map((s) => ({
      range: `'${tab.replace(/'/g, "''")}'!${s.a1}`,
      values: [[s.nilai]],
    }));
    await call(sa, "POST", `/${spreadsheetId}/values:batchUpdate`, { valueInputOption: "RAW", data });
  }
}

export async function writeRange(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  a1: string,
  values: (string | number)[][],
): Promise<void> {
  await call(sa, "PUT", `/${spreadsheetId}/values/${rangeOf(tab, a1)}?valueInputOption=RAW`, { values });
}

export async function appendRow(
  sa: ServiceAccount,
  spreadsheetId: string,
  tab: string,
  row: (string | number)[],
): Promise<void> {
  try {
    await call(
      sa,
      "POST",
      `/${spreadsheetId}/values/${rangeOf(tab, "A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { values: [row] },
    );
  } catch (err) {
    // Tab mungkin dihapus/diganti nama setelah masuk cache → paksa ensureTab ulang
    // pada percobaan retry berikutnya.
    ensured.delete(`${spreadsheetId}::${tab}`);
    throw err;
  }
}
