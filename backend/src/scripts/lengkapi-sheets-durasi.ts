/**
 * Lengkapi dan rapikan tab Google Sheets yang SUDAH berisi data:
 *   • kolom "Durasi (menit)" dan "Asesmen Durasi" — diisi bila kosong, dan label asesmennya
 *     disesuaikan dengan aturan milik survei (bila aturannya diubah setelah barisnya masuk);
 *   • kolom pertanyaan Wilayah — kode resminya dibuang: "Jawa Barat (32)" → "Jawa Barat";
 *   • kolom "Provinsi Lokasi" dan "Status Lokasi" (survei yang meminta lokasi) — diambil dari
 *     basis data dan dicocokkan ke baris lewat Nomor + Mulai; judulnya ditambahkan di kanan
 *     bila belum ada. Status yang berubah ("Tidak dibagikan" → "Sesuai") ikut diperbarui;
 *   • kolom "Asesmen Konsistensi" dan "Catatan Konsistensi" (survei yang punya aturan konsistensi)
 *     — dinilai ulang dari basis data, juga dicocokkan lewat Nomor + Mulai. Jalankan setiap kali
 *     aturannya diubah. Survei yang aturannya DIHAPUS tidak disentuh: hapus kolomnya manual.
 *
 * Kenapa perlu: kolom-kolom itu ditulis oleh alur sinkron, dan alur sinkron hanya berjalan
 * saat ada respons BARU yang selesai. Survei yang sudah ditutup tidak akan pernah memicunya.
 *
 * Yang ditulis HANYA sel yang nilainya berubah, dalam satu permintaan per tab. Sel berisi
 * rumus tidak disentuh, durasi yang sudah tertulis dipertahankan, dan tab yang pemiliknya
 * tidak pasti hanya diisi pada sel yang kosong. Aturan lengkapnya — dan alasannya — ada di
 * lib/rapikanSheets.ts. Tidak ada baris yang ditambah, dihapus, atau digeser.
 *
 * Survei pemilik tab dikenali dari namanya (nama tab = judul survei, aturan yang sama dengan
 * worker sinkron). Durasi dihitung dari isi spreadsheet itu sendiri, bukan dicocokkan kembali
 * ke basis data: satu nomor bisa mengisi lebih dari sekali, dan urutan baris bisa sudah
 * diubah tim yang menyortir tabelnya. Lokasi tidak ada di spreadsheet, jadi diambil dari basis
 * data — dicocokkan per baris lewat Nomor + Mulai, bukan menurut urutan, dengan alasan sama.
 *
 * Pemakaian (dari folder backend/):
 *   npm run lengkapi:sheets            # hanya menampilkan rencana, tidak menulis
 *   npm run lengkapi:sheets -- --apply # benar-benar menulis
 *
 * Aman diulang: menjalankannya dua kali tidak mengubah apa pun pada kali kedua.
 */
import { prisma } from "../db.js";
import { decryptJson } from "../lib/crypto.js";
import { parseServiceAccount } from "../lib/googleAuth.js";
import { fmtJakarta, kunciBaris, sheetTabName } from "../lib/sheetRows.js";
import { rencanaKonsistensiTab, rencanaLokasiTab, rencanaRapikanTab, type PemilikTab } from "../lib/rapikanSheets.js";
import { penilaiKonsistensi } from "../lib/asesmenKonsistensi.js";
import { PILIH_LOKASI, lokasiDiSheet, nilaiLokasiSheet } from "../services/lokasiSheet.js";
import {
  readSpreadsheetMeta,
  readRange,
  readRangeMentah,
  writeRange,
  writeCells,
  kolomA1,
  lebarkanKolom,
} from "../services/sheetPush.js";

