import { describe, it, expect } from "vitest";
import { rencanaPeriksaTab, type NilaiRespons } from "../src/lib/periksaSheets.js";
import { kunciBaris } from "../src/lib/sheetRows.js";

// Pemeriksa letak kolom (skrip periksa:sheets). Yang diuji: baris yang DULU ditulis menurut
// urutan pada tab yang pertanyaannya berubah dikenali dan dibetulkan, sedangkan koreksi tim,
// rumus, dan kolom di luar tanggung jawab worker tidak tersentuh.

const AWAL = ["Nomor", "Nama", "Sumber Kontak", "Mulai", "Selesai"];
const BUNTUT = ["Durasi (menit)", "Asesmen Durasi", "Lama Pengisian"];

function respons(n: number, jawaban: string[], judulPertanyaan: string[], surveyId = "s1"): NilaiRespons {
  return {
    responseId: `r${n}`,
    surveyId,
    harapan: [...AWAL, ...judulPertanyaan, ...BUNTUT],
    nilai: [
      `628${n}`,
      `Orang ${n}`,
      "Pesan masuk",
      `2026-11-20 09:0${n}`,
      `2026-11-20 09:1${n}`,
      ...jawaban,
      4.5,
      "Normal",
      "4 menit 30 detik",
    ],
  };
}
const peta = (...r: NilaiRespons[]) =>
  new Map<string, NilaiRespons | null>(r.map((x) => [kunciBaris(x.nilai[0], x.nilai[3]), x]));
const id = (r: NilaiRespons) => r.nilai.slice(0, 5) as string[];

