// ===== Asesmen konsistensi jawaban — aturan MURNI =====
//
// Menilai apakah jawaban seorang responden saling bersesuaian menurut aturan yang disusun tim per
// survei (Survey.aturanKonsistensi). Empat jenis aturan:
//
//   pasangan      beberapa syarat yang tidak wajar terjadi BERSAMAAN — "Sangat puas" atas kinerja
//                 pemerintah DAN skor kinerja 1–2;
//   pilihan-sama  pilihan calon di beberapa simulasi: melanggar hanya bila orangnya berganti ke
//                 calon lain padahal KEDUA calon itu ditawarkan di KEDUA simulasi. Yang memilih
//                 Gibran saat AHY tidak ada, lalu AHY saat AHY ada, tidak berganti pikiran;
//   selisih       dua skor yang berjarak terlalu jauh;
//   rentang       angka di luar batas wajar (umur 17–100).
//
// Hasilnya hanya MENANDAI, tidak pernah membuang — sama dengan lib/mutuData.ts. Pertanyaan yang
// ditolak, dilewati, atau tidak berlaku bagi respondennya tidak pernah dianggap melanggar.
//
// Dihitung saat dibaca, di backend saja: aturannya bisa disunting kapan pun, dan label di Respons,
// Laporan, maupun Excel langsung ikut. Satu-satunya salinan beku adalah baris Google Sheets
// (npm run lengkapi:sheets menyegarkannya).
//
// Kembaran galatAturanKonsistensi ada di src/lib/aturanKonsistensi.js (dipakai editor survei);
// backend/test/asesmenKonsistensi.test.ts membandingkan keduanya langsung.

import { menolakMenjawab } from "./mutuData.js";
import { saringJawaban } from "./surveyLogic.js";

export type SyaratKonsistensi = {
  pertanyaan: string;
  nilai?: string[]; // jawaban salah satu dari ini …
  min?: number; // … ATAU angka di antara min dan maks (salah satu boleh kosong)
  maks?: number;
  bukan?: boolean; // dibalik: jawaban SELAIN itu
};
type Dasar = { id: string; nama: string; bobot: "kuat" | "lemah" };
export type AturanKonsistensi =
  | (Dasar & { jenis: "pasangan"; syarat: SyaratKonsistensi[] })
  // pilihan: tiap calon = namanya beserta nama lainnya ("Gibran Rakabuming", "Gibran Rakabuming Raka")
  | (Dasar & { jenis: "pilihan-sama"; pertanyaan: string[]; pilihan: string[][] })
  | (Dasar & { jenis: "selisih"; pertanyaan: string[]; min: number })
  | (Dasar & { jenis: "rentang"; pertanyaan: string; min: number; maks: number });

export const LABEL_KONSISTENSI = {
  baik: "Konsisten",
  cek: "Perlu dicek",
  buruk: "Tidak konsisten",
} as const;

export const MAKS_ATURAN_KONSISTENSI = 30;
export const MAKS_NAMA_ATURAN = 80;

const rapi = (v: unknown): string => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
const samakan = (v: unknown): string => rapi(v).toLowerCase();
const kosong = (v: unknown): boolean => v === undefined || v === null || v === "";
const angkaIsian = (v: unknown): number =>
  typeof v === "number" ? v : rapi(v) === "" ? NaN : Number(rapi(v).replace(",", "."));

