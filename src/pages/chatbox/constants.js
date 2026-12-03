import { apakahInstagram } from "../../lib/labelNomor";

// ── Helper sesi & waktu ────────────────────────────────────────────────────
export function sessionInfo(convo) {
  if (!convo?.sessionExpiresAt)
    return { active: false, label: "Sesi belum dibuka", detail: "Kontak belum membalas", tone: "default" };
  const exp = new Date(convo.sessionExpiresAt).getTime();
  const now = Date.now();
  if (now < exp) {
    const ms = exp - now;
    const hrs = Math.floor(ms / 3600000);
    const mins = Math.floor((ms % 3600000) / 60000);
    return { active: true, label: "Sesi aktif", detail: `Berakhir dalam ${hrs}j ${mins}m`, tone: "green" };
  }
  return {
    active: false,
    label: "Sesi kedaluwarsa",
    // Instagram tidak punya templat: sesi hanya terbuka lagi saat responden mengirim DM.
    detail: apakahInstagram(convo.phone) ? "Lewat 24 jam — tunggu DM berikutnya" : "Lewat 24 jam — balas via template",
    tone: "yellow",
  };
}

export function shortTime(d) {
  if (!d) return "";
  const dt = new Date(d);
  const now = new Date();
  if (dt.toDateString() === now.toDateString())
    return dt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  return dt.toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
}

// Penyaringannya dikerjakan server: backend/src/services/percakapan.ts.
export const FILTERS = [
  { key: "all", label: "Semua", ket: "Semua percakapan" },
  { key: "reply", label: "Perlu dibalas", ket: "Belum dibalas dan sesinya masih aktif, jadi bisa dibalas sekarang" },
  { key: "unread", label: "Belum dibalas", ket: "Semua yang belum dibalas, termasuk yang sesinya sudah lewat 24 jam" },
  { key: "active", label: "Sesi aktif", ket: "Pesan terakhirnya kurang dari 24 jam yang lalu" },
  { key: "resolved", label: "Selesai", ket: "Ditandai selesai, dan orangnya belum menulis lagi" },
];

// Langkah "Muat pesan lebih lama" — kembar MESSAGE_LIMITS di backend/src/lib/pageParams.ts.
export const BATAS_PESAN = [200, 500, 1000, 2000];

// Keadaan survei seseorang (StatusSurveiKontak di backend/src/services/percakapan.ts).
export const STATUS_SURVEI = {
  selesai: { label: "Selesai", tone: "green" },
  berlangsung: { label: "Berlangsung", tone: "yellow" },
  terhenti: { label: "Tidak selesai", tone: "default" },
  menolak: { label: "Menolak ikut", tone: "default" },
  kuota: { label: "Kuota penuh", tone: "red" },
  ditutup: { label: "Masuk setelah ditutup", tone: "red" },
};
