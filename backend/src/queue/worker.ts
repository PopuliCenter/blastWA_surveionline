import { Worker, DelayedError, type ConnectionOptions } from "bullmq";
import { connection } from "../redis.js";

const bullConnection = connection as unknown as ConnectionOptions;
import { prisma } from "../db.js";
import { loadProviders, getProvider } from "../providers/registry.js";
import { BLAST_QUEUE, type BlastJob } from "./blastQueue.js";
import { SHEET_QUEUE, type SheetJob } from "./sheetQueue.js";
import { logError, logErrorSync, installProcessErrorHandlers } from "../lib/errorLog.js";
import { logGalatBerulang, logPulih } from "../lib/peredamGalat.js";
import { startRetentionSweeper } from "../lib/retention.js";
import { bolehMulaiSurvei, provinsiDariAtribut } from "../services/kuotaSurvei.js";
import { decryptJson } from "../lib/crypto.js";
import { parseServiceAccount } from "../lib/googleAuth.js";
import { sheetTabName, sheetHeader, sheetRow, susunBarisSheet } from "../lib/sheetRows.js";
import { penilaiKonsistensi } from "../lib/asesmenKonsistensi.js";
import { ensureTab, appendRow } from "../services/sheetPush.js";
import { lokasiDiSheet, nilaiLokasiSheet, perbaruiLokasiDiSheet } from "../services/lokasiSheet.js";
import { labelAsal } from "../lib/jalurRespons.js";
import { apakahInstagram } from "../lib/saluranKontak.js";

// Worker pengirim blast. Jalankan terpisah: `npm run dev:worker`.
// Pengaman anti-banned: lewati kontak opt-out, batas harian + jitter (warm-up).

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getPolicy() {
  return prisma.sendingPolicy.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
}

// Total pesan keluar hari ini (blast terkirim + balasan chat/survei) untuk cek batas harian.
// Balasan DM Instagram tidak dihitung: batas ini pengaman warm-up nomor WhatsApp, dan DM
// Instagram tidak menyentuh nomor itu sama sekali.
async function usedToday(): Promise<number> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const [sent, msgs] = await Promise.all([
    prisma.blastRecipient.count({ where: { status: "sent", updatedAt: { gte: start } } }),
    prisma.message.count({ where: { direction: "out", createdAt: { gte: start }, vendor: { not: "instagram" } } }),
  ]);
  return sent + msgs;
}

// Tandai blast selesai bila tidak ada penerima tersisa di antrian.
async function maybeComplete(blastId: string): Promise<void> {
  const remaining = await prisma.blastRecipient.count({ where: { blastId, status: "queued" } });
  if (remaining === 0) await prisma.blast.update({ where: { id: blastId }, data: { status: "completed" } });
}

