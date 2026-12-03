// Kata pemicu untuk tautan story: susunan kalimat dan labelnya — aturan MURNI.
//
// Kalimatnya dipakai DUA kali: sebagai isi pesan bawaan tautan wa.me dan sebagai kata pemicu. Pesan
// yang persis sama dengan kata pemicu selalu menang (tingkat 1 cocokkanPemicu), jadi kata umum survei
// lain ("ikut survei") tidak bisa merebut responden dari story.
import { MAX_TRIGGER_SENTENCE_WORDS } from "./surveyLogic.js";

export const JALUR_STORY = { wa: "Story WA", ig: "Story IG" } as const;
export type JalurStory = keyof typeof JALUR_STORY;

const PEMBUKA = "Ikut survei dari";
export const MAKS_HURUF_NAMA = 30;
// "Ikut survei dari Story WA" lima kata; sisanya untuk nama. Lebih dari itu, pesan yang ditambahi
// emoji atau sapaan oleh responden tidak lagi dikenali sebagai kalimat pendek (tingkat 3).
export const MAKS_KATA_NAMA = MAX_TRIGGER_SENTENCE_WORDS - 5;

export const rapikanNama = (nama: string): string => nama.trim().replace(/\s+/g, " ");

// Alasan nama ditolak, atau null. Kosong boleh: satu story bersama tanpa nama pemasang.
export function galatNama(nama: string): string | null {
  const n = rapikanNama(nama);
  if (!n) return null;
  if (n.length > MAKS_HURUF_NAMA || n.split(" ").length > MAKS_KATA_NAMA)
    return `Nama pemasang paling banyak ${MAKS_KATA_NAMA} kata (${MAKS_HURUF_NAMA} huruf).`;
  // Tanda baca hilang saat pesan dibandingkan, dan tanda tanya membuat pesannya terbaca sebagai
  // pertanyaan — jadi hanya huruf biasa dan angka.
  if (!/^[a-z0-9 ]+$/i.test(n)) return "Nama pemasang hanya boleh berisi huruf, angka, dan spasi.";
  return null;
}

export function susunStory(jalur: JalurStory, nama: string): { kata: string; label: string } {
  const label = `${JALUR_STORY[jalur]} ${rapikanNama(nama)}`.trim();
  return { kata: `${PEMBUKA} ${label}`, label };
}
