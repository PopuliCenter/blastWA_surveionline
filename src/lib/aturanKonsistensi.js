// Aturan asesmen konsistensi jawaban di sisi layar — MURNI. Penilaiannya sendiri hanya ada di backend
// (backend/src/lib/asesmenKonsistensi.ts); layar menerima labelnya sudah jadi.
//
// Yang di sini: pemeriksa isian (kembar galatAturanKonsistensi di backend, dibandingkan langsung oleh
// backend/test/asesmenKonsistensi.test.ts), aturan kosong, dan usulan otomatis dari pertanyaan survei.

export const LABEL_KONSISTENSI = { baik: "Konsisten", cek: "Perlu dicek", buruk: "Tidak konsisten" };
export const MAKS_ATURAN_KONSISTENSI = 30;
export const MAKS_NAMA_ATURAN = 80;

const rapi = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
// Pembanding teks jawaban: sama dengan yang dipakai penilai di backend.
export const samakan = (v) => rapi(v).toLowerCase();
const kosong = (v) => v === undefined || v === null || v === "";
const angkaIsian = (v) => (typeof v === "number" ? v : rapi(v) === "" ? NaN : Number(rapi(v).replace(",", ".")));

export function galatAturanKonsistensi(a) {
  if (!Array.isArray(a)) return "Aturan konsistensi tidak terbaca.";
  if (a.length > MAKS_ATURAN_KONSISTENSI) return `Paling banyak ${MAKS_ATURAN_KONSISTENSI} aturan konsistensi.`;
  const id = new Set();
  const nama = new Set();
  for (const x of a) {
    if (!x || typeof x !== "object") return "Aturan konsistensi tidak terbaca.";
    const n = rapi(x.nama);
    if (!n) return "Setiap aturan konsistensi harus diberi nama.";
    if (n.length > MAKS_NAMA_ATURAN) return `Nama aturan paling panjang ${MAKS_NAMA_ATURAN} karakter.`;
    if (/^[=+\-@]/.test(n)) return `Nama aturan "${n}" tidak boleh diawali =, +, -, atau @.`;
    if (n.includes(";")) return `Nama aturan "${n}" tidak boleh memuat titik koma.`;
    if (nama.has(n.toLowerCase())) return `Ada dua aturan bernama "${n}".`;
    nama.add(n.toLowerCase());
    if (!rapi(x.id) || rapi(x.id).length > 60 || id.has(rapi(x.id))) return `Aturan "${n}" tidak terbaca.`;
    id.add(rapi(x.id));
    if (x.bobot !== "kuat" && x.bobot !== "lemah") return `Bobot aturan "${n}" harus kuat atau lemah.`;
    const e = galatIsi(x);
    if (e) return `Aturan "${n}": ${e}`;
  }
  return null;
}

function galatIsi(x) {
  const daftar = (v) =>
    Array.isArray(v) && v.every((p) => rapi(p)) && new Set(v.map(rapi)).size === v.length ? v.map(rapi) : null;
  if (x.jenis === "pasangan") {
    const s = x.syarat;
    if (!Array.isArray(s) || s.length < 2 || s.length > 6) return "butuh 2 sampai 6 syarat.";
    if (!daftar(s.map((y) => y?.pertanyaan))) return "pilih pertanyaan yang berbeda untuk tiap syarat.";
    for (const y of s) {
      if (Array.isArray(y.nilai)) {
        if (!y.nilai.length || y.nilai.length > 100 || !y.nilai.every((v) => rapi(v)))
          return "pilih sedikitnya satu jawaban di tiap syarat.";
        continue;
      }
      if (kosong(y.min) && kosong(y.maks)) return "isi jawaban atau batas angka di tiap syarat.";
      const min = kosong(y.min) ? -Infinity : angkaIsian(y.min);
      const maks = kosong(y.maks) ? Infinity : angkaIsian(y.maks);
      if (Number.isNaN(min) || Number.isNaN(maks)) return "batas angka harus berupa angka.";
      if (min > maks) return "batas bawah lebih besar dari batas atas.";
    }
    return null;
  }
  if (x.jenis === "pilihan-sama") {
    const p = daftar(x.pertanyaan);
    if (!p || p.length < 2 || p.length > 8) return "pilih 2 sampai 8 pertanyaan yang berbeda.";
    const g = x.pilihan;
    if (!Array.isArray(g) || g.length < 2 || g.length > 50) return "tulis sedikitnya dua pilihan yang dibandingkan.";
    if (!g.every((n) => Array.isArray(n) && n.length && n.length <= 10 && n.every((v) => rapi(v))))
      return "ada pilihan yang kosong.";
    const semua = g.flatMap((n) => [...new Set(n.map(samakan))]);
    if (new Set(semua).size !== semua.length) return "ada nama yang tertulis di dua pilihan.";
    return null;
  }
  if (x.jenis === "selisih") {
    if (daftar(x.pertanyaan)?.length !== 2) return "pilih dua pertanyaan yang berbeda.";
    return angkaIsian(x.min) > 0 && Number.isFinite(angkaIsian(x.min)) ? null : "jarak skor harus lebih dari 0.";
  }
  if (x.jenis === "rentang") {
    if (!rapi(x.pertanyaan)) return "pilih pertanyaannya.";
    const [min, maks] = [angkaIsian(x.min), angkaIsian(x.maks)];
    if (!Number.isFinite(min) || !Number.isFinite(maks)) return "isi batas bawah dan batas atas.";
    return min > maks ? "batas bawah lebih besar dari batas atas." : null;
  }
  return "jenisnya tidak dikenal.";
}

