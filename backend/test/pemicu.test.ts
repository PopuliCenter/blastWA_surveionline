import { describe, it, expect } from "vitest";
import {
  cocokkanPemicu,
  cocokkanPemicuSaluran,
  labelPemicu,
  rapikanLabelPemicu,
  saluranSurveiBoleh,
} from "../src/lib/pemicu.js";
import { isSetuju } from "../src/lib/kosakata.js";
import { PESAN_SURVEI_BERAKHIR_BAWAAN, teksAjakanSurvei, teksSurveiBerakhir } from "../src/lib/ajakanSurvei.js";
// @ts-expect-error modul JS frontend tanpa tipe
import { PESAN_SURVEI_BERAKHIR_BAWAAN as BAWAAN_EDITOR } from "../../src/pages/survey/constants.js";

const s = (id: string, triggerKeywords: string[], saluranSurvei = "semua") => ({ id, triggerKeywords, saluranSurvei });

describe("cocokkanPemicu — kata pemicu yang cocok ikut dikembalikan", () => {
  const survei = [s("a", ["isi survei", "survei WA dari Instagram"])];

  it("pesan bawaan QR (tautan wa.me ?text=) memulai survei dan menyebut kata pemicunya", () => {
    expect(cocokkanPemicu("Halo, saya ingin mengisi survei WA dari Instagram", survei)).toEqual({
      survey: survei[0],
      kata: "survei WA dari Instagram",
    });
  });

  it("kata pemicu umum yang lebih dulu di daftar TIDAK menelan kata pemicu QR yang memuatnya", () => {
    // Kejadian nyata: daftar ["isi", "survei", …, "survei WA dari Instagram"] → penandanya "survei".
    const QR = "Halo, saya ingin mengisi survei WA dari Instagram";
    const daftar = [s("a", ["isi", "survei", "survei WA dari Instagram"])];
    expect(cocokkanPemicu(QR, daftar)?.kata).toBe("survei WA dari Instagram");
    // Lintas survei pun: kata yang memuat kata survei lain menang.
    const dua = [s("umum", ["survei"]), s("qr", ["survei WA dari Instagram"])];
    expect(cocokkanPemicu(QR, dua)?.survey.id).toBe("qr");
    // Pesan biasa tetap memakai kata pemicu umumnya.
    expect(cocokkanPemicu("saya mau ikut survei", daftar)?.kata).toBe("survei");
  });

  it("kata yang tidak saling memuat: urutan lama yang menentukan, bukan panjangnya", () => {
    // Survei khas "pilkada" di depan tidak boleh kalah oleh kata umum "isi survei" survei lain.
    const dua = [s("pilkada", ["pilkada"]), s("umum", ["isi survei"])];
    expect(cocokkanPemicu("isi survei pilkada", dua)?.survey.id).toBe("pilkada");
    // Dalam satu survei: penanda khas yang sengaja ditaruh paling depan tetap dipakai.
    expect(cocokkanPemicu("isi survei pilkada", [s("a", ["pilkada", "isi survei"])])?.kata).toBe("pilkada");
    expect(cocokkanPemicu("isi survei ig", [s("a", ["ig", "survei"])])?.kata).toBe("ig");
    // Kode pendek di QR survei lain ("UMKM") tidak kalah oleh kata umum yang lebih panjang hurufnya.
    const umkm = [s("umkm", ["umkm"]), s("umum", ["isi", "survei"])];
    expect(cocokkanPemicu("Halo, saya ingin mengisi survei UMKM", umkm)?.survey.id).toBe("umkm");
    // Tanda hubung tidak membuat kata terhitung lebih "khas".
    expect(cocokkanPemicu("mau e-survei pilkada", [s("p", ["pilkada"]), s("e", ["e-survei"])])?.survey.id).toBe("p");
  });

  it("survei ditutup: yang terbaru (paling depan) tetap didahulukan bila kata pemicunya tidak saling memuat", () => {
    const tutup = [s("baru", ["isi survei"]), s("lama", ["survei pilkada"])];
    expect(cocokkanPemicu("saya mau isi survei pilkada", tutup)?.survey.id).toBe("baru");
  });

  it("persis sama → cocok; pertanyaan tentang survei → tidak", () => {
    expect(cocokkanPemicu("ISI SURVEI", survei)?.kata).toBe("isi survei");
    expect(cocokkanPemicu("cara isi survei gimana?", survei)).toBeNull();
  });
});

describe("saluran survei", () => {
  it("nilai tak dikenal dibaca 'semua'", () => {
    expect(saluranSurveiBoleh("semua", "instagram")).toBe(true);
    expect(saluranSurveiBoleh(undefined, "whatsapp")).toBe(true);
    expect(saluranSurveiBoleh("whatsapp", "instagram")).toBe(false);
    expect(saluranSurveiBoleh("instagram", "instagram")).toBe(true);
  });

  it("kata pemicu survei 'WhatsApp saja' yang masuk lewat DM Instagram → diam", () => {
    const daftar = [s("wa", ["isi survei"], "whatsapp")];
    expect(cocokkanPemicuSaluran("isi survei", daftar, "instagram")).toEqual({ diam: true });
    expect(cocokkanPemicuSaluran("isi survei", daftar, "whatsapp")).toMatchObject({ kata: "isi survei" });
  });

  it("kata yang sama di survei WA saja dan IG saja: survei milik saluran pengirim yang dimulai", () => {
    const daftar = [s("wa", ["isi survei"], "whatsapp"), s("ig", ["isi survei"], "instagram")];
    expect(cocokkanPemicuSaluran("isi survei", daftar, "instagram")).toMatchObject({ survey: { id: "ig" } });
    expect(cocokkanPemicuSaluran("isi survei", daftar, "whatsapp")).toMatchObject({ survey: { id: "wa" } });
  });

  it("pesan biasa yang tidak cocok kata pemicu mana pun tetap null (jatuh ke Auto Reply)", () => {
    expect(cocokkanPemicuSaluran("halo", [s("wa", ["isi survei"], "whatsapp")], "instagram")).toBeNull();
  });
});

