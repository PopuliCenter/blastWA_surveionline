// ===== Kosakata responden — aturan MURNI =====
//
// Dua kamus kecil dari kebiasaan mengetik responden:
//   • ejaan & padanan kata "survei"/"kuesioner", dipakai pencocokan kata pemicu (lib/pemicu.ts);
//   • jawaban setuju ("ya", "mau kak", "boleh") atas AJAKAN ikut survei (lib/ajakanSurvei.ts).
// Menambah kata cukup di daftar di bawah, dalam huruf kecil tanpa tanda baca.

import { normalizeMessage } from "./optOut.js";

// prettier-ignore
const EJAAN_SURVEI = [
  "survei", "survey", "survay", "survai", "survie", "surve", "surpei", "surpey", "surfei", "surfey",
  "servei", "servey", "suvei", "suvey", "surveu", "surveiy",
];

// prettier-ignore
const EJAAN_KUESIONER = [
  "kuesioner", "kuisioner", "kuesoner", "kuisoner", "kuestioner", "kuosioner", "koesioner", "kwesioner",
  "quesioner", "quisioner", "quesoner", "quisoner", "quizioner", "questioner", "questionnaire", "questionaire",
];

const ejaan = new Map<string, string>([
  ...EJAAN_SURVEI.map((k): [string, string] => [k, "survei"]),
  ...EJAAN_KUESIONER.map((k): [string, string] => [k, "kuesioner"]),
]);

// Pesan yang sudah dinormalisasi, dengan ejaan kata survei/kuesioner diseragamkan.
export function bakukanEjaan(teks: string): string {
  return normalizeMessage(teks)
    .split(" ")
    .map((k) => ejaan.get(k) ?? k)
    .join(" ");
}

// Seperti bakukanEjaan, dan "kuesioner" dianggap sama dengan "survei". Padanan lain sengaja tidak
// dimasukkan: "angket" dan "polling" juga kata politik ("hak angket", "hasil polling"), dan orang
// yang membahasnya bukan sedang minta ikut survei.
export function bakukanPadanan(teks: string): string {
  return bakukanEjaan(teks)
    .split(" ")
    .map((k) => (k === "kuesioner" ? "survei" : k))
    .join(" ");
}

// "yaaa" → "ya", "okee" → "oke".
const rapatkan = (kata: string): string => kata.replace(/(.)\1+/g, "$1");

// prettier-ignore
const SETUJU = new Set(
  [
    "ya", "y", "iya", "iyah", "yap", "yup", "yes", "ok", "oke", "okay", "okey", "okeh", "okelah", "boleh", "mau", "pengen",
    "ingin", "ikut", "ikutan", "bersedia", "berminat", "minat", "tertarik", "setuju", "siap", "sip", "lanjut",
    "lanjutkan", "gas", "ayo", "yuk", "baik", "baiklah", "bisa", "nggih", "inggih", "mulai", "daftar", "gabung",
  ].map(rapatkan),
);

// Kata yang boleh menyertai kata setuju tanpa mengubah maksudnya.
// prettier-ignore
const PENYERTA = new Set(
  [
    "saya", "aku", "sy", "kami", "kak", "kakak", "ka", "kk", "min", "admin", "pak", "bapak", "bpk", "bu", "ibu", "mas",
    "mbak", "mba", "mbk", "bang", "gan", "sis", "bos", "om", "tante", "bunda", "dek", "dong", "deh", "lah", "aja", "saja",
    "banget", "balas", "ketik", "dg", "dengan", "senang", "hati", "untuk", "isi", "mengisi", "ngisi", "survei", "baru",
    "yang", "yg", "lagi", "formulir", "form", "kirim", "kirimkan", "silakan", "silahkan",
  ].map(rapatkan),
);

const MAKS_KATA_SETUJU = 6;

// "surveinya", "formulirnya" → "survei", "formulir". Hanya untuk kata-kata itu, dan hanya di sini:
// di pencocokan kata pemicu "sudah saya isi surveinya" tidak boleh memulai survei.
const pangkal = (kata: string): string => {
  const k = kata.endsWith("nya") ? kata.slice(0, -3) : kata;
  return ejaan.has(k) ? "survei" : k === "form" || k === "formulir" ? k : kata;
};

// Jawaban setuju atas sebuah ajakan. Ketat: SELURUH katanya harus ada di kamus, dengan sedikitnya
// satu kata setuju. Satu kata di luar kamus ("ya tapi nanti", "tidak mau", "boleh tahu hadiahnya")
// atau tanda tanya membuatnya bukan persetujuan. Hanya bermakna SETELAH diajak — jangan dipakai
// untuk pesan biasa.
export function isSetuju(teks: string): boolean {
  if ((teks || "").includes("?")) return false;
  const norm = normalizeMessage(teks);
  if (!norm) return false;
  const kata = norm.split(" ").map((k) => rapatkan(pangkal(rapatkan(k))));
  const rapi = kata.join(" ");
  // "iya kak lagi isi", "saya baru ngisi" — sedang mengerjakannya, bukan minta dikirimi lagi.
  if (/\b(lagi|baru( (saja|aja))?( (saya|aku|sy|kami))?) (isi|mengisi|ngisi|ikut|ikutan)\b/.test(rapi)) return false;
  return (
    kata.length <= MAKS_KATA_SETUJU &&
    (kata.some((k) => SETUJU.has(k)) || rapi.includes("senang hati")) &&
    kata.every((k) => SETUJU.has(k) || PENYERTA.has(k))
  );
}
