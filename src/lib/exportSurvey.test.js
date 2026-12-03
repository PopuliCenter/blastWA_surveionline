import { describe, it, expect } from "vitest";
import {
  barisUntukCsv,
  buildResponseRows,
  contactSourceLabel,
  exportFilename,
  INTERNAL_ATTRS,
  durasiMenit,
  asesmenDurasi,
  ditolakKuota,
  adaKolomLokasi,
  adaKolomKonsistensi,
  labelStatusLokasi,
} from "./exportSurvey";

const survey = { title: "Survei Ekonomi 2026!", questions: [{ text: "Puas?" }, { text: "Alasan?" }] };
const responses = [
  {
    phone: "628123",
    name: "  Andi  Susanto ",
    consentSource: "import",
    attributes: { Kota: "Bandung", Umur: 30, chatResolved: true, notes: "abaikan" },
    answers: [{ question: "Puas?", value: "Ya" }],
  },
  {
    phone: "628999",
    name: "",
    consentSource: "inbound",
    attributes: { Kota: "Jakarta" },
    answers: [
      { question: "Puas?", value: "Tidak" },
      { question: "Alasan?", value: "mahal " },
    ],
  },
];

describe("buildResponseRows", () => {
  const { header, rows } = buildResponseRows(survey, responses);

  it("header: Nomor, Nama, Sumber Kontak, pembobot (urut kemunculan), lalu tiap pertanyaan", () => {
    expect(header).toEqual([
      "Nomor",
      "Nama",
      "Sumber Kontak",
      "Saluran",
      "Jalur Masuk",
      "Metode",
      "ID Iklan",
      "Penanda",
      "Username IG",
      "Durasi (menit)",
      "Asesmen Durasi",
      "Lama Pengisian",
      "Kota",
      "Umur",
      "Puas?",
      "Alasan?",
    ]);
  });
  it("mengecualikan atribut internal chat", () => {
    expect(header).not.toContain("chatResolved");
    expect(header).not.toContain("notes");
    expect([...INTERNAL_ATTRS]).toContain("chatResolved");
  });
  it("baris cocok kolom; spasi dirapikan; sel kosong = ''", () => {
    // Durasi kosong: contoh ini tanpa stempel waktu, dan yang tak terhitung tidak dinilai.
    // Asal responden + Username IG: contoh ini tidak membawanya.
    const kosong6 = ["", "", "", "", "", ""];
    expect(rows[0]).toEqual(["628123", "Andi Susanto", "Impor", ...kosong6, "", "", "", "Bandung", "30", "Ya", ""]);
    expect(rows[1]).toEqual(["628999", "", "Pesan masuk", ...kosong6, "", "", "", "Jakarta", "", "Tidak", "mahal"]);
  });
  it("opts.upper → HURUF KAPITAL", () => {
    const up = buildResponseRows(survey, responses, { upper: true });
    expect(up.rows[0]).toEqual([
      "628123",
      "ANDI SUSANTO",
      "IMPOR",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "BANDUNG",
      "30",
      "YA",
      "",
    ]);
  });
  it("responden tanpa consentSource tetap punya sel terisi", () => {
    // Kontak lama sebelum consentSource dipakai. Sel kosong di kolom ini akan terbaca
    // sebagai data hilang; "(tidak diketahui)" menyatakan keadaannya dengan jujur.
    // Tanpa atribut → tak ada kolom pembobot, jadi tinggal 2 kolom pertanyaan yang kosong.
    const { rows: r } = buildResponseRows(survey, [{ phone: "628777", name: "Budi", answers: [] }]);
    expect(r[0]).toEqual(["628777", "Budi", "(tidak diketahui)", "", "", "", "", "", "", "", "", "", "", ""]);
  });
});

describe("contactSourceLabel", () => {
  it("menerjemahkan nilai yang dikenal", () => {
    expect(contactSourceLabel("import")).toBe("Impor");
    expect(contactSourceLabel("manual")).toBe("Manual");
    expect(contactSourceLabel("inbound")).toBe("Pesan masuk");
    expect(contactSourceLabel("form")).toBe("Formulir");
    expect(contactSourceLabel("instagram")).toBe("Instagram");
  });
  it("kosong atau bukan string → (tidak diketahui)", () => {
    expect(contactSourceLabel(null)).toBe("(tidak diketahui)");
    expect(contactSourceLabel(undefined)).toBe("(tidak diketahui)");
    expect(contactSourceLabel("")).toBe("(tidak diketahui)");
    expect(contactSourceLabel("   ")).toBe("(tidak diketahui)");
    expect(contactSourceLabel(42)).toBe("(tidak diketahui)");
  });
  it("sumber baru yang belum berlabel diteruskan apa adanya, bukan disembunyikan", () => {
    expect(contactSourceLabel("api")).toBe("api");
  });
});

