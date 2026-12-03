import { describe, it, expect } from "vitest";
import { bungkusBaris, namaBerkas, nomorWa, petunjukBawaan, tampilNomor, tautanWa, teksSebar } from "./bahanStory.js";

describe("nomor dan tautan", () => {
  it("menerima bentuk nomor yang lazim", () => {
    for (const n of ["+62 812-3456-7890", "0812 3456 7890", "81234567890", "6281234567890"])
      expect(nomorWa(n)).toBe("6281234567890");
    for (const n of ["", null, undefined, "12345", "abc", "1".repeat(16)]) expect(nomorWa(n)).toBe("");
    expect(tampilNomor("6281234567890")).toBe("+62 812-3456-7890");
    expect(tampilNomor("15551234567")).toBe("+15551234567");
  });
  it("isi pesan tautan persis kata pemicunya, tanpa huruf yang memutus tautan", () => {
    const kata = "Halo, saya ingin (ikut) survei 'WA'!";
    const t = tautanWa("628123", kata);
    expect(new URL(t).searchParams.get("text")).toBe(kata);
    expect(t).not.toMatch(/[\s()'!*]/);
  });
  it("teks sebar menaruh tautan di baris sendiri", () => {
    expect(teksSebar({ judul: "Survei", keterangan: " ± 5 menit ", tautan: "https://x" })).toBe(
      "Survei\n± 5 menit\n\nKetuk untuk ikut:\nhttps://x",
    );
    expect(teksSebar({ judul: "", keterangan: "", tautan: "https://x" })).toBe("Ketuk untuk ikut:\nhttps://x");
  });
  it("petunjuk dan nama berkas menurut label", () => {
    expect(petunjukBawaan("Story IG Sari")).toMatch(/stiker/);
    expect(petunjukBawaan("Story WA Budi")).not.toMatch(/stiker/);
    expect(petunjukBawaan("QR post Instagram")).not.toMatch(/stiker/);
    expect(namaBerkas("Story WA Budi")).toBe("story-wa-budi.png");
    expect(namaBerkas("???")).toBe("story.png");
  });
});

describe("bungkusBaris", () => {
  const ukur = (t) => t.length;
  it("memecah di spasi dan menghormati baris baru", () => {
    expect(bungkusBaris("satu dua tiga\nempat", 8, 9, ukur)).toEqual(["satu dua", "tiga", "empat"]);
    expect(bungkusBaris("  ", 8, 3, ukur)).toEqual([]);
  });
  it("kata yang terlalu panjang dipenggal, tidak keluar gambar", () => {
    const b = bungkusBaris("a pemerintahan b", 5, 9, ukur);
    expect(b).toEqual(["a", "pemer", "intah", "an b"]);
  });
  it("kelebihan baris dipotong dengan elipsis yang tetap muat", () => {
    expect(bungkusBaris("satu dua tiga empat", 8, 1, ukur)).toEqual(["satu du…"]);
    expect(bungkusBaris("satu dua tiga empat", 8, 2, ukur)).toEqual(["satu dua", "tiga…"]);
  });
});