export function aturanKosong(jenis, id) {
  const dasar = { id, nama: "", bobot: "kuat", jenis };
  if (jenis === "pasangan") return { ...dasar, syarat: [{ pertanyaan: "" }, { pertanyaan: "" }] };
  if (jenis === "pilihan-sama") return { ...dasar, pertanyaan: [], pilihan: [] };
  if (jenis === "selisih") return { ...dasar, pertanyaan: ["", ""], min: "" };
  return { ...dasar, pertanyaan: "", min: "", maks: "" };
}

export const pertanyaanAturan = (a) =>
  a.jenis === "pasangan" ? a.syarat.map((s) => s.pertanyaan) : a.jenis === "rentang" ? [a.pertanyaan] : a.pertanyaan;

// Pertanyaan dihapus di editor: pilihan-sama cukup kehilangan satu anggota selama tersisa dua; aturan
// lain yang memakainya dilepas. Sama dengan petakanAturan di backend.
export function lepasPertanyaan(aturan, id) {
  let dilepas = 0;
  const sisa = aturan.flatMap((a) => {
    if (!pertanyaanAturan(a).includes(id)) return [a];
    if (a.jenis === "pilihan-sama" && a.pertanyaan.length > 2)
      return [{ ...a, pertanyaan: a.pertanyaan.filter((p) => p !== id) }];
    dilepas++;
    return [];
  });
  return { aturan: sisa, dilepas };
}

// Pertanyaan disunting: bila jawabannya berganti bentuk (pilihan ↔ angka), isi syarat yang menunjuknya
// dikosongkan. Galat "pilih sedikitnya satu jawaban" lalu menahan simpan — lebih baik daripada aturan
// yang diam-diam tidak pernah kena karena masih memegang jawaban bentuk lama.
export function sesuaikanAturan(aturan, lama, baru) {
  const pilihan = pilihanJawaban(baru);
  if ((pilihanJawaban(lama) === null) === (pilihan === null)) return aturan;
  const syaratBaru = pilihan ? { pertanyaan: baru.id, nilai: [] } : { pertanyaan: baru.id, min: "", maks: "" };
  return aturan.map((a) =>
    a.jenis === "pasangan" && a.syarat.some((s) => s.pertanyaan === baru.id)
      ? { ...a, syarat: a.syarat.map((s) => (s.pertanyaan === baru.id ? syaratBaru : s)) }
      : a,
  );
}

// Baris pilihan-sama yang tidak akan pernah dibandingkan: tak satu pun namanya ditawarkan di sedikitnya
// dua pertanyaan yang dipilih — tulisannya diganti di pertanyaan, atau salah ketik di aturan.
export function pilihanTakTerpakai(a, questions) {
  const dipilih = questions.filter((q) => a.pertanyaan.includes(q.id)).map((q) => pilihanJawaban(q) || []);
  if (dipilih.length < 2) return [];
  return a.pilihan.filter((g) => {
    const nama = new Set(g.map(samakan));
    return dipilih.filter((p) => p.some((c) => nama.has(samakan(c)))).length < 2;
  });
}

// Pilihan jawaban sebuah pertanyaan, atau null bila jawabannya bukan pilihan (angka, teks).
export function pilihanJawaban(q) {
  if (q?.type === "boolean" || q?.type === "consent") return ["Ya", "Tidak"];
  if (q?.type !== "choice" && q?.type !== "multichoice") return null;
  return (q.options?.choices || []).map(String).filter((c) => c.trim());
}

