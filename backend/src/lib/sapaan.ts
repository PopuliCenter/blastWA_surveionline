// ===== Sapaan responden: pengenalan & salam balasannya — aturan MURNI =====
//
// "Assalamualaikum selamat siang", "halo kak", "P" — pesan yang HANYA menyapa. Dijawab dengan salam
// yang sepadan, lalu arahan sesuai keadaan survei (templat di bawah, bisa diubah di halaman Auto
// Reply). Sapaan yang disertai isi lain ("halo kak, hadiahnya kapan?") bukan sapaan saja: itu
// pertanyaan, dan dijawab Auto Reply / Agen AI seperti biasa.
//
// Menambah kosakata: cukup di daftar di bawah, huruf kecil tanpa tanda baca. Huruf kembar tidak
// perlu ditulis ("haloo", "hallo", "halllo" semuanya dibaca "halo"). Kata khas daerah atau
// kebiasaan responden bisa ditambah operator dari aplikasi tanpa mengubah kode.

import { normalizeMessage } from "./optOut.js";

// Penjaga pesan berulang ("halo halo halo …"), dihitung SESUDAH salam Islam, frasa salam lain, dan
// "wr wb" disisihkan: salam lengkap yang sopan memang panjang.
const MAKS_KATA_SAPAAN = 8;

// Salam beraksara Arab (saran papan ketik) dibaca sama dengan tulisan Latinnya. Di sini saja, bukan
// di normalizeMessage — fungsi itu juga dipakai perintah berhenti dan kata pemicu.
const latinkan = (teks: string): string =>
  (teks || "")
    .normalize("NFKC")
    .replace(/[ً-ٰـ]/g, "")
    .replace(/(?:[اأإآٱ]?ل)?سلام\s*(?:عليكم|عليك)/g, " assalamualaikum ")
    .replace(/و?\s*رحم[ةهت]\s*الله/g, " warahmatullahi ")
    .replace(/و?\s*بركات[هة]/g, " wabarakatuh ");

const rapat = (teks: string): string => normalizeMessage(latinkan(teks)).replace(/([a-z])\1+/g, "$1");

const daftar = (kata: string): Set<string> => new Set(kata.split(" ").map(rapat));

// Salam Islam ditulis dengan puluhan ejaan; polanya dicocokkan setelah huruf kembar dirapatkan:
// asalamualaikum, asalamu alaikum, asamualaikum, as salamu alaikum, aslmkm, samlekum, askum, …
const SALAM_ISLAM = new RegExp(
  `(?:^| )(?:${[
    "a?s ?s?a?la?m ?m?u?a? ?w?a?la?[iy]?[kq][ui]?[mn]",
    "asalamu? ?a[iy]?[kq]u?m",
    "a?sa?mu? ?a?la?[iy]?[kq]u?[mn]",
    "asalamu ?alaiku",
    "a?s[ae]ml?[ei]kum",
    "askum",
    "aslmk?u?m?",
    "aslkm",
    "asalamu?",
    "asw?",
  ].join("|")})(?= |$)`,
  "g",
);
const LANJUTAN_SALAM =
  /^(?:w|wr|wb|wbr|wrwb|wrwbr|wa|w?a?ra?[ho]*h?matul?[ao]?h?i?|wr?ahmatulahi|w?a?bara?[ko]*katuh?|w?a?barokatuh|w?a?rohmatulohi)$/;
const BALAS_ISLAM = "Wa'alaikumsalam warahmatullahi wabarakatuh";

const WAKTU = new Map<string, string>(
  (
    [
      ["pagi pgi morning", "selamat pagi"],
      ["siang siank afternoon", "selamat siang"],
      ["sore petang", "selamat sore"],
      ["malam malem mlm mlam night evening", "selamat malam"],
    ] as const
  ).flatMap(([kata, salam]) => kata.split(" ").map((k): [string, string] => [rapat(k), salam])),
);

const HALO = daftar("halo helo hlo halow alo hola hai hay hi hei hey hy permisi misi punten spada p ping");
const PEMBUKA_WAKTU = daftar("selamat selamt selmat slamat slmt met good");

