// Arsip survei menurut periodenya — MURNI.
//
// Periode dibaca dari JUDUL bila menyebut bulan dan tahun ("Survei … Desember I 2026", "… 15-20
// Oktober 2026"), karena itulah periode yang dipakai tim. Tanggal dibuat hanya cadangan: survei
// Desember sering sudah disusun di akhir November, dan survei salinan dibuat kapan saja.

export const NAMA_BULAN = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];
const SINGKATAN = ["jan", "feb", "mar", "apr", "mei", "jun", "jul", "agu", "sep", "okt", "nov", "des"];
const BULAN = new Map([
  ...NAMA_BULAN.map((n, i) => [n.toLowerCase(), i]),
  ...SINGKATAN.map((n, i) => [n, i]),
  ["pebruari", 1],
  ["nopember", 10],
  ["agt", 7],
  ["agust", 7],
  ["sept", 8],
]);

// { tahun, bulan: 0–11 }. Untuk rentang lintas tahun ("28 Desember 2026 - 2 Januari 2027") dipakai
// bulan pertama beserta tahun pertama sesudahnya.
export function periodeSurvei(s) {
  const kata = (s.title || "").toLowerCase().match(/[a-z]+|\d+/g) || [];
  const iBulan = kata.findIndex((k) => BULAN.has(k));
  const tahun = (daftar) => daftar.find((k) => /^20\d\d$/.test(k));
  const t = iBulan < 0 ? undefined : (tahun(kata.slice(iBulan)) ?? tahun(kata));
  if (t) return { tahun: Number(t), bulan: BULAN.get(kata[iBulan]) };
  const d = new Date(s.createdAt);
  return Number.isNaN(d.getTime()) ? { tahun: 0, bulan: 0 } : { tahun: d.getFullYear(), bulan: d.getMonth() };
}

// [{ tahun, jumlah, bulan: [{ bulan, nama, survei }] }], yang terbaru dulu. Urutan di dalam satu bulan
// mengikuti urutan daftar yang diberikan.
export function kelompokkanArsip(surveys) {
  const tahun = new Map();
  for (const s of surveys) {
    const p = periodeSurvei(s);
    if (!tahun.has(p.tahun)) tahun.set(p.tahun, new Map());
    const isi = tahun.get(p.tahun);
    if (!isi.has(p.bulan)) isi.set(p.bulan, []);
    isi.get(p.bulan).push(s);
  }
  const terbaru = ([a], [b]) => b - a;
  return [...tahun].sort(terbaru).map(([t, isi]) => ({
    tahun: t,
    jumlah: [...isi.values()].reduce((n, d) => n + d.length, 0),
    bulan: [...isi].sort(terbaru).map(([b, survei]) => ({ bulan: b, nama: NAMA_BULAN[b], survei })),
  }));
}

// Survei tahun lalu atau sebelumnya yang sudah ditutup dan belum diarsipkan — bahan saran "Arsipkan
// semua" saat ganti tahun. Draf tidak ikut: mungkin sedang disiapkan.
export const layakDiarsipkan = (surveys, kini = new Date()) =>
  surveys.filter((s) => {
    const { tahun } = periodeSurvei(s);
    return !s.diarsipkanPada && s.status === "closed" && tahun > 0 && tahun < kini.getFullYear();
  });

// Pilihan untuk Select: survei aktif di daftar biasa, yang diarsipkan dikelompokkan per tahun di bawah.
export function pilihanSurvei(surveys, label) {
  const butir = (s) => ({ value: s.id, label: label(s) });
  return [
    ...surveys.filter((s) => !s.diarsipkanPada).map(butir),
    ...kelompokkanArsip(surveys.filter((s) => s.diarsipkanPada)).map((t) => ({
      label: `Arsip ${t.tahun || "lainnya"}`,
      options: t.bulan.flatMap((b) => b.survei.map(butir)),
    })),
  ];
}