describe("exportFilename", () => {
  it("slug judul + tanggal_jam + ekstensi (date di-inject)", () => {
    const d = new Date(2026, 6, 4, 9, 5); // 2026-07-04 09:05
    expect(exportFilename(survey, "xlsx", d)).toBe("survei-survei-ekonomi-2026-2026-07-04_0905.xlsx");
    expect(exportFilename(survey, "csv", d)).toBe("survei-survei-ekonomi-2026-2026-07-04_0905.csv");
  });
});

describe("asesmen durasi pengisian", () => {
  const resp = (menit, lain = {}) => ({
    phone: "628123",
    name: "A",
    consentSource: "import",
    attributes: {},
    answers: [],
    startedAt: "2026-10-06T00:00:00.000Z",
    completedAt: new Date(Date.parse("2026-10-06T00:00:00.000Z") + menit * 60000).toISOString(),
    ...lain,
  });

  it("menghitung menit dari selisih mulai dan selesai", () => {
    expect(durasiMenit(resp(4.5))).toBe(4.5);
    expect(durasiMenit(resp(0))).toBe(0);
  });

  it("memberi label sesuai aturan bawaan, termasuk tepat di batasnya", () => {
    expect(asesmenDurasi(0.5)).toBe("Terlalu cepat");
    expect(asesmenDurasi(1.99)).toBe("Terlalu cepat");
    expect(asesmenDurasi(2)).toBe("Terlalu cepat"); // "sampai 2 menit" — 2 masih termasuk
    expect(asesmenDurasi(2.1)).toBe("Normal");
    expect(asesmenDurasi(10)).toBe("Normal");
    expect(asesmenDurasi(10.1)).toBe("Lambat");
    expect(asesmenDurasi(30)).toBe("Lambat");
    expect(asesmenDurasi(30.1)).toBe("Terlalu lama");
    expect(asesmenDurasi(600)).toBe("Terlalu lama");
  });

  it("menutup celah 2-3 menit yang tidak disebut di rentang aslinya", () => {
    // Rentang yang diminta melompat dari "<2" ke "3-10". Lubangnya masuk Normal, bukan
    // Terlalu cepat: menaikkan batas curiga berarti menuduh lebih banyak responden.
    expect(asesmenDurasi(2.5)).toBe("Normal");
  });

  it("respons belum selesai tidak dinilai, bukan dinilai 'terlalu cepat'", () => {
    // Menebak di sini akan mencemari justru kolom yang dibuat untuk membersihkan data.
    expect(durasiMenit(resp(5, { completedAt: null }))).toBeNull();
    expect(asesmenDurasi(null)).toBe("");
  });

  it("stempel waktu terbalik diperlakukan sebagai tak terhitung", () => {
    const r = resp(5, { startedAt: "2026-10-06T01:00:00.000Z", completedAt: "2026-10-06T00:00:00.000Z" });
    expect(durasiMenit(r)).toBeNull();
  });

  it("kolomnya muncul di tabel ekspor dengan angka yang bisa dihitung", () => {
    const survey = { title: "S", questions: [{ text: "Q1" }] };
    const { header, rows } = buildResponseRows(survey, [resp(4.26), resp(45), resp(1)]);
    const iDurasi = header.indexOf("Durasi (menit)");
    expect(header.slice(iDurasi, iDurasi + 3)).toEqual(["Durasi (menit)", "Asesmen Durasi", "Lama Pengisian"]);
    expect(rows[0][iDurasi]).toBe(4.3); // angka, bukan teks — bisa disortir & dirata-ratakan
    expect(rows[0][iDurasi + 1]).toBe("Normal");
    expect(rows[1][iDurasi + 1]).toBe("Terlalu lama");
    expect(rows[2][iDurasi + 1]).toBe("Terlalu cepat");
  });
});