async function main() {
  installProcessErrorHandlers("worker");
  await loadProviders();

  const worker = new Worker<BlastJob>(
    BLAST_QUEUE,
    async (job, token) => {
      const { recipientId, blastId, vendor, to, templateName, templateLang, bodyParams, text, flowToken } = job.data;
      const { headerMediaType, headerMediaUrl } = job.data;

      const recipient = await prisma.blastRecipient.findUnique({
        where: { id: recipientId },
        include: { contact: { select: { subscribed: true, attributes: true } } },
      });

      // 0) Idempotensi: bila recipient sudah TIDAK "queued" (mis. sudah terkirim lalu job
      // di-retry karena error transien), JANGAN kirim ulang → cegah pesan ganda ke pelanggan.
      if (!recipient) return "skip-missing";
      if (recipient.status !== "queued") return `skip-${recipient.status}`;

      // 0b) Alamat Instagram bukan nomor WhatsApp. blastService sudah menyaringnya; pagar ini
      // untuk job yang dibuat lewat jalan lain.
      if (apakahInstagram(to)) {
        await prisma.blastRecipient.update({
          where: { id: recipientId },
          data: { status: "failed", error: "dilewati: kontak Instagram tidak bisa di-broadcast" },
        });
        await maybeComplete(blastId);
        return "skip-instagram";
      }

      // 1) Lewati kontak yang sudah opt-out (penting untuk blast terjadwal)
      if (recipient.contact && !recipient.contact.subscribed) {
        await prisma.blastRecipient.update({
          where: { id: recipientId },
          data: { status: "failed", error: "dilewati: kontak opt-out" },
        });
        await maybeComplete(blastId);
        return "skip-optout";
      }

      // 1b) Kuota responden → lewati tanpa mengirim apa pun.
      //
      // Di SINILAH kuota per provinsi benar-benar menekan biaya. Penerima blast berasal dari
      // impor, jadi provinsinya sudah diketahui sebelum pesan dikirim; begitu kuota provinsi
      // itu penuh, sisa penerimanya dilewati dan tidak ada satu pesan pun yang ditagih.
      // Pemeriksaannya di sini, bukan saat blast dibuat, supaya angkanya SEGAR — kuota bisa
      // penuh di tengah pengiriman oleh responden yang masuk belakangan.
      if (blastId) {
        const blast = await prisma.blast.findUnique({ where: { id: blastId }, select: { surveyId: true } });
        if (blast?.surveyId) {
          const kodeProv = provinsiDariAtribut(recipient.contact?.attributes);
          const kuota = await bolehMulaiSurvei(blast.surveyId, kodeProv);
          if (!kuota.boleh) {
            // Angka dan jenis kuota BOLEH tercatat di sini: ini laporan untuk operator.
            // Larangan menyebut wilayah dan angka berlaku untuk pesan ke RESPONDEN.
            await prisma.blastRecipient.update({
              where: { id: recipientId },
              data: {
                status: "failed",
                error: `dilewati: kuota ${kuota.alasan} terpenuhi (${kuota.terisi}/${kuota.target})`,
              },
            });
            await maybeComplete(blastId);
            return `skip-kuota-${kuota.alasan}`;
          }
        }
      }

      // 2) Batas harian (warm-up) → tunda job ke besok bila kuota habis
      const policy = await getPolicy();
      if (policy.enabled && (await usedToday()) >= policy.dailyLimit) {
        const tomorrow = new Date();
        tomorrow.setHours(0, 0, 0, 0);
        await job.moveToDelayed(tomorrow.getTime() + 24 * 60 * 60 * 1000 + 60000, token);
        throw new DelayedError();
      }

      // 3) Jitter antar pesan agar pola kirim natural
      if (policy.enabled && policy.jitterMaxMs > 0) {
        const lo = Math.max(0, policy.jitterMinMs),
          hi = Math.max(lo, policy.jitterMaxMs);
        await sleep(lo + Math.floor(Math.random() * (hi - lo)));
      }

      const provider = getProvider(vendor);
      // Vendor templateless (mis. Baileys) → kirim teks final apa adanya.
      const result = provider.templateless
        ? await provider.sendText({ to, text: text ?? "" })
        : await provider.sendTemplate({
            to,
            templateName,
            languageCode: templateLang,
            bodyParams,
            ...(flowToken ? { flowToken } : {}),
            ...(headerMediaType && headerMediaUrl ? { headerMediaType, headerMediaUrl } : {}),
          });

      if (result.status === "failed") {
        const error = JSON.stringify(result.raw).slice(0, 1000);
        // Job ini dilempar ulang agar BullMQ mencoba lagi, jadi blok ini bisa dijalani
        // beberapa kali untuk penerima YANG SAMA. failedCount hanya boleh naik pada
        // percobaan pertama — kalau tidak, satu nomor gagal terhitung sebanyak retry-nya.
        const marked = await prisma.blastRecipient.updateMany({
          where: { id: recipientId, status: { not: "failed" } },
          data: { status: "failed", error },
        });
        if (marked.count > 0)
          await prisma.blast.update({ where: { id: blastId }, data: { failedCount: { increment: 1 } } });
        else await prisma.blastRecipient.update({ where: { id: recipientId }, data: { error } }); // perbarui keterangannya saja
        throw new Error(`Kirim gagal ke ${to}`); // biar BullMQ retry
      }

      await prisma.blastRecipient.update({
        where: { id: recipientId },
        data: {
          status: "sent",
          terkirimPada: new Date(),
          vendorMessageId: result.vendorMessageId || null,
          error: null,
        },
      });
      await prisma.blast.update({ where: { id: blastId }, data: { sentCount: { increment: 1 } } });

      await maybeComplete(blastId);
      return result.vendorMessageId;
    },
    {
      connection: bullConnection,
      concurrency: 5,
      limiter: { max: 20, duration: 1000 }, // maks 20 pesan / detik
    },
  );

  worker.on("failed", (job, err) => {
    console.error(`Job ${job?.id} gagal:`, err.message);
  });
  // Error tingkat worker (mis. koneksi Redis putus) → catat ke file log, TEREDAM.
  // ioredis memancarkan error tiap percobaan sambung ulang; tanpa peredam, satu deploy
  // menghasilkan puluhan baris identik berstempel waktu sama.
  worker.on("error", (err) => logGalatBerulang("worker", "worker", err));
  worker.on("completed", (job) => {
    console.log(`Job ${job.id} selesai → ${job.returnvalue}`);
  });

  // Pendorong respons survei → Google Sheets. Serial (concurrency 1): kuota Sheets
  // per-menit longgar untuk laju survei, dan urutan baris jadi kronologis.
  const sheetWorker = new Worker<SheetJob>(
    SHEET_QUEUE,
    async (job) => {
      // Lokasi yang datang setelah barisnya terkirim: perbarui dua sel lokasinya saja.
      if (job.name === "lokasi") return perbaruiLokasiDiSheet(job.data.responseId);

      const cfg = await prisma.sheetConfig.findUnique({ where: { id: "default" } });
      if (!cfg?.enabled || !cfg.spreadsheetId || !cfg.serviceAccountJson) return "skip-nonaktif";
      const sa = parseServiceAccount(decryptJson<string>(cfg.serviceAccountJson));

      const r = await prisma.surveyResponse.findUnique({
        where: { id: job.data.responseId },
        include: {
          contact: { select: { phone: true, name: true, igUsername: true, consentSource: true } },
          survey: {
            select: {
              title: true,
              aturanDurasi: true,
              mintaLokasi: true,
              mode: true,
              // type: pertanyaan Wilayah ditulis tanpa kode resminya ("Jawa Barat", bukan "Jawa Barat (32)").
              // options: percabangan & pilihan, untuk asesmen konsistensi.
              questions: { orderBy: { order: "asc" }, select: { id: true, text: true, type: true, options: true } },
              aturanKonsistensi: true,
            },
          },
          answers: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { questionId: true, value: true } },
        },
      });
      if (!r || !r.completedAt) return "skip-belum-selesai";
      // Penjaga terakhir untuk respons yang ditolak kuota. Mesin survei sudah tidak
      // mengantrekannya, tapi job dari sebelum penolakan bisa masih mengendap di antrean.
      // sheetSyncedAt sengaja TIDAK dicap: artinya "baris ini ada di spreadsheet".
      if (r.ditolakKuotaPada) return "skip-ditolak-kuota";
      // Penjaga idempoten: retry BullMQ maupun job ganda tidak boleh jadi dua baris.
      if (r.sheetSyncedAt) return "skip-sudah";

      const tab = sheetTabName(r.survey.title);
      // Kolom lokasi paling belakang, hanya untuk survei yang meminta lokasi. Ditulis
      // menurut keadaan SAAT INI; lokasi yang dibagikan belakangan memperbarui selnya
      // lewat job "lokasi" (enqueueSheetLokasi).
      const pakaiLokasi = lokasiDiSheet(r.survey.mintaLokasi, r);
      // Kolom konsistensi bergantung pada SURVEI-nya (ada aturan atau tidak), bukan pada responsnya:
      // judul dan baris harus selalu sama panjang.
      const nilaiKonsistensi = penilaiKonsistensi(r.survey.aturanKonsistensi, r.survey.questions);
      const judul = sheetHeader(r.survey.questions, { lokasi: pakaiLokasi, konsistensi: nilaiKonsistensi !== null });
      const judulTab = await ensureTab(sa, cfg.spreadsheetId, tab, judul);
      await appendRow(
        sa,
        cfg.spreadsheetId,
        tab,
        susunBarisSheet(
          judul,
          judulTab,
          sheetRow({
            phone: r.contact.phone,
            name: r.contact.name,
            consentSource: r.contact.consentSource,
            startedAt: r.startedAt,
            completedAt: r.completedAt,
            questions: r.survey.questions,
            answers: r.answers,
            aturanDurasi: r.survey.aturanDurasi,
            lokasi: pakaiLokasi ? await nilaiLokasiSheet(r) : undefined,
            asal: labelAsal(r, r.survey.mode),
            igUsername: r.contact.igUsername,
            konsistensi: nilaiKonsistensi?.(r),
          }),
        ),
      );
      await prisma.surveyResponse.update({ where: { id: r.id }, data: { sheetSyncedAt: new Date() } });
      return "ok";
    },
    {
      connection: bullConnection,
      concurrency: 1,
      // Kuota Google Sheets: 60 baca dan 60 tulis per menit per service account. Tiap job
      // memakai satu tulis (plus paling banyak satu baca). Dengan pembatas ini job MENUNGGU
      // gilirannya saat beban memuncak (mis. sesudah blast besar), alih-alih kena 429 dan
      // menghabiskan jatah percobaan ulangnya sampai barisnya hilang dari spreadsheet.
      limiter: { max: 50, duration: 60_000 },
    },
  );
  sheetWorker.on("failed", (job, err) => logError("worker", err, { scope: "sheetWorker", jobId: job?.id }));
  sheetWorker.on("error", (err) => logGalatBerulang("worker", "sheetWorker", err));

  // Pembersihan WebhookLog berkala. Ditaruh di worker, bukan backend, supaya hanya ada
  // SATU proses yang menjalankannya walau backend kelak diperbanyak.
  startRetentionSweeper();

  // Penutup cerita gangguan koneksi. Satu instance Redis dipakai kedua worker, jadi satu
  // sinyal "ready" menutup semua gangguan yang sedang aktif. Pada sambungan pertama yang
  // normal tidak ada gangguan aktif, sehingga tidak menulis apa pun.
  connection.on("ready", () => logPulih("worker", "Koneksi Redis"));

  console.log("✅ Blast worker berjalan, menunggu job...");

  // Graceful shutdown: tunggu job yang sedang diproses selesai sebelum keluar
  // (cegah blast setengah terkirim / status recipient nyangkut saat deploy/restart).
  const shutdown = async (sig: string) => {
    console.log(`${sig} diterima — menutup worker (menunggu job aktif)…`);
    try {
      await worker.close(); // BullMQ menunggu job aktif rampung
      await sheetWorker.close();
      await prisma.$disconnect();
    } catch (e) {
      logErrorSync("worker", e, { kind: "shutdown" });
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("Worker gagal start:", err);
  logErrorSync("worker", err, { kind: "startupFailure" });
  process.exit(1);
});
