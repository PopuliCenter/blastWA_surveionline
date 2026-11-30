/**
 * Periksa — dan bila diminta, betulkan — baris Google Sheets yang jawabannya salah tempat.
 *
 * Kenapa perlu: dulu jawaban ditulis ke spreadsheet menurut URUTAN pertanyaan. Survei yang
 * pertanyaannya ditambah, disisipkan, atau dihapus setelah tabnya terbentuk bisa berisi
 * baris yang jawabannya mendarat di bawah judul pertanyaan lain, atau di kolom
 * "Durasi (menit)" (dan durasinya hilang). Sekarang worker menaruh tiap nilai menurut
 * JUDUL kolomnya, tetapi baris yang telanjur salah tidak berubah dengan sendirinya.
 *
 * Skrip ini mencocokkan tiap baris spreadsheet dengan respons di basis data (kunci Nomor +
 * Mulai — bukan urutan, karena tim bisa menyortir baris), menyusun ulang nilai yang
 * seharusnya persis seperti worker, lalu membandingkan kolom pertanyaan dan durasinya.
 * Aturan sel mana yang boleh ditulis — dan alasannya — ada di lib/periksaSheets.ts:
 *   • baris SALAH TEMPAT (ada nilai yang jelas milik kolom lain) ditulis ulang;
 *   • sel KOSONG yang seharusnya berisi diisi (mis. jawaban pertanyaan yang dulu tak punya
 *     kolom — judul kolomnya ditambahkan di ujung kanan);
 *   • baris yang sekadar BERBEDA (mungkin dikoreksi tim di spreadsheet) hanya dilaporkan,
 *     kecuali --termasuk-berbeda;
 *   • sel rumus, kolom identitas, lokasi, asal, dan kolom milik tim tidak pernah disentuh.
 * Tidak ada baris yang ditambah, dihapus, atau digeser.
 *
 * Pemakaian (dari folder backend/):
 *   npm run periksa:sheets                                   # laporan semua tab, tidak menulis
 *   npm run periksa:sheets -- --survei=<id>                  # satu survei saja
 *   npm run periksa:sheets -- --survei=<id> --apply          # benar-benar menulis
 *   npm run periksa:sheets -- --survei=<id> --apply --termasuk-berbeda
 *
 * --apply sengaja mewajibkan --survei: menulis ulang seluruh spreadsheet sekaligus terlalu
 * mudah dilakukan tanpa sengaja. Aman diulang: kali kedua tidak ada lagi yang ditulis.
 */
import { prisma } from "../db.js";
import { decryptJson } from "../lib/crypto.js";
import { parseServiceAccount } from "../lib/googleAuth.js";
import { fmtJakarta, kunciBaris, sheetHeader, sheetRow, sheetTabName } from "../lib/sheetRows.js";
import { rencanaPeriksaTab, type NilaiRespons, type SelTulis } from "../lib/periksaSheets.js";
import { labelAsal } from "../lib/jalurRespons.js";
import { PILIH_LOKASI, lokasiDiSheet, nilaiLokasiSheet } from "../services/lokasiSheet.js";
import {
  daftarGrid,
  kolomA1,
  lebarkanKolom,
  readRangeMentah,
  readRanges,
  writeCells,
  writeRange,
} from "../services/sheetPush.js";

// Opsi yang boleh diulang: --tab="A" --tab="B".
function argumenSemua(nama: string): string[] {
  const awalan = `--${nama}=`;
  return process.argv
    .filter((x) => x.startsWith(awalan))
    .map((x) => x.slice(awalan.length).trim())
    .filter(Boolean);
}

function argumen(nama: string): string | null {
  const awalan = `--${nama}=`;
  const a = process.argv.find((x) => x.startsWith(awalan));
  return a ? a.slice(awalan.length).trim() || null : null;
}