describe("buildResponseRows — asal responden", () => {
  it("Saluran, Jalur Masuk, Metode, dan ID Iklan ikut ke berkas ekspor", () => {
    const { header, rows } = buildResponseRows({ title: "S", questions: [{ text: "Q1" }] }, [
      { phone: "6281", answers: [], saluran: "WhatsApp", jalurMasuk: "Iklan", metode: "Form", iklanId: "238" },
    ]);
    const i = header.indexOf("Saluran");
    expect(header.slice(i, i + 4)).toEqual(["Saluran", "Jalur Masuk", "Metode", "ID Iklan"]);
    expect(rows[0].slice(i, i + 4)).toEqual(["WhatsApp", "Iklan", "Form", "238"]);
  });
});

describe("buildResponseRows — Username IG", () => {
  it("tepat setelah Penanda (kelompok asal), berisi @username atau kosong", () => {
    const { header, rows } = buildResponseRows({ title: "S", questions: [{ text: "Q1" }] }, [
      { phone: "ig:8123456789", answers: [], saluran: "Instagram", igUsername: "siti.ig" },
      { phone: "ig:8123456780", answers: [], saluran: "Instagram", igUsername: null },
      { phone: "6281", answers: [], saluran: "WhatsApp" },
    ]);
    const i = header.indexOf("Username IG");
    expect(header[i - 1]).toBe("Penanda");
    expect(rows.map((r) => r[i])).toEqual(["@siti.ig", "", ""]);
    expect(rows[0]).toHaveLength(header.length);
  });
});

describe("barisUntukCsv", () => {
  it("Username IG dipaksa teks agar '@' tidak terbaca sebagai rumus", () => {
    const header = ["Nomor", "ID Iklan", "Username IG", "Q1"];
    expect(barisUntukCsv(header, [["ig:1", "", "@siti.ig", "5"]])).toEqual([["ig:1", "", "\t@siti.ig", "5"]]);
  });

  it("Nama berawalan '@' (nama otomatis dari username) ikut dilindungi; nama biasa tidak", () => {
    const header = ["Nomor", "Nama", "Username IG"];
    expect(
      barisUntukCsv(header, [
        ["ig:1", "@siti.ig", "@siti.ig"],
        ["628", "Siti", ""],
      ]),
    ).toEqual([
      ["ig:1", "\t@siti.ig", "\t@siti.ig"],
      ["628", "Siti", ""],
    ]);
  });

  it("hanya ID Iklan yang dipaksa teks; sel kosong tetap kosong", () => {
    const header = ["Nomor", "ID Iklan", "Q1"];
    expect(
      barisUntukCsv(header, [
        ["628123", "120212345678901234", "5"],
        ["628456", "", "6"],
      ]),
    ).toEqual([
      ["628123", "\t120212345678901234", "5"],
      ["628456", "", "6"],
    ]);
  });
});

describe("kolom jawaban Nomor HP di CSV", () => {
  it("dikenali dari TIPE pertanyaan (bukan judul) dan dipaksa teks; kolom lain tidak", () => {
    const survey = {
      title: "S",
      questions: [
        { text: "Kota?", type: "text" },
        // Judulnya sengaja tidak menyebut "nomor": yang menentukan tipenya.
        { text: "Ke mana imbalan dikirim?", type: "phone", options: { saluran: "instagram" } },
        { text: "Umur?", type: "number" },
      ],
    };
    const { header, rows, kolomNomor } = buildResponseRows(survey, [
      {
        phone: "ig:8123",
        answers: [
          { question: "Kota?", value: "Bandung" },
          { question: "Ke mana imbalan dikirim?", value: "6281234567890" },
          { question: "Umur?", value: "41" },
        ],
      },
      { phone: "628777", answers: [{ question: "Kota?", value: "Solo" }] },
    ]);
    expect(kolomNomor).toEqual([header.indexOf("Ke mana imbalan dikirim?")]);
    const csv = barisUntukCsv(header, rows, kolomNomor);
    const iNomor = header.indexOf("Ke mana imbalan dikirim?");
    const iUmur = header.indexOf("Umur?");
    expect(csv[0][iNomor]).toBe("\t6281234567890");
    expect(csv[0][iUmur]).toBe("41");
    // Responden WhatsApp yang tidak ditanya: sel tetap kosong, bukan tab.
    expect(csv[1][iNomor]).toBe("");
  });

  it("survei tanpa pertanyaan Nomor HP: tidak ada kolom yang dipaksa teks selain yang lama", () => {
    const { kolomNomor } = buildResponseRows({ title: "S", questions: [{ text: "Q1", type: "text" }] }, []);
    expect(kolomNomor).toEqual([]);
  });
});

