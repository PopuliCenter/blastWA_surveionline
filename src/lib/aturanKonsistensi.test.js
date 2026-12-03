import { describe, it, expect } from "vitest";
import {
  galatAturanKonsistensi,
  lepasPertanyaan,
  pertanyaanAturan,
  pilihanJawaban,
  pilihanTakTerpakai,
  saranAturan,
  sesuaikanAturan,
} from "./aturanKonsistensi";

const M = "Menolak menjawab";
const choice = (text, ...choices) => ({ text, type: "choice", options: { choices } });
const skor = (text) => ({ text, type: "rating", options: { min: 1, max: 10 } });
const S4 = ["Sangat setuju", "Setuju", "Tidak setuju", "Sangat tidak setuju", M];
const SIMULASI = "Jika pemilihan dilakukan hari ini dan calonnya";

// Susunan instrumen Survei Online Blast WA Desember I 2026 (yang relevan).
const INSTRUMEN = [
  { text: "Mohon sebutkan nama Anda", type: "text" },
  { text: "Umur", type: "number" },
  choice(
    "Dibandingkan dengan dua tahun lalu, bagaimana penghasilan rumah tangga Anda saat ini?",
    "Jauh meningkat",
    "Sedikit meningkat",
    "Sedikit menurun",
    "Sangat menurun",
    M,
  ),
  skor("Dari skala 1 sampai 10, seberapa percaya Anda dengan Presiden"),
  skor("Dari skala 1 sampai 10, seberapa percaya Anda dengan Kepolisian Republik Indonesia (Polri)"),
  skor("Dari skala 1 sampai 10, seberapa percaya Anda dengan Tentara Nasional Indonesia (TNI)"),
  skor(
    "Dari skala 1 sampai 10 (1 sangat tidak puas, 10 sangat puas), seberapa puas Anda dengan Program Makan Bergizi Gratis?",
  ),
  choice("Seberapa setuju atau tidak setuju Anda dengan cara Presiden Prabowo dalam mengelola MBG?", ...S4),
  skor("Dari skala 1 sampai 10, seberapa puas Anda dengan Program Koperasi Desa Merah Putih?"),
  choice("Seberapa setuju Anda dengan cara Presiden Prabowo dalam mengelola Koperasi Desa Merah Putih?", ...S4),
  choice(
    "Sampai dengan hari ini, seberapa puas atau tidak puas Anda dengan kinerja Pemerintahan Prabowo?",
    "Sangat puas",
    "Puas",
    "Tidak puas",
    "Sangat tidak puas",
    M,
  ),
  skor("Dari skala 1 sampai 10, seberapa puas Anda dengan kinerja Prabowo Subianto sebagai Presiden?"),
  choice(
    `${SIMULASI} ialah tokoh-tokoh berikut ini, siapakah yang akan Anda pilih sebagai Presiden?`,
    "Anies Baswedan",
    "Dedi Mulyadi",
    "Gibran Rakabuming ",
    "Prabowo Subianto",
    M,
  ),
  choice(
    `${SIMULASI} tiga tokoh berikut, siapakah yang akan Anda pilih sebagai Presiden?`,
    "Agus Harimurti Yudhoyono",
    "Gibran Rakabuming Raka",
    "Prabowo Subianto",
    M,
  ),
  choice(
    `${SIMULASI} ialah tiga tokoh berikut, siapakah yang akan Anda pilih sebagai Presiden?`,
    "Dedi Mulyadi",
    "Gibran Rakabuming Raka",
    "Prabowo Subianto",
    M,
  ),
  choice(
    `${SIMULASI} ialah tokoh-tokoh berikut ini, siapakah yang akan Anda pilih sebagai Wakil Presiden?`,
    "Anies Baswedan",
    "Dedi Mulyadi",
    "Gibran Rakabuming",
    "Sugiono",
    M,
  ),
].map((q, i) => ({ ...q, id: `q${i + 1}` }));

