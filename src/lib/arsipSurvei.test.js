import { describe, it, expect } from "vitest";
import { kelompokkanArsip, layakDiarsipkan, periodeSurvei, pilihanSurvei } from "./arsipSurvei";

const s = (title, x = {}) => ({ id: title, title, status: "closed", createdAt: "2026-11-28T03:00:00Z", ...x });

describe("periodeSurvei", () => {
  it.each([
    ["Survei Nasional Online Populi Center Desember I 2026", 2026, 11],
    ["Survei Nasional Online Populi Center 15-20 Oktober 2026", 2026, 9],
    ["Survei 1-4 November 2026", 2026, 10],
    ["Survei 28 Desember 2026 - 2 Januari 2027", 2026, 11],
    ["2027 Survei Januari", 2027, 0],
    ["Survei Okt 2025", 2025, 9],
  ])("%s", (judul, tahun, bulan) => {
    expect(periodeSurvei(s(judul))).toEqual({ tahun, bulan });
  });
  it("tanpa bulan atau tanpa tahun di judul: tanggal dibuat; tanpa tanggal pun tidak galat", () => {
    for (const j of ["Survei Pilkada", "Survei Maret", "Evaluasi 2024", "Survei marketing 2024"])
      expect(periodeSurvei(s(j)), j).toEqual({ tahun: 2026, bulan: 10 });
    expect(periodeSurvei({ title: null, createdAt: null }).tahun).toBeTypeOf("number");
    expect(periodeSurvei({})).toEqual({ tahun: 0, bulan: 0 });
  });
});

describe("kelompok, saran, dan pilihan", () => {
  const daftar = [
    s("Desember II 2026"),
    s("Desember I 2026"),
    s("Oktober 2026"),
    s("Maret 2025"),
    s("Januari 2027", { status: "active" }),
  ];
  it("tahun dan bulan terbaru dulu, urutan di dalam bulan tetap", () => {
    const k = kelompokkanArsip(daftar);
    expect(k.map((t) => [t.tahun, t.jumlah])).toEqual([
      [2027, 1],
      [2026, 3],
      [2025, 1],
    ]);
    expect(k[1].bulan.map((b) => [b.nama, b.survei.map((x) => x.id)])).toEqual([
      ["Desember", ["Desember II 2026", "Desember I 2026"]],
      ["Oktober", ["Oktober 2026"]],
    ]);
  });
  it("saran ganti tahun: hanya yang ditutup, tahun lalu, dan belum diarsipkan", () => {
    const x = [
      ...daftar,
      s("Juni 2026", { status: "draft" }),
      s("Juli 2026", { diarsipkanPada: "2027-01-01" }),
      s("Februari 2027"),
    ];
    const id = (t) => layakDiarsipkan(x, new Date(t)).map((y) => y.id);
    expect(id("2027-01-05T05:00:00Z")).toEqual(["Desember II 2026", "Desember I 2026", "Oktober 2026", "Maret 2025"]);
    expect(id("2026-12-10T05:00:00Z")).toEqual(["Maret 2025"]);
  });
  it("pilihan survei: arsip dikelompokkan per tahun di bawah yang lain", () => {
    const x = [
      s("Desember I 2026"),
      s("Oktober 2026", { diarsipkanPada: "x" }),
      s("Mei 2025", { diarsipkanPada: "x" }),
    ];
    expect(pilihanSurvei(x, (y) => y.title)).toEqual([
      { value: "Desember I 2026", label: "Desember I 2026" },
      { label: "Arsip 2026", options: [{ value: "Oktober 2026", label: "Oktober 2026" }] },
      { label: "Arsip 2025", options: [{ value: "Mei 2025", label: "Mei 2025" }] },
    ]);
  });
});