const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Kuota Google: 60 baca + 60 tulis per menit per service account — dipakai BERSAMA worker yang
// mungkin sedang menulis baris baru. Tiap panggilan diberi jeda, dan galat sementara (429, 5xx,
// jaringan) dicoba lagi dengan jeda yang makin panjang. Semua panggilan di sini idempoten:
// baca, atau tulis ke sel yang tetap.
const JEDA_MS = 1500;
async function panggil<T>(fn: () => Promise<T>): Promise<T> {
  for (let coba = 1; ; coba++) {
    await tidur(JEDA_MS);
    try {
      return await fn();
    } catch (err) {
      const sementara = /Sheets API (429|50[0234])\b|fetch failed|ECONNRESET|ETIMEDOUT/i.test(String(err));
      if (!sementara || coba >= 6) throw err;
      const jeda = Math.min(60_000, 5_000 * 2 ** (coba - 1));
      console.log(`    (Google sibuk — mencoba lagi dalam ${Math.round(jeda / 1000)} detik)`);
      await tidur(jeda);
    }
  }
}

const angka = (n: number) => n.toLocaleString("id-ID");

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const timpaBerbeda = process.argv.includes("--termasuk-berbeda");
  const surveiId = argumen("survei");
  if (process.argv.some((x) => x === "--survei")) {
    console.log("--survei perlu nilai, tanpa spasi: --survei=<id>");
    process.exitCode = 1;
    return;
  }
  if (surveiId && /^<.*>$/.test(surveiId)) {
    console.log("Ganti <id> dengan id survei sungguhan — jalankan tanpa opsi untuk melihat laporan semua tab.");
    process.exitCode = 1;
    return;
  }
  if (apply && !surveiId) {
    console.log("--apply wajib disertai --survei=<id>. Jalankan tanpa --apply untuk melihat laporannya dulu.");
    process.exitCode = 1;
    return;
  }

  const cfg = await prisma.sheetConfig.findUnique({ where: { id: "default" } });
  if (!cfg?.spreadsheetId || !cfg.serviceAccountJson) {
    console.log("Integrasi Google Sheets belum dikonfigurasi (ID spreadsheet / kunci service account kosong).");
    return;
  }
  const sa = parseServiceAccount(decryptJson<string>(cfg.serviceAccountJson));
  const id = cfg.spreadsheetId;

  // Nilai seharusnya untuk setiap respons yang SUDAH terkirim ke spreadsheet, menurut kunci
  // Nomor + Mulai. Dua respons berkunci sama (nomor sama, mulai di menit yang sama) tidak bisa
  // dibedakan di spreadsheet — ditandai null dan dilewati, bukan ditebak.
  const respons = await prisma.surveyResponse.findMany({
    where: {
      sheetSyncedAt: { not: null },
      completedAt: { not: null },
      ditolakKuotaPada: null,
      ...(surveiId ? { surveyId: surveiId } : {}),
    },
    select: {
      id: true,
      surveyId: true,
      startedAt: true,
      completedAt: true,
      ...PILIH_LOKASI,
      saluran: true,
      jalurMasuk: true,
      penanda: true,
      metode: true,
      blastId: true,
      iklanId: true,
      contact: { select: { phone: true, name: true, consentSource: true, igUsername: true } },
      survey: {
        select: {
          title: true,
          aturanDurasi: true,
          mintaLokasi: true,
          mode: true,
          questions: { orderBy: { order: "asc" }, select: { id: true, text: true, type: true } },
        },
      },
      answers: { select: { questionId: true, value: true } },
    },
  });
  if (!respons.length) {
    console.log(
      surveiId
        ? "Survei ini belum punya respons yang terkirim ke spreadsheet."
        : "Belum ada respons yang terkirim ke spreadsheet.",
    );
    return;
  }
  const judulSurvei = new Map<string, string>();
  const nilai = new Map<string, NilaiRespons | null>();
  for (const r of respons) {
    judulSurvei.set(r.surveyId, r.survey.title);
    // Disusun PERSIS seperti worker (queue/worker.ts), termasuk lokasi, asal, dan username:
    // pada baris yang bergeser, jawaban bisa tumpah ke kolom-kolom itu dan harus dikembalikan.
    const pakaiLokasi = lokasiDiSheet(r.survey.mintaLokasi, r);
    const k = kunciBaris(r.contact.phone, fmtJakarta(r.startedAt));
    if (nilai.has(k)) {
      nilai.set(k, null);
      continue;
    }
    const lokasi = pakaiLokasi ? await nilaiLokasiSheet(r) : undefined;
    const asal = labelAsal(r, r.survey.mode);
    const qs = r.survey.questions;
    // Baris dengan n pertanyaan pertama saja — kandidat daftar "antara" (lib/periksaSheets.ts).
    const bangun = (n: number) => {
      const q = qs.slice(0, n);
      return {
        harapan: sheetHeader(q, { lokasi: pakaiLokasi }),
        nilai: sheetRow({
          phone: r.contact.phone,
          name: r.contact.name,
          consentSource: r.contact.consentSource,
          startedAt: r.startedAt,
          completedAt: r.completedAt,
          questions: q,
          answers: r.answers,
          aturanDurasi: r.survey.aturanDurasi,
          lokasi,
          asal,
          igUsername: r.contact.igUsername,
        }),
      };
    };
    const dijawab = new Set(r.answers.filter((a) => a.value.trim()).map((a) => a.questionId));
    let terakhirDijawab = 0;
    qs.forEach((q, x) => {
      if (dijawab.has(q.id)) terakhirDijawab = x + 1;
    });
    nilai.set(k, {
      responseId: r.id,
      surveyId: r.surveyId,
      ...bangun(qs.length),
      kandidat: bangun,
      jumlahPertanyaan: qs.length,
      terakhirDijawab,
    });
  }

  const grid = await panggil(() => daftarGrid(sa, id));
  console.log(
    `Tab di spreadsheet: ${grid.length}${surveiId ? ` · survei: ${judulSurvei.get(surveiId) ?? surveiId}` : ""}\n`,
  );

  // Hanya tab yang ditulis worker — nama tab = judul survei — yang ikut dibetulkan. Tab lain
  // berisi baris survei yang sama (salinan buatan tim untuk dibersihkan/dikirim, atau tab dari
  // judul lama survei yang diganti nama) hanya dilaporkan; ikut dibetulkan bila namanya
  // disebut dengan --tab="<nama>".
  const tabIzin = new Set(argumenSemua("tab"));
  const tercocok = new Set<string>();
  const total = { salahTempat: 0, berbeda: 0, diisi: 0, sel: 0, ditulis: 0, tabDitulis: 0, tabDihentikan: 0 };
  for (const g of grid) {
    if (!g.kolom) continue;
    const isi = await panggil(() => readRangeMentah(sa, id, g.tab, `A1:${kolomA1(g.kolom - 1)}`));
    const header = (isi[0] ?? []).map((v) => String(v ?? ""));
    const r = rencanaPeriksaTab({ header, baris: isi.slice(1), nilai });
    if (r.lewati !== undefined) {
      // Tab lain (buatan tim, atau milik survei lain saat --survei dipakai) tidak dilaporkan
      // satu per satu kecuali isinya memang dari beberapa survei.
      if (r.survei) {
        // Respons di tab campuran tetap dihitung "ditemukan" — bukan hilang.
        r.responsCocok?.forEach((x) => tercocok.add(x));
        console.log(
          `  ${g.tab}: dilewati — ${r.lewati}: ` +
            r.survei.map((x) => `"${judulSurvei.get(x) ?? x}" (${x})`).join(", ") +
            ". Biasanya karena survei lama diganti nama lalu survei baru memakai judul lamanya.",
        );
      }
      continue;
    }
    r.responsCocok.forEach((x) => tercocok.add(x));
    const h = r.hitung;
    const tabSurvei = sheetTabName(judulSurvei.get(r.surveyId) ?? "").toLowerCase();
    const bolehTulis = g.tab.toLowerCase() === tabSurvei || tabIzin.has(g.tab);
    const sel: SelTulis[] = bolehTulis ? [...r.selAman, ...(timpaBerbeda ? r.selBerbeda : [])] : [];
    total.salahTempat += h.salahTempat;
    total.berbeda += h.berbeda;
    total.diisi += h.diisi;
    total.sel += sel.length;

    const bermasalah = h.salahTempat || h.berbeda || h.diisi || r.judulBaru || h.duplikat || h.tertinggal;
    console.log(
      `  ${g.tab} [id survei ${r.surveyId}]${g.tab !== judulSurvei.get(r.surveyId) ? ` (survei: ${judulSurvei.get(r.surveyId)})` : ""}: ` +
        `${angka(h.cocok)} baris dicocokkan${bermasalah ? "" : " — semua sudah benar"}` +
        (h.takDikenal ? ` · ${angka(h.takDikenal)} baris tak dikenal (bukan respons survei ini / dibuat tim)` : "") +
        (h.kunciGanda ? ` · ${angka(h.kunciGanda)} baris berkunci ganda (dilewati)` : ""),
    );
    if (!bolehTulis)
      console.log(
        `    HANYA LAPORAN — ini bukan tab yang ditulis worker untuk survei itu (salinan buatan tim, atau tab ` +
          `judul lamanya). Tambahkan --tab="${g.tab}" bila tab ini memang ingin ikut dibetulkan.`,
      );
    if (h.salahTempat)
      console.log(`    Salah tempat     : ${angka(h.salahTempat)} baris — ditulis ulang dari basis data`);
    if (h.diisi) console.log(`    Sel kosong diisi : ${angka(h.diisi)}`);
    if (h.berbeda)
      console.log(
        `    Berbeda          : ${angka(h.berbeda)} baris — mungkin dikoreksi tim; ` +
          (timpaBerbeda ? "ikut ditimpa (--termasuk-berbeda)" : "TIDAK ditimpa kecuali --termasuk-berbeda"),
      );
    if (r.judulBaru)
      console.log(
        `    Judul kolom baru : ${r.judulBaru.nilai.map((j) => `"${j}"`).join(", ")} mulai kolom ${kolomA1(r.judulBaru.kolom)}`,
      );
    if (h.tertinggal)
      console.log(
        `    Periksa manual   : ${angka(h.tertinggal)} sel di kolom ${r.kolomTertinggal.map((j) => `"${j}"`).join(", ")} ` +
          "(judulnya tidak ada lagi di survei — pertanyaan dihapus) kemungkinan berisi jawaban pertanyaan sesudahnya " +
          "yang bergeser. TIDAK dibersihkan otomatis: kolom itu juga berisi jawaban asli dari sebelum penghapusan.",
      );
    if (h.duplikat)
      console.log(
        `    Baris ganda      : ${angka(h.duplikat)} — respons yang sama tertulis lebih dari sekali ` +
          `(baris ${r.barisDuplikat
            .slice(0, 10)
            .map((i) => i + 2)
            .join(", ")}${r.barisDuplikat.length > 10 ? ", …" : ""}); hapus manual bila perlu`,
      );
    for (const c of r.contoh)
      console.log(
        `      baris ${c.baris + 2}, kolom ${kolomA1(c.kolom)} "${c.judul.slice(0, 40)}": ` +
          `"${c.ada.slice(0, 40)}" → "${c.harus.slice(0, 40)}"`,
      );

    if (!apply || !bolehTulis || (!sel.length && !r.judulBaru)) continue;

    // Nomor baris dari pembacaan awal hanya berlaku selama urutan tab tidak berubah. Tepat
    // sebelum tiap penulisan, judul dan kolom Nomor+Mulai dibaca lagi (satu permintaan); bila
    // tim sudah menyortir, menyisipkan, atau menghapus baris, tab ini dihentikan — menulis
    // menurut nomor baris lama akan menimpa jawaban responden lain.
    const iNomor = header.map((x) => x.trim()).indexOf("Nomor");
    const iMulai = header.map((x) => x.trim()).indexOf("Mulai");
    const masihSama = async (baris: number[]): Promise<boolean> => {
      const [jdl, nomor, mulai] = await panggil(() =>
        readRanges(sa, id, g.tab, [
          "1:1",
          `${kolomA1(iNomor)}2:${kolomA1(iNomor)}`,
          `${kolomA1(iMulai)}2:${kolomA1(iMulai)}`,
        ]),
      );
      const judulKini = (jdl?.[0] ?? []).map((x) => String(x ?? "").trim());
      if (header.some((x, k) => x.trim() !== (judulKini[k] ?? ""))) return false;
      return baris.every((b) => kunciBaris(nomor?.[b]?.[0], mulai?.[b]?.[0]) === r.kunciPerBaris[b]);
    };
    const hentikan = () =>
      console.log(
        "    ✋ Dihentikan: urutan baris atau judul tab berubah selama penulisan. Tidak ada yang ditimpa; " +
          "jalankan lagi skripnya — yang sudah tertulis tidak ditulis ulang.",
      );
    // Tanpa Math.max(...sel): tab besar bisa menghasilkan ratusan ribu sel, melampaui batas
    // jumlah argumen fungsi.
    let kolomTerjauh = r.judulBaru ? r.judulBaru.kolom + r.judulBaru.nilai.length : 0;
    for (const c of sel) if (c.kolom + 1 > kolomTerjauh) kolomTerjauh = c.kolom + 1;
    if (kolomTerjauh > g.kolom) await panggil(() => lebarkanKolom(sa, id, g.tab, kolomTerjauh, g));
    if (r.judulBaru) {
      if (!(await masihSama([]))) {
        hentikan();
        continue;
      }
      const jb = r.judulBaru;
      await panggil(() => writeRange(sa, id, g.tab, `${kolomA1(jb.kolom)}1`, [jb.nilai]));
    }
    // Per 500 sel, masing-masing dengan jeda dan coba ulangnya sendiri: kuota tulis Google
    // 60/menit, dan satu panggilan untuk seluruh tab besar akan kena 429 di tengah jalan lalu
    // mengulang dari awal. Menulis ulang bagian yang sudah tertulis aman (nilainya sama).
    const PER_BAGIAN = 500;
    let berhenti = false;
    for (let x = 0; x < sel.length; x += PER_BAGIAN) {
      const bagian = sel.slice(x, x + PER_BAGIAN);
      if (!(await masihSama([...new Set(bagian.map((c) => c.baris))]))) {
        hentikan();
        berhenti = true;
        break;
      }
      await panggil(() =>
        writeCells(
          sa,
          id,
          g.tab,
          bagian.map((c) => ({ a1: `${kolomA1(c.kolom)}${c.baris + 2}`, nilai: c.nilai })),
        ),
      );
      total.ditulis += bagian.length;
      if (sel.length > PER_BAGIAN)
        console.log(`    … ${angka(Math.min(x + PER_BAGIAN, sel.length))}/${angka(sel.length)} sel`);
    }
    if (berhenti) {
      total.tabDihentikan++;
      continue;
    }
    total.tabDitulis++;
    console.log(`    → ${angka(sel.length)} sel ditulis`);
  }

  // Respons yang tercatat terkirim tetapi barisnya tidak ditemukan di tab mana pun: barisnya
  // dihapus tim, tabnya diganti nama lalu dihapus, atau kuncinya tak bisa dibedakan.
  const hilang = respons.filter((r) => !tercocok.has(r.id)).length;

  console.log(
    `\nRingkasan: ${angka(total.salahTempat)} baris salah tempat, ${angka(total.diisi)} sel kosong yang bisa diisi, ` +
      `${angka(total.berbeda)} baris berbeda.`,
  );
  if (hilang)
    console.log(
      `${angka(hilang)} respons tercatat sudah terkirim tetapi barisnya tidak ditemukan di spreadsheet ` +
        "(dihapus, atau kuncinya Nomor + Mulai tidak bisa dibedakan).",
    );
  if (!apply)
    console.log(
      `\nBelum ada yang ditulis (${angka(total.sel)} sel akan ditulis). Jalankan lagi dengan --survei=<id> --apply ` +
        "untuk menulis.",
    );
  else
    console.log(
      `\nSelesai: ${angka(total.ditulis)} sel ditulis, ${angka(total.tabDitulis)} tab selesai` +
        (total.tabDihentikan ? `, ${angka(total.tabDihentikan)} tab dihentikan — jalankan lagi skripnya.` : "."),
    );
}

main()
  .catch((err) => {
    console.error("Gagal:", err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