// ===== Usulan otomatis =====
//
// Hanya USULAN: tidak pernah aktif sendiri. Sengaja hati-hati — lebih baik melewatkan satu pasangan
// daripada mengusulkan aturan yang menuduh responden jujur.

const PENOLAKAN = new Set([
  "menolak menjawab",
  "menolak jawab",
  "tidak tahu",
  "tidak jawab",
  "tidak menjawab",
  "rahasia",
]);
const bukanPilihan = (c) =>
  samakan(c)
    .split("/")
    .every((b) => PENOLAKAN.has(b.trim())) ||
  /\b(belum memutuskan|belum menentukan|tidak akan memilih|tidak memilih|golput|lainnya|tidak ada)\b/i.test(c);

const KATA_UMUM = new Set(
  (
    "yang dan atau di ke dari dengan ini itu anda adalah ialah apa apakah berapa seberapa siapakah siapa bagaimana " +
    "menurut secara umum saat hari sampai skala sangat tidak puas puaskah setuju percaya buruk baik akan jika untuk " +
    "sebagai dalam cara para lebih paling oleh pada tokoh berikut calonnya program lembaga"
  ).split(" "),
);
const kata = (t) =>
  samakan(t)
    .replace(/\(.*?\)/g, " ")
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
const kataKhas = (t) => [...new Set(kata(t).filter((w) => w.length > 2 && !KATA_UMUM.has(w)))];
// "Makan Bergizi Gratis" → "mbg": pertanyaan skor sering memakai nama panjang, pasangannya singkatan.
const singkatan = (t) => {
  const w = kata(t);
  const s = new Set();
  for (let i = 0; i < w.length; i++)
    for (const n of [3, 4]) if (i + n <= w.length) s.add(w.slice(i, i + n).reduce((h, x) => h + x[0], ""));
  return s;
};

const pilihanSungguhan = (q) => (q.options?.choices || []).map(String).filter((c) => c.trim() && !bukanPilihan(c));
const NEGATIF = /^(sangat|jauh) (tidak|buruk|memburuk|menurun|rendah|jelek|turun)/;
// Pernyataan yang arahnya terbalik ("setuju bila MBG DIHENTIKAN") dan skala bermuatan negatif ("Sangat
// khawatir"): setuju atau tingginya justru searah dengan skor rendah, jadi pasangannya tidak diusulkan.
const PEMBALIK =
  /\b(dihentikan|penghentian|dihapus(kan)?|penghapusan|dibatalkan|pembatalan|ditolak|menolak|penolakan|dikurangi|pengurangan|dicabut|pencabutan|diganti|dibubarkan)\b/i;
const MUATAN_NEGATIF = /\b(khawatir|takut|cemas|sulit|berat|kecewa|marah|resah)\b/i;
const WAKIL = /\b(wakil|wapres|cawapres|wagub|cawagub|wabup|cawabup|wawali|cawawali)\b/i;
// Menyebut presiden DAN wakilnya sekaligus: skor salah satunya bukan pasangan yang adil.
const duaTokoh = (q) => WAKIL.test(q.text) && /\bpresiden\b/i.test(q.text.replace(/wakil presiden/gi, ""));

// Pilihan berskala yang kedua ujungnya berlawanan ("Sangat puas" … "Sangat tidak puas").
function kutub(q) {
  if (q.type !== "choice") return null;
  const p = pilihanSungguhan(q);
  if (p.length < 3 || p.length > 6) return null;
  if (MUATAN_NEGATIF.test(p[0]) || MUATAN_NEGATIF.test(p.at(-1))) return null;
  const [awal, akhir] = [samakan(p[0]), samakan(p.at(-1))];
  if (!/^(sangat|jauh) /.test(awal) || !/^(sangat|jauh) /.test(akhir)) return null;
  if (NEGATIF.test(awal) === NEGATIF.test(akhir)) return null;
  return NEGATIF.test(awal) ? { atas: p.at(-1), bawah: p[0] } : { atas: p[0], bawah: p.at(-1) };
}

const terbalik = (ujungBawah) => /^sangat /.test(ujungBawah) && !NEGATIF.test(ujungBawah);