// Salam lain dibalas dengan salam yang sama (atau jawaban lazimnya). Frasa lebih panjang dulu.
const SALAM_LAIN: [string, string][] = (
  [
    ["salam sejahtera", "Salam sejahtera"],
    ["salam kebajikan", "Salam kebajikan"],
    ["salam kenal", "Salam kenal"],
    ["salam sehat", "Salam sehat"],
    ["salam hormat", "Salam hormat"],
    ["om swastiastu", "Om swastiastu"],
    ["om swastyastu", "Om swastiastu"],
    ["namo buddhaya", "Namo buddhaya"],
    ["shalom", "Shalom"],
    ["syalom", "Shalom"],
    ["sampurasun", "Rampes"],
    ["rahayu", "Rahayu"],
    ["salam", "Wa'alaikumsalam"],
  ] as [string, string][]
).map(([k, v]) => [rapat(k), v]);

const PENYERTA = daftar(
  "kak kakak ka kk min mimin admin pak bapak bpk pa bu ibu mas mbak mba mbk bang abang gan sis bro kang teh om tante " +
    "bunda bos dek adek apa kabar kabarnya semua semuanya untuk buat bagi para kita dan ya nih populi center centre tim",
);

const kapital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// Salam-salam di dalam pesan, dan kata-kata yang tersisa sesudah semuanya diambil.
function uraikan(teks: string, tambahan: readonly string[]) {
  const asli = rapat(teks);
  let sisa = asli.replace(SALAM_ISLAM, " ").replace(/\s+/g, " ").trim();
  const islam = sisa !== asli;
  const awalIslam = islam && asli.search(SALAM_ISLAM) === 0;
  const ambil = (frasa: string): boolean => {
    if (!frasa || !` ${sisa} `.includes(` ${frasa} `)) return false;
    sisa = ` ${sisa} `.replace(` ${frasa} `, " ").trim();
    return true;
  };
  let kustom = false;
  for (const t of [...tambahan].map(rapat).sort((a, b) => b.length - a.length)) if (ambil(t)) kustom = true;
  let lain = "";
  for (const [frasa, balas] of SALAM_LAIN) if (ambil(frasa)) lain ||= balas;

  let halo = false;
  let waktu = "";
  const kata = (sisa ? sisa.split(" ") : []).filter((k) => !(islam && LANJUTAN_SALAM.test(k)));
  const diluar: string[] = [];
  for (const k of kata) {
    const w = WAKTU.get(k);
    if (w) waktu ||= w;
    else if (HALO.has(k)) halo = true;
    else if (!PEMBUKA_WAKTU.has(k)) diluar.push(k);
  }
  return { asli, islam, awalIslam, lain, kustom, halo, waktu, diluar, panjang: kata.length };
}

// murni = pesannya hanya menyapa. Salam Islam di awal pesan berisi lain ("Assalamualaikum, mau isi
// survei") tetap dikenali dengan murni=false: salamnya patut dijawab sebelum formulir dikirim.
export function kenaliSapaan(teks: string, tambahan: readonly string[] = []): { salam: string; murni: boolean } | null {
  const u = uraikan(teks, tambahan);
  if (u.panjang > MAKS_KATA_SAPAAN || !u.diluar.every((k) => PENYERTA.has(k)))
    return u.awalIslam ? { salam: BALAS_ISLAM, murni: false } : null;
  const utama = u.islam ? BALAS_ISLAM : u.lain || (u.halo || u.kustom ? "Halo" : "");
  const bagian = [utama, u.waktu].filter(Boolean);
  return bagian.length ? { salam: kapital(bagian.join(", ")), murni: true } : null;
}