// Kesalahan pertama pada daftar aturan, atau null bila sah.
export function galatAturanKonsistensi(a: unknown): string | null {
  if (!Array.isArray(a)) return "Aturan konsistensi tidak terbaca.";
  if (a.length > MAKS_ATURAN_KONSISTENSI) return `Paling banyak ${MAKS_ATURAN_KONSISTENSI} aturan konsistensi.`;
  const id = new Set<string>();
  const nama = new Set<string>();
  for (const x of a as Record<string, unknown>[]) {
    if (!x || typeof x !== "object") return "Aturan konsistensi tidak terbaca.";
    const n = rapi(x.nama);
    if (!n) return "Setiap aturan konsistensi harus diberi nama.";
    if (n.length > MAKS_NAMA_ATURAN) return `Nama aturan paling panjang ${MAKS_NAMA_ATURAN} karakter.`;
    // Nama ditulis ke Excel/CSV: diawali = + - @ dibaca sebagai rumus; ";" pemisah antarcatatan.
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

function galatIsi(x: Record<string, unknown>): string | null {
  const daftar = (v: unknown): string[] | null =>
    Array.isArray(v) && v.every((p) => rapi(p)) && new Set(v.map(rapi)).size === v.length ? v.map(rapi) : null;
  if (x.jenis === "pasangan") {
    const s = x.syarat as Record<string, unknown>[];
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
    const g = x.pilihan as unknown[][];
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

// Bentuk tersimpan: spasi dirapikan, angka benar-benar angka, kunci asing dibuang. Hanya untuk
// aturan yang sudah lolos galatAturanKonsistensi.
export function rapikanAturanKonsistensi(a: unknown): AturanKonsistensi[] {
  return (a as Record<string, any>[]).map((x): AturanKonsistensi => {
    const dasar = { id: rapi(x.id), nama: rapi(x.nama), bobot: x.bobot as "kuat" | "lemah" };
    if (x.jenis === "pasangan")
      return {
        ...dasar,
        jenis: "pasangan",
        syarat: x.syarat.map((s: Record<string, any>): SyaratKonsistensi => ({
          pertanyaan: rapi(s.pertanyaan),
          ...(Array.isArray(s.nilai)
            ? { nilai: s.nilai.map(rapi) }
            : {
                ...(kosong(s.min) ? {} : { min: angkaIsian(s.min) }),
                ...(kosong(s.maks) ? {} : { maks: angkaIsian(s.maks) }),
              }),
          ...(s.bukan ? { bukan: true } : {}),
        })),
      };
    if (x.jenis === "pilihan-sama")
      return {
        ...dasar,
        jenis: "pilihan-sama",
        pertanyaan: x.pertanyaan.map(rapi),
        pilihan: x.pilihan.map((g: unknown[]) => g.map(rapi)),
      };
    if (x.jenis === "selisih")
      return { ...dasar, jenis: "selisih", pertanyaan: x.pertanyaan.map(rapi), min: angkaIsian(x.min) };
    return {
      ...dasar,
      jenis: "rentang",
      pertanyaan: rapi(x.pertanyaan),
      min: angkaIsian(x.min),
      maks: angkaIsian(x.maks),
    };
  });
}

// Nilai tersimpan → aturan yang sah. JSON rusak dianggap tanpa aturan, tidak pernah melempar.
export function bacaAturanKonsistensi(a: unknown): AturanKonsistensi[] {
  return a && !galatAturanKonsistensi(a) ? rapikanAturanKonsistensi(a) : [];
}

export function idPertanyaanAturan(a: AturanKonsistensi): string[] {
  if (a.jenis === "pasangan") return a.syarat.map((s) => s.pertanyaan);
  return a.jenis === "rentang" ? [a.pertanyaan] : a.pertanyaan;
}

// Ganti id pertanyaan menurut peta (pertanyaan baru yang baru mendapat id, atau pertanyaan salinan
// saat survei digandakan). Id di luar peta = pertanyaannya tidak ada lagi: pilihan-sama cukup
// kehilangan anggotanya selama masih tersisa dua; aturan lain tak bermakna lagi dan dibuang.
export function petakanAturan(a: unknown, peta: ReadonlyMap<string, string>): AturanKonsistensi[] {
  return bacaAturanKonsistensi(a).flatMap((x): AturanKonsistensi[] => {
    if (x.jenis === "pilihan-sama") {
      const pertanyaan = x.pertanyaan.flatMap((p) => peta.get(p) ?? []);
      return pertanyaan.length >= 2 ? [{ ...x, pertanyaan }] : [];
    }
    if (!idPertanyaanAturan(x).every((p) => peta.has(p))) return [];
    if (x.jenis === "pasangan")
      return [{ ...x, syarat: x.syarat.map((s) => ({ ...s, pertanyaan: peta.get(s.pertanyaan)! })) }];
    if (x.jenis === "rentang") return [{ ...x, pertanyaan: peta.get(x.pertanyaan)! }];
    return [{ ...x, pertanyaan: x.pertanyaan.map((p) => peta.get(p)!) }];
  });
}

type Pertanyaan = { id: string; type: string; options?: unknown };
type Jawaban = { questionId: string; value: string };
export type ResponsDinilai = {
  completedAt: Date | null;
  consentDitolak: boolean;
  ditolakKuotaPada: Date | null;
  answers: readonly Jawaban[];
};

// Angka di AWAL jawaban: "25 tahun" → 25, "017" → 17, "10 - sangat puas" → 10. "0812-3456" dan
// "dua lima" bukan angka.
export function angkaJawaban(v: string): number {
  const m = /^\s*(\d+(?:[.,]\d+)?)(?![\d.,]*\d)(?!\s*[-–]\s*\d)/.exec(v);
  return m ? Number(m[1]!.replace(",", ".")) : NaN;
}

// Angka untuk "angka wajar": jawaban ketikan boleh menyebutnya di mana saja ("Umur saya 32 tahun",
// "Rp 2.500.000"). NaN = tidak memuat angka sama sekali; null = lebih dari satu angka (tanggal,
// "17 - 25 tahun"), yang tidak bisa dinilai.
export function angkaTunggal(v: string): number | null {
  const token = v.match(/\d+(?:[.,]\d+)*/g) ?? [];
  if (!token.length) return NaN;
  if (token.length > 1) return null;
  const t = token[0]!;
  const n = Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(",", "."));
  return Number.isNaN(n) ? null : n;
}

function memenuhi(s: SyaratKonsistensi, jawaban: string, tipe: string): boolean | null {
  let cocok: boolean;
  if (s.nilai) {
    const j = samakan(jawaban);
    // Pilihan ganda disimpan digabung ", " dan pilihannya sendiri boleh berkoma — jangan dipecah.
    cocok = s.nilai.some((n) => (tipe === "multichoice" ? `, ${j}, `.includes(`, ${samakan(n)}, `) : j === samakan(n)));
  } else {
    const n = angkaJawaban(jawaban);
    if (Number.isNaN(n)) return null;
    cocok = n >= (s.min ?? -Infinity) && n <= (s.maks ?? Infinity);
  }
  return s.bukan ? !cocok : cocok;
}

// true = melanggar; false = dinilai dan bersesuaian; null = tak bisa dinilai (pertanyaannya tidak
// dijawab, ditolak, sudah dihapus, atau jawabannya bukan angka).
function melanggar(
  a: AturanKonsistensi,
  nilai: ReadonlyMap<string, string>,
  mentah: ReadonlyMap<string, string>,
  pertanyaan: ReadonlyMap<string, Pertanyaan>,
): boolean | null {
  const ambil = (id: string) => (pertanyaan.has(id) ? nilai.get(id) : undefined);
  if (a.jenis === "pasangan") {
    const hasil = a.syarat.map((s) => {
      const v = ambil(s.pertanyaan);
      if (v !== undefined) return memenuhi(s, v, pertanyaan.get(s.pertanyaan)!.type);
      // "Tidak tahu" yang DIPILIH sebagai syarat ("Tahu program X?" → Tidak tahu) adalah jawaban, bukan
      // penolakan. Selain yang disebut persis itu, penolakan tetap tidak dinilai.
      const asli = pertanyaan.has(s.pertanyaan) ? mentah.get(s.pertanyaan) : undefined;
      return asli !== undefined && s.nilai && !s.bukan && s.nilai.some((n) => samakan(n) === samakan(asli))
        ? true
        : null;
    });
    // Satu syarat yang jelas tidak terpenuhi sudah cukup untuk menyatakan bersesuaian.
    if (hasil.includes(false)) return false;
    return hasil.includes(null) ? null : true;
  }
  if (a.jenis === "rentang") {
    const v = ambil(a.pertanyaan);
    if (v === undefined) return null;
    const n = angkaTunggal(v);
    if (n === null) return null;
    // Hanya jawaban KETIKAN tanpa angka yang janggal; pertanyaan yang tipenya sudah diganti menjadi
    // pilihan atau tanggal tidak bisa dinilai, dan tidak boleh menandai semua respondennya.
    const ketikan = ["number", "text"].includes(pertanyaan.get(a.pertanyaan)!.type);
    return Number.isNaN(n) ? (ketikan ? true : null) : n < a.min || n > a.maks;
  }
  if (a.jenis === "selisih") {
    const [x, y] = a.pertanyaan.map((id) => angkaJawaban(ambil(id) ?? ""));
    return Number.isNaN(x) || Number.isNaN(y) ? null : Math.abs(x! - y!) >= a.min;
  }
  const calon = (teks: unknown) => a.pilihan.findIndex((g) => g.some((n) => samakan(n) === samakan(teks)));
  const dijawab = a.pertanyaan.flatMap((id) => {
    const v = ambil(id);
    const i = v === undefined ? -1 : calon(v);
    if (i < 0) return [];
    const pilihan = (pertanyaan.get(id)!.options as { choices?: unknown } | null | undefined)?.choices;
    return [{ i, ditawarkan: new Set(Array.isArray(pilihan) ? pilihan.map(calon) : []) }];
  });
  let dinilai = false;
  for (const [n, p] of dijawab.entries())
    for (const q of dijawab.slice(n + 1)) {
      if (p.i !== q.i && p.ditawarkan.has(q.i) && q.ditawarkan.has(p.i)) return true;
      dinilai = true;
    }
  return dinilai ? false : null;
}

// Penilai untuk satu survei: [Asesmen Konsistensi, Catatan Konsistensi] per respons. null = survei
// ini tidak punya aturan, jadi kolomnya pun tidak perlu ada. `questions` WAJIB berurutan dan membawa
// options: jawaban di luar jalur percabangan responden disisihkan lebih dulu.
//
// Ambang (docs/RENCANA-ASESMEN-KONSISTENSI.md): ≥2 pelanggaran kuat → Tidak konsisten; 1 kuat atau
// ≥2 lemah → Perlu dicek; selain itu Konsisten. Pelanggaran lemah diberi keterangan di catatan —
// satu pelanggaran lemah tetap berlabel Konsisten, dan tanpa itu catatannya terbaca bertentangan.
//
// Dua-duanya kosong bila tak ada yang bisa dinilai, dan untuk respons yang memang tidak dihitung
// (belum selesai, menolak ikut, ditolak kuota) — syarat yang sama dengan DIHITUNG_KE_KUOTA.
export function penilaiKonsistensi(
  aturan: unknown,
  questions: readonly Pertanyaan[],
): ((r: ResponsDinilai) => [string, string]) | null {
  const daftar = bacaAturanKonsistensi(aturan);
  if (!daftar.length) return null;
  const pertanyaan = new Map(questions.map((q) => [q.id, q]));
  return (r) => {
    if (!r.completedAt || r.consentDitolak || r.ditolakKuotaPada) return ["", ""];
    const mentah = new Map(
      saringJawaban(questions, r.answers)
        .diterima.filter((j) => j.value.trim())
        .map((j) => [j.questionId, j.value]),
    );
    const nilai = new Map([...mentah].filter(([, v]) => !menolakMenjawab(v)));
    let dinilai = 0;
    let kuat = 0;
    const catatan: string[] = [];
    for (const a of daftar) {
      const hasil = melanggar(a, nilai, mentah, pertanyaan);
      if (hasil === null) continue;
      dinilai++;
      if (!hasil) continue;
      if (a.bobot === "kuat") kuat++;
      catatan.push(a.bobot === "kuat" ? a.nama : `${a.nama} (lemah)`);
    }
    if (!dinilai) return ["", ""];
    const lemah = catatan.length - kuat;
    const label =
      kuat >= 2 ? LABEL_KONSISTENSI.buruk : kuat === 1 || lemah >= 2 ? LABEL_KONSISTENSI.cek : LABEL_KONSISTENSI.baik;
    return [label, catatan.join("; ")];
  };
}
