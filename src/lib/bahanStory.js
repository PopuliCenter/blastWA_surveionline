// Bahan Story: tautan, teks siap salin, dan pembungkusan teks untuk gambar — aturan MURNI.

// Nomor apa pun bentuknya → angka berkode negara untuk wa.me. "" = belum sah.
export function nomorWa(teks) {
  let n = String(teks ?? "").replace(/\D/g, "");
  if (n.startsWith("0")) n = `62${n.slice(1)}`;
  else if (n.startsWith("8")) n = `62${n}`;
  return n.length >= 10 && n.length <= 15 ? n : "";
}

// 6281234567890 → "+62 812-3456-7890"
export function tampilNomor(nomor) {
  if (!nomor.startsWith("62")) return `+${nomor}`;
  const sisa = nomor.slice(2);
  return `+62 ${[sisa.slice(0, 3), sisa.slice(3, 7), sisa.slice(7)].filter(Boolean).join("-")}`;
}

// Isi pesannya HARUS persis kata pemicunya: pesan yang sama persis selalu dikenali sebagai miliknya.
// Tanda kurung dan kutip ikut disandikan — pendeteksi tautan di aplikasi chat berhenti di sana.
export const tautanWa = (nomor, kata) =>
  `https://wa.me/${nomor}?text=${encodeURIComponent(kata).replace(/[!'()*]/g, (h) => `%${h.charCodeAt(0).toString(16)}`)}`;

// Teks keterangan story. Tautannya di baris sendiri supaya mudah diketuk.
export const teksSebar = ({ judul, keterangan, tautan }) =>
  [[judul.trim(), keterangan.trim()].filter(Boolean).join("\n"), `Ketuk untuk ikut:\n${tautan}`]
    .filter(Boolean)
    .join("\n\n");

export const apakahStoryIg = (label) => /^story ig\b/i.test(label || "");

// Di Instagram, tautan di keterangan story tidak ada — pemasang menempelkannya sebagai stiker.
export const petunjukBawaan = (label) =>
  apakahStoryIg(label) ? "Ketuk stiker tautan atau pindai kode" : "Ketuk tautan atau pindai kode ini";

// Nama berkas yang aman di semua ponsel: "Story WA Budi" → "story-wa-budi.png"
export const namaBerkas = (label) =>
  `${
    (label || "story")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "story"
  }.png`;

// Teks → baris yang muat di `lebar`; `ukur(teks)` memberi lebarnya. Lebih dari `maks` baris dipotong
// dengan elipsis. Kata yang lebih lebar dari satu baris dipenggal, bukan dibiarkan keluar gambar.
export function bungkusBaris(teks, lebar, maks, ukur) {
  const baris = [];
  for (const alinea of String(teks ?? "").split("\n")) {
    let kini = "";
    for (let kata of alinea.trim().split(/\s+/).filter(Boolean)) {
      const gabung = kini ? `${kini} ${kata}` : kata;
      if (ukur(gabung) <= lebar) {
        kini = gabung;
        continue;
      }
      if (kini) baris.push(kini);
      while (ukur(kata) > lebar && kata.length > 1) {
        let n = kata.length - 1;
        while (n > 1 && ukur(kata.slice(0, n)) > lebar) n--;
        baris.push(kata.slice(0, n));
        kata = kata.slice(n);
      }
      kini = kata;
    }
    if (kini) baris.push(kini);
  }
  if (baris.length <= maks) return baris;
  let akhir = baris[maks - 1];
  while (akhir && ukur(`${akhir}…`) > lebar) akhir = akhir.slice(0, -1);
  return [...baris.slice(0, maks - 1), `${akhir.trimEnd()}…`];
}