describe("rencanaPeriksaTab", () => {
  it("pertanyaan ditambahkan di akhir: jawaban yang mendarat di kolom Durasi dibetulkan, judulnya ditambahkan", () => {
    const tanya = ["Q1", "Nomor HP"];
    const r = respons(1, ["a", "628555"], tanya);
    // Ditulis menurut urutan ke tab lama [.., Q1, Durasi, Asesmen, Lama]: Nomor HP di kolom Durasi,
    // durasinya hilang.
    const header = [...AWAL, "Q1", ...BUNTUT];
    const baris = [[...id(r), "a", "628555", "Normal", "4 menit 30 detik"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.judulBaru).toEqual({ kolom: 9, nilai: ["Nomor HP"] });
    expect(p.hitung.salahTempat).toBe(1);
    expect(p.selAman).toEqual(
      expect.arrayContaining([
        { baris: 0, kolom: 6, nilai: 4.5 }, // durasi kembali
        { baris: 0, kolom: 9, nilai: "628555" }, // Nomor HP di kolomnya sendiri
      ]),
    );
  });

  it("pertanyaan disisipkan di tengah: jawaban yang bergeser ditulis ulang ke tempatnya", () => {
    const r = respons(2, ["a", "sisip", "b", "c"], ["Q1", "Sisipan", "Q2", "Q3"]);
    // Tab lama [Q1, Q2, Q3]; baris ditulis menurut urutan harapan baru → Q2 berisi "sisip",
    // Q3 berisi "b", dan "c" tumpah ke kolom Durasi.
    const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT, "Sisipan"];
    const baris = [[...id(r), "a", "sisip", "b", "c", "Normal", "4 menit 30 detik"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung.salahTempat).toBe(1);
    expect(p.judulBaru).toBeNull(); // judul Sisipan sudah ada
    const tulis = new Map(p.selAman.map((s) => [s.kolom, s.nilai]));
    expect(tulis.get(6)).toBe("b"); // Q2
    expect(tulis.get(7)).toBe("c"); // Q3
    expect(tulis.get(8)).toBe(4.5); // Durasi
    expect(tulis.get(11)).toBe("sisip"); // Sisipan
  });

  it("nilai yang sekadar berbeda (koreksi tim) TIDAK masuk sel aman", () => {
    const r = respons(3, ["Jakarta"], ["Kota?"]);
    const header = [...AWAL, "Kota?", ...BUNTUT];
    const baris = [[...id(r), "Jakarta Selatan", 4.5, "Normal", "4 menit 30 detik"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung).toMatchObject({ berbeda: 1, salahTempat: 0 });
    expect(p.selAman).toEqual([]);
    expect(p.selBerbeda).toEqual([{ baris: 0, kolom: 5, nilai: "Jakarta" }]);
  });

  it("baris yang sudah benar tidak menghasilkan apa pun; durasi '4,5' dan kode wilayah lama dianggap sama", () => {
    const r = respons(4, ["Jawa Barat"], ["Provinsi?"]);
    const header = [...AWAL, "Provinsi?", ...BUNTUT];
    const baris = [[...id(r), "Jawa Barat (32)", "4,5", "Normal", "4 menit 30 detik"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.selAman).toEqual([]);
    expect(p.selBerbeda).toEqual([]);
  });

  it("sel rumus, kolom identitas, dan kolom milik tim tidak pernah disentuh", () => {
    const r = respons(5, ["a"], ["Q1"]);
    const header = [...AWAL, "Q1", ...BUNTUT, "Catatan QC"];
    const baris = [
      [r.nilai[0], "Nama diubah tim", ...id(r).slice(2), "=A2", 4.5, "Normal", "4 menit 30 detik", "cek ulang"],
    ];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.selAman).toEqual([]);
    expect(p.selBerbeda).toEqual([]);
  });

  it("judul baru diletakkan sesudah data tanpa judul di kanan tab", () => {
    const r = respons(6, ["a", "baru"], ["Q1", "Q2"]);
    const header = [...AWAL, "Q1", ...BUNTUT];
    const baris = [[...id(r), "a", 4.5, "Normal", "4 menit 30 detik", "", "data tim"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.judulBaru).toEqual({ kolom: 11, nilai: ["Q2"] });
    expect(p.selAman).toEqual([{ baris: 0, kolom: 11, nilai: "baru" }]);
  });

  it("baris tak dikenal dan kunci ganda dihitung, bukan ditebak; baris ganda dilaporkan", () => {
    const r = respons(7, ["a"], ["Q1"]);
    const header = [...AWAL, "Q1", ...BUNTUT];
    const benar = [...id(r), "a", 4.5, "Normal", "4 menit 30 detik"];
    const nilai = peta(r);
    nilai.set(kunciBaris("6289", "2026-11-20 10:00"), null);
    const baris = [benar, benar, ["6280", "x", "", "2026-11-01 08:00"], ["6289", "y", "", "2026-11-20 10:00"]];
    const p = rencanaPeriksaTab({ header, baris, nilai });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung).toMatchObject({ cocok: 2, takDikenal: 1, kunciGanda: 1, duplikat: 2 });
    expect(p.barisDuplikat).toEqual([0, 1]);
  });

  it("tab berisi baris dari dua survei tidak disentuh", () => {
    const a = respons(1, ["a"], ["Q1"], "s1");
    const b = respons(2, ["b"], ["Q1"], "s2");
    const header = [...AWAL, "Q1", ...BUNTUT];
    const p = rencanaPeriksaTab({ header, baris: [[...id(a)], [...id(b)]], nilai: peta(a, b) });
    expect(p.lewati).toMatch(/lebih dari satu survei/);
  });

  it("tab tanpa kolom Nomor/Mulai dilewati", () => {
    expect(rencanaPeriksaTab({ header: ["A", "B"], baris: [], nilai: new Map() }).lewati).toBeDefined();
  });

  it("koreksi tim pada survei Likert TIDAK dianggap salah tempat walau jawabannya mirip satu sama lain", () => {
    // Tab: Q1 Q2 Q3; survei sekarang menyisipkan Q0 di depan, jadi judul tab dan urutan survei
    // berbeda di setiap kolom pertanyaan. Barisnya ditulis BENAR (sebelum perubahan), lalu tim
    // mengoreksi Q1 dan Q3.
    const r = respons(1, ["Netral", "Setuju", "Sangat setuju", "Setuju"], ["Q0", "Q1", "Q2", "Q3"]);
    const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT, "Q0"];
    const baris = [
      [...id(r), "Sangat setuju", "Sangat setuju", "Tidak setuju", 4.5, "Normal", "4 menit 30 detik", "Netral"],
    ];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung.salahTempat).toBe(0);
    expect(p.selAman).toEqual([]);
    expect(p.hitung.berbeda).toBe(1);
  });

  it("durasi hasil lengkapi:sheets (presisi menit) tidak dianggap bukti, koreksi tim tetap aman", () => {
    const r = { ...respons(2, ["2", "Lainnya"], ["Skala", "Sektor"]) };
    r.nilai = [...r.nilai.slice(0, 7), 1.6, "Terlalu cepat", "1 menit 36 detik"];
    // Tab yang sama dengan survei (tidak ada perubahan pertanyaan); durasi 2 dari lengkapi:sheets.
    const header = [...AWAL, "Skala", "Sektor", ...BUNTUT];
    const baris = [[...id(r), "2", "Swasta", 2, "Terlalu cepat", "2 menit"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung.salahTempat).toBe(0);
    expect(p.selAman).toEqual([]);
  });

  it("jawaban '1' yang mendarat di kolom Durasi tetap terdeteksi", () => {
    const r = respons(3, ["Ya", "Tidak", "1"], ["Q1", "Q2", "Jumlah anak"]);
    const header = [...AWAL, "Q1", "Q2", ...BUNTUT];
    const baris = [[...id(r), "Ya", "Tidak", "1", "Normal", "4 menit 30 detik"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung.salahTempat).toBe(1);
    expect(p.selAman).toEqual(
      expect.arrayContaining([
        { baris: 0, kolom: 7, nilai: 4.5 },
        { baris: 0, kolom: 10, nilai: "1" },
      ]),
    );
  });

  it("pertanyaan dihapus: jawaban yang tertinggal di kolom lamanya dilaporkan, tidak dibersihkan", () => {
    // Q2 dihapus; kode lama menulis jawaban Q3 di kolom Q2 dan membiarkan kolom Q3 kosong.
    const r = respons(4, ["A", "C"], ["Q1", "Q3"]);
    const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT];
    const baris = [[...id(r), "A", "C", "", 4.5, "Normal", "4 menit 30 detik"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung).toMatchObject({ salahTempat: 1, tertinggal: 1 });
    expect(p.kolomTertinggal).toEqual(["Q2"]);
    expect(p.selAman).toEqual([{ baris: 0, kolom: 7, nilai: "C" }]); // Q3 diisi; kolom Q2 tidak disentuh
  });

  it("baris yang benar dari sebelum penghapusan tidak ditandai, walau jawabannya kebetulan sama", () => {
    const r = respons(5, ["A", "Setuju"], ["Q1", "Q3"]);
    const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT];
    // Q2 asli = "Setuju", Q3 = "Setuju": dugaan urutan dan dugaan judul sama-sama cocok.
    const baris = [[...id(r), "A", "Setuju", "Setuju", 4.5, "Normal", "4 menit 30 detik"]];
    const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
    if (p.lewati !== undefined) throw new Error(p.lewati);
    expect(p.hitung.salahTempat).toBe(0);
    expect(p.selAman).toEqual([]);
  });

  describe("putaran review kedua", () => {
    it("teks pertanyaan diubah (tanpa tambah/hapus): baris lama tidak dianggap bergeser, koreksi tim aman", () => {
      const r = respons(1, ["Jakarta", "34", "A"], ["Kota?", "Umur Anda?", "Pilihan"]);
      const header = [...AWAL, "Kota?", "Umur anda", "Pilihan", ...BUNTUT];
      const baris = [[...id(r), "Jakarta Selatan", "34", "A", 4.5, "Normal", "4 menit 30 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung).toMatchObject({ salahTempat: 0, tertinggal: 0, berbeda: 1 });
      // Judul baru di kanan; kolom judul lama (berisi jawaban asli) tidak disentuh, dan koreksi
      // tim di kolom lain tidak ditimpa.
      expect(p.judulBaru).toEqual({ kolom: 11, nilai: ["Umur Anda?"] });
      expect(p.selAman).toEqual([{ baris: 0, kolom: 11, nilai: "34" }]);
    });

    it("teks diubah DAN pertanyaan ditambah: kolom judul lama tidak dilaporkan tertinggal", () => {
      const r = respons(2, ["Jakarta", "34", "A", ""], ["Kota?", "Umur Anda?", "Pilihan", "Baru"]);
      const header = [...AWAL, "Kota?", "Umur anda", "Pilihan", ...BUNTUT];
      const baris = [[...id(r), "Jakarta Selatan", "34", "A", 4.5, "Normal", "4 menit 30 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung).toMatchObject({ salahTempat: 0, tertinggal: 0 });
      expect(p.selAman).toEqual([{ baris: 0, kolom: 11, nilai: "34" }]); // hanya mengisi kolom "Umur Anda?"
    });

    it("pertanyaan dihapus + koreksi tim pada pertanyaan sesudahnya: koreksinya tidak ditimpa", () => {
      const r = respons(3, ["x", "Setuju"], ["A", "B"]);
      const header = [...AWAL, "A", "Z", "B", ...BUNTUT];
      const baris = [[...id(r), "x", "Setuju", "Sangat setuju", 4.5, "Normal", "4 menit 30 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.selAman).toEqual([]);
      expect(p.selBerbeda).toEqual([{ baris: 0, kolom: 7, nilai: "Setuju" }]);
    });

    it("kolom Asesmen/Lama yang masih kosong pada baris lama tidak menjadi bukti pergeseran (hanya diisi)", () => {
      const r = respons(4, ["x", "y", "", "", ""], ["A", "B", "C", "D", "E"]);
      const header = [...AWAL, "A", "B", ...BUNTUT];
      const baris = [[...id(r), "x (dikoreksi tim)", "y", 4.5, "", ""]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung.salahTempat).toBe(0);
      expect(p.selAman).toEqual([
        { baris: 0, kolom: 8, nilai: "Normal" },
        { baris: 0, kolom: 9, nilai: "4 menit 30 detik" },
      ]); // koreksi tim di kolom A tidak disentuh
    });

    it("jawaban yang tumpah ke Asesmen, Lama, dan Saluran ditulis ulang dari basis data", () => {
      const ASAL = ["Saluran", "Jalur Masuk", "Metode", "ID Iklan"];
      const harapan = [...AWAL, "Q1", "N1", "N2", "N3", "N4", ...BUNTUT, ...ASAL];
      const r: NilaiRespons = {
        responseId: "r5",
        surveyId: "s1",
        harapan,
        nilai: [
          "6285",
          "Orang 5",
          "Pesan masuk",
          "2026-11-20 09:05",
          "2026-11-20 09:15",
          "a",
          "x1",
          "x2",
          "x3",
          "x4",
          4.5,
          "Normal",
          "4 menit 30 detik",
          "WhatsApp",
          "Kata pemicu",
          "Form",
          "",
        ],
      };
      const header = [...AWAL, "Q1", ...BUNTUT, ...ASAL];
      // Cara lama: Q1..N4 menurut urutan (kolom 5–9), buntut menurut judul dari kolom 10 ke kanan.
      const baris = [[...r.nilai.slice(0, 5), "a", "x1", "x2", "x3", "x4", "Kata pemicu", "Form", ""]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung.salahTempat).toBe(1);
      const tulis = new Map(p.selAman.map((x) => [x.kolom, x.nilai]));
      expect(tulis.get(6)).toBe(4.5); // Durasi
      expect(tulis.get(7)).toBe("Normal"); // Asesmen
      expect(tulis.get(8)).toBe("4 menit 30 detik"); // Lama
      expect(tulis.get(9)).toBe("WhatsApp"); // Saluran
    });

    it("jawaban angka di kolom Durasi yang selisihnya kurang dari semenit tetap terdeteksi", () => {
      const r = respons(6, ["Ya", "4"], ["Q1", "Skala"]);
      const header = [...AWAL, "Q1", ...BUNTUT];
      const baris = [[...id(r), "Ya", "4", "Normal", "4 menit 30 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung.salahTempat).toBe(1);
      expect(p.selAman).toEqual(
        expect.arrayContaining([
          { baris: 0, kolom: 6, nilai: 4.5 },
          { baris: 0, kolom: 9, nilai: "4" },
        ]),
      );
    });

    it("menjalankan rencana dua kali: kali kedua tidak menulis apa pun", () => {
      const r = respons(7, ["a", "sisip", "b", "c"], ["Q1", "Sisipan", "Q2", "Q3"]);
      const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT, "Sisipan"];
      const baris = [[...id(r), "a", "sisip", "b", "c", "Normal", "4 menit 30 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      const sesudah = baris.map((b) => [...b]) as (string | number)[][];
      for (const x of p.selAman) sesudah[x.baris]![x.kolom] = x.nilai;
      const kedua = rencanaPeriksaTab({ header, baris: sesudah, nilai: peta(r) });
      if (kedua.lewati !== undefined) throw new Error(kedua.lewati);
      expect(kedua.selAman).toEqual([]);
      expect(kedua.hitung.salahTempat).toBe(0);
    });
  });
  describe("putaran review ketiga", () => {
    // Respons dengan pembangun kandidat daftar "antara", seperti yang disusun skrip.
    function responsLengkap(n: number, jawaban: string[], judul: string[], durasi = 4.3): NilaiRespons {
      const bangun = (m: number) => ({
        harapan: [...AWAL, ...judul.slice(0, m), ...BUNTUT],
        nilai: [
          `628${n}`,
          `Orang ${n}`,
          "Pesan masuk",
          `2026-11-20 09:0${n}`,
          `2026-11-20 09:1${n}`,
          ...jawaban.slice(0, m),
          durasi,
          "Normal",
          "4 menit 18 detik",
        ],
      });
      const penuh = bangun(judul.length);
      let terakhir = 0;
      jawaban.forEach((j, x) => {
        if (j) terakhir = x + 1;
      });
      return {
        responseId: `r${n}`,
        surveyId: "s1",
        ...penuh,
        kandidat: bangun,
        jumlahPertanyaan: judul.length,
        terakhirDijawab: terakhir,
      };
    }

    it("baris yang ditulis dengan daftar 'antara' tetap terdeteksi sesudah survei bertambah lagi", () => {
      // Tab Q1..Q3; Q4 ditambah (era lama → "Jakarta" di kolom Durasi); lalu Q5 ditambah.
      const r = responsLengkap(1, ["Ya", "Tidak", "Ya", "Jakarta", ""], ["Q1", "Q2", "Q3", "Q4", "Q5"]);
      const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT, "Q4"];
      const baris = [[...id(r), "Ya", "Tidak", "Ya", "Jakarta", "Normal", "4 menit 18 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung.salahTempat).toBe(1);
      expect(p.selAman).toEqual(
        expect.arrayContaining([
          { baris: 0, kolom: 8, nilai: 4.3 },
          { baris: 0, kolom: 11, nilai: "Jakarta" },
        ]),
      );
    });

    it("baris yang ditulis urutan MURNI (worker paling lama) dibetulkan sampai kolom buntutnya", () => {
      const r = responsLengkap(2, ["Ya", "Tidak", "Ya", "Jakarta"], ["Q1", "Q2", "Q3", "Q4"]);
      const header = [...AWAL, "Q1", "Q2", "Q3", "Durasi (menit)", "Asesmen Durasi"];
      // [...nilai]: Q4 di Durasi, durasi di Asesmen, asesmen di kolom tanpa judul.
      const baris = [[...id(r), "Ya", "Tidak", "Ya", "Jakarta", 4.3, "Normal"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung.salahTempat).toBe(1);
      const tulis = new Map(p.selAman.map((x) => [x.kolom, x.nilai]));
      expect(tulis.get(8)).toBe(4.3); // Durasi
      expect(tulis.get(9)).toBe("Normal"); // Asesmen
    });

    it("Asesmen yang dirusak lengkapi:sheets pada baris bergeser ikut dibetulkan", () => {
      const r = responsLengkap(3, ["Ya", "Tidak", "Ya", "45"], ["Q1", "Q2", "Q3", "Usia"], 7.3);
      const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT];
      // "45" di Durasi; lengkapi membacanya sebagai 45 menit → Asesmen "Terlalu lama".
      const baris = [[...id(r), "Ya", "Tidak", "Ya", "45", "Terlalu lama", "4 menit 18 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      const tulis = new Map(p.selAman.map((x) => [x.kolom, x.nilai]));
      expect(tulis.get(8)).toBe(7.3);
      expect(tulis.get(9)).toBe("Normal");
    });

    it("Durasi yang kosong (jawaban kosong menimpanya) diisi walau barisnya tak terbukti bergeser", () => {
      const r = responsLengkap(4, ["Ya", "Tidak", "Ya", ""], ["Q1", "Q2", "Q3", "Usia"]);
      const header = [...AWAL, "Q1", "Q2", "Q3", ...BUNTUT];
      const baris = [[...id(r), "Ya", "Tidak", "Ya", "", "Normal", "4 menit 18 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.selAman).toContainEqual({ baris: 0, kolom: 8, nilai: 4.3 });
    });

    it("kolom pertanyaan yang ditambahkan di kanan buntut tidak dihitung 'tertinggal'", () => {
      // Teks dua pertanyaan diperbaiki + satu ditambah di bawah worker baru: baris lama benar.
      const r = responsLengkap(
        5,
        ["Ya", "Prabowo", "Karena program", "30"],
        ["Q1", "Pilihan capres?", "Alasan memilih", "Usia"],
      );
      const header = [
        ...AWAL,
        "Q1",
        "Pilihan capres",
        "Alasan memilh",
        ...BUNTUT,
        "Pilihan capres?",
        "Alasan memilih",
        "Usia",
      ];
      const baris = [[...id(r), "Ya", "Prabowo", "Karena program", 4.3, "Normal", "4 menit 18 detik"]];
      const p = rencanaPeriksaTab({ header, baris, nilai: peta(r) });
      if (p.lewati !== undefined) throw new Error(p.lewati);
      expect(p.hitung).toMatchObject({ salahTempat: 0, tertinggal: 0 });
    });
  });
});
