import { describe, it, expect } from "vitest";
import {
  sheetTabName,
  sheetHeader,
  sheetRow,
  sourceLabel,
  fmtJakarta,
  extractSpreadsheetId,
  MAX_TAB_CHARS,
  durasiMenit,
  asesmenDurasi,
  durasiDariSheet,
  parseWaktuSheet,
  susunBarisSheet,
  petaKolomSheet,
  cariBarisRespons,
  JUDUL_ASAL,
  JUDUL_KONSISTENSI,
  JUDUL_LOKASI,
  JUDUL_USERNAME_IG,
  TRAILING_HEADER,
} from "../src/lib/sheetRows.js";
import { judulYangKurang, kolomA1 } from "../src/services/sheetPush.js";

const questions = [
  { id: "q1", text: "Puas dengan pemerintah?" },
  { id: "q2", text: "Alasannya?" },
];

describe("sheetTabName", () => {
  it("membuang karakter terlarang Google dan merapikan spasi", () => {
    expect(sheetTabName("Survei [Nasional]: Juli/Agustus *2026?")).toBe("Survei Nasional Juli Agustus 2026");
  });

  it("membuang kutip tunggal karena mengacaukan notasi A1", () => {
    expect(sheetTabName("Survei D'Populi")).toBe("Survei D Populi");
  });

  it("memotong ke batas 100 karakter", () => {
    expect(sheetTabName("x".repeat(150)).length).toBe(MAX_TAB_CHARS);
  });

  it("judul kosong atau tinggal karakter terlarang → nama cadangan", () => {
    expect(sheetTabName("")).toBe("Survei");
    expect(sheetTabName("***")).toBe("Survei");
  });
});

describe("fmtJakarta", () => {
  it("mengubah UTC ke WIB (+7) dengan format terurut", () => {
    // 2026-07-31 17:30 UTC = 2026-08-01 00:30 WIB — sekalian menguji ganti hari.
    expect(fmtJakarta(new Date("2026-07-31T17:30:00Z"))).toBe("2026-08-01 00:30");
    expect(fmtJakarta(new Date("2026-07-31T02:05:00Z"))).toBe("2026-07-31 09:05");
  });

  it("tanggal kosong → string kosong", () => {
    expect(fmtJakarta(null)).toBe("");
    expect(fmtJakarta(undefined)).toBe("");
  });
});