// Nilai kolom lokasi untuk SEMUA respons yang dimintai lokasi, menurut kunci Nomor + Mulai.
// Tidak dibatasi per tab: tab yang judul surveinya sudah diganti tidak lagi cocok dengan
// survei mana pun, padahal barisnya tetap bisa dikenali lewat kuncinya. Dua respons
// berkunci sama (nomor sama, mulai di menit yang sama) tidak bisa dibedakan di spreadsheet —
// ditandai null dan dilewati, bukan ditebak.
async function nilaiLokasiSemua(): Promise<Map<string, [string, string] | null>> {
  const responses = await prisma.surveyResponse.findMany({
    where: {
      completedAt: { not: null },
      ditolakKuotaPada: null,
      OR: [
        { lokasiDimintaPada: { not: null } },
        { lokasiDiterimaPada: { not: null } },
        { survey: { mintaLokasi: true } },
      ],
    },
    select: {
      ...PILIH_LOKASI,
      startedAt: true,
      contact: { select: { phone: true } },
      survey: { select: { mintaLokasi: true } },
    },
  });
  const nilai = new Map<string, [string, string] | null>();
  for (const x of responses) {
    if (!lokasiDiSheet(x.survey.mintaLokasi, x)) continue;
    const k = kunciBaris(x.contact.phone, fmtJakarta(x.startedAt));
    nilai.set(k, nilai.has(k) ? null : await nilaiLokasiSheet(x));
  }
  return nilai;
}

