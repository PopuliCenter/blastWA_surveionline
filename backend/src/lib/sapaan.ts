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

const MAKS_KATA_SAPAAN = 8;

const rapat = (teks: string): string => normalizeMessage(teks).replace(/([a-z])\1+/g, "$1");

// Salam Islam ditulis dengan puluhan ejaan; polanya dicocokkan setelah huruf kembar dirapatkan:
// asalamualaikum, asalamu alaikum, aslamualaikum, asalamualikum, aslmkm, samlekum, askum, …
const SALAM_ISLAM =
  /(?:^| )(?:a?sa?la?m ?m?u?a? ?w?a?l?a?[iy]?ku?m|as?saml?[ei]kum|saml?[ei]kum|askum|asalamu?|as|asw)(?= |$)/;
const LANJUTAN_SALAM = /^(?:wr|wb|wrwb|wr wb|wara?[ho]*h?matul?[ao]h?i?|wabara?[ko]*katuh?|wabarokatuh|warohmatulohi)$/;

const WAKTU: Record<string, string> = {
  ...petakan("pagi pgi morning", "selamat pagi"),
  ...petakan("siang siank afternoon", "selamat siang"),
  ...petakan("sore petang", "selamat sore"),
  ...petakan("malam malem mlm mlam night evening", "selamat malam"),
};

const HALO = new Set(
  "halo helo hlo halow alo hola hai hay hi hei hey hy permisi misi punten spada p ping".split(" ").map(rapat),
);

// Salam lain dibalas dengan salam yang sama (atau jawaban lazimnya). Frasa lebih panjang dulu.
const SALAM_LAIN: [string, string][] = (
  [
    ["salam sejahtera", "Salam sejahtera"],
    ["salam kebajikan", "Salam kebajikan"],
    ["salam kenal", "Salam kenal"],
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

const PENYERTA = new Set(
  (
    "kak kakak ka min mimin admin pak bapak bu ibu mas mbak mba bang abang gan sis bro kang teh selamat slamat slmt met " +
    "good apa kabar semua semuanya untuk buat kita dan ya populi center tim"
  )
    .split(" ")
    .map(rapat),
);

function petakan(kata: string, salam: string): Record<string, string> {
  return Object.fromEntries(kata.split(" ").map((k) => [k, salam]));
}

const kapital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// murni = pesannya hanya menyapa. Salam Islam di awal pesan berisi lain ("Assalamualaikum, mau isi
// survei") tetap dikenali dengan murni=false: salamnya patut dijawab sebelum formulir dikirim.
export function kenaliSapaan(teks: string, tambahan: readonly string[] = []): { salam: string; murni: boolean } | null {
  let sisa = rapat(teks);
  if (!sisa) return null;
  const islam = SALAM_ISLAM.test(sisa);
  const diAwal = islam && sisa.search(SALAM_ISLAM) === 0;
  const bagian: string[] = islam ? ["Wa'alaikumsalam warahmatullahi wabarakatuh"] : [];
  const panjang = sisa.split(" ").length;
  if (islam) sisa = sisa.replace(SALAM_ISLAM, " ").replace(/\s+/g, " ").trim();

  let kustom = false;
  const ambil = (frasa: string): boolean => {
    if (!frasa || !` ${sisa} `.includes(` ${frasa} `)) return false;
    sisa = ` ${sisa} `.replace(` ${frasa} `, " ").trim();
    return true;
  };
  for (const t of [...tambahan].map(rapat).sort((a, b) => b.length - a.length)) if (ambil(t)) kustom = true;
  for (const [frasa, balas] of SALAM_LAIN) if (ambil(frasa) && !bagian.length) bagian.push(balas);

  let halo = false;
  let waktu = "";
  let murni = panjang <= MAKS_KATA_SAPAAN;
  for (const k of sisa ? sisa.split(" ") : []) {
    if (Object.hasOwn(WAKTU, k)) waktu ||= WAKTU[k]!;
    else if (HALO.has(k)) halo = true;
    else if (!PENYERTA.has(k) && !(islam && LANJUTAN_SALAM.test(k))) murni = false;
  }
  if (!murni) return diAwal ? { salam: "Wa'alaikumsalam warahmatullahi wabarakatuh", murni: false } : null;
  if (!bagian.length && (halo || kustom)) bagian.push("Halo");
  if (waktu) bagian.push(waktu);
  return bagian.length ? { salam: kapital(bagian.join(", ")), murni: true } : null;
}

// ===== Templat balasan =====
// Kembar TEMPLAT_SAPAAN_BAWAAN di src/pages/autoreply/templatSapaan.js.
export const TEMPLAT_SAPAAN_BAWAAN = {
  sebelumSurvei: "{salam}. 🙏 Terima kasih sudah menghubungi Populi Center. Berikut survei kami:",
  adaSurvei:
    "{salam}. 🙏 Terima kasih sudah menghubungi Populi Center.\n\nSaat ini kami sedang mengadakan survei: *{judul}*. Balas *YA* atau *{kata}* untuk ikut.",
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