describe("buildResponseRows — respons yang ditolak kuota", () => {
  const surveiKuota = { title: "Survei Kuota", questions: [{ text: "Puas?" }] };
  const diterima = {
    phone: "62811",
    name: "Diterima",
    consentSource: "inbound",
    attributes: { Kota: "Bandung" },
    answers: [{ question: "Puas?", value: "Ya" }],
  };
  const ditolak = {
    phone: "62822",
    name: "Ditolak",
    consentSource: "inbound",
    // Atribut yang HANYA dimiliki responden yang ditolak.
    attributes: { Kota: "Bogor", Bobot: 2 },
    ditolakKuotaPada: "2026-10-13T04:00:00.000Z",
    alasanDitolakKuota: "provinsi",
    answers: [{ question: "Puas?", value: "Tidak" }],
  };

  it("tidak ikut ke berkas", () => {
    const { rows } = buildResponseRows(surveiKuota, [diterima, ditolak]);
    expect(rows).toHaveLength(1);
    expect(rows[0][0]).toBe("62811");
  });

  it("tidak meninggalkan kolom pembobot kosong milik responden yang ditolak", () => {
    // Disaring SEBELUM kolom pembobot dikumpulkan. Kalau sesudahnya, "Bobot" tetap
    // menjadi kolom yang isinya kosong di semua baris — terlihat seperti impor yang rusak.
    const { header } = buildResponseRows(surveiKuota, [diterima, ditolak]);
    expect(header).toContain("Kota");
    expect(header).not.toContain("Bobot");
  });

  it("ditolakKuota hanya bernilai benar untuk respons yang memang ditolak", () => {
    expect(ditolakKuota(ditolak)).toBe(true);
    expect(ditolakKuota(diterima)).toBe(false);
    expect(ditolakKuota({ ditolakKuotaPada: null })).toBe(false);
    expect(ditolakKuota(undefined)).toBe(false);
  });
});

describe("buildResponseRows — aturan durasi survei dan kode wilayah", () => {
  const surveiWilayah = {
    title: "Survei Wilayah",
    questions: [
      { text: "Provinsi?", type: "wilayah" },
      { text: "Jumlah anak?", type: "text" },
    ],
    aturanDurasi: { batas: [{ sampai: 3, label: "Terlalu cepat" }], selebihnya: "Aman" },
  };
  const respons = (menit) => ({
    phone: "6281",
    name: "Budi",
    attributes: {},
    startedAt: "2026-10-15T02:00:00.000Z",
    completedAt: new Date(Date.parse("2026-10-15T02:00:00.000Z") + menit * 60000).toISOString(),
    answers: [
      { question: "Provinsi?", value: "Jawa Barat (32)" },
      { question: "Jumlah anak?", value: "Dua (2)" },
    ],
  });

  it("kode resmi wilayah dibuang, jawaban lain yang berakhiran angka dalam kurung tidak", () => {
    const { header, rows } = buildResponseRows(surveiWilayah, [respons(5)]);
    expect(rows[0][header.indexOf("Provinsi?")]).toBe("Jawa Barat");
    expect(rows[0][header.indexOf("Jumlah anak?")]).toBe("Dua (2)");
  });

  it("asesmen memakai aturan milik survei", () => {
    const { header, rows } = buildResponseRows(surveiWilayah, [respons(2.5), respons(4)]);
    const i = header.indexOf("Asesmen Durasi");
    expect(rows.map((r) => r[i])).toEqual(["Terlalu cepat", "Aman"]);
  });
});

describe("kolom Lama Pengisian di ekspor", () => {
  it("menuliskan arti menit desimal: 1,9 menit = 1 menit 54 detik", () => {
    const r = {
      phone: "6281",
      name: "Budi",
      startedAt: "2026-10-15T02:00:00.000Z",
      // 1 menit 53 detik = 1,88 menit → tertulis 1,9. Kolom penjelasnya harus membaca 1,9
      // sebagai 1 menit 54 detik, bukan 53 — kalau tidak ia tampak membantah angkanya.
      completedAt: "2026-10-15T02:01:53.000Z",
      answers: [],
    };
    const { header, rows } = buildResponseRows({ title: "S", questions: [] }, [r]);
    expect(rows[0][header.indexOf("Durasi (menit)")]).toBe(1.9);
    expect(rows[0][header.indexOf("Lama Pengisian")]).toBe("1 menit 54 detik");
  });
});