// Label konsistensi untuk respons semua survei yang punya aturan. Kunci kembar dicari di antara
// SEMUA respons selesai, bukan hanya milik survei beraturan: orang yang sama bisa mengisi dua survei
// di menit yang sama, dan labelnya tidak boleh mendarat di baris survei yang lain.
async function nilaiKonsistensiSemua(): Promise<Map<string, [string, string] | null>> {
  const nilai = new Map<string, [string, string] | null>();
  const surveys = await prisma.survey.findMany({
    select: {
      id: true,
      aturanKonsistensi: true,
      questions: { orderBy: { order: "asc" }, select: { id: true, type: true, options: true } },
    },
  });
  const beraturan = surveys.flatMap((s) => {
    const penilai = penilaiKonsistensi(s.aturanKonsistensi, s.questions);
    return penilai ? [{ id: s.id, penilai }] : [];
  });
  if (!beraturan.length) return nilai;

  const jumlah = new Map<string, number>();
  const semua = await prisma.surveyResponse.findMany({
    where: { completedAt: { not: null }, ditolakKuotaPada: null },
    select: { startedAt: true, contact: { select: { phone: true } } },
  });
  const kunci = (x: { startedAt: Date; contact: { phone: string } }) =>
    kunciBaris(x.contact.phone, fmtJakarta(x.startedAt));
  for (const x of semua) jumlah.set(kunci(x), (jumlah.get(kunci(x)) ?? 0) + 1);

  for (const s of beraturan) {
    const responses = await prisma.surveyResponse.findMany({
      where: { surveyId: s.id, completedAt: { not: null }, ditolakKuotaPada: null },
      select: {
        startedAt: true,
        completedAt: true,
        consentDitolak: true,
        ditolakKuotaPada: true,
        contact: { select: { phone: true } },
        answers: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { questionId: true, value: true } },
      },
    });
    for (const x of responses) nilai.set(kunci(x), jumlah.get(kunci(x)) === 1 ? s.penilai(x) : null);
  }
  return nilai;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");

  const cfg = await prisma.sheetConfig.findUnique({ where: { id: "default" } });
  if (!cfg?.spreadsheetId || !cfg.serviceAccountJson) {
    console.log("Integrasi Google Sheets belum dikonfigurasi (ID spreadsheet / kunci service account kosong).");
    return;
  }
  const sa = parseServiceAccount(decryptJson<string>(cfg.serviceAccountJson));
  const id = cfg.spreadsheetId;

  const { title, tabs } = await readSpreadsheetMeta(sa, id);
  console.log(`Spreadsheet: ${title}\nTab: ${tabs.length}\n`);

  // Tab → survei pemiliknya. Dua survei lama yang judulnya menjadi nama tab yang sama
  // berbagi satu tab; pemiliknya tidak pasti, jadi dicatat sebagai "ambigu", bukan dipilih
  // salah satu sembarang.
  const surveys = await prisma.survey.findMany({
    select: {
      title: true,
      aturanDurasi: true,
      questions: { where: { type: "wilayah" }, select: { text: true } },
    },
  });
  const pemilikPerTab = new Map<string, PemilikTab | "ambigu">();
  for (const s of surveys) {
    const k = sheetTabName(s.title).toLowerCase();
    pemilikPerTab.set(
      k,
      pemilikPerTab.has(k) ? "ambigu" : { aturanDurasi: s.aturanDurasi, teksWilayah: s.questions.map((q) => q.text) },
    );
  }
  const nilaiLokasi = await nilaiLokasiSemua();
  const nilaiKonsistensi = await nilaiKonsistensiSemua();

  let totalSel = 0;
  for (const tab of tabs) {
    const header = ((await readRange(sa, id, tab, "1:1"))[0] ?? []).map(String);
    const p = pemilikPerTab.get(tab.toLowerCase());
    const pemilik = p && p !== "ambigu" ? p : null;

    // Seluruh data tab dibaca SEKALI, apa adanya (rumus tetap rumus). Sampai tujuh kolom di kanan
    // header: tempat kolom durasi (tiga), lokasi (dua), dan konsistensi (dua) yang mungkin ditambahkan.
    const baris = header.length ? await readRangeMentah(sa, id, tab, `A2:${kolomA1(header.length + 6)}`) : [];
    const r = rencanaRapikanTab({ header, baris, pemilik });
    const judulDurasi = r.lewati === undefined ? r.judulBaru : null;
    const headerDurasi = judulDurasi ? [...header, ...judulDurasi.nilai] : header;
    const rl = nilaiLokasi.size ? rencanaLokasiTab({ header: headerDurasi, baris, nilai: nilaiLokasi }) : null;
    const rk = nilaiKonsistensi.size
      ? rencanaKonsistensiTab({
          header: rl?.lewati === undefined && rl?.judulBaru ? [...headerDurasi, ...rl.judulBaru.nilai] : headerDurasi,
          baris,
          nilai: nilaiKonsistensi,
        })
      : null;

    if (r.lewati !== undefined) {
      console.log(`  ${tab}: dilewati — ${r.lewati}.`);
    } else {
      const catatan =
        p === "ambigu"
          ? " (dimiliki lebih dari satu survei berjudul sama — hanya sel kosong yang diisi, kolom Wilayah tidak disentuh)"
          : !pemilik
            ? " (tidak cocok dengan survei mana pun — hanya sel kosong yang diisi, kolom Wilayah tidak disentuh)"
            : "";
      console.log(
        `  ${tab}: ${baris.length} baris → ${r.hitung.durasi} durasi diisi, ${r.hitung.asesmen} asesmen diubah, ` +
          `${r.hitung.lama} lama pengisian diisi, ` +
          `${r.hitung.wilayah} sel Wilayah dibuang kodenya${r.judulBaru ? ", judul kolom ditambahkan" : ""}${catatan}`,
      );
    }
    const pasangan = (
      [
        ["lokasi", rl],
        ["konsistensi", rk],
      ] as const
    ).flatMap(([nama, x]) => {
      if (!x) return [];
      if (x.lewati !== undefined) {
        console.log(`    ${nama}: dilewati — ${x.lewati}.`);
        return [];
      }
      console.log(
        `    ${nama}: ${x.hitung.diperbarui} baris diperbarui` +
          (x.hitung.takDitemukan ? `, ${x.hitung.takDitemukan} baris tak cocok dengan respons mana pun` : "") +
          (x.judulBaru ? ", judul kolom ditambahkan" : ""),
      );
      return [x];
    });
    const judulBaru = [judulDurasi, ...pasangan.map((x) => x.judulBaru)].filter((j) => j !== null);

    const sel = [...(r.lewati === undefined ? r.sel : []), ...pasangan.flatMap((x) => x.sel)];
    totalSel += sel.length;

    if (!apply) continue;
    // Grid tab punya jumlah kolom tetap; judul dan sel di kanannya ditolak Google bila grid
    // belum dilebarkan ("exceeds grid limits").
    let kolomTerjauh = Math.max(0, ...judulBaru.map((j) => j.kolom + j.nilai.length));
    for (const c of sel) if (c.kolom >= kolomTerjauh) kolomTerjauh = c.kolom + 1;
    if (kolomTerjauh) await lebarkanKolom(sa, id, tab, kolomTerjauh);
    for (const j of judulBaru) await writeRange(sa, id, tab, `${kolomA1(j.kolom)}1`, [j.nilai]);
    if (sel.length)
      await writeCells(
        sa,
        id,
        tab,
        sel.map((s) => ({ a1: `${kolomA1(s.kolom)}${s.baris + 2}`, nilai: s.nilai })),
      );
  }

  console.log(`\nTotal sel yang ${apply ? "ditulis" : "akan ditulis"}: ${totalSel}`);
  if (!apply) console.log("\nIni hanya rencana. Jalankan ulang dengan -- --apply untuk menulis.");
  else console.log("Selesai ditulis.");
}

main()
  .catch((err) => {
    console.error("Gagal:", err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