describe("saranAturan pada instrumen Desember", () => {
  const usul = saranAturan(INSTRUMEN);
  it("mengusulkan umur, tiga pasangan skala-skor dua arah, dan satu grup simulasi presiden", () => {
    expect(usul.map((a) => [a.jenis, pertanyaanAturan(a).join()])).toEqual([
      ["rentang", "q2"],
      ["pasangan", "q8,q7"],
      ["pasangan", "q8,q7"],
      ["pasangan", "q10,q9"],
      ["pasangan", "q10,q9"],
      ["pasangan", "q11,q12"],
      ["pasangan", "q11,q12"],
      ["pilihan-sama", "q13,q14,q15"],
    ]);
  });
  it("usulannya langsung sah disimpan, dan nama calon yang ditulis berbeda sudah digabung", () => {
    expect(galatAturanKonsistensi(usul)).toBeNull();
    expect(usul.at(-1).pilihan).toEqual([
      ["Dedi Mulyadi"],
      ["Gibran Rakabuming", "Gibran Rakabuming Raka"],
      ["Prabowo Subianto"],
    ]);
    expect(usul[1]).toMatchObject({
      syarat: [
        { pertanyaan: "q8", nilai: ["Sangat setuju"] },
        { pertanyaan: "q7", min: 1, maks: 2 },
      ],
    });
  });
  it("tidak mengusulkan ulang yang sudah ditambahkan, walau nama dan batasnya disunting", () => {
    const sunting = usul.map((a, i) => ({
      ...a,
      id: `k${i}`,
      nama: `Aturan ${i}`,
      ...(a.jenis === "rentang" ? { min: 15 } : {}),
    }));
    expect(saranAturan(INSTRUMEN, sunting)).toEqual([]);
    expect(saranAturan(INSTRUMEN, sunting.slice(1)).map((a) => a.jenis)).toEqual(["rentang"]);
  });
  it("skala yang ujung bawahnya positif dan survei tanpa pasangan: tidak ada usulan", () => {
    const terbalik = INSTRUMEN.map((q) =>
      q.type === "rating" ? { ...q, options: { ...q.options, minLabel: "Sangat puas" } } : q,
    );
    expect(saranAturan(terbalik).filter((a) => a.jenis === "pasangan")).toEqual([]);
    expect(saranAturan([])).toEqual([]);
    expect(saranAturan([{ id: "a", text: "Alasan?", type: "text" }])).toEqual([]);
  });
});

describe("lepasPertanyaan & pilihanJawaban", () => {
  it("pilihan-sama kehilangan satu anggota; aturan lain dan grup yang tinggal dua dilepas", () => {
    const usul = saranAturan(INSTRUMEN);
    const satu = lepasPertanyaan(usul, "q14");
    expect(satu.dilepas).toBe(0);
    expect(satu.aturan.at(-1).pertanyaan).toEqual(["q13", "q15"]);
    expect(lepasPertanyaan(satu.aturan, "q13").dilepas).toBe(1);
    expect(lepasPertanyaan(usul, "q8")).toMatchObject({ dilepas: 2 });
  });
  it("pertanyaan angka dan teks tidak punya pilihan", () => {
    expect(pilihanJawaban({ type: "boolean" })).toEqual(["Ya", "Tidak"]);
    expect(pilihanJawaban({ type: "rating" })).toBeNull();
    expect(pilihanJawaban(undefined)).toBeNull();
  });
});

