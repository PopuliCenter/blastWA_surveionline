// ===== Pemeriksa letak kolom Google Sheets — rencana MURNI =====
//
// Dipakai skrip periksa:sheets. Sebelum kolom pertanyaan ditaruh menurut judul (lihat
// petaKolomSheet di lib/sheetRows.ts), jawaban ditulis menurut URUTAN. Tab yang pertanyaan
// surveinya ditambah, disisipkan, atau dihapus setelah tab terbentuk bisa berisi baris yang
// jawabannya mendarat di bawah judul pertanyaan lain, atau di kolom "Durasi (menit)".
//
// Fungsi ini hanya MERENCANAKAN: menerima isi tab apa adanya dan nilai yang seharusnya
// (disusun dari basis data persis seperti worker), lalu mengembalikan sel yang perlu ditulis.
// Pembacaan dan penulisannya ada di skrip, supaya aturan "sel mana yang boleh disentuh"
// bisa diuji tanpa Google.
//
// Cara mengenali baris yang dulu ditulis menurut urutan: cara tulis lama itu DETERMINISTIK
// (susunBarisLama, salinan apa adanya), jadi untuk tiap baris bisa diramalkan persis apa yang
// akan ditulisnya — dan apa yang ditulis cara baru (susunBarisSheet, menurut judul). Hanya
// sel BERISI yang ramalan keduanya berbeda yang dihitung; baris dianggap bergeser bila lebih
// banyak sel yang hanya cocok dengan ramalan lama. Kecocokan kebetulan (skala Likert, angka
// kecil) muncul di kedua sisi dan tidak dihitung.
//
// Yang ditulis:
//   • sel kolom pertanyaan yang KOSONG padahal seharusnya berisi — tidak ada yang tertimpa;
//   • pada baris yang bergeser: sel yang isinya PERSIS ramalan cara lama (jawaban yang tumpah
//     ke kolom pertanyaan lain, Durasi, Asesmen, Lama, Saluran, …) ditulis ulang dari basis
//     data. Koreksi tim tidak pernah persis ramalan itu, jadi tidak tertimpa;
//   • sel pertanyaan yang berbeda tanpa penjelasan (mungkin dikoreksi tim) — hanya bila diminta.
// Nilai yang tertinggal di kolom pertanyaan yang sudah DIHAPUS hanya dilaporkan: kolom itu
// juga berisi jawaban asli dari sebelum penghapusan. Kolom identitas tidak pernah disentuh,
// begitu pula kolom milik tim (judul yang tidak dikenal survei).
// Sel berisi rumus ("=…") tidak pernah disentuh.

import { bersihkanKodeWilayah } from "./asesmenDurasi.js";
import {
  TRAILING_HEADER,
  awalBuntutDiTab,
  judulYangKurang,
  kunciBaris,
  lebarTerisi,
  petaKolomSheet,
  susunBarisSheet,
} from "./sheetRows.js";

// Nilai yang seharusnya untuk satu respons, sejajar dengan `harapan` (sheetHeader + sheetRow).
export type NilaiRespons = {
  responseId: string;
  surveyId: string;
  harapan: readonly string[];
  nilai: readonly (string | number)[];
  // Daftar pertanyaan saat baris itu ditulis tidak tercatat. Bila survei bertambah pertanyaan
  // lebih dari sekali, baris bisa ditulis dengan daftar "antara" — awalan dari daftar sekarang.
  // kandidat(n): harapan + nilai bila survei hanya berisi n pertanyaan pertama. Pertanyaan
  // sesudah yang terakhir dijawab (terakhirDijawab) mungkin belum ada saat baris ditulis, atau
  // memang tidak dijawab — keduanya dicoba (n dari terakhirDijawab sampai jumlahPertanyaan).
  kandidat?: (n: number) => { harapan: readonly string[]; nilai: readonly (string | number)[] };
  jumlahPertanyaan?: number;
  terakhirDijawab?: number;
};

