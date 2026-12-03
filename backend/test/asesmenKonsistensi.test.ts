import { describe, it, expect } from "vitest";
import {
  LABEL_KONSISTENSI,
  angkaJawaban,
  bacaAturanKonsistensi,
  galatAturanKonsistensi,
  penilaiKonsistensi,
  petakanAturan,
  rapikanAturanKonsistensi,
  type AturanKonsistensi,
} from "../src/lib/asesmenKonsistensi.js";
import { menolakMenjawab } from "../src/lib/mutuData.js";
import { questionSchema, surveySchema, galatRujukanAturan } from "../src/routes/surveys.js";
// @ts-expect-error modul JS frontend tanpa tipe
import * as layar from "../../src/lib/aturanKonsistensi.js";

const M = "Menolak menjawab";
const choice = (id: string, ...choices: string[]) => ({ id, type: "choice", options: { choices } });
const Q = [
  choice("puas", "Sangat puas", "Puas", "Tidak puas", "Sangat tidak puas", M),
  { id: "skor", type: "rating", options: { min: 1, max: 10 } },
  choice("lima", "Anies", "Dedi", "Ganjar", "Gibran Rakabuming ", "Prabowo", M),
  choice("ahy", "AHY", "Gibran Rakabuming Raka", "Prabowo", M),
  choice("dedi", "Dedi", "Gibran Rakabuming Raka", "Prabowo", M),
  { id: "umur", type: "number" },
  { id: "isu", type: "multichoice", options: { choices: ["Harga, kualitas", "Korupsi"] } },
];
const K = (id: string, x: Record<string, unknown>) => ({ id, nama: id, bobot: "kuat", ...x }) as AturanKonsistensi;
const PUAS_RENDAH = K("Puas tetapi skor rendah", {
  jenis: "pasangan",
  syarat: [
    { pertanyaan: "puas", nilai: ["Sangat puas", "Puas"] },
    { pertanyaan: "skor", min: 1, maks: 3 },
  ],
});
const CALON = K("Pilihan berubah", {
  jenis: "pilihan-sama",
  pertanyaan: ["lima", "ahy", "dedi"],
  pilihan: [["AHY"], ["Dedi"], ["Anies"], ["Gibran Rakabuming", "Gibran Rakabuming Raka"], ["Prabowo"]],
});
const UMUR = K("Umur tidak wajar", { jenis: "rentang", pertanyaan: "umur", min: 17, maks: 100 });
const JAUH = K("Skor berjauhan", { jenis: "selisih", pertanyaan: ["skor", "umur"], min: 7 });
const lemah = (a: AturanKonsistensi, nama: string) => ({ ...a, id: nama, nama, bobot: "lemah" as const });

const jawab = (o: Record<string, string>) => Object.entries(o).map(([questionId, value]) => ({ questionId, value }));
const nilai = (
  aturan: unknown,
  o: Record<string, string>,
  r: Partial<{ completedAt: Date | null; consentDitolak: boolean; ditolakKuotaPada: Date | null }> = {},
  questions: Parameters<typeof penilaiKonsistensi>[1] = Q,
) =>
  penilaiKonsistensi(aturan, questions)!({
    completedAt: new Date(),
    consentDitolak: false,
    ditolakKuotaPada: null,
    ...r,
    answers: jawab(o),
  });

describe("ambang label", () => {
  const A = { puas: "Sangat puas", skor: "2", umur: "12" };
  it.each([
    ["tidak melanggar", [PUAS_RENDAH, UMUR], { puas: "Puas", skor: "8", umur: "30" }, "Konsisten", ""],
    ["1 lemah", [lemah(PUAS_RENDAH, "L1")], A, "Konsisten", "L1 (lemah)"],
    ["2 lemah", [lemah(PUAS_RENDAH, "L1"), lemah(UMUR, "L2")], A, "Perlu dicek", "L1 (lemah); L2 (lemah)"],
    ["1 kuat", [PUAS_RENDAH], A, "Perlu dicek", "Puas tetapi skor rendah"],
    ["1 kuat + 1 lemah", [PUAS_RENDAH, lemah(UMUR, "L")], A, "Perlu dicek", "Puas tetapi skor rendah; L (lemah)"],
    ["2 kuat", [PUAS_RENDAH, UMUR], A, "Tidak konsisten", "Puas tetapi skor rendah; Umur tidak wajar"],
  ])("%s", (_n, aturan, o, label, catatan) => {
    expect(nilai(aturan, o as unknown as Record<string, string>)).toEqual([label, catatan]);
  });
});

