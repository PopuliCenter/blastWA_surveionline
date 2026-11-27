/**
 * Pulihkan respons yang dulu ditolak karena kuotanya penuh, setelah klien menaikkan target.
 *
 * Kenapa perlu: menaikkan target TIDAK memulihkan apa pun dengan sendirinya. Respons yang
 * sudah ditolak tetap tidak dihitung, tidak ikut ekspor, dan tidak ada di Google Sheets —
 * padahal pesannya sudah terkirim dan sudah ditagih Meta. Skrip ini mengembalikannya.
 *
 * Yang bisa dipulihkan hanya respons yang jawabannya LENGKAP: formulir Flow, dan respons
 * chat yang ditolak di akhir. Respons chat yang dihentikan begitu provinsinya ketahuan
 * penuh berhenti di pertanyaan wilayah — jawabannya tidak lengkap, jadi dibiarkan. Orangnya
 * tetap bisa mengisi ulang dari awal lewat kata pemicu.
 *
 * Dipulihkan urut waktu ditolak, dan tiap respons tetap tunduk pada kuota yang baru: bila
 * jatah provinsinya habis lagi di tengah jalan, sisanya dilewati, tidak dipaksakan masuk.
 * Pemeriksaannya memakai kunci yang sama dengan mesin survei, jadi aman dijalankan saat
 * survei masih menerima responden.
 *
 * Pemakaian (dari folder backend/):
 *   npm run pulihkan:kuota                              # ringkasan seluruh survei
 *   npm run pulihkan:kuota -- --survei=<id>             # pratinjau satu survei
 *   npm run pulihkan:kuota -- --survei=<id> --apply     # benar-benar memulihkan
 *   npm run pulihkan:kuota -- --survei=<id> --provinsi=32,33          # pratinjau dua provinsi
 *   npm run pulihkan:kuota -- --survei=<id> --provinsi=32,33 --apply  # pulihkan dua provinsi saja
 *
 * --provinsi= menerima kode ("32") maupun nama ("Jawa Barat"), dipisah koma; "tanpa" untuk
 * respons yang provinsinya tidak diketahui. Hanya respons dari provinsi itu yang DICOBA,
 * jadi provinsi lain tidak ikut terisi walau masih punya sisa jatah.
 *
 * Tombol "Pulihkan" di layar Kuota memakai layanan yang sama (services/pulihKuota.ts).
 *
 * --apply sengaja mewajibkan --survei: memulihkan seluruh survei sekaligus terlalu mudah
 * dilakukan tanpa sengaja.
 *
 * Aman diulang: yang sudah dipulihkan tidak tersentuh lagi pada kali berikutnya.
 */
import { prisma } from "../db.js";
import { connection } from "../redis.js";
import { sheetQueue } from "../queue/sheetQueue.js";
import { bacaFilterProvinsi, pulihkanDitolakSurvei, ringkasDitolak } from "../services/pulihKuota.js";

function argumen(nama: string): string | null {
  const awalan = `--${nama}=`;
  const a = process.argv.find((x) => x.startsWith(awalan));
  return a ? a.slice(awalan.length).trim() || null : null;
}