type Ramalan = { harapan: readonly string[]; lama: readonly (string | number)[] };

// baris: indeks baris DATA (0 = baris kedua spreadsheet); kolom: indeks 0-based.
export type SelTulis = { baris: number; kolom: number; nilai: string | number };
export type ContohSel = { baris: number; kolom: number; judul: string; ada: string; harus: string };

export type RencanaPeriksa =
  | { lewati: string; responsCocok?: string[]; survei?: string[] }
  | {
      lewati?: undefined;
      surveyId: string;
      // Judul kolom pertanyaan yang belum ada di tab, ditambahkan di kanan (sesudah data tanpa judul).
      judulBaru: { kolom: number; nilai: string[] } | null;
      selAman: SelTulis[]; // baris salah tempat + sel kosong yang diisi
      selBerbeda: SelTulis[]; // hanya ditulis bila diminta
      hitung: {
        baris: number;
        cocok: number;
        takDikenal: number;
        kunciGanda: number;
        duplikat: number;
        salahTempat: number;
        berbeda: number;
        diisi: number;
        tertinggal: number; // sel di kolom pertanyaan terhapus yang berisi jawaban bergeser
      };
      kolomTertinggal: string[];
      barisDuplikat: number[]; // indeks baris data yang kuncinya muncul lebih dari sekali
      contoh: ContohSel[];
      responsCocok: string[];
      // Kunci Nomor+Mulai tiap baris data saat dibaca. Skrip memeriksanya lagi tepat sebelum
      // menulis: bila tim menyortir atau menyisipkan baris di tengah jalan, nomor baris tidak
      // lagi menunjuk respons yang sama dan penulisan dihentikan.
      kunciPerBaris: string[];
    };

type Jenis = "identitas" | "pertanyaan" | "durasi" | "asesmen" | "lama" | "lain";

// Jenis tiap kolom harapan: 5 identitas, lalu pertanyaan sampai "Durasi (menit)" terakhir.
function jenisKolom(harapan: readonly string[]): Jenis[] {
  const iDurasi = harapan.lastIndexOf(TRAILING_HEADER[0]);
  return harapan.map((_, k) => {
    if (k < 5) return "identitas";
    if (iDurasi < 0 || k < iDurasi) return "pertanyaan";
    if (k === iDurasi) return "durasi";
    if (k === iDurasi + 1) return "asesmen";
    if (k === iDurasi + 2) return "lama";
    return "lain";
  });
}
const rumus = (v: unknown): boolean => typeof v === "string" && v.trimStart().startsWith("=");
const teks = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
// Kode wilayah dibuang di kedua sisi: baris lama ditulis sebelum kodenya dibersihkan.
const normal = (v: unknown): string => bersihkanKodeWilayah(teks(v));

