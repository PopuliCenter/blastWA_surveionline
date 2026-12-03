// ===== Bentuk baris Google Sheets (MURNI — tanpa I/O, mudah diuji) =====
//
// Satu tab per survei, satu baris per respons SELESAI. Kolomnya dibuat TETAP —
// berbeda dari ekspor Excel yang menyusun kolom pembobot dari atribut yang kebetulan
// muncul: sheet diisi mencicil baris demi baris, jadi headernya tidak boleh berubah
// bentuk di tengah jalan. Analisis lengkap (termasuk atribut pembobot) tetap lewat
// ekspor Excel; sheet ini untuk PEMANTAUAN tim.

import { asesmenDurasi, bersihkanKodeWilayah, bulatkanMenit, formatLamaPengisian } from "./asesmenDurasi.js";

// Diekspor ulang supaya pemakai lama (skrip lengkapi-sheets-durasi) tidak perlu berubah.
export { asesmenDurasi } from "./asesmenDurasi.js";

// `type` opsional: hanya dipakai untuk mengenali pertanyaan Wilayah, yang kode resminya
// dibuang di spreadsheet (lihat bersihkanKodeWilayah).
export type SheetQuestion = { id: string; text: string; type?: string };
export type SheetAnswer = { questionId: string; value: string };

// Batas Google: nama tab maksimal 100 karakter; karakter [ ] * ? / \ : dilarang;
// tanda kutip tunggal mengacaukan notasi A1 ('Tab'!A1) jadi ikut dibuang.
export const MAX_TAB_CHARS = 100;