describe("kamus ejaan — hanya bila tidak ada kata pemicu yang cocok harfiah", () => {
  const cari = (teks: string, daftar: ReturnType<typeof s>[], saluran: "whatsapp" | "instagram" = "whatsapp") =>
    cocokkanPemicuSaluran(teks, daftar, saluran);

  it("salah eja survei/kuesioner tetap memulai survei", () => {
    const daftar = [s("a", ["isi survei"])];
    for (const t of ["isi survay", "Isi servei", "mau isi survey kak", "isi quisioner", "saya mau isi kuisioner"])
      expect(cari(t, daftar), t).toMatchObject({ kata: "isi survei" });
    expect(cari("isi quisioner", [s("a", ["isi kuesioner"])])).toMatchObject({ kata: "isi kuesioner" });
  });

  it("kata yang ditulis tim menang atas kamus: survei, penanda, dan 'diam' tidak berubah", () => {
    const daftar = [s("umum", ["survei"]), s("kuesioner", ["isi kuesioner"])];
    expect(cari("mau isi kuesioner", daftar)).toMatchObject({ survey: { id: "kuesioner" } });
    expect(cari("mau isi quisioner", daftar)).toMatchObject({ survey: { id: "kuesioner" } });
    const ig = [s("wa", ["survei"], "whatsapp"), s("ig", ["isi kuesioner"], "instagram")];
    expect(cari("isi kuesioner", ig)).toEqual({ diam: true });
  });

  it("pertanyaan, penolakan, dan kata politik tidak ikut memulai", () => {
    const daftar = [s("a", ["survei"])];
    for (const t of ["kuesioner apa ini?", "sudah isi kuisioner", "soal hak angket DPR", "hasil polling"])
      expect(cari(t, daftar), t).toBeNull();
  });
});

describe("isSetuju", () => {
  it("jawaban setuju yang lazim", () => {
    for (const t of [
      "Ya",
      "YAAA",
      "iya kak",
      "mau",
      "Boleh min",
      "ok",
      "okee",
      "Balas YA",
      "Baik, saya bersedia",
      "dengan senang hati",
      "mau ikut surveynya",
      "Ya, saya mau isi surveinya",
      "mulai surveinya",
      "mau isi lagi",
      "boleh kirim lagi saya isi",
      "ikut aja",
      "siap",
      "saya mau ikut survey baru",
      "*YA*",
    ])
      expect(isSetuju(t), t).toBe(true);
  });
  it("bukan persetujuan", () => {
    for (const t of [
      "",
      "👍",
      "tidak",
      "tidak mau",
      "ga ikut",
      "ya tapi nanti",
      "ya sudah",
      "iya kak lagi isi",
      "iya saya baru ngisi",
      "Saya baru saja ikut kak",
      "Iya kak saya baru saja isi",
      "baru aja ikut",
      "surveinya",
      "boleh tahu hadiahnya",
      "ikut apa",
      "ya?",
      "survei",
      "kak",
      "terima kasih",
    ])
      expect(isSetuju(t), t).toBe(false);
  });
});

describe("pesan survei berakhir & ajakan", () => {
  it("menyebut survei yang dijawab; tanpa jawaban baru teksnya tetap", () => {
    expect(teksSurveiBerakhir(null)).toBe(PESAN_SURVEI_BERAKHIR_BAWAAN);
    expect(teksSurveiBerakhir("Khusus.")).toBe("Khusus.");
    expect(teksSurveiBerakhir("Khusus.", "Survei *A*")).toBe(
      "Khusus.\n\nJawaban yang baru Anda kirim adalah untuk *Survei A*.",
    );
    expect(teksSurveiBerakhir("", "Survei A")).toContain("untuk *Survei A*. Survei tersebut sudah berakhir");
  });
  it("teks bawaan di editor survei sama dengan yang dikirim backend", () => {
    expect(BAWAAN_EDITOR).toBe(PESAN_SURVEI_BERAKHIR_BAWAAN);
  });
  it("langkah ajakan mengikuti cara mengisinya", () => {
    const a = teksAjakanSurvei({ judul: "Survei B", kata: "survey", formulir: true });
    expect(a).toContain("1. Balas *YA* atau *survey*");
    expect(a).toContain("Formulir yang lama tidak perlu diisi lagi.");
    expect(teksAjakanSurvei({ judul: "Survei B", kata: "survey", formulir: false })).not.toContain("ormulir");
  });
});

describe("label penanda", () => {
  it("dicari tanpa peduli huruf besar/kecil; kosong → null", () => {
    const peta = { "survei wa dari instagram": "QR post Instagram", "isi survei": "  " };
    expect(labelPemicu(peta, "Survei WA dari Instagram")).toBe("QR post Instagram");
    expect(labelPemicu(peta, "isi survei")).toBeNull();
    expect(labelPemicu(null, "isi survei")).toBeNull();
  });

  it("label kata pemicu yang sudah dihapus dibuang saat disimpan", () => {
    const peta = { "isi survei": "Umum", "kata lama": "Poster" };
    expect(rapikanLabelPemicu(peta, ["Isi Survei"])).toEqual({ "isi survei": "Umum" });
  });
});