// Pertanyaan skor berentang lebar (1–10). Skala yang ujung bawahnya justru positif dilewati.
function skor(q) {
  // Jangkarnya sering ditulis di teks: "(1 sangat tidak puas, 10 sangat puas)".
  const jangkar = /\b1\s*(?:=|:|adalah|berarti)?\s*(sangat [^,;)]+)/i.exec(q.text || "");
  if (jangkar && terbalik(samakan(jangkar[1]))) return null;
  if (q.type === "rating") {
    const min = Number(q.options?.min ?? 1);
    const maks = Number(q.options?.max ?? 5);
    return maks - min >= 6 && !terbalik(samakan(q.options?.minLabel)) ? { min, maks } : null;
  }
  return q.type === "number" && /skala 1 sampai 10|\b1\s*[-–]\s*10\b/i.test(q.text) ? { min: 1, maks: 10 } : null;
}

const sebut = (t) => {
  const s = rapi(t)
    .replace(/;/g, ",")
    .replace(/^[=+\-@]+\s*/, "");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const senama = (a, b) => {
  const [x, y] = [samakan(a), samakan(b)];
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
};

// Sudah ada aturan yang mencakup usulan ini? Bukan kesamaan persis: aturan yang sudah disunting tim
// ("Sangat puas" ditambah "Puas", atau grup simulasi sebelum simulasi ketiga dibuat) tetap mencakup
// pertentangan yang sama, dan menambahkannya lagi membuat satu pertentangan dihitung dua pelanggaran.
function tercakup(usul, aturan) {
  return aturan.some((a) => {
    if (a.jenis !== usul.jenis) return false;
    const milik = pertanyaanAturan(a);
    const sama = pertanyaanAturan(usul).filter((p) => milik.includes(p)).length;
    if (a.jenis === "pilihan-sama") return sama >= 2;
    if (sama !== pertanyaanAturan(usul).length || sama !== milik.length) return false;
    if (a.jenis !== "pasangan") return true;
    return usul.syarat.every((u) => {
      const s = a.syarat.find((x) => x.pertanyaan === u.pertanyaan);
      if (!u.nilai || !s?.nilai || s.bukan) return !u.nilai;
      return u.nilai.some((n) => s.nilai.some((m) => samakan(m) === samakan(n)));
    });
  });
}

// Kata umur/usia yang bukan menanyakan umur respondennya.
const BUKAN_UMUR_RESPONDEN =
  /\b(anak|cucu|balita|batas|batasan|sekolah|menikah|pernikahan|perkawinan|jumlah|pendapat|capres|cawapres|calon|presiden|suami|istri|pasangan|kepala keluarga)\b/i;

// Usulan aturan untuk survei ini, tanpa yang sudah ada.
export function saranAturan(questions, aturan = []) {
  const hasil = [];
  const nama = new Set(aturan.map((a) => samakan(a.nama)));
  const usul = (a) => {
    if (tercakup(a, aturan)) return;
    const dasar = sebut(a.nama).slice(0, MAKS_NAMA_ATURAN - 5);
    let n = dasar;
    for (let i = 2; nama.has(n.toLowerCase()); i++) n = `${dasar} (${i})`;
    nama.add(n.toLowerCase());
    hasil.push({ ...a, nama: n, id: `usul-${hasil.length}` });
  };

  for (const q of questions)
    if (
      /\b(umur|usia)\b/i.test(q.text) &&
      !BUKAN_UMUR_RESPONDEN.test(q.text) &&
      (q.type === "number" || q.type === "text")
    )
      usul({ jenis: "rentang", nama: "Umur tidak wajar", bobot: "kuat", pertanyaan: q.id, min: 17, maks: 100 });

  for (const p of pasanganSkala(questions)) usul(p);
  for (const p of pilihanBerlapis(questions)) usul(p);
  return hasil;
}

// Skala kata × skor angka tentang hal yang sama, bersebelahan atau berjarak satu pertanyaan.
function pasanganSkala(questions) {
  const jumlahKata = new Map();
  for (const q of questions) for (const w of kataKhas(q.text)) jumlahKata.set(w, (jumlahKata.get(w) || 0) + 1);
  const kaitan = (x, y) => {
    const [a, b] = [kataKhas(x.text), kataKhas(y.text)];
    const sama = a.filter((w) => b.includes(w));
    const [sx, sy] = [singkatan(x.text), singkatan(y.text)];
    const singkat = [...b.filter((w) => sx.has(w)), ...a.filter((w) => sy.has(w))];
    return {
      nilai: sama.reduce((n, w) => n + 1 / jumlahKata.get(w), 0) + (singkat.length ? 1 : 0),
      topik: (singkat.length ? singkat.map((w) => w.toUpperCase()) : sama).slice(0, 4).join(" "),
    };
  };
  return questions.flatMap((k, i) => {
    const ujung = kutub(k);
    if (!ujung || PEMBALIK.test(k.text) || duaTokoh(k)) return [];
    const [calon, kedua] = questions
      .flatMap((s, j) => (s !== k && skor(s) ? [{ s, jarak: Math.abs(i - j), ...kaitan(k, s) }] : []))
      .filter(
        (x) =>
          x.jarak <= 2 &&
          x.nilai >= (x.jarak === 1 ? 0.25 : 0.4) &&
          WAKIL.test(x.s.text) === WAKIL.test(k.text) &&
          !PEMBALIK.test(x.s.text),
      )
      .sort((x, y) => y.nilai - x.nilai || x.jarak - y.jarak);
    // Dua skor yang sama-sama mirip: tidak jelas mana pasangannya, jadi tidak diusulkan.
    if (!calon || (kedua && kedua.nilai >= calon.nilai * 0.7)) return [];
    const r = skor(calon.s);
    return [
      [ujung.atas, r.min, r.min + 1],
      [ujung.bawah, r.maks - 1, r.maks],
    ].map(([label, min, maks]) => ({
      jenis: "pasangan",
      nama: `${calon.topik}: ${label} tetapi skor ${min}–${maks}`,
      bobot: "kuat",
      syarat: [
        { pertanyaan: k.id, nilai: [label] },
        { pertanyaan: calon.s.id, min, maks },
      ],
    }));
  });
}

// Yang membuat dua pertanyaan "siapa yang Anda pilih" WAJAR dijawab berbeda: jabatan wakil, ingkaran
// ("yang TIDAK akan Anda pilih"), pilihan pertama/kedua, dan waktu yang lain (Pilpres 2024, lalu).
const pembeda = (q) =>
  [
    WAKIL.test(q.text),
    /\b(tidak|bukan|jangan)\b/i.test(q.text),
    (/\bpilihan (pertama|kedua|ketiga)\b/i.exec(q.text) || [""])[0].toLowerCase(),
    (q.text.match(/\b20\d\d\b/g) || []).join(","),
    /\b(lalu|sebelumnya|kemarin)\b/i.test(q.text),
  ].join("|");

// Simulasi berlapis: pertanyaan MEMILIH ORANG yang tulisannya hampir sama dan berbagi sedikitnya dua
// calon. Baterai penilaian ("seberapa puas … di bidang hukum/ekonomi") bukan: jawabannya memang boleh beda.
function pilihanBerlapis(questions) {
  const mirip = (x, y) => {
    const [a, b] = [kataKhas(x.text), kataKhas(y.text)];
    const sama = a.filter((w) => b.includes(w)).length;
    return sama / (a.length + b.length - sama || 1);
  };
  const berbagi = (x, y) =>
    pilihanSungguhan(x).filter((c) => pilihanSungguhan(y).some((d) => senama(c, d))).length >= 2;
  const simulasi = questions.filter(
    (q) => q.type === "choice" && /\bsiapa(kah)?\b/i.test(q.text) && !kutub(q) && pilihanSungguhan(q).length >= 3,
  );
  const terpakai = new Set();
  return simulasi.flatMap((q) => {
    if (terpakai.has(q)) return [];
    const grup = simulasi
      .filter((x) => x === q || (!terpakai.has(x) && pembeda(x) === pembeda(q) && mirip(q, x) >= 0.6 && berbagi(x, q)))
      .slice(0, 8);
    if (grup.length < 2) return [];
    grup.forEach((x) => terpakai.add(x));
    const pilihan = [];
    for (const c of grup.flatMap(pilihanSungguhan)) {
      const g = pilihan.find((n) => n.some((d) => senama(c, d)));
      if (!g) pilihan.push([rapi(c)]);
      else if (!g.some((d) => samakan(d) === samakan(c))) g.push(rapi(c));
    }
    // Calon yang hanya ditawarkan di satu pertanyaan tidak bisa dibandingkan.
    const dibandingkan = pilihan.filter(
      (n) => grup.filter((x) => pilihanSungguhan(x).some((c) => n.some((d) => senama(c, d)))).length >= 2,
    );
    if (dibandingkan.length < 2) return [];
    return [
      {
        jenis: "pilihan-sama",
        nama: `Pilihan berubah antarpertanyaan: ${kataKhas(q.text).at(-1) ?? ""}`,
        bobot: "kuat",
        pertanyaan: grup.map((x) => x.id),
        pilihan: dibandingkan,
      },
    ];
  });
}