export function sheetTabName(title: string): string {
  const clean = (title || "")
    .replace(/[[\]*?/\\:']+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TAB_CHARS)
    .trim();
  return clean || "Survei";
}

// Label sumber kontak — DISENGAJA sama persis dengan ekspor Excel
// (src/lib/exportSurvey.js) supaya tim membaca istilah yang satu di kedua tempat.
// Nilai tak dikenal diteruskan apa adanya; hanya yang kosong jadi "(tidak diketahui)".
const SOURCE_LABELS: Record<string, string> = {
  import: "Impor",
  manual: "Manual",
  inbound: "Pesan masuk",
  form: "Formulir",
  instagram: "Instagram",
};

export function sourceLabel(source: string | null | undefined): string {
  const s = (source ?? "").trim();
  if (!s) return "(tidak diketahui)";
  return SOURCE_LABELS[s] ?? s;
}

// Waktu ditulis dalam zona tim (Asia/Jakarta), bukan UTC server — sheet ini dibaca
// manusia saat memantau blast. Format sv-SE menghasilkan "YYYY-MM-DD HH:mm" yang
// terbaca sekaligus terurut benar bila kolomnya di-sort sebagai teks.
export function fmtJakarta(d: Date | null | undefined): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

const FIXED_HEADER = ["Nomor", "Nama", "Sumber Kontak", "Mulai", "Selesai"] as const;

// Kolom asesmen diletakkan di AKHIR, setelah kolom pertanyaan — bukan di samping Mulai
// dan Selesai, tempat yang sebenarnya lebih logis.
//
// Sebabnya: header spreadsheet hanya ditulis saat tabnya dibuat, dan tab yang sudah berisi
// data tidak pernah ditimpa. Menyisipkan dua kolom di tengah akan menggeser SETIAP baris
// baru dua kolom ke kanan — jawaban pertanyaan pertama mendarat di kolom berjudul
// pertanyaan ketiga, dan seterusnya. Tidak ada galat, spreadsheet tetap terisi, dan
// barisnya baru ketahuan salah setelah angkanya dianalisis.
//
// Di akhir, baris lama sekadar kosong di kolom-kolom terakhir dan tidak ada yang bergeser.
// "Lama Pengisian" menyusul paling akhir karena alasan yang sama: tab yang sudah punya dua
// kolom durasi mendapat judulnya di kanan (ensureTab → judulYangKurang), tanpa menggeser.
export const TRAILING_HEADER = ["Durasi (menit)", "Asesmen Durasi", "Lama Pengisian"] as const;

// Pemeriksaan lokasi, paling belakang — setelah asesmen waktu, dengan alasan yang sama:
// tab yang sudah berisi data mendapat kedua judulnya di kanan, tanpa menggeser apa pun.
// Hanya untuk survei yang meminta lokasi; isinya sama persis dengan ekspor Excel
// (lib/lokasi.ts kolomLokasiSheet).
export const JUDUL_LOKASI = ["Provinsi Lokasi", "Status Lokasi"] as const;

// Asal responden (lib/jalurRespons.ts), paling akhir dan untuk semua survei — alasan yang
// sama: tab yang sudah berisi data mendapat judulnya di kanan, tanpa menggeser apa pun, dan
// baris lamanya sekadar kosong di kolom-kolom ini.
// "Penanda" (label kata pemicu, lib/pemicu.ts) menyusul paling belakang di kelompok ini — tab
// lama mendapat judulnya di ujung kanan, dan nilainya ditaruh menurut judul.
export const JUDUL_ASAL = ["Saluran", "Jalur Masuk", "Metode", "ID Iklan", "Penanda"] as const;

// Username Instagram ("@username"), paling akhir dan untuk semua survei — alasan yang sama
// dengan JUDUL_ASAL: tab lama mendapat judulnya di kanan tanpa menggeser apa pun. Kolom
// Nomor kontak IG hanya berisi alamat "ig:<IGSID>" yang tak terbaca manusia; username-lah
// yang dikenali tim. Kosong untuk WhatsApp dan untuk kontak IG yang profilnya belum terbaca.
export const JUDUL_USERNAME_IG = "Username IG";

// Asesmen konsistensi jawaban (lib/asesmenKonsistensi.ts), paling akhir dan hanya untuk survei yang
// punya aturan konsistensi. Dihitung sekali saat barisnya ditulis; baris lama disegarkan skrip
// lengkapi:sheets.
export const JUDUL_KONSISTENSI = ["Asesmen Konsistensi", "Catatan Konsistensi"] as const;

export function sheetHeader(
  questions: SheetQuestion[],
  opsi: { lokasi?: boolean; konsistensi?: boolean } = {},
): string[] {
  return [
    ...FIXED_HEADER,
    ...questions.map((q) => q.text),
    ...TRAILING_HEADER,
    ...(opsi.lokasi ? JUDUL_LOKASI : []),
    ...JUDUL_ASAL,
    JUDUL_USERNAME_IG,
    ...(opsi.konsistensi ? JUDUL_KONSISTENSI : []),
  ];
}

// ===== Asesmen durasi pengisian =====
//
// Aturannya (bawaan maupun milik survei) ada di lib/asesmenDurasi.ts.

// null bila tak dapat dihitung: respons belum selesai, atau stempel waktunya terbalik.
// Tidak jatuh ke salah satu kategori — "tidak diketahui" bukan "terlalu cepat".
export function durasiMenit(startedAt: Date | null, completedAt: Date | null): number | null {
  const a = startedAt ? startedAt.getTime() : NaN;
  const b = completedAt ? completedAt.getTime() : NaN;
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return (b - a) / 60000;
}

export function sheetRow(input: {
  phone: string;
  name: string | null;
  consentSource: string | null;
  startedAt: Date;
  completedAt: Date | null;
  questions: SheetQuestion[];
  answers: SheetAnswer[];
  // Survey.aturanDurasi; kosong/rusak = aturan bawaan.
  aturanDurasi?: unknown;
  // [Provinsi Lokasi, Status Lokasi] — hanya bila header-nya memuat JUDUL_LOKASI.
  lokasi?: readonly [string, string];
  // Selaras dengan JUDUL_ASAL; lihat labelAsal di lib/jalurRespons.ts.
  asal?: { saluran: string; jalurMasuk: string; metode: string; iklanId: string; penanda?: string };
  // Contact.igUsername, disimpan tanpa "@".
  igUsername?: string | null;
  // [Asesmen, Catatan] dari penilaiKonsistensi — hanya bila header-nya memuat JUDUL_KONSISTENSI.
  konsistensi?: readonly [string, string];
}): (string | number)[] {
  const byQuestion = new Map(input.answers.map((a) => [a.questionId, a.value]));
  const menit = durasiMenit(input.startedAt, input.completedAt);
  const jawaban = (q: SheetQuestion): string => {
    const v = byQuestion.get(q.id) ?? "";
    return q.type === "wilayah" ? bersihkanKodeWilayah(v) : v;
  };
  return [
    input.phone,
    input.name ?? "",
    sourceLabel(input.consentSource),
    fmtJakarta(input.startedAt),
    fmtJakarta(input.completedAt),
    ...input.questions.map(jawaban),
    // Angka, bukan teks: Sheets perlu bisa menyortir dan merata-ratakannya.
    menit === null ? "" : bulatkanMenit(menit),
    asesmenDurasi(menit, input.aturanDurasi),
    // "1 menit 54 detik" — arti angka desimal di kolom Durasi, yang sering terbaca keliru.
    // Dari angka yang SAMA dengan kolom Durasi (sudah dibulatkan): 1,9 harus terbaca
    // 1 menit 54 detik, bukan 1 menit 53 detik dari detik aslinya — kalau tidak, kolom
    // penjelas justru tampak membantah angka yang dijelaskannya.
    formatLamaPengisian(menit === null ? null : bulatkanMenit(menit)),
    ...(input.lokasi ?? []),
    input.asal?.saluran ?? "",
    input.asal?.jalurMasuk ?? "",
    input.asal?.metode ?? "",
    input.asal?.iklanId ?? "",
    input.asal?.penanda ?? "",
    input.igUsername ? `@${input.igUsername}` : "",
    ...(input.konsistensi ?? []),
  ];
}

// ===== Letak kolom menurut JUDUL =====
//
// Tiap nilai baris ditaruh di kolom tab yang judulnya sama — bukan menurut urutan. Tab yang
// sudah berisi data tidak pernah disusun ulang, sedangkan daftar pertanyaan survei bisa
// berubah di tengah lapangan. Menurut urutan, satu pertanyaan yang ditambahkan membuat
// jawabannya mendarat di kolom "Durasi (menit)" (dan durasinya hilang); satu yang
// disisipkan di tengah menggeser SEMUA jawaban sesudahnya ke bawah judul pertanyaan lain —
// tanpa galat apa pun, baru ketahuan saat angkanya dianalisis.
//
// Aturannya:
//   • Kolom buntut (durasi, asesmen, lama pengisian, lokasi, asal, username IG) dicari di
//     kanan awal buntut TAB itu (awalBuntutTab), supaya pertanyaan yang kebetulan berjudul
//     "Saluran" atau "Durasi (menit)" tidak terkecoh.
//   • Kolom identitas dan pertanyaan dicari di kolom lain mana pun, termasuk kolom
//     pertanyaan baru yang judulnya ditambahkan di ujung kanan (judulYangKurang).
//   • Judul yang muncul lebih dari sekali dipasangkan menurut urutan kemunculannya: yang
//     pertama di survei ke yang pertama di tab, dan seterusnya — perilaku lama (menurut
//     urutan) untuk kasus yang memang tak bisa dibedakan dari judulnya.
//   • Judul dibandingkan setelah dirapikan spasinya di kedua sisi.
// Hasilnya: indeks kolom tab untuk tiap judul yang diharapkan, -1 bila tidak ada di tab.
const rapiJudul = (v: unknown): string => String(v ?? "").trim();

// Awal buntut di TAB: "Durasi (menit)" yang langsung diikuti "Asesmen Durasi" — pasangan yang
// selalu ditulis worker berdampingan. BUKAN "Durasi (menit)" terakhir: judul pertanyaan baru
// ditambahkan di ujung kanan (judulYangKurang), dan pertanyaan atau kolom tim berjudul
// "Durasi (menit)" di sana akan memindahkan awal buntut ke kolom yang salah. Tanpa pasangan
// itu — tab sangat lama, atau judul Durasi diganti/dihapus tim — judul buntut PALING KIRI,
// dikurangi jaraknya dari Durasi ("Asesmen Durasi" di p → p−1), sehingga Durasi yang
// ditambahkan kembali di ujung kanan tidak memindahkan buntut. Tanpa judul buntut sama
// sekali, buntutnya dianggap mulai di tempat yang sama dengan harapan, seperti sebelumnya.
export function awalBuntutDiTab(aktual: readonly string[], cadangan: number): number {
  const a = aktual.map(rapiJudul);
  const pasangan = a.findIndex((t, i) => t === TRAILING_HEADER[0] && a[i + 1] === TRAILING_HEADER[1]);
  if (pasangan >= 0) return pasangan;
  const calon = TRAILING_HEADER.map((j, jarak) => {
    const i = a.indexOf(j);
    return i < 0 ? -1 : Math.max(0, i - jarak);
  }).filter((i) => i >= 0);
  return calon.length ? Math.min(...calon) : cadangan;
}

export function petaKolomSheet(diharapkan: readonly string[], aktual: readonly string[]): number[] {
  const h = diharapkan.map(rapiJudul);
  const a = aktual.map(rapiJudul);
  const peta = h.map(() => -1);
  const dipakai = new Set<number>();

  const iDurasiHarap = h.lastIndexOf(TRAILING_HEADER[0]);
  const awalBuntut = iDurasiHarap >= 0 ? iDurasiHarap : Math.max(0, h.length - TRAILING_HEADER.length);
  const awalBuntutTab = awalBuntutDiTab(a, awalBuntut);

  // Kolom identitas DULU, sebelum pertanyaan — supaya pertanyaan yang kebetulan berjudul "Nama"
  // tidak merebut kolom identitas:
  //   1. judulnya tepat di posisinya (A–E);
  //   2. judulnya ada di kolom lain sebelum buntut — tim menyisipkan kolom ("No." di A) sehingga
  //      identitas bergeser; dipakai yang pertama;
  //   3. judulnya tidak ada di tab, dan kolom di posisinya berjudul asing — judulnya diganti tim
  //      ("Nomor WA"). Hanya bila judul itu memang kurang di tab: pertanyaan berjudul sama
  //      ("Nama") tetap mendapat kolomnya sendiri.
  const dikenal = new Set(h.filter(Boolean));
  const hitungJudul = (daftar: readonly string[], t: string, batas: number) =>
    daftar.slice(0, batas).filter((x) => x === t).length;
  const jumlahIdentitas = Math.min(FIXED_HEADER.length, awalBuntut);
  for (let k = 0; k < jumlahIdentitas; k++)
    if (h[k] === FIXED_HEADER[k] && a[k] === h[k]) {
      peta[k] = k;
      dipakai.add(k);
    }
  for (let k = 0; k < jumlahIdentitas; k++) {
    if (h[k] !== FIXED_HEADER[k] || peta[k]! >= 0) continue;
    const lain = a.map((t, i) => i).filter((i) => i < awalBuntutTab && !dipakai.has(i) && a[i] === h[k]);
    const perlu = hitungJudul(h, h[k]!, awalBuntut);
    const idx =
      lain.length >= perlu
        ? lain[0]!
        : lain.length === perlu - 1 && k < a.length && !dipakai.has(k) && !dikenal.has(a[k]!)
          ? k
          : -1;
    if (idx >= 0) {
      peta[k] = idx;
      dipakai.add(idx);
    }
  }

  for (let k = awalBuntut; k < h.length; k++) {
    const idx = a.findIndex((t, i) => i >= awalBuntutTab && !dipakai.has(i) && t === h[k]);
    if (idx >= 0) {
      peta[k] = idx;
      dipakai.add(idx);
    }
  }

  // Pertanyaan (dan identitas yang belum ketemu) menurut judul.
  //   • Judul yang tunggal di survei DAN tunggal di tab: langsung.
  //   • Judul yang berulang ("Mengapa?" sebagai lanjutan beberapa pertanyaan) TIDAK dipasangkan
  //     menurut urutan kemunculan — setelah satu pertanyaan dihapus atau disisipkan, urutan itu
  //     memasangkan jawaban ke "Mengapa?" milik pertanyaan lain. Dipasangkan menurut
  //     TETANGGANYA: kolom tepat sesudah kolom pertanyaan sebelumnya di survei. Bila tidak ada,
  //     kolom berjudul sama di kanan awal buntut (ditambahkan judulYangKurang) — supaya kolom yang
  //     baru ditambahkan pasti terpakai dan judulnya tidak ditambah berulang kali. Bukan "di kanan
  //     kolom buntut TERJAUH": kolom lokasi atau konsistensi bisa menyusul sesudah kolom pertanyaan
  //     itu, dan dulu judulnya lalu dianggap belum ada dan ditambahkan sekali lagi.
  const tersisa = (t: string) => a.filter((x, i) => x === t && !dipakai.has(i)).length;
  const harapSisa = (t: string) => h.slice(0, awalBuntut).filter((x, k) => x === t && peta[k]! < 0).length;
  for (let k = 0; k < awalBuntut; k++) {
    const t = h[k];
    if (!t || peta[k]! >= 0 || harapSisa(t) !== 1 || tersisa(t) !== 1) continue;
    const idx = a.findIndex((x, i) => x === t && !dipakai.has(i));
    peta[k] = idx;
    dipakai.add(idx);
  }
  for (let k = 0; k < awalBuntut; k++) {
    const t = h[k];
    if (!t || peta[k]! >= 0) continue;
    const sebelum = k > 0 ? peta[k - 1]! : -1;
    let idx = sebelum >= 0 && a[sebelum + 1] === t && !dipakai.has(sebelum + 1) ? sebelum + 1 : -1;
    if (idx < 0) idx = a.findIndex((x, i) => i > awalBuntutTab && x === t && !dipakai.has(i));
    if (idx >= 0) {
      peta[k] = idx;
      dipakai.add(idx);
    }
  }

  // Pertanyaan yang judulnya tidak ditemukan TIDAK ditebak menurut posisi: kolom di posisi itu
  // bisa milik pertanyaan yang sudah dihapus atau kolom tim, dan menebaknya adalah persis
  // cara jawaban mendarat di bawah judul yang salah. Judulnya ditambahkan di kanan
  // (judulYangKurang) — data satu pertanyaan bisa terbagi dua kolom, tetapi tidak pernah salah.
  return peta;
}

// Judul kolom yang perlu DITAMBAHKAN di kanan, atau null bila tidak ada / tidak boleh.
//
// Yang ditambahkan: setiap judul harapan yang tidak punya kolom di tab menurut petaKolomSheet
// — aturan yang SAMA dengan penempatan nilai, jadi judul yang ditambahkan pasti dipakai.
// Pertanyaan baru atau yang teksnya diubah mendapat kolom baru di ujung kanan; kolom yang
// sudah ada tidak pernah ditimpa, dipindah, atau diberi nama lain. Nilai ditaruh menurut
// judul, jadi letaknya di kanan tidak menggeser apa pun.
//
// Hanya untuk tab yang bentuknya buatan worker (sedikitnya tiga judul identitas di kolom A–E,
// atau pasangan Durasi + Asesmen), atau yang judulnya awalan persis dari harapan. Tab lain —
// dibuat tim dengan nama yang kebetulan sama — dibiarkan.
export function judulYangKurang(ada: string[], diharapkan: string[]): { mulai: number; nilai: string[] } | null {
  if (!ada.length) return null; // tab kosong — biarkan; baris pertama akan mengisinya sendiri
  const rapi = ada.map((v) => String(v ?? "").trim());
  const awalan = rapi.length <= diharapkan.length && rapi.every((v, i) => v === diharapkan[i]!.trim());
  const identitas = FIXED_HEADER.filter((t) => rapi.slice(0, FIXED_HEADER.length).includes(t)).length;
  const buatanWorker =
    identitas >= 3 || rapi.some((t, i) => t === TRAILING_HEADER[0] && rapi[i + 1] === TRAILING_HEADER[1]);
  if (!buatanWorker && !awalan) return null;
  const peta = petaKolomSheet(diharapkan, ada);
  const nilai = diharapkan.filter((j, k) => peta[k]! < 0 && j.trim());
  return nilai.length ? { mulai: ada.length, nilai } : null;
}

// Lebar bagian yang terisi dari sekumpulan baris: indeks kolom terakhir yang berisi + 1.
// Google sudah membuang sel kosong di ujung baris, tetapi sel berisi spasi tetap dihitung kosong.
export function lebarTerisi(baris: readonly (readonly unknown[])[]): number {
  let lebar = 0;
  for (const b of baris)
    for (let i = b.length - 1; i >= lebar; i--)
      if (String(b[i] ?? "").trim()) {
        lebar = i + 1;
        break;
      }
  return lebar;
}

// Susun baris untuk tab yang judul kolomnya SEBENARNYA `aktual` — tiap nilai di kolom yang
// judulnya sama (petaKolomSheet). Nilai yang judulnya belum ada di tab dilewati: kolom
// kosong jauh lebih tidak berbahaya daripada data di bawah judul yang salah; judulnya
// ditambahkan ensureTab di ujung kanan, dan skrip periksa:sheets bisa menyusulkan nilainya.
// Kolom milik tim (judul yang tidak dikenal) tidak pernah diisi.
//
// Tab yang judul kolomnya belum ada sama sekali (baris pertama kosong) tetap menurut urutan.
export function susunBarisSheet(
  diharapkan: readonly string[],
  aktual: readonly string[],
  nilai: readonly (string | number)[],
): (string | number)[] {
  if (!aktual.length) return [...nilai];
  const peta = petaKolomSheet(diharapkan, aktual);
  const baris: (string | number)[] = [];
  peta.forEach((idx, k) => {
    if (idx < 0) return;
    while (baris.length < idx) baris.push("");
    baris[idx] = nilai[k] ?? "";
  });
  return baris;
}

// Baris data (0 = baris kedua spreadsheet) milik respons ini: Nomor dan Mulai-nya sama.
// Dipakai untuk memperbarui kolom lokasi yang datang SETELAH barisnya terkirim. Dicocokkan
// menurut isi, bukan nomor baris: tim bisa menyortir atau menyisipkan baris sesukanya.
// Kosong bila kolom Nomor/Mulai tidak ada — tab itu bukan susunan worker.
export function cariBarisRespons(
  header: readonly string[],
  baris: readonly (readonly unknown[])[],
  phone: string,
  mulai: string,
): number[] {
  const iNomor = header.indexOf(FIXED_HEADER[0]);
  const iMulai = header.indexOf(FIXED_HEADER[3]);
  if (iNomor < 0 || iMulai < 0) return [];
  const hasil: number[] = [];
  baris.forEach((b, i) => {
    if (kunciBaris(b[iNomor], b[iMulai]) === kunciBaris(phone, mulai)) hasil.push(i);
  });
  return hasil;
}

// Kunci pengenal baris: Nomor + Mulai (WIB, sampai menit — format fmtJakarta).
export const kunciBaris = (nomor: unknown, mulai: unknown): string =>
  `${String(nomor ?? "").trim()}|${String(mulai ?? "").trim()}`;

// Terima ID spreadsheet ATAU URL lengkapnya — orang hampir selalu menyalin URL dari
// address bar ("https://docs.google.com/spreadsheets/d/<ID>/edit#gid=0").
export function extractSpreadsheetId(input: string): string {
  const t = (input || "").trim();
  const m = t.match(/\/d\/([a-zA-Z0-9_-]+)/);
  return m?.[1] ?? t;
}

// ===== Melengkapi tab yang sudah berisi data =====
//
// Durasi baris lama dihitung dari kolom "Mulai" dan "Selesai" DI SPREADSHEET ITU SENDIRI,
// bukan dicocokkan kembali ke basis data. Mencocokkannya butuh kunci unik yang tidak ada:
// satu nomor bisa mengisi lebih dari sekali, dan urutan baris bisa sudah diubah tim yang
// menyortir tabelnya. Menghitung dari kolom di baris yang sama tidak mungkin salah-pasang —
// nilainya selalu milik baris itu.

// Format tulisan fmtJakarta: "YYYY-MM-DD HH:MM", keduanya waktu Jakarta. Karena kedua
// kolom sezona, selisihnya benar tanpa perlu konversi apa pun.
export function parseWaktuSheet(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec((v || "").trim());
  if (!m) return null;
  const [, y, bl, d, h, mi] = m;
  return Date.UTC(Number(y), Number(bl) - 1, Number(d), Number(h), Number(mi));
}

export function durasiDariSheet(mulai: string, selesai: string): number | null {
  const a = parseWaktuSheet(mulai);
  const b = parseWaktuSheet(selesai);
  if (a === null || b === null || b < a) return null;
  return (b - a) / 60000;
}