describe("pilihan-sama", () => {
  it("berganti karena pilihannya memang tidak ditawarkan bukan pelanggaran", () => {
    // Paling suka AHY: di simulasi 5 calon AHY tidak ada, jadi ia memilih Gibran.
    expect(nilai([CALON], { lima: "Gibran Rakabuming", ahy: "AHY", dedi: "Gibran Rakabuming Raka" })[0]).toBe(
      "Konsisten",
    );
  });
  it("berganti padahal keduanya ditawarkan = satu pelanggaran, berapa kali pun", () => {
    const o = { lima: "Gibran Rakabuming", ahy: "Prabowo", dedi: "Dedi" };
    expect(nilai([CALON], o)).toEqual(["Perlu dicek", "Pilihan berubah"]);
  });
  it("menolak atau memilih di luar daftar yang dibandingkan: tidak dinilai", () => {
    expect(nilai([CALON], { lima: "Prabowo", ahy: M })).toEqual(["", ""]);
    expect(nilai([CALON], { lima: "Prabowo", ahy: "Ganjar" })).toEqual(["", ""]);
  });
});

describe("pasangan, selisih, rentang", () => {
  it("semua syarat harus terpenuhi; yang tak terjawab atau ditolak tidak pernah melanggar", () => {
    expect(nilai([PUAS_RENDAH], { puas: "Sangat puas", skor: "9" })[0]).toBe("Konsisten");
    expect(nilai([PUAS_RENDAH], { puas: "Sangat puas" })).toEqual(["", ""]);
    expect(nilai([PUAS_RENDAH], { puas: M, skor: "1" })).toEqual(["", ""]);
    expect(nilai([PUAS_RENDAH], { puas: "Sangat puas", skor: "[dilewati]" })).toEqual(["", ""]);
  });
  it("'bukan' membalik jawaban sungguhan saja, dan pilihan ganda berkoma tidak dipecah", () => {
    const a = K("x", {
      jenis: "pasangan",
      syarat: [
        { pertanyaan: "isu", nilai: ["Harga, kualitas"] },
        { pertanyaan: "puas", nilai: ["Puas"], bukan: true },
      ],
    });
    expect(nilai([a], { isu: "Korupsi, Harga, kualitas", puas: "Tidak puas" })[0]).toBe("Perlu dicek");
    expect(nilai([a], { isu: "Korupsi", puas: "Tidak puas" })[0]).toBe("Konsisten");
    expect(nilai([a], { isu: "Harga, kualitas", puas: M })).toEqual(["", ""]);
  });
  it("angka di awal jawaban dibaca; rentang menandai yang bukan angka, selisih tidak", () => {
    expect([
      angkaJawaban("25 tahun"),
      angkaJawaban("017"),
      angkaJawaban("10 - sangat puas"),
      angkaJawaban("7,5"),
    ]).toEqual([25, 17, 10, 7.5]);
    for (const t of ["", "dua lima", "0812-3456", "20-30"]) expect(angkaJawaban(t), t).toBeNaN();
    expect(nilai([UMUR], { umur: "dua lima" })[0]).toBe("Perlu dicek");
    expect(nilai([UMUR], { umur: "1998" })[0]).toBe("Perlu dicek");
    expect(nilai([UMUR], { umur: "17" })[0]).toBe("Konsisten");
    expect(nilai([JAUH], { skor: "2", umur: "dua" })).toEqual(["", ""]);
    expect(nilai([JAUH], { skor: "2", umur: "9" })[0]).toBe("Perlu dicek");
    expect(nilai([JAUH], { skor: "3", umur: "9" })[0]).toBe("Konsisten");
  });
});