function angka(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = teks(v).replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const FIXED_HEADER_LEN = 5;

// Durasi dianggap sama bila selisihnya kurang dari satu menit: lengkapi:sheets mengisi durasi
// baris lama dari Mulai/Selesai yang hanya sampai menit.
function sama(jenis: Jenis, ada: unknown, harus: unknown): boolean {
  if (jenis === "durasi") {
    const a = angka(ada);
    const h = angka(harus);
    if (a === null || h === null) return teks(ada) === teks(harus);
    return Math.abs(a - h) < 1;
  }
  return normal(ada) === normal(harus);
}

// Untuk memutuskan apakah sel yang persis ramalan cara lama perlu ditulis ulang: durasi
// harus sama sampai pembulatannya (satu desimal), bukan sekadar kurang dari satu menit.
function samaKetat(jenis: Jenis, ada: unknown, harus: unknown): boolean {
  if (jenis === "durasi") {
    const a = angka(ada);
    const h = angka(harus);
    if (a === null || h === null) return teks(ada) === teks(harus);
    return Math.abs(a - h) < 0.05;
  }
  return normal(ada) === normal(harus);
}

// Cara tulis LAMA (sebelum kolom ditaruh menurut judul), disalin apa adanya dari versinya
// dulu: identitas dan pertanyaan menurut URUTAN, kolom buntut menurut judul — dicari di kanan
// awal buntut harapan. Dipakai untuk mengenali baris yang dulu ditulis dengan cara ini.
export function susunBarisLama(
  diharapkan: readonly string[],
  aktual: readonly string[],
  nilai: readonly (string | number)[],
): (string | number)[] {
  if (!aktual.length) return [...nilai];
  const iDurasi = diharapkan.lastIndexOf(TRAILING_HEADER[0]);
  const awalBuntut = iDurasi >= 0 ? iDurasi : diharapkan.length - TRAILING_HEADER.length;
  const baris: (string | number)[] = nilai.slice(0, awalBuntut);
  for (let k = awalBuntut; k < diharapkan.length; k++) {
    const idx = aktual.findIndex((h, i) => i >= awalBuntut && h.trim() === diharapkan[k]);
    if (idx < 0) continue;
    while (baris.length < idx) baris.push("");
    baris[idx] = nilai[k] ?? "";
  }
  return baris;
}

// Semua ramalan cara tulis lama untuk satu respons. Cara lama punya beberapa bentuk:
//   • susunBarisLama — urutan untuk identitas+pertanyaan, buntut menurut judul;
//   • urutan murni sampai "Lama Pengisian" — cadangan worker lama saat judul tab gagal dibaca;
//   • urutan murni seluruhnya — worker sebelum kolom buntut ditaruh menurut judul.
// Masing-masing untuk daftar pertanyaan sekarang dan daftar "antara" (awalan daftar sekarang,
// sejak jumlah pertanyaan saat tab dibuat).
function ramalanLama(p: NilaiRespons, header: readonly string[], kolomTanyaAsli: number): Ramalan[] {
  const daftar: { harapan: readonly string[]; nilai: readonly (string | number)[] }[] = [];
  const N = p.jumlahPertanyaan;
  if (p.kandidat && N !== undefined) {
    const dari = Math.max(p.terakhirDijawab ?? 0, Math.min(kolomTanyaAsli, N));
    for (let n = dari; n < N; n++) daftar.push(p.kandidat(n));
  }
  daftar.push({ harapan: p.harapan, nilai: p.nilai });
  const hasil: Ramalan[] = [];
  const sudah = new Set<string>();
  const tambah = (harapan: readonly string[], lama: readonly (string | number)[]) => {
    const t = JSON.stringify(lama);
    if (sudah.has(t)) return;
    sudah.add(t);
    hasil.push({ harapan, lama });
  };
  // Daftar sekarang lebih dulu: bila nilainya seri, dugaan paling sederhana yang menang.
  for (const d of daftar.reverse()) {
    tambah(d.harapan, susunBarisLama(d.harapan, header, d.nilai));
    const iLama = d.harapan.lastIndexOf(TRAILING_HEADER[2]);
    if (iLama >= 0) tambah(d.harapan, d.nilai.slice(0, iLama + 1));
    tambah(d.harapan, [...d.nilai]);
  }
  return hasil;
}

type Skor = { hanyaLama: number; hanyaBaru: number; tertinggal: number[] };

// Hanya sel BERISI yang ramalan lama dan baru berbeda yang dihitung; sel kosong tidak
// membuktikan apa pun (belum dilengkapi, atau memang tidak dijawab).
function nilaiRamalan(
  r: Ramalan,
  b: readonly unknown[],
  baru: readonly (string | number)[],
  kDariKolom: ReadonlyMap<number, number>,
  jenis: readonly Jenis[],
  petaAsli: readonly number[],
  akhirBlokAsli: number,
): Skor {
  const iDurasi = r.harapan.lastIndexOf(TRAILING_HEADER[0]);
  const akhirUrutan = iDurasi >= 0 ? iDurasi : r.harapan.length;
  let hanyaLama = 0;
  let hanyaBaru = 0;
  const tertinggal: number[] = [];
  const lebar = Math.max(r.lama.length, baru.length, b.length);
  for (let c = FIXED_HEADER_LEN; c < lebar; c++) {
    const v = b[c];
    if (rumus(v) || teks(v) === "") continue;
    const nl = normal(r.lama[c]);
    if (nl === normal(baru[c])) continue;
    const k = kDariKolom.get(c);
    const cocokLama = nl !== "" && normal(v) === nl;
    // Durasi dibandingkan KETAT bila sel juga persis ramalan lama: jawaban angka yang mendarat
    // di kolom Durasi bisa saja selisihnya kurang dari satu menit dari durasi sebenarnya.
    const cocokBaru = k !== undefined && (cocokLama ? samaKetat(jenis[k]!, v, baru[c]) : sama(jenis[k]!, v, baru[c]));
    if (cocokLama === cocokBaru) continue;
    if (cocokBaru) {
      hanyaBaru++;
      continue;
    }
    if (k === undefined) {
      // Kolom yang judulnya tidak dikenal survei sekarang. Isinya baru bukti pergeseran bila
      // pertanyaan yang diramalkan cara lama di sini PUNYA kolom sendiri di blok pertanyaan
      // tab asli (pertanyaan di depannya dihapus). Bila tidak, ini kolom pertanyaan yang
      // teksnya diubah — isinya memang jawaban pertanyaan itu, bukan jawaban yang bergeser.
      const asli = c < akhirUrutan ? (petaAsli[c] ?? -1) : -1;
      if (asli < 0 || asli === c || asli >= akhirBlokAsli) continue;
      tertinggal.push(c);
    }
    hanyaLama++;
  }
  return { hanyaLama, hanyaBaru, tertinggal };
}

export function rencanaPeriksaTab(input: {
  header: readonly string[];
  // Baris data mulai baris 2, dibaca dengan valueRenderOption=FORMULA.
  baris: readonly (readonly unknown[])[];
  // kunciBaris(Nomor, Mulai) → nilai seharusnya; null = kunci ganda di basis data.
  nilai: ReadonlyMap<string, NilaiRespons | null>;
  maksContoh?: number;
}): RencanaPeriksa {
  const header = input.header.map((h) => teks(h));
  const iNomor = header.indexOf("Nomor");
  const iMulai = header.indexOf("Mulai");
  if (iNomor < 0 || iMulai < 0) return { lewati: "bukan tab survei (tidak ada kolom Nomor/Mulai)" };

  // Pasangkan baris dengan respons.
  const kunci = input.baris.map((b) => kunciBaris(b[iNomor], b[iMulai]));
  const jumlahKunci = new Map<string, number>();
  for (const k of kunci) jumlahKunci.set(k, (jumlahKunci.get(k) ?? 0) + 1);
  const pasangan = kunci.map((k) => (input.nilai.has(k) ? input.nilai.get(k)! : undefined));

  const survei = new Set(pasangan.filter((p): p is NilaiRespons => !!p).map((p) => p.surveyId));
  if (!survei.size) return { lewati: "tidak ada baris yang cocok dengan respons di basis data" };
  if (survei.size > 1)
    return {
      lewati: "berisi baris dari lebih dari satu survei — diperiksa manual",
      responsCocok: pasangan.filter((p): p is NilaiRespons => !!p).map((p) => p.responseId),
      survei: [...survei],
    };
  const surveyId = [...survei][0]!;

  // Judul pertanyaan/durasi yang belum ada di tab — dari harapan terpanjang (yang memuat
  // kolom lokasi bila ada). Kolom lain (lokasi, asal, username) dilengkapi worker sendiri.
  const harapanTerpanjang = pasangan
    .filter((p): p is NilaiRespons => !!p)
    .reduce<readonly string[]>((a, p) => (p.harapan.length > a.length ? p.harapan : a), []);
  const jenisPanjang = jenisKolom(harapanTerpanjang);
  const kurang = judulYangKurang([...input.header.map(String)], [...harapanTerpanjang]);
  const nilaiBaru = kurang
    ? kurang.nilai.filter((j) => {
        const k = harapanTerpanjang.indexOf(j);
        return k >= 0 && jenisPanjang[k] === "pertanyaan";
      })
    : [];
  let judulBaru: { kolom: number; nilai: string[] } | null = null;
  let headerAkhir = [...header];
  if (nilaiBaru.length) {
    // Sesudah data tanpa judul di kanan tab, sama dengan ensureTab.
    const kolom = header.length + lebarTerisi(input.baris.map((b) => b.slice(header.length)));
    judulBaru = { kolom, nilai: nilaiBaru };
    headerAkhir = [...header, ...Array<string>(kolom - header.length).fill(""), ...nilaiBaru];
  }

  const hitung = {
    baris: input.baris.length,
    cocok: 0,
    takDikenal: 0,
    kunciGanda: 0,
    duplikat: 0,
    salahTempat: 0,
    berbeda: 0,
    diisi: 0,
    tertinggal: 0,
  };
  const kolomTertinggal = new Set<string>();
  const selAman: SelTulis[] = [];
  const selBerbeda: SelTulis[] = [];
  const contoh: ContohSel[] = [];
  const barisDuplikat: number[] = [];
  const responsCocok: string[] = [];
  const maks = input.maksContoh ?? 10;
  const cache = new Map<string, { peta: number[]; kDariKolom: Map<number, number>; jenis: Jenis[] }>();
  // Blok pertanyaan tab ASLI: dari kolom F sampai awal buntutnya. Kolom yang ditambahkan di
  // kanan buntut (judulYangKurang) tidak pernah bisa menjadi sasaran cara tulis lama.
  const akhirBlokAsli = awalBuntutDiTab(header, header.length);
  const kolomTanyaAsli = Math.max(0, akhirBlokAsli - FIXED_HEADER_LEN);
  const cacheAsli = new Map<string, number[]>();
  const petaAsliUntuk = (h: readonly string[]): number[] => {
    const t = JSON.stringify(h);
    let v = cacheAsli.get(t);
    if (!v) {
      v = petaKolomSheet(h, header);
      cacheAsli.set(t, v);
    }
    return v;
  };

  input.baris.forEach((b, i) => {
    const p = pasangan[i];
    if (p === undefined) {
      hitung.takDikenal++;
      return;
    }
    if (p === null) {
      hitung.kunciGanda++;
      return;
    }
    if ((jumlahKunci.get(kunci[i]!) ?? 0) > 1) {
      hitung.duplikat++;
      barisDuplikat.push(i);
    }
    hitung.cocok++;
    responsCocok.push(p.responseId);

    const tanda = JSON.stringify(p.harapan);
    let siap = cache.get(tanda);
    if (!siap) {
      const peta = petaKolomSheet(p.harapan, headerAkhir);
      const kDariKolom = new Map<number, number>();
      peta.forEach((kolom, k) => {
        if (kolom >= 0) kDariKolom.set(kolom, k);
      });
      siap = { peta, kDariKolom, jenis: jenisKolom(p.harapan) };
      cache.set(tanda, siap);
    }
    const { peta, kDariKolom, jenis } = siap;
    const baru = susunBarisSheet(p.harapan, headerAkhir, p.nilai);

    // Kandidat ramalan cara lama — daftar pertanyaan sekarang dan daftar "antara", masing-masing
    // dengan semua bentuk tulis lama — dinilai, dan yang paling menjelaskan isi baris dipakai.
    let terbaik: (Skor & { lama: readonly (string | number)[] }) | null = null;
    for (const r of ramalanLama(p, header, kolomTanyaAsli)) {
      const sk = nilaiRamalan(r, b, baru, kDariKolom, jenis, petaAsliUntuk(r.harapan), akhirBlokAsli);
      if (!terbaik || sk.hanyaLama - sk.hanyaBaru > terbaik.hanyaLama - terbaik.hanyaBaru)
        terbaik = { ...sk, lama: r.lama };
    }
    const lama = terbaik!.lama;
    const tertinggal = terbaik!.tertinggal;
    const salahTempat = terbaik!.hanyaLama > terbaik!.hanyaBaru;

    // Yang ditulis:
    //   • sel KOSONG yang seharusnya berisi — kolom pertanyaan dan kolom durasi/asesmen/lama
    //     (tidak ada yang tertimpa); kolom lain hanya pada baris yang bergeser;
    //   • pada baris yang bergeser: sel yang isinya PERSIS ramalan cara lama (koreksi tim tidak
    //     pernah persis ramalan itu), dan durasi/asesmen/lama yang berbeda dari basis data —
    //     isinya buatan mesin, bisa sudah dirusak lengkapi:sheets yang membaca jawaban di kolom
    //     Durasi sebagai durasi;
    //   • sel pertanyaan lain yang berbeda — mungkin koreksi tim — hanya bila diminta.
    const isi: SelTulis[] = [];
    const tulis: SelTulis[] = [];
    const beda: SelTulis[] = [];
    peta.forEach((kolom, k) => {
      const j = jenis[k]!;
      const waktu = j === "durasi" || j === "asesmen" || j === "lama";
      if (kolom < 0 || j === "identitas" || (j === "lain" && !salahTempat)) return;
      const v = b[kolom];
      if (rumus(v)) return;
      const harus = p.nilai[k] ?? "";
      if (teks(v) === "") {
        if (teks(harus) === "") return;
        // Sel pertanyaan kosong di blok pertanyaan ASLI pada baris yang benar bisa sengaja
        // dikosongkan tim (spam, kata kasar) — mengisinya hanya bila diminta. Kolom yang
        // ditambahkan belakangan (kanan buntut), kolom waktu, dan baris yang bergeser aman diisi.
        if (j === "pertanyaan" && !salahTempat && kolom < akhirBlokAsli) beda.push({ baris: i, kolom, nilai: harus });
        else isi.push({ baris: i, kolom, nilai: harus });
        return;
      }
      if (salahTempat && normal(v) === normal(lama[kolom]) && !samaKetat(j, v, harus)) {
        tulis.push({ baris: i, kolom, nilai: harus });
        return;
      }
      if (sama(j, v, harus)) return;
      // Kolom Durasi berisi TEKS (bukan angka) pasti bukan durasi — sisa jawaban yang bergeser,
      // termasuk dari --apply yang terhenti di tengah. Dibetulkan walau barisnya tak terbukti bergeser.
      if ((salahTempat && waktu) || (j === "durasi" && angka(v) === null))
        tulis.push({ baris: i, kolom, nilai: harus });
      else if (j === "pertanyaan") beda.push({ baris: i, kolom, nilai: harus });
    });

    if (salahTempat) {
      hitung.salahTempat++;
      hitung.tertinggal += tertinggal.length;
      for (const c of tertinggal) kolomTertinggal.add(headerAkhir[c] ?? "");
    }
    if (beda.length) hitung.berbeda++;
    selAman.push(...tulis, ...isi);
    selBerbeda.push(...beda);
    hitung.diisi += isi.length;
    for (const s of [...tulis, ...beda])
      if (contoh.length < maks)
        contoh.push({
          baris: i,
          kolom: s.kolom,
          judul: headerAkhir[s.kolom] ?? "",
          ada: teks(b[s.kolom]),
          harus: teks(s.nilai),
        });
  });

  return {
    surveyId,
    judulBaru,
    selAman,
    selBerbeda,
    hitung,
    kolomTertinggal: [...kolomTertinggal],
    barisDuplikat,
    contoh,
    responsCocok,
    kunciPerBaris: kunci,
  };
}