const angka = (n: number) => n.toLocaleString("id-ID");

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const surveiId = argumen("survei");
  const teksProvinsi = argumen("provinsi");
  if (apply && !surveiId) {
    console.log("--apply wajib disertai --survei=<id>. Jalankan tanpa --apply untuk melihat daftar survei.");
    process.exitCode = 1;
    return;
  }
  if (surveiId && /^<.*>$/.test(surveiId)) {
    console.log("Ganti <id> dengan id survei sungguhan — lihat daftarnya dengan menjalankan skrip tanpa opsi.");
    process.exitCode = 1;
    return;
  }

  let filter: string[] | undefined;
  // --provinsi yang ADA tetapi tidak terbaca (ditulis "--provinsi 32" dengan spasi, atau
  // nilainya kosong) dihentikan: diam-diam memperlakukannya sebagai "semua provinsi" justru
  // mengisi provinsi yang ingin dihindari.
  const adaOpsiProvinsi = process.argv.some((x) => x === "--provinsi" || x.startsWith("--provinsi="));
  if (adaOpsiProvinsi && !teksProvinsi) {
    console.log("--provinsi perlu nilai, tanpa spasi: --provinsi=32,33 (kode atau nama provinsi).");
    process.exitCode = 1;
    return;
  }
  if (teksProvinsi) {
    const f = bacaFilterProvinsi(teksProvinsi);
    // Nama yang salah ketik DIHENTIKAN, bukan dilewati: memulihkan "semua kecuali yang salah
    // ketik" diam-diam bisa membuat provinsi yang dimaksud justru tidak ikut.
    if (f.tidakDikenal.length) {
      console.log(`Provinsi tidak dikenal: ${f.tidakDikenal.join(", ")}. Pakai kode (mis. 32) atau nama resmi.`);
      process.exitCode = 1;
      return;
    }
    if (!f.kunci.length) {
      console.log("--provinsi tidak berisi provinsi apa pun. Contoh: --provinsi=32,33");
      process.exitCode = 1;
      return;
    }
    filter = f.kunci;
  }

  const surveys = await prisma.survey.findMany({
    where: {
      ...(surveiId ? { id: surveiId } : {}),
      responses: { some: { ditolakKuotaPada: { not: null } } },
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  if (!surveys.length) {
    console.log(
      surveiId ? "Survei ini tidak punya respons yang ditolak kuota." : "Tidak ada respons yang ditolak kuota.",
    );
    return;
  }

  let adaTertahanTutup = false;
  for (const { id } of surveys) {
    const r = await ringkasDitolak(id, filter);
    if (!r) continue;
    if (r.tertahanTutup) adaTertahanTutup = true;

    console.log(`\n${r.title}`);
    console.log(`  id survei            : ${r.surveyId}`);
    if (filter)
      console.log(
        `  Provinsi             : ${r.perProvinsi.map((p) => p.nama).join(", ") || "(tidak ada yang ditolak)"}`,
      );
    console.log(
      `  Ditolak              : ${angka(r.ditolak)} (${angka(r.batasGlobal)} batas global, ${angka(r.batasProvinsi)} batas provinsi, ` +
        `${angka(r.masukSetelahDitutup)} masuk setelah survei ditutup)`,
    );
    console.log(`  Jawaban lengkap      : ${angka(r.bisaDipulihkan)} — bisa dipulihkan`);
    console.log(`  Muat kuota sekarang  : ${angka(r.muat)} — sisanya menunggu target dinaikkan`);
    if (r.sudahDiterima)
      console.log(
        `  Sudah mengisi ulang  : ${angka(r.sudahDiterima)} — orangnya sudah diterima, tidak perlu dipulihkan`,
      );
    if (r.tertahanTutup)
      console.log(`  Setelah ditutup      : ${angka(r.tertahanTutup)} — buka lagi surveinya dulu untuk memulihkan`);
    console.log(`  Dihentikan di tengah : ${angka(r.dihentikan)} — tidak bisa dipulihkan`);

    // Rincian per provinsi hanya untuk satu survei — di ringkasan seluruh survei terlalu panjang.
    if (surveiId && r.perProvinsi.length) {
      console.log("\n  Per provinsi (bisa dipulihkan / muat bila provinsi itu saja dipulihkan / kuota terisi):");
      const lebar = Math.max(...r.perProvinsi.map((p) => p.nama.length));
      for (const p of r.perProvinsi) {
        const kuota = p.kodeProvinsi
          ? typeof p.target === "number"
            ? `${angka(p.terisi)} dari ${angka(p.target)}`
            : `${angka(p.terisi)}, tanpa batas`
          : "-";
        console.log(
          `    ${(p.kodeProvinsi ?? "--").padEnd(2)} ${p.nama.padEnd(lebar)}  ${String(p.bisaDipulihkan).padStart(4)} / ${String(p.muat).padStart(4)}  ·  ${kuota}`,
        );
      }
    }

    if (!apply) continue;

    const h = await pulihkanDitolakSurvei(id, filter);
    console.log(`\n  Dipulihkan           : ${angka(h.dipulihkan)} (dikirim ke antrean Google Sheets)`);
    for (const p of h.perProvinsi.filter((x) => x.dipulihkan)) console.log(`    ${p.nama}: ${angka(p.dipulihkan)}`);
    if (h.masihPenuh)
      console.log(
        `  Dilewati, kuota penuh: ${angka(h.masihPenuh)} — naikkan lagi targetnya bila ingin ikut dipulihkan`,
      );
    if (h.sudahDiterima)
      console.log(`  Dilewati, sudah ada  : ${angka(h.sudahDiterima)} — orangnya sudah mengisi ulang dan diterima`);
    if (h.masihDitutup)
      console.log(
        `  Dilewati, ditutup    : ${angka(h.masihDitutup)} — masuk setelah survei ditutup; buka lagi surveinya bila ingin ikut dipulihkan`,
      );
  }

  if (!apply) {
    console.log(
      "\nBelum ada yang diubah. Naikkan dulu targetnya di layar Kuota, lalu jalankan lagi dengan" +
        "\n--survei=<id> --apply untuk memulihkan respons yang lengkap (tambahkan --provinsi=... untuk" +
        "\nwilayah tertentu saja). Bisa juga lewat tombol Pulihkan di layar Kuota.",
    );
    if (adaTertahanTutup)
      console.log(
        "Respons yang masuk setelah survei ditutup baru ikut dipulihkan bila surveinya dibuka lagi" +
          "\n(status Aktif) — menaikkan target saja tidak cukup.",
      );
  }
}

main()
  .catch((err) => {
    console.error("Gagal:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sheetQueue.close().catch(() => {});
    connection.disconnect();
    await prisma.$disconnect();
  });