describe("angka wajar & Tidak tahu", () => {
  const ber = (type: string) => [{ id: "umur", type }];
  const rupiah = K("r", { jenis: "rentang", pertanyaan: "umur", min: 100_000, maks: 100_000_000 });
  it("angka di mana pun dalam jawaban ketikan dan titik ribuan dibaca", () => {
    for (const t of ["Umur 32", "Umur saya 32 tahun", "Usia: 45 thn"])
      expect(nilai([UMUR], { umur: t }, {}, ber("text"))[0], t).toBe("Konsisten");
    for (const t of ["2.500.000", "Rp 2.500.000", "500.000"])
      expect(nilai([rupiah], { umur: t }, {}, ber("text"))[0], t).toBe("Konsisten");
    expect(nilai([UMUR], { umur: "Umur saya 12" }, {}, ber("text"))[0]).toBe("Perlu dicek");
  });
  it("tanggal, kelompok umur, dan pertanyaan yang tipenya diganti tidak dinilai", () => {
    expect(nilai([UMUR], { umur: "25/05/1990" }, {}, ber("text"))).toEqual(["", ""]);
    for (const [t, v] of [
      ["choice", "26-40"],
      ["choice", "Dewasa"],
      ["date", "1990-05-12"],
    ] as const)
      expect(nilai([UMUR], { umur: v }, {}, ber(t)), v).toEqual(["", ""]);
  });
  it("'Tidak tahu' yang dipilih sebagai syarat adalah jawaban; selain itu tetap tidak dinilai", () => {
    const q = [choice("tahu", "Tahu", "Tidak tahu"), { id: "skor", type: "rating" }];
    const a = (nilaiTahu: string, bukan = false) =>
      K("x", {
        jenis: "pasangan",
        syarat: [
          { pertanyaan: "tahu", nilai: [nilaiTahu], ...(bukan ? { bukan } : {}) },
          { pertanyaan: "skor", min: 9 },
        ],
      });
    expect(nilai([a("Tidak tahu")], { tahu: "Tidak tahu", skor: "10" }, {}, q)[0]).toBe("Perlu dicek");
    expect(nilai([a("Tahu", true)], { tahu: "Tidak tahu", skor: "10" }, {}, q)).toEqual(["", ""]);
  });
});

describe("yang tidak dinilai", () => {
  const A = { umur: "12" };
  it("belum selesai, menolak ikut, ditolak kuota", () => {
    expect(nilai([UMUR], A, { completedAt: null })).toEqual(["", ""]);
    expect(nilai([UMUR], A, { consentDitolak: true })).toEqual(["", ""]);
    expect(nilai([UMUR], A, { ditolakKuotaPada: new Date() })).toEqual(["", ""]);
  });
  it("jawaban di luar jalur percabangan, dan pertanyaan yang sudah dihapus", () => {
    const cabang = [
      { id: "ikut", type: "boolean", options: { branches: [{ value: "Tidak", goto: "end" }] } },
      { id: "umur", type: "number" },
    ];
    expect(nilai([UMUR], { ikut: "Tidak", umur: "12" }, {}, cabang)).toEqual(["", ""]);
    expect(nilai([UMUR], { ikut: "Ya", umur: "12" }, {}, cabang)[0]).toBe("Perlu dicek");
    expect(nilai([UMUR], A, {}, [])).toEqual(["", ""]);
  });
  it("baris jawaban ganda: yang terakhir menang", () => {
    const r = penilaiKonsistensi([UMUR], Q)!;
    const dasar = { completedAt: new Date(), consentDitolak: false, ditolakKuotaPada: null };
    const answers = [
      { questionId: "umur", value: "12" },
      { questionId: "umur", value: "21" },
    ];
    expect(r({ ...dasar, answers })[0]).toBe("Konsisten");
  });
  it("survei tanpa aturan, atau JSON rusak → null, tidak melempar", () => {
    for (const a of [null, undefined, [], "x", { a: 1 }, [null], [{ nama: "x" }]])
      expect(penilaiKonsistensi(a, Q), JSON.stringify(a)).toBeNull();
  });
});

describe("galatAturanKonsistensi — backend dan layar memutuskan sama", () => {
  const ubah = (a: AturanKonsistensi, x: Record<string, unknown>) => [{ ...a, ...x }];
  const kasus: [string, unknown, boolean][] = [
    ["semua jenis sah", [PUAS_RENDAH, CALON, UMUR, JAUH], true],
    ["angka berupa teks berkoma", ubah(JAUH, { min: "6,5" }), true],
    ["satu batas saja", ubah(PUAS_RENDAH, { syarat: [{ pertanyaan: "a", min: "", maks: 3 }, { pertanyaan: "b", nilai: ["x"] }] }), true], // prettier-ignore
    ["bukan daftar", {}, false],
    ["nama kosong", ubah(UMUR, { nama: " " }), false],
    ["nama terlalu panjang", ubah(UMUR, { nama: "x".repeat(81) }), false],
    ["nama berawalan rumus", ubah(UMUR, { nama: "-Umur" }), false],
    ["nama bertitik koma", ubah(UMUR, { nama: "a; b" }), false],
    ["nama kembar", [UMUR, { ...JAUH, nama: "umur TIDAK wajar" }], false],
    ["id kembar", [UMUR, { ...JAUH, id: UMUR.id }], false],
    ["bobot asing", ubah(UMUR, { bobot: "sedang" }), false],
    ["jenis asing", ubah(UMUR, { jenis: "x" }), false],
    ["min > maks", ubah(UMUR, { min: 100, maks: 17 }), false],
    ["rentang tanpa batas", ubah(UMUR, { min: "" }), false],
    ["pertanyaan sama dua kali", ubah(JAUH, { pertanyaan: ["skor", "skor"] }), false],
    ["pertanyaan belum dipilih", ubah(JAUH, { pertanyaan: ["skor", ""] }), false],
    [
      "syarat tanpa isi",
      ubah(PUAS_RENDAH, { syarat: [{ pertanyaan: "a" }, { pertanyaan: "b", nilai: ["x"] }] }),
      false,
    ],
    ["jawaban kosong", ubah(PUAS_RENDAH, { syarat: [{ pertanyaan: "a", nilai: [] }, { pertanyaan: "b", nilai: ["x"] }] }), false], // prettier-ignore
    ["nama calon di dua pilihan", ubah(CALON, { pilihan: [["A", "B"], ["b"]] }), false],
    ["satu pilihan", ubah(CALON, { pilihan: [["A"]] }), false],
    ["terlalu banyak", Array.from({ length: 31 }, (_, i) => ({ ...UMUR, id: `i${i}`, nama: `n${i}` })), false],
  ];
  it.each(kasus)("%s", (_n, a, sah) => {
    expect(galatAturanKonsistensi(a) === null).toBe(sah);
    expect(layar.galatAturanKonsistensi(a)).toBe(galatAturanKonsistensi(a));
  });
  it("label di layar sama dengan yang dikirim backend", () => {
    expect(layar.LABEL_KONSISTENSI).toEqual(LABEL_KONSISTENSI);
  });
});