describe("sheetHeader & sheetRow", () => {
  it("header: kolom tetap lalu tiap pertanyaan", () => {
    expect(sheetHeader(questions)).toEqual([
      "Nomor",
      "Nama",
      "Sumber Kontak",
      "Mulai",
      "Selesai",
      "Puas dengan pemerintah?",
      "Alasannya?",
      // Di AKHIR, bukan di samping Mulai/Selesai: header tab yang sudah berisi data tidak
      // pernah ditimpa, jadi menyisipkan di tengah akan menggeser setiap baris baru.
      "Durasi (menit)",
      "Asesmen Durasi",
      "Lama Pengisian",
      "Saluran",
      "Jalur Masuk",
      "Metode",
      "ID Iklan",
      "Penanda",
      "Username IG",
    ]);
  });

  it("baris sejajar dengan header; jawaban dipetakan lewat questionId", () => {
    const row = sheetRow({
      phone: "628123",
      name: "Ani",
      consentSource: "import",
      startedAt: new Date("2026-07-31T02:00:00Z"),
      completedAt: new Date("2026-07-31T02:05:00Z"),
      questions,
      // Urutan jawaban sengaja dibalik — pemetaan harus lewat id, bukan posisi.
      answers: [
        { questionId: "q2", value: "Ekonomi membaik" },
        { questionId: "q1", value: "Puas" },
      ],
    });
    expect(row).toEqual([
      "628123",
      "Ani",
      "Impor",
      "2026-07-31 09:00",
      "2026-07-31 09:05",
      "Puas",
      "Ekonomi membaik",
      5,
      "Normal",
      "5 menit",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
    expect(row.length).toBe(sheetHeader(questions).length);
  });

  it("pertanyaan tak terjawab → sel kosong, bukan bergeser", () => {
    const row = sheetRow({
      phone: "628999",
      name: null,
      consentSource: null,
      startedAt: new Date("2026-07-31T02:00:00Z"),
      completedAt: null,
      questions,
      answers: [{ questionId: "q2", value: "Saja" }],
    });
    // Belum selesai → durasi, asesmen, dan lama pengisiannya kosong, bukan ditebak.
    expect(row.slice(0, 10)).toEqual([
      "628999",
      "",
      "(tidak diketahui)",
      "2026-07-31 09:00",
      "",
      "",
      "Saja",
      "",
      "",
      "",
    ]);
  });
});

describe("sourceLabel", () => {
  it("label sama persis dengan ekspor Excel", () => {
    expect(sourceLabel("import")).toBe("Impor");
    expect(sourceLabel("inbound")).toBe("Pesan masuk");
    expect(sourceLabel("instagram")).toBe("Instagram");
    expect(sourceLabel(null)).toBe("(tidak diketahui)");
    expect(sourceLabel("api")).toBe("api"); // sumber baru harus terlihat, bukan disembunyikan
  });
});

describe("extractSpreadsheetId", () => {
  it("mengambil ID dari URL lengkap", () => {
    expect(extractSpreadsheetId("https://docs.google.com/spreadsheets/d/1AbC_d-EF9/edit#gid=0")).toBe("1AbC_d-EF9");
  });
  it("ID telanjang atau berspasi diteruskan bersih", () => {
    expect(extractSpreadsheetId("  1AbC_d-EF9  ")).toBe("1AbC_d-EF9");
  });
});

describe("asesmen durasi (Sheets)", () => {
  it("aturan bawaan: sampai 2 / 10 / 30 menit, selebihnya terlalu lama", () => {
    // Kesamaan dengan ekspor Excel diuji langsung di asesmenDurasi.test.ts.
    expect(asesmenDurasi(1.99)).toBe("Terlalu cepat");
    expect(asesmenDurasi(2)).toBe("Terlalu cepat"); // "sampai 2 menit" — 2 masih termasuk
    expect(asesmenDurasi(2.1)).toBe("Normal");
    expect(asesmenDurasi(10)).toBe("Normal");
    expect(asesmenDurasi(10.1)).toBe("Lambat");
    expect(asesmenDurasi(30)).toBe("Lambat");
    expect(asesmenDurasi(30.1)).toBe("Terlalu lama");
    expect(asesmenDurasi(2.5)).toBe("Normal"); // celah 2-3 menit
  });

  it("sheetRow memakai aturan survei dan membuang kode wilayah", () => {
    const row = sheetRow({
      phone: "6281",
      name: "Budi",
      consentSource: "inbound",
      startedAt: new Date("2026-10-15T02:00:00Z"),
      completedAt: new Date("2026-10-15T02:02:30Z"),
      questions: [
        { id: "p", text: "Provinsi?", type: "wilayah" },
        { id: "t", text: "Jumlah anak?", type: "text" },
      ],
      answers: [
        { questionId: "p", value: "Jawa Barat (32)" },
        // Bukan pertanyaan Wilayah — angka dalam kurungnya jawaban, bukan kode.
        { questionId: "t", value: "Dua (2)" },
      ],
      aturanDurasi: { batas: [{ sampai: 3, label: "Terlalu cepat" }], selebihnya: "Aman" },
    });
    expect(row.slice(5, 10)).toEqual(["Jawa Barat", "Dua (2)", 2.5, "Terlalu cepat", "2 menit 30 detik"]);
  });

  it("yang tak terhitung tidak dinilai", () => {
    const t = new Date("2026-07-31T02:00:00Z");
    expect(durasiMenit(t, null)).toBeNull();
    expect(durasiMenit(null, t)).toBeNull();
    expect(durasiMenit(new Date("2026-07-31T03:00:00Z"), t)).toBeNull(); // terbalik
    expect(asesmenDurasi(null)).toBe("");
  });
});

describe("judul kolom yang kurang", () => {
  it("menambah hanya di kanan saat header lama memang awalan dari yang baru", () => {
    expect(judulYangKurang(["A", "B"], ["A", "B", "C", "D"])).toEqual({ mulai: 2, nilai: ["C", "D"] });
  });

  it("TIDAK menyentuh tab yang bukan buatan worker (tanpa kolom Nomor dan bukan awalan)", () => {
    // Tab buatan tim yang kebetulan bernama sama dengan survei.
    expect(judulYangKurang(["A", "X"], ["A", "B", "C"])).toBeNull();
    expect(judulYangKurang(["A", "B", "C"], ["A", "B", "C"])).toBeNull();
    expect(judulYangKurang(["A", "B", "C", "D"], ["A", "B", "C"])).toBeNull();
    expect(judulYangKurang([], ["A", "B"])).toBeNull();
  });

  describe("kolom sesudah Lama Pengisian ditaruh menurut judul", () => {
    const BUNTUT = ["Durasi (menit)", "Asesmen Durasi", "Lama Pengisian"];
    const ASAL = ["Saluran", "Jalur Masuk", "Metode", "ID Iklan"];
    const LOKASI = ["Provinsi Lokasi", "Status Lokasi"];
    const AWAL = ["Nomor", "Q1", ...BUNTUT];

    it("tab yang sudah punya asal tetap mendapat judul lokasi saat survei mulai memintanya", () => {
      const ada = [...AWAL, ...ASAL];
      expect(judulYangKurang(ada, [...AWAL, ...LOKASI, ...ASAL])).toEqual({ mulai: ada.length, nilai: LOKASI });
    });

    it("kolom tim atau lokasi lama di kanan Lama Pengisian tidak menghalangi judul asal", () => {
      const ada = [...AWAL, "Catatan QC", ...LOKASI];
      expect(judulYangKurang(ada, [...AWAL, ...ASAL])).toEqual({ mulai: ada.length, nilai: ASAL });
    });

    it("pertanyaan yang teksnya diubah mendapat kolom BARU di ujung kanan; kolom lama tidak diganti namanya", () => {
      const ada = ["Nomor", "Q1 versi lama", ...BUNTUT];
      expect(judulYangKurang(ada, [...AWAL, ...ASAL])).toEqual({ mulai: ada.length, nilai: ["Q1", ...ASAL] });
    });

    it("pertanyaan yang ditambahkan setelah tab terbentuk mendapat kolom di ujung kanan", () => {
      const ada = [...AWAL, ...ASAL];
      const harap = ["Nomor", "Q1", "Q2 baru", ...BUNTUT, ...ASAL];
      expect(judulYangKurang(ada, harap)).toEqual({ mulai: ada.length, nilai: ["Q2 baru"] });
    });

    it("pertanyaan yang kebetulan berjudul Saluran tidak dianggap kolom asal", () => {
      const ada = ["Nomor", "Saluran", ...BUNTUT];
      expect(judulYangKurang(ada, ["Nomor", "Saluran", ...BUNTUT, "Saluran", "Metode"])).toEqual({
        mulai: ada.length,
        nilai: ["Saluran", "Metode"],
      });
    });

    it("yang judulnya sudah lengkap tidak ditulis lagi, apa pun urutannya", () => {
      expect(judulYangKurang([...AWAL, ...ASAL, ...LOKASI], [...AWAL, ...LOKASI, ...ASAL])).toBeNull();
    });
  });

  it("kolom A1 benar melewati Z — survei 27 pertanyaan melampauinya", () => {
    expect(kolomA1(0)).toBe("A");
    expect(kolomA1(25)).toBe("Z");
    expect(kolomA1(26)).toBe("AA");
    expect(kolomA1(27)).toBe("AB");
    expect(kolomA1(51)).toBe("AZ");
    expect(kolomA1(52)).toBe("BA");
  });
});

describe("durasi dari kolom spreadsheet", () => {
  it("menghitung selisih dari format yang ditulis fmtJakarta", () => {
    expect(durasiDariSheet("2026-10-01 11:35", "2026-10-01 11:49")).toBe(14);
    expect(durasiDariSheet("2026-10-01 23:55", "2026-10-02 00:10")).toBe(15);
  });

  it("cocok dengan yang dihitung dari objek Date", () => {
    // Kolomnya ditulis fmtJakarta, jadi membacanya kembali harus menghasilkan menit yang
    // sama — kalau tidak, baris lama dan baris baru akan dinilai dengan ukuran berbeda.
    const a = new Date("2026-10-01T04:35:00Z"); // 11:35 Jakarta
    const b = new Date("2026-10-01T04:49:00Z"); // 11:49 Jakarta
    expect(durasiDariSheet(fmtJakarta(a), fmtJakarta(b))).toBe(durasiMenit(a, b));
  });

  it("sel kosong, rusak, atau terbalik tidak dinilai", () => {
    expect(durasiDariSheet("", "2026-10-01 11:49")).toBeNull();
    expect(durasiDariSheet("2026-10-01 11:35", "")).toBeNull();
    expect(durasiDariSheet("bukan tanggal", "2026-10-01 11:49")).toBeNull();
    expect(durasiDariSheet("2026-10-01 12:00", "2026-10-01 11:00")).toBeNull();
  });

  it("menit pecahan dipertahankan agar asesmennya sama dengan jalur normal", () => {
    expect(parseWaktuSheet("2026-10-01 11:35")).toBe(Date.UTC(2026, 9, 1, 11, 35));
    expect(asesmenDurasi(durasiDariSheet("2026-10-01 11:35", "2026-10-01 11:36"))).toBe("Terlalu cepat");
    expect(asesmenDurasi(durasiDariSheet("2026-10-01 11:35", "2026-10-01 11:40"))).toBe("Normal");
  });
});

describe("kolom Lama Pengisian (Sheets)", () => {
  it("dibaca dari angka Durasi yang sama: 1,9 → 1 menit 54 detik, walau aslinya 1 menit 53 detik", () => {
    const row = sheetRow({
      phone: "6281",
      name: "Budi",
      consentSource: "inbound",
      startedAt: new Date("2026-10-15T02:00:00Z"),
      completedAt: new Date("2026-10-15T02:01:53Z"),
      questions: [],
      answers: [],
    });
    expect(row.slice(-9, -6)).toEqual([1.9, "Terlalu cepat", "1 menit 54 detik"]);
  });
});

describe("susunBarisSheet — kolom buntut ditaruh menurut judulnya", () => {
  const qs = [{ id: "u", text: "Umur?" }];
  const judul = sheetHeader(qs); // ... Umur?, Durasi (menit), Asesmen Durasi, Lama Pengisian
  const nilai = [
    "6281",
    "Budi",
    "Pesan masuk",
    "2026-10-15 09:00",
    "2026-10-15 09:02",
    "30",
    1.9,
    "Terlalu cepat",
    "1 menit 54 detik",
    "WhatsApp",
    "Kata pemicu",
    "Form",
    "",
    "QR post",
    "@budi.ig",
  ];
  const awal = ["Nomor", "Nama", "Sumber Kontak", "Mulai", "Selesai", "Umur?"];

  it("tab buatan worker: sama persis dengan urutan", () => {
    expect(susunBarisSheet(judul, judul, nilai)).toEqual(nilai);
  });

  it("kolom milik tim di kanan Asesmen TIDAK diisi data otomatis", () => {
    // Tab lama + kolom "Catatan QC" buatan tim. Menurut urutan, "1 menit 54 detik" akan
    // mendarat di Catatan QC pada setiap baris baru — tanpa galat apa pun.
    const aktual = [...awal, "Durasi (menit)", "Asesmen Durasi", "Catatan QC"];
    const baris = susunBarisSheet(judul, aktual, nilai);
    expect(baris).toEqual(nilai.slice(0, 8));
    expect(baris[aktual.indexOf("Catatan QC")]).toBeUndefined();
  });

  it("kolom yang judulnya ditambahkan skrip lebih ke kanan diisi di tempatnya", () => {
    const aktual = [...awal, "Durasi (menit)", "Asesmen Durasi", "Catatan QC", "Lama Pengisian"];
    const baris = susunBarisSheet(judul, aktual, nilai);
    expect(baris[8]).toBe(""); // Catatan QC dibiarkan kosong di baris baru
    expect(baris[9]).toBe("1 menit 54 detik");
  });

  it("tab tanpa judul sama sekali tetap menurut urutan", () => {
    expect(susunBarisSheet(judul, [], nilai)).toEqual(nilai);
  });
});

describe("kolom lokasi (Sheets)", () => {
  // Kolom sesudah Lama Pengisian pada survei tanpa lokasi: asal + Username IG. Dipotong
  // untuk meniru tab dari sebelum kolom-kolom itu ada.
  const SESUDAH_LAMA = JUDUL_ASAL.length + 1;
  const dasar = {
    phone: "6281",
    name: "Ani",
    consentSource: null,
    startedAt: new Date("2026-10-01T03:00:00Z"),
    completedAt: new Date("2026-10-01T03:05:00Z"),
    questions,
    answers: [],
  };

  it("paling belakang, setelah asesmen waktu — hanya bila diminta", () => {
    expect(sheetHeader(questions).slice(-9)).toEqual([...TRAILING_HEADER, ...JUDUL_ASAL, JUDUL_USERNAME_IG]);
    expect(sheetHeader(questions, { lokasi: true }).slice(-11)).toEqual([
      ...TRAILING_HEADER,
      ...JUDUL_LOKASI,
      ...JUDUL_ASAL,
      JUDUL_USERNAME_IG,
    ]);
    const baris = sheetRow({ ...dasar, lokasi: ["DKI Jakarta", "Beda provinsi"] });
    expect(baris).toHaveLength(sheetHeader(questions, { lokasi: true }).length);
    expect(baris.slice(-8, -6)).toEqual(["DKI Jakarta", "Beda provinsi"]);
    expect(sheetRow(dasar)).toHaveLength(sheetHeader(questions).length);
  });

  it("tab lama yang belum punya judul lokasi: nilai lokasi dilewati, tidak ada yang bergeser", () => {
    const judul = sheetHeader(questions, { lokasi: true });
    const lama = sheetHeader(questions).slice(0, -SESUDAH_LAMA);
    const nilai = sheetRow({ ...dasar, lokasi: ["Jawa Barat", "Sesuai"] });
    expect(susunBarisSheet(judul, lama, nilai)).toEqual(nilai.slice(0, lama.length));
  });

  it("kolom tim di kanan Lama Pengisian tidak terisi lokasi; judul lokasi dicari menurut namanya", () => {
    const judul = sheetHeader(questions, { lokasi: true });
    const aktual = [...sheetHeader(questions).slice(0, -SESUDAH_LAMA), "Catatan QC", ...JUDUL_LOKASI];
    const nilai = sheetRow({ ...dasar, lokasi: ["Jawa Barat", "Sesuai"] });
    const baris = susunBarisSheet(judul, aktual, nilai);
    expect(baris[aktual.indexOf("Catatan QC")]).toBe("");
    expect(baris.slice(-2)).toEqual(["Jawa Barat", "Sesuai"]);
  });

  it("pertanyaan yang kebetulan berjudul 'Durasi (menit)' tidak mengacaukan letak buntut", () => {
    const qs = [...questions, { id: "q3", text: TRAILING_HEADER[0] }];
    const judul = sheetHeader(qs, { lokasi: true });
    const nilai = sheetRow({
      ...dasar,
      questions: qs,
      answers: [{ questionId: "q3", value: "7" }],
      lokasi: ["Bali", "Sesuai"],
    });
    expect(susunBarisSheet(judul, judul, nilai)).toEqual(nilai);
  });

  it("cariBarisRespons: Nomor + Mulai, berapa pun urutannya", () => {
    const header = sheetHeader(questions, { lokasi: true });
    const mulai = fmtJakarta(dasar.startedAt);
    const baris = [
      ["6282", "", "", mulai],
      ["6281", "", "", "2026-09-30 10:00"],
      [" 6281 ", "", "", mulai],
    ];
    expect(cariBarisRespons(header, baris, "6281", mulai)).toEqual([2]);
    expect(cariBarisRespons(["Nama", "Mulai"], baris, "6281", mulai)).toEqual([]);
  });
});

describe("kolom asal responden (Sheets)", () => {
  const dasar = {
    phone: "6281",
    name: "Ani",
    consentSource: null,
    startedAt: new Date("2026-10-01T03:00:00Z"),
    completedAt: new Date("2026-10-01T03:05:00Z"),
    questions,
    answers: [],
    asal: { saluran: "WhatsApp", jalurMasuk: "Iklan", metode: "Form", iklanId: "A1", penanda: "QR post" },
  };
  const nilaiAsal = ["WhatsApp", "Iklan", "Form", "A1", "QR post"];

  it("paling akhir, sejajar dengan judulnya", () => {
    const baris = sheetRow({ ...dasar, lokasi: ["Bali", "Sesuai"] });
    const judul = sheetHeader(questions, { lokasi: true });
    expect(baris).toHaveLength(judul.length);
    expect(baris.slice(-6, -1)).toEqual(nilaiAsal);
    expect(judul.slice(-6, -1)).toEqual([...JUDUL_ASAL]);
  });

  it("tab yang sudah punya kolom lokasi: asal ikut terisi menurut judul, lokasi tidak bergeser", () => {
    const judul = sheetHeader(questions, { lokasi: true });
    const baris = susunBarisSheet(judul, judul, sheetRow({ ...dasar, lokasi: ["Bali", "Sesuai"] }));
    expect(baris[judul.indexOf("Provinsi Lokasi")]).toBe("Bali");
    expect(baris[judul.indexOf("Jalur Masuk")]).toBe("Iklan");
  });

  it("survei tanpa lokasi pada tab yang punya kolom lokasi: kolom lokasi dibiarkan kosong", () => {
    const aktual = sheetHeader(questions, { lokasi: true });
    const baris = susunBarisSheet(sheetHeader(questions), aktual, sheetRow(dasar));
    expect(baris[aktual.indexOf("Provinsi Lokasi")]).toBe("");
    expect(baris[aktual.indexOf("Metode")]).toBe("Form");
  });
});

describe("kolom Username IG (Sheets)", () => {
  const dasar = {
    phone: "ig:8123456789",
    name: "Siti",
    consentSource: "instagram",
    startedAt: new Date("2026-11-01T03:00:00Z"),
    completedAt: new Date("2026-11-01T03:05:00Z"),
    questions,
    answers: [],
    asal: { saluran: "Instagram", jalurMasuk: "Kata pemicu", metode: "Chatbot", iklanId: "" },
  };

  it("paling akhir untuk semua survei, berisi @username — kosong bila tak diketahui", () => {
    for (const lokasi of [false, true]) {
      const judul = sheetHeader(questions, { lokasi });
      expect(judul.at(-1)).toBe(JUDUL_USERNAME_IG);
      expect(judul.at(-2)).toBe("Penanda");
      const baris = sheetRow({ ...dasar, igUsername: "siti.ig", ...(lokasi ? { lokasi: ["Bali", "Sesuai"] } : {}) });
      expect(baris).toHaveLength(judul.length);
      expect(baris.at(-1)).toBe("@siti.ig");
    }
    expect(sheetRow({ ...dasar, igUsername: null }).at(-1)).toBe("");
    expect(sheetRow({ ...dasar, phone: "6281" }).at(-1)).toBe(""); // WhatsApp
  });

  it("tab lama yang sudah punya kolom asal: judulnya menyusul di kanan, tidak ada yang bergeser", () => {
    const judul = sheetHeader(questions);
    const lama = judul.slice(0, -1);
    expect(judulYangKurang(lama, judul)).toEqual({ mulai: lama.length, nilai: [JUDUL_USERNAME_IG] });
    const nilai = sheetRow({ ...dasar, igUsername: "siti.ig" });
    // Sebelum judulnya tertulis: nilainya dilewati, kolom lain persis di tempatnya.
    expect(susunBarisSheet(judul, lama, nilai)).toEqual(nilai.slice(0, -1));
  });

  it("kolom tim di kanan ID Iklan tidak terisi username; ditaruh menurut judulnya", () => {
    const judul = sheetHeader(questions);
    const aktual = [...judul.slice(0, -1), "Catatan QC", JUDUL_USERNAME_IG];
    const baris = susunBarisSheet(judul, aktual, sheetRow({ ...dasar, igUsername: "siti.ig" }));
    expect(baris[aktual.indexOf("Catatan QC")]).toBe("");
    expect(baris[aktual.indexOf(JUDUL_USERNAME_IG)]).toBe("@siti.ig");
    expect(baris[aktual.indexOf("Saluran")]).toBe("Instagram");
  });
});

describe("susunBarisSheet — kolom pertanyaan ditaruh menurut JUDUL", () => {
  const AWAL = ["Nomor", "Nama", "Sumber Kontak", "Mulai", "Selesai"];
  const BUNTUT = ["Durasi (menit)", "Asesmen Durasi", "Lama Pengisian"];
  const ID = ["6281", "Budi", "Pesan masuk", "2026-11-20 09:00", "2026-11-20 09:05"];
  const DUR = [5, "Normal", "5 menit"];

  it("pertanyaan ditambahkan di akhir: jawabannya TIDAK mendarat di kolom Durasi, durasinya tidak hilang", () => {
    // Kejadian yang dicegah: tab dibuat dengan Q1, Q2; lalu "Nomor HP" ditambahkan.
    const harap = [...AWAL, "Q1", "Q2", "Nomor HP", ...BUNTUT];
    const nilai = [...ID, "a", "b", "628123", ...DUR];
    const tabLama = [...AWAL, "Q1", "Q2", ...BUNTUT];
    const baris = susunBarisSheet(harap, tabLama, nilai);
    expect(baris).toEqual([...ID, "a", "b", ...DUR]); // Nomor HP menunggu judulnya
    // Setelah ensureTab menambahkan judulnya di ujung kanan:
    expect(susunBarisSheet(harap, [...tabLama, "Nomor HP"], nilai)).toEqual([...ID, "a", "b", ...DUR, "628123"]);
  });

  it("pertanyaan disisipkan di tengah: jawaban sesudahnya TIDAK bergeser", () => {
    const harap = [...AWAL, "Q1", "Sisipan", "Q2", ...BUNTUT];
    const nilai = [...ID, "a", "s", "b", ...DUR];
    const tab = [...AWAL, "Q1", "Q2", ...BUNTUT, "Sisipan"];
    expect(susunBarisSheet(harap, tab, nilai)).toEqual([...ID, "a", "b", ...DUR, "s"]);
  });

  it("pertanyaan dihapus: kolomnya dibiarkan kosong, yang lain tetap di tempatnya", () => {
    const harap = [...AWAL, "Q2", ...BUNTUT];
    const tab = [...AWAL, "Q1", "Q2", ...BUNTUT];
    expect(susunBarisSheet(harap, tab, [...ID, "b", ...DUR])).toEqual([...ID, "", "b", ...DUR]);
  });

  it("kolom tim yang disisipkan di tengah tidak pernah diisi", () => {
    const harap = [...AWAL, "Q1", ...BUNTUT];
    const tab = [...AWAL, "Catatan QC", "Q1", ...BUNTUT];
    expect(susunBarisSheet(harap, tab, [...ID, "a", ...DUR])).toEqual([...ID, "", "a", ...DUR]);
  });

  it("judul ganda dipasangkan menurut urutan kemunculan", () => {
    // Survei lama dengan dua pertanyaan bertulisan sama, dan pertanyaan berjudul "Nama".
    const harap = [...AWAL, "Alasan?", "Nama", "Alasan?", ...BUNTUT];
    const nilai = [...ID, "x", "Siti", "y", ...DUR];
    expect(susunBarisSheet(harap, harap, nilai)).toEqual(nilai);
  });

  it("judul dibandingkan setelah spasinya dirapikan", () => {
    const harap = [...AWAL, "Umur? ", ...BUNTUT];
    const tab = [...AWAL, " Umur?", ...BUNTUT];
    expect(susunBarisSheet(harap, tab, [...ID, "30", ...DUR])).toEqual([...ID, "30", ...DUR]);
  });

  it("petaKolomSheet: -1 untuk judul yang belum ada di tab", () => {
    expect(petaKolomSheet(["Nomor", "Q1", ...BUNTUT], ["Nomor", ...BUNTUT])).toEqual([0, -1, 1, 2, 3]);
  });

  it("pertanyaan baru berjudul 'Durasi (menit)' di ujung kanan tidak memindahkan buntut", () => {
    const qs = [{ id: "1", text: "Q1" }];
    const tab = sheetHeader(qs);
    const harap = sheetHeader([...qs, { id: "2", text: "Durasi (menit)" }]);
    const k1 = judulYangKurang(tab, harap);
    expect(k1).toEqual({ mulai: tab.length, nilai: ["Durasi (menit)"] });
    const tab2 = [...tab, "Durasi (menit)"];
    expect(judulYangKurang(tab2, harap)).toBeNull(); // tidak menggandakan judul buntut
    const peta = petaKolomSheet(harap, tab2);
    expect(peta[harap.indexOf("Q1") + 1]).toBe(tab.length); // pertanyaan → kolom barunya
    expect(peta[harap.lastIndexOf("Durasi (menit)")]).toBe(tab.indexOf("Durasi (menit)")); // buntut tetap
  });

  it("kolom tim berjudul 'Durasi (menit)' di ujung kanan tidak diisi dan tidak memicu judul ganda", () => {
    const tab = [...sheetHeader([{ id: "1", text: "Q1" }]), "Durasi (menit)"];
    const harap = sheetHeader([{ id: "1", text: "Q1" }]);
    expect(judulYangKurang(tab, harap)).toBeNull();
    expect(petaKolomSheet(harap, tab)).not.toContain(tab.length - 1);
  });

  it("judul kolom pertanyaan diubah tim: jawaban baru ke kolom baru di kanan, kolom itu tidak ditebak", () => {
    // Pertukaran yang disengaja: data satu pertanyaan bisa terbagi dua kolom, tetapi kolom yang
    // judulnya tidak dikenal (bisa milik tim, bisa pertanyaan terhapus) tidak pernah diisi.
    const qs = [
      { id: "1", text: "Q1" },
      { id: "2", text: "Apakah Anda puas dengan layanan?" },
    ];
    const harap = sheetHeader(qs);
    const tab = harap.map((j) => (j === "Apakah Anda puas dengan layanan?" ? "Kepuasan" : j));
    expect(judulYangKurang(tab, harap)).toEqual({ mulai: tab.length, nilai: ["Apakah Anda puas dengan layanan?"] });
    expect(petaKolomSheet(harap, tab)).not.toContain(6);
  });

  it("kolom tim di blok pertanyaan tidak pernah diisi, walau jumlah kolomnya pas", () => {
    const tab = [...sheetHeader([{ id: "1", text: "Q1" }]).slice(0, 6), "Catatan QC", ...TRAILING_HEADER];
    const harap = sheetHeader([
      { id: "1", text: "Q1" },
      { id: "2", text: "Q2 baru" },
    ]);
    expect(petaKolomSheet(harap, tab)).not.toContain(6);
  });

  it("pertanyaan berjudul 'Nama' tidak merebut kolom identitas yang judulnya diganti tim", () => {
    const harap = sheetHeader([{ id: "1", text: "Nama" }]);
    const tab = ["Nomor", "Nama Kontak", ...harap.slice(2)];
    const peta = petaKolomSheet(harap, tab);
    expect(peta[1]).toBe(1); // identitas Nama → kolom B
    expect(peta[5]).toBe(5); // pertanyaan "Nama" → kolomnya sendiri
  });

  it("judul 'Nomor' diganti tim: nomor tetap tertulis di kolom A", () => {
    const harap = sheetHeader([{ id: "1", text: "Q1" }]);
    const tab = ["Nomor WA", ...harap.slice(1)];
    expect(judulYangKurang(tab, harap)).toBeNull();
    expect(petaKolomSheet(harap, tab)[0]).toBe(0);
  });

  it("perbaikan teks pertanyaan: jawaban berikutnya ke kolom baru di kanan, kolom lama dibiarkan", () => {
    const tab = sheetHeader([{ id: "1", text: "Umur anda" }]);
    const harap = sheetHeader([{ id: "1", text: "Umur Anda?" }]);
    expect(judulYangKurang(tab, harap)).toEqual({ mulai: tab.length, nilai: ["Umur Anda?"] });
    expect(petaKolomSheet(harap, [...tab, "Umur Anda?"])[5]).toBe(tab.length);
  });

  describe("putaran review keempat", () => {
    const q = (...teks: string[]) => teks.map((x, i) => ({ id: String(i), text: x }));

    it("judul lanjutan berulang: setelah pertanyaan dihapus, 'Mengapa?' tetap ke kolom milik induknya", () => {
      const tab = sheetHeader(q("Puas?", "Mengapa?", "Rekomendasi?", "Mengapa?"));
      const harap = sheetHeader(q("Rekomendasi?", "Mengapa?"));
      const peta = petaKolomSheet(harap, tab);
      expect(peta[5]).toBe(7); // Rekomendasi?
      expect(peta[6]).toBe(8); // Mengapa? milik Rekomendasi?, bukan kolom G
      expect(judulYangKurang(tab, harap)).toBeNull();
    });

    it("judul lanjutan berulang: pasangan yang disisipkan mendapat kolom baru, dan stabil", () => {
      const tab = sheetHeader(q("Puas?", "Mengapa?", "Rekomendasi?", "Mengapa?"));
      const harap = sheetHeader(q("Puas?", "Mengapa?", "Pakai lagi?", "Mengapa?", "Rekomendasi?", "Mengapa?"));
      const kurang = judulYangKurang(tab, harap);
      expect(kurang?.nilai).toEqual(["Pakai lagi?", "Mengapa?"]);
      const tab2 = [...tab, ...kurang!.nilai];
      expect(judulYangKurang(tab2, harap)).toBeNull(); // tidak ditambah berulang kali
      const peta = petaKolomSheet(harap, tab2);
      expect(peta.slice(5, 11)).toEqual([5, 6, tab.length, tab.length + 1, 7, 8]);
    });

    it("kolom yang disisipkan tim di blok identitas tidak menerima nilai identitas", () => {
      const harap = sheetHeader(q("Q1"));
      const tab = ["No.", ...harap];
      const peta = petaKolomSheet(harap, tab);
      expect(peta.slice(0, 6)).toEqual([1, 2, 3, 4, 5, 6]);
      const kelurahan = [...harap.slice(0, 2), "Kelurahan", ...harap.slice(2)];
      expect(petaKolomSheet(harap, kelurahan).slice(0, 5)).toEqual([0, 1, 3, 4, 5]);
    });

    it("judul 'Durasi (menit)' diganti tim: kolom buntut tetap terisi, Durasi ditambahkan sekali saja", () => {
      const harap = sheetHeader(q("Q1"));
      const tab = harap.map((j) => (j === "Durasi (menit)" ? "Durasi" : j));
      const kurang = judulYangKurang(tab, harap);
      expect(kurang?.nilai).toEqual(["Durasi (menit)"]);
      const tab2 = [...tab, "Durasi (menit)"];
      expect(judulYangKurang(tab2, harap)).toBeNull();
      const peta = petaKolomSheet(harap, tab2);
      expect(peta[harap.indexOf("Asesmen Durasi")]).toBe(tab.indexOf("Asesmen Durasi"));
      expect(peta[harap.indexOf("Durasi (menit)")]).toBe(tab.length);
    });
  });
});

describe("kolom asesmen konsistensi (Sheets)", () => {
  const baris = (lokasi: boolean, konsistensi: boolean) =>
    sheetRow({
      phone: "6281",
      name: "Budi",
      consentSource: "import",
      startedAt: new Date("2026-12-01T03:00:00Z"),
      completedAt: new Date("2026-12-01T03:05:00Z"),
      questions,
      answers: [{ questionId: "q1", value: "Ya" }],
      ...(lokasi ? { lokasi: ["Banten", "Sesuai"] as const } : {}),
      ...(konsistensi ? { konsistensi: ["Perlu dicek", "Umur"] as const } : {}),
    });

  it("paling belakang, hanya untuk survei beraturan; judul dan baris selalu sama panjang", () => {
    expect(sheetHeader(questions)).not.toContain(JUDUL_KONSISTENSI[0]);
    expect(sheetHeader(questions, { konsistensi: true }).slice(-2)).toEqual([...JUDUL_KONSISTENSI]);
    for (const lokasi of [false, true])
      for (const konsistensi of [false, true])
        expect(baris(lokasi, konsistensi)).toHaveLength(sheetHeader(questions, { lokasi, konsistensi }).length);
  });

  it("tab yang sudah berisi data mendapat kedua judulnya di ujung kanan; kolom tim tidak diisi", () => {
    const lama = [...sheetHeader(questions, { lokasi: true }), "Catatan QC"];
    const harap = sheetHeader(questions, { lokasi: true, konsistensi: true });
    expect(judulYangKurang(lama, harap)).toEqual({ mulai: lama.length, nilai: [...JUDUL_KONSISTENSI] });
    const isi = susunBarisSheet(harap, [...lama, ...JUDUL_KONSISTENSI], baris(true, true));
    expect(isi.slice(-3)).toEqual(["", "Perlu dicek", "Umur"]);
    // Aturannya dihapus dari survei: kedua selnya sekadar kosong, tidak ada yang bergeser.
    const tanpa = susunBarisSheet(sheetHeader(questions), [...sheetHeader(questions), ...JUDUL_KONSISTENSI], baris(false, false)); // prettier-ignore
    expect(tanpa).toEqual(baris(false, false));
  });

  it.each([
    ["konsistensi", { konsistensi: true }, [...JUDUL_KONSISTENSI]],
    ["lokasi", { lokasi: true }, [...JUDUL_LOKASI]],
  ])("judul pertanyaan berulang yang pernah ditambahkan tidak ditambah lagi sesudah kolom %s", (_n, opsi, buntut) => {
    const q = (...t: string[]) => t.map((text, i) => ({ id: `q${i}`, text }));
    const tab = [...sheetHeader(q("Puas?", "Mengapa?", "Rekomendasi?")), "Mengapa?", ...buntut];
    expect(judulYangKurang(tab, sheetHeader(q("Puas?", "Mengapa?", "Rekomendasi?", "Mengapa?"), opsi))).toBeNull();
  });
});
