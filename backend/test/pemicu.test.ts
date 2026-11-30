import { describe, it, expect } from "vitest";
import {
  cocokkanPemicu,
  cocokkanPemicuSaluran,
  labelPemicu,
  rapikanLabelPemicu,
  saluranSurveiBoleh,
} from "../src/lib/pemicu.js";

const s = (id: string, triggerKeywords: string[], saluranSurvei = "semua") => ({ id, triggerKeywords, saluranSurvei });

describe("cocokkanPemicu — kata pemicu yang cocok ikut dikembalikan", () => {
  const survei = [s("a", ["isi survei", "survei WA dari Instagram"])];

  it("pesan bawaan QR (tautan wa.me ?text=) memulai survei dan menyebut kata pemicunya", () => {
    expect(cocokkanPemicu("Halo, saya ingin mengisi survei WA dari Instagram", survei)).toEqual({
      survey: survei[0],
      kata: "survei WA dari Instagram",
    });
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