describe("saranAturan tidak menuduh responden jujur", () => {
  const ber = (...qs) => qs.map((q, i) => ({ ...q, id: `x${i}` }));
  const jenis = (...qs) => saranAturan(ber(...qs)).map((a) => a.jenis);
  const CALON = ["Anies", "Dedi", "Prabowo", M];
  const pilih = (t) => choice(t, ...CALON);
  const puas = (t) => choice(t, "Sangat puas", "Puas", "Tidak puas", "Sangat tidak puas", M);

  it.each([
    [
      "menolak calon",
      "siapakah yang akan Anda pilih sebagai Presiden?",
      "siapakah yang TIDAK akan Anda pilih sebagai Presiden?",
    ],
    [
      "presiden vs wapres",
      "siapakah yang akan Anda pilih sebagai Presiden?",
      "siapakah yang akan Anda pilih sebagai Wapres?",
    ],
    [
      "2024 vs sekarang",
      "Siapakah calon presiden yang Anda pilih pada Pilpres 2024?",
      "Siapakah calon presiden yang Anda pilih pada Pilpres hari ini?",
    ],
    [
      "pilihan pertama vs kedua",
      "Siapa calon presiden pilihan pertama Anda?",
      "Siapa calon presiden pilihan kedua Anda?",
    ],
  ])("pilihan orang yang wajar berbeda: %s", (_n, a, b) => {
    expect(jenis(pilih(a), pilih(b))).toEqual([]);
  });

  it("baterai penilaian dan frekuensi bukan simulasi calon", () => {
    const skala = ["Sangat puas", "Cukup puas", "Kurang puas", "Tidak puas sama sekali"];
    const b = (x) => choice(`Seberapa puas Anda dengan kinerja Pemerintahan Prabowo di bidang ${x}?`, ...skala);
    expect(jenis(b("hukum"), b("ekonomi"), b("pendidikan"))).toEqual([]);
  });

  it("skor Gibran tidak dijodohkan dengan kepuasan atas Prabowo", () => {
    const usul = saranAturan(
      ber(
        puas("Seberapa puas Anda dengan kinerja Pemerintahan Presiden Prabowo Subianto - Gibran Rakabuming Raka?"),
        skor("Dari skala 1 sampai 10, berapa nilai kinerja Prabowo Subianto sebagai Presiden?"),
        skor("Dari skala 1 sampai 10, berapa nilai kinerja Gibran Rakabuming Raka sebagai Wakil Presiden?"),
        choice(
          "Seberapa yakin Anda Presiden Prabowo dan Wakil Presiden Gibran membuat Indonesia lebih baik?",
          "Sangat yakin",
          "Yakin",
          "Tidak yakin",
          "Sangat tidak yakin",
        ),
      ),
    );
    expect(usul.flatMap(pertanyaanAturan)).not.toContain("x2");
    expect(
      jenis(
        puas("Seberapa puas Anda dengan kinerja Presiden Prabowo?"),
        skor("Dari skala 1 sampai 10, berapa kinerja Wakil Presiden Gibran?"),
      ),
    ).toEqual([]);
  });

  it("pernyataan terbalik, skala bermuatan negatif, dan jangkar skor terbalik", () => {
    const mbg = skor("Dari skala 1 sampai 10, seberapa puas Anda dengan Program Makan Bergizi Gratis?");
    expect(jenis(mbg, choice("Seberapa setuju Anda bila MBG dihentikan?", ...S4))).toEqual([]);
    expect(jenis(mbg, choice("Seberapa setuju Anda dengan MBG?", ...S4))).toEqual(["pasangan", "pasangan"]);
    const ekonomi = skor("Dari skala 1 sampai 10, seberapa baik kondisi ekonomi Indonesia?");
    const khawatir = ["Sangat khawatir", "Khawatir", "Tidak khawatir", "Sangat tidak khawatir"];
    expect(jenis(ekonomi, choice("Seberapa khawatir Anda dengan kondisi ekonomi Indonesia?", ...khawatir))).toEqual([]);
    const terbalik = skor("Seberapa puas Anda dengan MBG? (1 sangat puas, 10 sangat tidak puas)");
    expect(jenis(terbalik, choice("Seberapa setuju Anda dengan MBG?", ...S4))).toEqual([]);
  });

  it("umur hanya untuk umur respondennya", () => {
    const angka = (text, type = "number") => ({ text, type });
    for (const t of ["Umur?", "Berapa usia Anda?", "Usia Bapak/Ibu saat ini"])
      expect(jenis(angka(t)), t).toEqual(["rentang"]);
    for (const t of ["Berapa jumlah anak usia sekolah?", "Berapa usia anak pertama Anda?"])
      expect(jenis(angka(t)), t).toEqual([]);
    expect(jenis(angka("Apa pendapat Anda tentang batas usia capres?", "text"))).toEqual([]);
  });

  it("aturan yang sudah disunting atau grup yang bertambah tidak diusulkan sekali lagi", () => {
    const usul = saranAturan(INSTRUMEN).map((a, i) => ({ ...a, id: `k${i}` }));
    const lebar = usul.map((a) =>
      a.jenis === "pasangan" && a.syarat[0].nilai[0] === "Sangat puas"
        ? {
            ...a,
            syarat: [
              { ...a.syarat[0], nilai: ["Sangat puas", "Puas"] },
              { ...a.syarat[1], maks: 3 },
            ],
          }
        : a.jenis === "pilihan-sama"
          ? { ...a, pertanyaan: a.pertanyaan.slice(0, 2) }
          : a,
    );
    expect(saranAturan(INSTRUMEN, lebar)).toEqual([]);
    // Arah atas dan bawah tetap dua aturan yang berbeda.
    expect(saranAturan(INSTRUMEN, [usul[1]]).filter((a) => a.jenis === "pasangan")).toHaveLength(5);
  });
});

describe("pertanyaan disunting", () => {
  const q = { id: "a", type: "choice", options: { choices: ["X", "Y"] } };
  const aturan = [
    {
      jenis: "pasangan",
      syarat: [
        { pertanyaan: "a", nilai: ["X"] },
        { pertanyaan: "b", min: 1 },
      ],
    },
  ];
  it("bentuk jawaban berganti: syaratnya dikosongkan; pilihan yang sekadar diubah tidak", () => {
    expect(sesuaikanAturan(aturan, q, { ...q, type: "rating" })[0].syarat).toEqual([
      { pertanyaan: "a", min: "", maks: "" },
      { pertanyaan: "b", min: 1 },
    ]);
    expect(sesuaikanAturan(aturan, q, { ...q, options: { choices: ["X"] } })).toBe(aturan);
  });
  it("nama calon yang tidak lagi ditawarkan di dua pertanyaan disebutkan", () => {
    const b = { ...q, id: "b", options: { choices: ["x ", "Z"] } };
    const a = { pertanyaan: ["a", "b"], pilihan: [["X"], ["Y"], ["Salah ketik"]] };
    expect(pilihanTakTerpakai(a, [q, b])).toEqual([["Y"], ["Salah ketik"]]);
    expect(pilihanTakTerpakai({ ...a, pertanyaan: ["a"] }, [q, b])).toEqual([]);
  });
});