describe("HURUF KAPITAL mencakup kolom Lama Pengisian", () => {
  it("semua sel teks kapital, termasuk lama pengisian", () => {
    const r = {
      phone: "6281",
      name: "Budi",
      startedAt: "2026-10-15T02:00:00.000Z",
      completedAt: "2026-10-15T02:02:30.000Z",
      answers: [],
    };
    const { header, rows } = buildResponseRows({ title: "S", questions: [] }, [r], { upper: true });
    expect(rows[0][header.indexOf("Lama Pengisian")]).toBe("2 MENIT 30 DETIK");
  });
});

describe("kolom lokasi di ekspor", () => {
  const dasar = { phone: "628111", name: "A", answers: [] };

  it("survei yang tidak meminta lokasi tidak mendapat kolom kosong", () => {
    const { header } = buildResponseRows({ title: "S", questions: [] }, [{ ...dasar, statusLokasi: "tidak-diminta" }]);
    expect(header).not.toContain("Status Lokasi");
  });

  it("provinsi lokasi dan statusnya, tanpa koordinat", () => {
    const { header, rows } = buildResponseRows({ title: "S", questions: [], mintaLokasi: true }, [
      {
        ...dasar,
        statusLokasi: "tidak-sesuai",
        lokasi: { lat: -6.2, lng: 106.85, kodeProvinsi: "31", provinsi: "DKI Jakarta" },
      },
      { ...dasar, phone: "628222", statusLokasi: "belum-dibagikan", lokasi: null },
    ]);
    const iProv = header.indexOf("Provinsi Lokasi");
    const iStatus = header.indexOf("Status Lokasi");
    expect(iStatus).toBe(iProv + 1);
    expect(rows[0][iProv]).toBe("DKI Jakarta");
    expect(rows[0][iStatus]).toBe("Beda provinsi");
    expect(rows[1][iProv]).toBe("");
    expect(rows[1][iStatus]).toBe("Tidak dibagikan");
    expect(rows[0].join(" ")).not.toContain("106.85");
  });

  it("survei yang dulu meminta lokasi tetap mengekspor kolomnya", () => {
    expect(adaKolomLokasi({ mintaLokasi: false }, [{ statusLokasi: "sesuai" }])).toBe(true);
    expect(labelStatusLokasi("sesuai")).toBe("Sesuai");
    expect(labelStatusLokasi(undefined)).toBe("");
  });
});

describe("kolom asesmen konsistensi", () => {
  const A = ["Asesmen Konsistensi", "Catatan Konsistensi"];
  const beraturan = { ...survey, questions: [{ text: "HP?", type: "phone" }], aturanKonsistensi: [{ id: "a" }] };
  const isi = [
    { ...responses[0], asesmenKonsistensi: "Tidak konsisten", catatanKonsistensi: "Umur; Skor" },
    { ...responses[1], asesmenKonsistensi: "", catatanKonsistensi: "" },
  ];

  it("hanya untuk survei beraturan, sebelum pembobot dan pertanyaan", () => {
    expect(buildResponseRows(survey, responses).header).not.toContain(A[0]);
    const { header, rows, kolomNomor } = buildResponseRows(beraturan, isi);
    const i = header.indexOf(A[0]);
    expect(header.slice(i, i + 3)).toEqual([...A, "Kota"]);
    expect(rows[0].slice(i, i + 2)).toEqual(["Tidak konsisten", "Umur; Skor"]);
    expect(kolomNomor).toEqual([header.length - 1]);
    // Yang ditandai tidak pernah dibuang di sini — menyaring adalah pilihan di Laporan.
    expect(rows).toHaveLength(2);
    expect(buildResponseRows(beraturan, isi, { upper: true }).rows[0][i]).toBe("TIDAK KONSISTEN");
  });

  it("daftar survei yang belum dimuat ulang: labelnya sendiri sudah cukup", () => {
    expect(adaKolomKonsistensi(survey, isi)).toBe(true);
    expect(adaKolomKonsistensi(survey, responses)).toBe(false);
  });

  it("nama berkas hasil saringan diberi akhiran", () => {
    expect(exportFilename({ title: "A" }, "csv", new Date(2026, 11, 3, 9, 5), "-tanpa-tidak-konsisten")).toBe(
      "survei-a-2026-12-03_0905-tanpa-tidak-konsisten.csv",
    );
  });
});