// Pesan tanpa salamnya: "Ya, selamat siang" → "ya". Dipakai mengenali persetujuan atas ajakan yang
// dibuka atau ditutup dengan salam. null bila memang tidak ada salamnya.
//
// Lebih hati-hati daripada kenaliSapaan, karena hasilnya bisa memulai survei:
//   • kata waktu hanya salam bila didahului "selamat", atau membuka pesan dan langsung diikuti
//     panggilan ("pagi kak, …"). "Siap kak, malam saya isi" adalah PENUNDAAN — "malam" tetap tinggal;
//   • "ya" sesudah salam di penggalan yang sama ("salam kenal ya kak", "pagi bu ya") hanya partikel.
//     Yang dipisah tanda baca ("Selamat pagi, ya") adalah jawaban.
const PANGGILAN = daftar(
  "kak kakak ka kk min mimin admin pak bapak bpk pa bu ibu mas mbak mba mbk bang abang gan sis bro kang teh om tante " +
    "bunda bos dek adek",
);
const PERMISI = daftar("permisi misi punten");
export function tanpaSalam(teks: string, tambahan: readonly string[] = []): string | null {
  const frasa = [...[...tambahan].map(rapat), ...SALAM_LAIN.map(([f]) => f)].filter(Boolean);
  let ada = false;
  let islam = false;
  const sisa: string[] = [];
  latinkan(teks)
    .split(/[,.;:!\n]+/)
    .map(rapat)
    .filter(Boolean)
    .forEach((penggal, p) => {
      // "#" = tempat salam yang sudah diambil; tidak mungkin ada di teks yang sudah dinormalisasi.
      let t = penggal.replace(SALAM_ISLAM, " # ").replace(/\s+/g, " ").trim();
      if (t !== penggal) islam = true;
      for (const f of frasa) t = ` ${t} `.split(` ${f} `).join(" # ").trim();
      const kata = t.split(/\s+/).filter((k) => !(islam && LANJUTAN_SALAM.test(k)));
      let sesudahSalam = false;
      let awal = true; // belum ada kata selain salam di penggalan ini
      kata.forEach((k, i) => {
        const waktu =
          WAKTU.has(k) &&
          (PEMBUKA_WAKTU.has(kata[i - 1] ?? "") ||
            (p === 0 && awal && (i === kata.length - 1 || PANGGILAN.has(kata[i + 1]!))));
        if (k === "#" || waktu || PERMISI.has(k)) ada = sesudahSalam = true;
        else if (HALO.has(k)) ada = true;
        else if (PEMBUKA_WAKTU.has(k) && WAKTU.has(kata[i + 1] ?? "")) return;
        else if (!(k === "ya" && sesudahSalam)) {
          sisa.push(k);
          awal = false;
        }
      });
    });
  return ada ? sisa.join(" ") : null;
}

// ===== Templat balasan =====
// Kembar TEMPLAT_SAPAAN_BAWAAN di src/pages/autoreply/templatSapaan.js.
export const TEMPLAT_SAPAAN_BAWAAN = {
  sebelumSurvei: "{salam}. 🙏 Terima kasih sudah menghubungi Populi Center. Berikut survei kami:",
  adaSurvei:
    "{salam}. 🙏 Terima kasih sudah menghubungi Populi Center.\n\nSaat ini kami sedang mengadakan survei: *{judul}*. Balas *YA* atau *{kata}* untuk ikut.",
  formulirMenunggu:
    "{salam}. 🙏 Formulir *{judul}* yang kami kirim sebelumnya masih bisa diisi. Balas *YA* bila ingin kami kirimkan ulang.",
  sudahMengisi:
    "{salam}. 🙏 Terima kasih, jawaban Anda untuk *{judul}* sudah kami terima. Saat ini belum ada survei lain yang bisa diikuti.",
  tanpaSurvei:
    "{salam}. 🙏 Terima kasih sudah menghubungi Populi Center. Saat ini belum ada survei yang bisa diikuti. Pantau terus media sosial Populi Center untuk survei berikutnya.",
} as const;
export type JenisTemplatSapaan = keyof typeof TEMPLAT_SAPAAN_BAWAAN;

// Kosong = bawaan. Judul dibersihkan dari bintang supaya huruf tebal WhatsApp tidak rusak.
export function isiTemplatSapaan(
  jenis: JenisTemplatSapaan,
  khusus: string | null | undefined,
  isi: { salam: string; judul?: string; kata?: string },
): string {
  const nilai: Record<string, string> = {
    salam: isi.salam,
    judul: (isi.judul ?? "").replace(/\*/g, "").replace(/\s+/g, " ").trim(),
    kata: isi.kata ?? "",
    kata_pemicu: isi.kata ?? "",
  };
  const templat = khusus?.trim() || TEMPLAT_SAPAAN_BAWAAN[jenis];
  return templat.replace(/\{(salam|judul|kata|kata_pemicu)\}/g, (_, k: string) => nilai[k]!);
}
