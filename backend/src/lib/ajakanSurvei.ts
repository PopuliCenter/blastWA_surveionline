// ===== Pesan "survei berakhir" dan ajakan ke survei terbaru — teks MURNI =====
//
// Responden yang mengirim formulir lama harus langsung paham tiga hal: formulir MANA yang tadi ia
// kirim, bahwa jawabannya tidak dihitung, dan apa yang harus dilakukan bila masih mau ikut. Versi
// lama hanya berkata "survei ini sudah berakhir … Balas *survey* untuk ikut", tanpa menyebut
// survei yang mana — di layar responden terbaca saling bertentangan (laporan lapangan).

// Kembar PESAN_SURVEI_BERAKHIR_BAWAAN di src/pages/survey/constants.js.
export const PESAN_SURVEI_BERAKHIR_BAWAAN =
  "Terima kasih atas minat Anda. Survei ini sudah berakhir, sehingga kami tidak dapat menerima jawaban baru. 🙏";

// Tanda bintang di judul akan merusak huruf tebal WhatsApp.
const tebal = (teks: string): string => `*${teks.replace(/\*/g, "").replace(/\s+/g, " ").trim()}*`;

// `judulDijawab` diisi bila orangnya BARU SAJA mengirim jawaban (formulir atau chat) untuk survei
// yang sudah ditutup itu. Teks khusus survei tetap dikirim utuh; yang ditambahkan hanya judulnya.
export function teksSurveiBerakhir(teksSurvei: string | null | undefined, judulDijawab?: string | null): string {
  if (!judulDijawab?.trim()) return teksSurvei?.trim() || PESAN_SURVEI_BERAKHIR_BAWAAN;
  if (teksSurvei?.trim())
    return `${teksSurvei.trim()}\n\nJawaban yang baru Anda kirim adalah untuk ${tebal(judulDijawab)}.`;
  return (
    "Terima kasih sudah meluangkan waktu mengisi. 🙏\n\n" +
    `Jawaban yang baru Anda kirim adalah untuk ${tebal(judulDijawab)}. Survei tersebut sudah berakhir, ` +
    "sehingga jawaban itu tidak dapat kami hitung."
  );
}

// Ajakan dengan langkah yang bisa langsung diikuti. "YA" diterima sebagai jawaban (isSetuju).
export function teksAjakanSurvei(a: { judul: string; kata: string; formulir: boolean }): string {
  const langkah = a.formulir
    ? ["Kami kirimkan formulir yang baru", "Isi sampai selesai, lalu tekan kirim"]
    : ["Kami kirimkan pertanyaannya satu per satu", "Jawab sampai selesai"];
  return (
    `Anda masih bisa ikut survei kami yang sedang berjalan: ${tebal(a.judul)}.\n\n` +
    `Caranya:\n1. Balas ${tebal("YA")} atau ${tebal(a.kata)}\n2. ${langkah[0]}\n3. ${langkah[1]}` +
    (a.formulir ? "\n\nFormulir yang lama tidak perlu diisi lagi." : "")
  );
}
