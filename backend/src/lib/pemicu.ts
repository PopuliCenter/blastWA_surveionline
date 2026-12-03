// ===== Kata pemicu: pencocokan, saluran, dan label penanda — aturan MURNI =====
//
// Satu survei bisa disebar lewat beberapa jalan sekaligus — postingan Instagram ber-QR, poster,
// grup WhatsApp — masing-masing dengan kata pemicunya sendiri. Label penanda per kata pemicu
// membuat asal tiap responden terbaca di respons, ekspor, dan Google Sheets ("QR post Instagram"),
// sehingga jumlah dan mutu responden per jalan bisa dibandingkan.
//
// Survei juga bisa dibatasi ke satu saluran (saluranSurvei). Kata pemicu yang datang dari saluran
// lain tidak dijawab sama sekali: tim yang ingin semua responden masuk lewat WhatsApp tidak mau
// DM Instagram ikut memulai survei, dan sebaliknya.

import type { Saluran } from "./saluranKontak.js";
import { MAX_TRIGGER_SENTENCE_WORDS, looksLikeQuestion, matchesTriggerInSentence } from "./surveyLogic.js";
import { normalizeMessage } from "./optOut.js";
import { bakukanEjaan, bakukanPadanan } from "./kosakata.js";

export const SALURAN_SURVEI = ["semua", "whatsapp", "instagram"] as const;
export type SaluranSurvei = (typeof SALURAN_SURVEI)[number];

// Nilai tak dikenal dibaca "semua" — lebih aman tetap menjawab daripada diam-diam tidak ke siapa pun.
export function saluranSurveiBoleh(saluranSurvei: unknown, saluran: Saluran): boolean {
  return saluranSurvei !== "whatsapp" && saluranSurvei !== "instagram" ? true : saluranSurvei === saluran;
}

export const kunciPemicu = (kata: string): string => kata.trim().toLowerCase();

// Label untuk satu kata pemicu, dari Survey.labelPemicu. Kosong = tidak ada.
export function labelPemicu(peta: unknown, kata: string): string | null {
  if (!peta || typeof peta !== "object") return null;
  const v = (peta as Record<string, unknown>)[kunciPemicu(kata)];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

// Label yang masih relevan saja: kunci yang kata pemicunya sudah dihapus dibuang, label kosong
// dibuang, dan panjangnya dibatasi (kolom ekspor/Sheets, bukan catatan panjang).
export function rapikanLabelPemicu(peta: unknown, kata: readonly string[]): Record<string, string> {
  const hasil: Record<string, string> = {};
  for (const k of kata) {
    const l = labelPemicu(peta, k);
    if (l) hasil[kunciPemicu(k)] = l.slice(0, 80);
  }
  return hasil;
}

type SurveiPemicu = { triggerKeywords?: string[] | null };

// Survei mana — dan kata pemicu mana — yang cocok dengan teks masuk. Aturannya sama untuk survei
// aktif maupun yang sudah ditutup:
//   1. pesan PERSIS sama dengan kata pemicu → selalu cocok;
//   2. pertanyaan TENTANG survei ("cara isi survei?") bukan perintah memulainya → tidak cocok;
//   3. kata pemicu sebagai frasa utuh di kalimat pendek ("saya mau isi survei").
// Di langkah 3, satu pesan bisa memuat beberapa kata pemicu sekaligus: kalimat bawaan QR "Halo,
// saya ingin mengisi survei WA dari Instagram" memuat "survei" DAN "survei WA dari Instagram".
// Kata pemicu yang TERMUAT UTUH di kata pemicu lain yang juga cocok ("survei" di dalam "survei WA
// dari Instagram") dikalahkan oleh yang memuatnya — supaya penanda QR tidak tertelan kata pemicu
// umum. Selain itu urutan tetap yang menentukan (urutan survei, lalu urutan kata di daftar),
// sama seperti dulu: "pilkada" dan "isi survei" tidak saling memuat, jadi panjangnya tidak
// berarti apa-apa — dan survei ditutup yang TERBARU tetap didahulukan.
//
// `baku` menyeragamkan ejaan kedua sisi sebelum dibandingkan (langkah 3 saja); bawaannya harfiah.
export function cocokkanPemicu<S extends SurveiPemicu>(
  teks: string,
  surveys: readonly S[],
  baku: (teks: string) => string = normalizeMessage,
): { survey: S; kata: string } | null {
  const t = teks.trim().toLowerCase();
  if (!t) return null;
  const kata = (s: S) => (s.triggerKeywords ?? []).filter((k) => kunciPemicu(k));
  for (const s of surveys) {
    const k = kata(s).find((x) => kunciPemicu(x) === t);
    if (k) return { survey: s, kata: k };
  }
  if (looksLikeQuestion(t)) return null;
  // Dihitung sekali, dan pesan panjang berhenti di sini: membakukan ulang teks ribuan huruf untuk
  // setiap kata pemicu menahan proses lain.
  const tb = baku(t);
  if (!tb || tb.split(" ").length > MAX_TRIGGER_SENTENCE_WORDS) return null;
  const cocok: { survey: S; kata: string; frasa: string }[] = [];
  for (const s of surveys)
    for (const k of kata(s)) {
      const frasa = baku(k);
      if (matchesTriggerInSentence(tb, frasa)) cocok.push({ survey: s, kata: k, frasa });
    }
  const termuat = (a: string, b: string) => a !== b && ` ${b} `.includes(` ${a} `);
  const pilih = cocok.find((c) => !cocok.some((lain) => termuat(c.frasa, lain.frasa)));
  return pilih ? { survey: pilih.survey, kata: pilih.kata } : null;
}

// Seperti cocokkanPemicu, tetapi memisahkan survei yang boleh diikuti dari saluran ini. Survei
// yang boleh didahulukan: kata pemicu yang sama dipakai dua survei (WhatsApp saja dan Instagram
// saja) memulai survei milik saluran pengirimnya. Bila hanya survei saluran lain yang cocok,
// hasilnya "diam" — pesannya tidak dijawab sama sekali.
//
// Dicoba bertingkat: harfiah, lalu ejaan diseragamkan ("isi quisioner" ↔ "isi kuesioner"), lalu
// kuesioner = survei. Tingkat berikutnya hanya dicapai bila tidak ada yang cocok sebelumnya, untuk
// saluran MANA PUN — jadi kamus ejaan tidak pernah mengubah survei, penanda, atau "diam" yang
// sudah ditentukan kata pemicu yang ditulis tim.
export function cocokkanPemicuSaluran<S extends SurveiPemicu & { saluranSurvei?: unknown }>(
  teks: string,
  surveys: readonly S[],
  saluran: Saluran,
): { survey: S; kata: string } | { diam: true } | null {
  const boleh = surveys.filter((s) => saluranSurveiBoleh(s.saluranSurvei, saluran));
  const lain = surveys.filter((s) => !saluranSurveiBoleh(s.saluranSurvei, saluran));
  for (const baku of [normalizeMessage, bakukanEjaan, bakukanPadanan]) {
    const cocok = cocokkanPemicu(teks, boleh, baku);
    if (cocok) return cocok;
    if (cocokkanPemicu(teks, lain, baku)) return { diam: true };
  }
  return null;
}