describe("penyimpanan", () => {
  it("dirapikan: spasi, angka, dan kunci asing", () => {
    expect(rapikanAturanKonsistensi([{ ...UMUR, nama: " Umur  aneh ", min: "17", maks: "99,5", asing: 1 }])).toEqual([
      { id: UMUR.id, nama: "Umur aneh", bobot: "kuat", jenis: "rentang", pertanyaan: "umur", min: 17, maks: 99.5 },
    ]);
  });
  it("petakanAturan: semua jenis ikut pindah; pertanyaan hilang melepas aturannya", () => {
    const peta = new Map(Q.map((q) => [q.id, `${q.id}-baru`]));
    const baru = petakanAturan([PUAS_RENDAH, CALON, UMUR, JAUH], peta);
    expect(JSON.stringify(baru)).toBe(
      JSON.stringify(bacaAturanKonsistensi([PUAS_RENDAH, CALON, UMUR, JAUH])).replace(
        /"(puas|skor|lima|ahy|dedi|umur)"/g,
        '"$1-baru"',
      ),
    );
    peta.delete("dedi");
    peta.delete("skor");
    const sisa = petakanAturan([PUAS_RENDAH, CALON, UMUR, JAUH], peta);
    expect(sisa.map((a) => a.id)).toEqual([CALON.id, UMUR.id]);
    expect(sisa[0]).toMatchObject({ pertanyaan: ["lima-baru", "ahy-baru"] });
    peta.delete("ahy");
    expect(petakanAturan([CALON], peta)).toEqual([]);
  });
  it("skema survei: diterima, null diterima, rusak ditolak, dan tidak muncul sendiri di PUT", () => {
    const s = (a: unknown) => surveySchema.partial().safeParse({ aturanKonsistensi: a });
    expect(s([UMUR]).data?.aturanKonsistensi).toEqual([UMUR]);
    expect(s(null).data?.aturanKonsistensi).toBeNull();
    expect(s([{ ...UMUR, nama: "" }]).success).toBe(false);
    expect("aturanKonsistensi" in surveySchema.partial().parse({})).toBe(false);
    expect(questionSchema.parse({ text: "x", kunci: "t1" }).kunci).toBe("t1");
  });
  it("rujukan ke pertanyaan di luar survei ditolak dengan menyebut aturannya", () => {
    expect(galatRujukanAturan([UMUR], new Set(["umur"]))).toBeNull();
    expect(galatRujukanAturan([UMUR], new Set(["lain"]))).toContain("Umur tidak wajar");
    expect(galatRujukanAturan(null, new Set())).toBeNull();
  });
});

describe("menolakMenjawab", () => {
  it("pilihan gabungan dan tulisan lain ikut dikenali; jawaban sungguhan tidak", () => {
    for (const t of ["Menolak jawab", "Tidak tahu/menolak menjawab  ", "Tidak tahu/Tidak jawab", "[dilewati]"])
      expect(menolakMenjawab(t), t).toBe(true);
    for (const t of ["", "Tidak ada", "Partai lainnya", "Tidak tahu/Ya"]) expect(menolakMenjawab(t), t).toBe(false);
  });
});
