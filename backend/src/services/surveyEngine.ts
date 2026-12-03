import type { Prisma, RecipientStatus } from "@prisma/client";
import { prisma } from "../db.js";
import { getProvider } from "../providers/registry.js";
import type { NormalizedInbound, SendResult } from "../providers/types.js";
import { normalizePhone } from "../lib/phone.js";
import { alamatInstagram, apakahInstagram, idInstagram, saluranDari, type Saluran } from "../lib/saluranKontak.js";
import { ALLOWED_FROM, MESSAGE_ALLOWED_FROM, counterField } from "../lib/deliveryStatus.js";
import {
  isOptOutExact,
  isOptInExact,
  isOptOutMessage,
  isOptInMessage,
  OPT_OUT_REPLY,
  OPT_IN_REPLY,
} from "../lib/optOut.js";
import { suppressNumber, unsuppressNumber } from "../lib/optOutList.js";
import { kodeProvinsiDari } from "../lib/wilayah.js";
import {
  ALASAN_DITUTUP,
  bolehMulaiSurvei,
  pesanKuotaPenuh,
  provinsiAwal,
  pulihkanRespons,
  statusKuotaSurveiAktif,
  stempelProvinsi,
  tolakKarenaKuota,
  tutupRespons,
} from "./kuotaSurvei.js";
import { findAutoResponse } from "./autoResponder.js";
import { tentukanJalur, type AsalTercatat } from "../lib/jalurRespons.js";
import { cocokkanPemicuSaluran, labelPemicu, saluranSurveiBoleh } from "../lib/pemicu.js";
import { isSetuju } from "../lib/kosakata.js";
import { teksAjakanSurvei, teksSurveiBerakhir } from "../lib/ajakanSurvei.js";
import { enqueueSheetLokasi, enqueueSheetSync } from "../queue/sheetQueue.js";
import { parseFlowAnswers, flowOutOfSync, fieldName, pertanyaanTakBerlakuDiFormulir } from "../lib/flowJson.js";
import { logError } from "../lib/errorLog.js";
import {
  BERLAKU_PERMINTAAN_MS,
  PESAN_MINTA_LOKASI_BAWAAN,
  PETUNJUK_LOKASI_TANPA_TOMBOL,
  TERIMA_KASIH_LOKASI,
  bulatkanKoordinat,
  saringLokasi,
} from "../lib/lokasi.js";
import { provinsiDariTitik } from "./petaProvinsi.js";
import { botSedangDiam } from "./modeBot.js";
import { bacaPengaturanSapaan, type PengaturanSapaan } from "./balasanSapaan.js";
import { isiTemplatSapaan, kenaliSapaan, tanpaSalam } from "../lib/sapaan.js";
import { perbaruiProfilInstagram, profilKedaluwarsa } from "./profilInstagram.js";
import {
  validateAnswer,
  formatQuestion,
  closingText,
  langkahBerikutUntuk,
  langkahBerlaku,
  adaPertanyaanBerlaku,
  pertanyaanBerlaku,
  isFlowAbandoned,
  BLAST_REPLY_WINDOW_MS,
  shouldStartSurveyFromBlast,
  looksLikeQuestion,
  matchesTriggerInSentence,
  disaringKeluar,
  saringJawaban,
  type QLite,
} from "../lib/surveyLogic.js";

// Mesin survei berbasis chat dengan tipe pertanyaan kaya:
// text | rating (min-max, label jangkar opsional) | number | choice (1 pilihan) |
// multichoice (boleh >1, balas "1,3") | boolean (ya/tidak) | image
// Mendukung pertanyaan opsional (skip) & validasi jawaban (re-prompt bila salah).
// Logika murni (validasi, format, percabangan, penutup) ada di lib/surveyLogic.ts (teruji unit).

const SKIP_WORDS = ["lewati", "skip", "lewat", "-"];
// Simpan/cabut langganan + balas konfirmasinya. Dipakai dari dua tempat: pencocokan
// ketat di awal, dan pencocokan longgar untuk kontak yang tidak sedang mengisi survei.
async function doOptOut(contactId: string, vendor: string, phone: string): Promise<void> {
  const sebelum = await prisma.contact.findUnique({ where: { id: contactId }, select: { subscribed: true } });
  await prisma.contact.update({ where: { id: contactId }, data: { subscribed: false, optOutAt: new Date() } });
  // Dicatat juga di daftar penekan yang berdiri sendiri. Penanda pada Contact ikut hilang
  // bila kontaknya dihapus, dan tanpa daftar ini nomor yang sama bisa diimpor ulang lalu
  // dihubungi lagi seolah tak pernah menolak.
  await suppressNumber(phone, "pesan berhenti");
  // Bot diam (services/modeBot.ts): konfirmasi STOP tetap dikirim, tetapi hanya saat nomornya
  // BARU berhenti — STOP yang diulang-ulang tidak dibalas berkali-kali.
  if (sebelum?.subscribed === false && (await botSedangDiam())) return;
  await reply(vendor, phone, OPT_OUT_REPLY, contactId, "optout");
}

async function doOptIn(
  contact: { id: string; consentSource: string | null; consentAt: Date | null },
  vendor: string,
  phone: string,
): Promise<void> {
  await prisma.contact.update({
    where: { id: contact.id },
    data: {
      subscribed: true,
      optOutAt: null,
      consentSource: contact.consentSource ?? "inbound",
      consentAt: contact.consentAt ?? new Date(),
    },
  });
  // Orangnya sendiri yang menyatakan berlangganan lagi — satu-satunya alasan sah untuk
  // mengangkat nomor dari daftar penekan.
  await unsuppressNumber(phone);
  // Bot diam: dicatat, tetapi tidak dibalas. Kata berlangganan ("mulai", "daftar", "gabung")
  // sering muncul di pesan biasa ("kapan mulai lagi?"), dan konfirmasi "Anda kembali
  // berlangganan" untuk orang yang tak pernah berhenti hanya menambah tagihan.
  if (await botSedangDiam()) return;
  await reply(vendor, phone, OPT_IN_REPLY, contact.id, "optout");
}

// Respons ini berjalan sebagai formulir (WhatsApp Flow)? Ditentukan METODE yang tercatat saat
// survei dimulai — survei mode Form tetap berjalan sebagai chatbot bila vendornya tidak punya
// Flow (Instagram, Qontak, Baileys) atau Flow ID-nya belum diisi. Respons dari sebelum metode
// dicatat (null) memakai mode surveinya, sama dengan lib/jalurRespons.ts labelAsal.
function caraForm(r: { metode: string | null; survey: { mode: string } }): boolean {
  return (r.metode ?? (r.survey.mode === "flow" ? "form" : "chatbot")) === "form";
}

// Survei ini dikirim sebagai formulir WhatsApp Flow kepada alamat ini? Instagram, Qontak, dan Baileys
// tidak punya Flow: di sana survei mode Form berjalan sebagai chatbot.
function bisaKirimFormulir(s: { mode: string; flowId: string | null }, vendor: string, phone: string): boolean {
  return (
    s.mode === "flow" &&
    Boolean(s.flowId) &&
    typeof getProvider(vendor).sendFlow === "function" &&
    !apakahInstagram(phone)
  );
}

// Sesi chat yang sudah lebih dari 24 jam tidak disentuh: dilihat dari jawaban terakhirnya.
async function sesiDitinggalkan(r: { id: string; startedAt: Date }): Promise<boolean> {
  const terakhir = await prisma.answer.findFirst({
    where: { responseId: r.id },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return Date.now() - (terakhir?.createdAt ?? r.startedAt).getTime() > SEHARI_MS;
}

export async function handleInboundEvents(events: NormalizedInbound[]): Promise<void> {
  for (const ev of events) {
    try {
      if (ev.kind === "status") await handleStatus(ev);
      else if (ev.kind === "message") await handleMessage(ev);
    } catch (err) {
      console.error("handleInbound error:", err);
    }
  }
}

async function handleStatus(ev: NormalizedInbound): Promise<void> {
  if (!ev.refMessageId || !ev.deliveryStatus) return;
  const next = ev.deliveryStatus;

  // Status antar dicatat pada pesannya sendiri LEBIH DULU, terlepas dari blast.
  // Dulu fungsi ini langsung berhenti saat pesannya bukan bagian blast, sehingga
  // formulir survei dan balasan bot yang gagal diantar tidak meninggalkan jejak di mana
  // pun — vendor sudah menerima panggilan API-nya, jadi aplikasi terlanjur mencatat
  // "terkirim" dan kegagalannya tak pernah terlihat sampai responden mengeluh.
  //
  // Penjagaan transisi memakai satu UPDATE bersyarat, sama seperti blast di bawah:
  // callback datang "at least once" dan bisa kembar, jadi status yang sudah lebih maju
  // tidak boleh dimundurkan oleh callback yang telat.
  await prisma.message.updateMany({
    where: {
      vendorMessageId: ev.refMessageId,
      OR: [{ deliveryStatus: null }, { deliveryStatus: { in: [...MESSAGE_ALLOWED_FROM[next]] } }],
    },
    data: {
      deliveryStatus: next,
      failedReason: next === "failed" ? (ev.deliveryError ?? "Vendor tidak menyebutkan alasan.") : null,
    },
  });

  const recipient = await prisma.blastRecipient.findUnique({ where: { vendorMessageId: ev.refMessageId } });
  if (!recipient) return;

  // Perubahan status dilakukan BERSYARAT di database: updateMany hanya mengenai baris
  // yang statusnya masih boleh berpindah ke `next`. Ini satu perintah UPDATE, jadi bila
  // dua callback kembar datang bersamaan hanya satu yang lolos (count 1) dan penghitung
  // pun naik sekali. Membaca dulu lalu menulis (findUnique + update) tidak aman di sini
  // karena Meta mengirim status blast dalam burst.
  const moved = await prisma.blastRecipient.updateMany({
    where: { id: recipient.id, status: { in: [...ALLOWED_FROM[next]] } },
    data: { status: next },
  });
  if (moved.count === 0) return; // callback duplikat atau transisi mundur → abaikan

  const field = counterField(next);
  if (field) await prisma.blast.update({ where: { id: recipient.blastId }, data: { [field]: { increment: 1 } } });
}

// Tulis pesan masuk, kecuali pesan dengan ID vendor yang sama sudah pernah tercatat.
// false = kiriman ganda; jangan diproses lagi. Kunci advisory per ID pesan menjaga agar
// pemeriksaan dan penulisan tidak disela kiriman kembar yang datang bersamaan — tanpa itu
// keduanya lolos pemeriksaan sebelum salah satunya sempat menulis.
async function tulisPesanMasuk(data: Prisma.MessageUncheckedCreateInput): Promise<boolean> {
  if (!data.vendorMessageId) {
    await prisma.message.create({ data });
    return true;
  }
  const kunci = `${data.vendor}:${data.vendorMessageId}`;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${kunci}))`;
    const ada = await tx.message.findFirst({
      where: { vendor: data.vendor, vendorMessageId: data.vendorMessageId, direction: "in" },
      select: { id: true },
    });
    if (ada) return false;
    await tx.message.create({ data });
    return true;
  });
}

async function handleMessage(ev: NormalizedInbound): Promise<void> {
  if (!ev.from) return;
  const mulaiProses = new Date();

  // Kontak Instagram disimpan dengan alamat "ig:<IGSID>" — TIDAK PERNAH lewat normalizePhone,
  // yang akan mengubah ID-nya menjadi nomor HP palsu (lib/saluranKontak.ts).
  const instagram = ev.vendor === "instagram";
  const phone = instagram ? alamatInstagram(ev.from) : normalizePhone(ev.from);
  // Nama profil WhatsApp dipakai HANYA untuk mengisi kekosongan. Nama dari impor atau
  // input manual lebih mungkin akurat, sedangkan push name bisa diubah pemilik nomor
  // kapan saja — jadi `update: {}` sengaja dibiarkan kosong agar tak pernah menimpa.
  //
  // Kontak Instagram mencatat asalnya sejak dibuat ("Sumber Kontak = Instagram" di Respons,
  // ekspor, dan Sheets), karena mereka tidak mungkin datang dari impor atau blast.
  //
  // Dua pesan PERTAMA yang tiba bersamaan ("Assalamualaikum", lalu "isi survei") sama-sama mencoba
  // membuat kontaknya; yang kalah kena galat unik. Dulu galat itu membuang pesannya tanpa jejak —
  // sekarang ia memakai kontak yang baru saja dibuat pesan satunya.
  const contact = await prisma.contact
    .upsert({
      where: { phone },
      update: {},
      create: {
        phone,
        name: ev.senderName,
        ...(instagram ? { consentSource: "instagram", consentAt: new Date() } : {}),
      },
    })
    .catch((err: { code?: string }) => {
      if (err?.code !== "P2002") throw err;
      return prisma.contact.findUniqueOrThrow({ where: { phone } });
    });
  // Iklan yang diketuk disimpan di kontak, karena datanya hanya ikut pada pesan ini, padahal
  // surveinya bisa baru dimulai beberapa pesan kemudian.
  if (ev.iklan) {
    await prisma.contact.update({
      where: { id: contact.id },
      data: { iklanId: ev.iklan.id, iklanJudul: ev.iklan.judul, iklanPada: new Date() },
    });
  }
  // Iklan Instagram yang diketuk orang yang SUDAH pernah mengobrol datang sebagai referral
  // tanpa pesan. Ketukannya sudah dicatat di atas; tidak ada yang perlu dijawab.
  if (instagram && ev.iklan && !ev.text && !ev.mediaType) return;

  const storedText =
    ev.interactiveType === "nfm_reply"
      ? "[formulir survei terkirim]"
      : ev.location
        ? "[lokasi]"
        : (ev.text ?? (ev.mediaType ? `[${ev.mediaType}]` : null));
  // Penyaring pesan ganda. Meta mengirim ulang webhook yang dianggapnya belum diterima —
  // Instagram sampai 36 jam — dan tanpa penyaring ini jawaban yang sama tercatat dua kali
  // dan survei maju dua langkah. Kolom vendorMessageId di tabel Message TIDAK unik, jadi
  // pemeriksaan dan penulisannya dikunci per ID pesan (tulisPesanMasuk): dua kiriman kembar
  // yang tiba bersamaan pun hanya satu yang lolos.
  const pesanBaru = await tulisPesanMasuk({
    contactId: contact.id,
    direction: "in",
    vendor: ev.vendor,
    vendorMessageId: ev.messageId ?? null,
    text: storedText,
    // Lokasi di payload disaring (dibulatkan, nama tempat & alamat dibuang) — titik GPS
    // mentah tidak boleh tersimpan di mana pun, termasuk riwayat pesan.
    payload: saringLokasi(ev.raw) as object,
  });
  if (!pesanBaru) return;
  if (ev.senderName && !contact.name) {
    // Predikat `name: null` membuat penulisannya bersyarat di database, jadi dua pesan
    // yang datang bersamaan dari nomor yang sama tidak saling menimpa.
    await prisma.contact.updateMany({ where: { id: contact.id, name: null }, data: { name: ev.senderName } });
  }
  // Webhook Instagram tidak membawa nama pengirim — nama & username diambil dari API
  // profilnya, sekali untuk kontak yang profilnya belum pernah dicek: kontak baru, dan
  // kontak lama dari sebelum username disimpan (terlengkapi sendiri saat mereka DM lagi).
  // Selanjutnya diperbarui paling sering sehari sekali — termasuk saat orangnya memulai survei
  // baru, karena itu pun datang lewat pesan ini. Sengaja di sini, SEBELUM sesi berjalan
  // diperiksa: menunggu API profil di antara pemeriksaan itu dan pembuatan respons memberi
  // celah bagi pesan kedua untuk memulai survei yang sama dua kali.
  if (instagram && profilKedaluwarsa(contact.igProfilPada))
    await perbaruiProfilInstagram(contact.id, ev.vendor, ev.from, {
      name: contact.name,
      igUsername: contact.igUsername,
    });

  // Tandai pesan dibaca (centang biru untuk pelanggan) — best-effort, tak memblokir alur.
  if (ev.messageId) {
    const prov = getProvider(ev.vendor);
    if (prov.markRead) prov.markRead(ev.messageId).catch(() => {});
  }

  // Balasan WhatsApp Flow (formulir terkirim) → simpan jawaban & selesaikan survei
  if (ev.interactiveType === "nfm_reply" && ev.flowResponse) {
    await handleFlowReply(ev, contact.id, phone, ev.vendor);
    return;
  }

  // Lokasi yang dibagikan. Bila ada permintaan lokasi yang masih berlaku, ini jawabannya.
  // Bila tidak, lokasi TIDAK BOLEH memulai apa pun: dulu pesan lokasi dari penerima blast
  // terbaca sebagai pesan kosong yang lolos penyaring, dan survei terkirim ke orang yang
  // hanya membagikan lokasinya. Di tengah survei chat, ia diteruskan ke bawah dan dibalas
  // bahwa jawabannya harus berupa teks — seperti sebelumnya.
  if (ev.location) {
    // Hanya lewat vendor yang bisa MEMINTA lokasi (lihat kirimPenutup): nomor yang sama
    // bisa menghubungi beberapa nomor kita, dan lokasi lewat nomor lain bukan jawaban
    // atas permintaan itu.
    const bisaMinta = typeof getProvider(ev.vendor).sendLocationRequest === "function";
    if (bisaMinta && (await simpanLokasi(ev.location, ev.contextId, contact.id, phone, ev.vendor))) return;
    // Sama dengan sesi yang dipilih langkah 1 di bawah (yang TERBARU), agar lokasi tidak
    // pernah jatuh ke cabang formulir Flow / auto-reply sebagai pesan kosong.
    const berjalan = await prisma.surveyResponse.findFirst({
      where: { contactId: contact.id, completedAt: null },
      orderBy: { startedAt: "desc" },
      select: { metode: true, survey: { select: { mode: true } } },
    });
    if (!berjalan || caraForm(berjalan)) return;
  }

  // 0) Opt-out / opt-in (anti-banned) — prioritas tertinggi.
  // Di sini sengaja dipakai pencocokan KETAT (seluruh pesan = satu perintah), karena
  // blok ini juga dilewati kontak yang sedang mengisi survei. Di survei kebijakan
  // publik, jawaban pendek seperti "cabut saja" atau "stop subsidi" adalah JAWABAN —
  // bukan permintaan berhenti. Frasa yang lebih longgar diperiksa belakangan, hanya
  // untuk kontak yang tidak sedang mengisi survei.
  if (isOptOutExact(ev.text ?? "")) {
    await doOptOut(contact.id, ev.vendor, phone);
    return;
  }
  // "mulai"/"daftar"/"gabung" tepat setelah diajak ikut survei berarti MAU IKUT, bukan minta
  // berlangganan — kecuali orangnya memang sedang berhenti berlangganan.
  if (isOptInExact(ev.text ?? "") && !(contact.subscribed && (await ajakanDisetujui(contact.id, phone, ev.text)))) {
    await doOptIn(contact, ev.vendor, phone);
    return;
  }
  // Kontak yang membalas = persetujuan implisit (bila belum tercatat)
  if (!contact.consentSource) {
    await prisma.contact.update({
      where: { id: contact.id },
      data: { consentSource: instagram ? "instagram" : "inbound", consentAt: new Date() },
    });
  }

  // 1) Sesi survei berjalan?
  let active = await prisma.surveyResponse.findFirst({
    where: { contactId: contact.id, completedAt: null },
    orderBy: { startedAt: "desc" },
    include: {
      survey: { include: { questions: { orderBy: { order: "asc" } } } },
      _count: { select: { answers: true } },
    },
  });

  // Formulir Flow yang tak kunjung diisi TIDAK boleh mengunci kontak selamanya.
  // Lewat jendela 24 jam → anggap ditinggalkan, pesan berikutnya diproses normal
  // (pemicu survei, auto-reply, agen AI). Begitu pula bila surveinya sudah DITUTUP:
  // formulirnya tidak lagi ditunggu, dan pesan berikutnya diperlakukan seperti dari orang
  // tanpa sesi — kata pemicu survei itu dijawab pesan berakhirnya (langkah 3a). Formulir
  // yang tetap dikirim nanti ditolak di tutupRespons (ALASAN_DITUTUP).
  //
  // Yang diperiksa METODE respons ini, bukan mode surveinya: survei Form bisa berjalan
  // sebagai chatbot (Instagram, vendor tanpa Flow, survei Form yang belum punya Flow ID).
  // Dulu dipakai mode survei, sehingga jawaban responden chatbot itu dialihkan ke Auto Reply
  // seolah formulir masih ditunggu — dan surveinya tidak pernah maju.
  if (active && caraForm(active) && (isFlowAbandoned(active.startedAt) || active.survey.status === "closed"))
    active = null;
  // Survei Form yang terpaksa berjalan sebagai chatbot dan belum dijawab sama sekali
  // diperlakukan seperti formulirnya: ditinggalkan setelah 24 jam. Termasuk respons yang
  // tersangkut sebelum perbaikan di atas — tanpa ini, pesan apa pun dari orang itu
  // (kata pemicu survei lain, "halo") ditelan sebagai jawaban pertanyaan pertamanya.
  if (
    active &&
    !caraForm(active) &&
    active.survey.mode === "flow" &&
    active._count.answers === 0 &&
    isFlowAbandoned(active.startedAt)
  )
    active = null;

  // Sesi chat di survei yang sudah DITUTUP dan ditinggalkan lebih dari 24 jam dilepas tanpa kabar
  // "jawaban Anda tidak dihitung": pesan yang datang berminggu-minggu kemudian ("isi survei", "halo")
  // bukan jawaban survei lama. Pesannya diproses seperti dari orang tanpa sesi.
  if (active && !caraForm(active) && active.survey.status === "closed" && (await sesiDitinggalkan(active))) {
    if (!(await tolakKarenaKuota(active.id, ALASAN_DITUTUP))) return;
    active = null;
  }

  if (active) {
    if (caraForm(active)) {
      // Formulir masih ditunggu. Bila responden mengirim kata kunci pemicu lagi
      // (formulir tak jadi diisi / chat dihapus / pesan hilang), kirim ulang formulirnya.
      const sapaan = await sapaanDari(contact, ev.text, mulaiProses);
      const cocok = await surveiDiminta(contact.id, phone, ev.text);
      // Kata pemicu survei yang tidak boleh diikuti dari saluran ini: diam, tanpa balasan apa pun.
      if (cocok && "diam" in cocok) return;
      const again = cocok?.survey;
      if (again && adaPertanyaanBerlaku(again.questions, saluranDari(phone))) {
        // Buang respons menggantung yang BELUM berisi jawaban agar tak menumpuk.
        await prisma.surveyResponse.deleteMany({ where: { id: active.id, answers: { none: {} } } });
        // Formulir yang sama dikirim ulang: asal respons yang dibuang tadi ikut pindah. Kalau
        // tidak, penerima blast atau iklan yang meminta ulang tercatat sebagai "Kata pemicu".
        await startSurvey(again, contact.id, phone, ev.vendor, {
          ...(again.id === active.surveyId
            ? { warisan: active }
            : { blast: await blastTerkirimKe(contact.id, again.id) }),
          pemicu: cocok!.kata ? tandaPemicu(again, cocok!.kata) : undefined,
          sapaan,
        });
        return;
      }
      // Dulu teks lain DIDIAMKAN TOTAL sampai formulir disubmit. Laporan lapangan:
      // responden menyapa dan bertanya dulu ("Apakah ada survei") sebelum menekan
      // tombol, dan kebisuan total terbaca seperti nomor mati — merusak kepercayaan
      // justru pada momen orang menimbang mau ikut atau tidak. Berbeda dari mode chat
      // di bawah, jawaban flow datang lewat FORMULIR, bukan teks, jadi teks bebas di
      // sini tidak mungkin jawaban survei dan aman dialihkan:
      //  • permintaan berhenti/langganan longgar (aman — bukan jawaban survei);
      //  • sisanya ke Auto Reply / Agen AI, yang tahu survei aktif dan kata pemicunya
      //    (menyuruh balas kata pemicu pun tak apa: cabang di atas mengirim ulang
      //    formulirnya).
      if (isOptOutMessage(ev.text ?? "")) {
        await doOptOut(contact.id, ev.vendor, phone);
        return;
      }
      if (isOptInMessage(ev.text ?? "")) {
        await doOptIn(contact, ev.vendor, phone);
        return;
      }
      await balasOtomatis(ev.vendor, phone, contact.id, ev.text ?? "", sapaan);
      return;
    }
    // Survei DITUTUP saat orang ini masih mengisi: berhenti di sini. Jawaban yang sudah
    // masuk tetap tersimpan tetapi tidak dihitung (ALASAN_DITUTUP), dan ia diberi tahu.
    // false = respons ini sudah diputuskan proses lain bersamaan — jangan kirim dua kali.
    if (active.survey.status === "closed") {
      if (await tolakKarenaKuota(active.id, ALASAN_DITUTUP))
        await kirimPesanBerakhir(
          ev.vendor,
          phone,
          contact.id,
          active.survey.id,
          active.survey.pesanSurveiBerakhir,
          active.survey.title,
        );
      return;
    }
    await advanceSurvey(
      active.id,
      active.currentStep,
      active.survey.questions as QLite[],
      contact.id,
      phone,
      ev.vendor,
      ev,
      active.survey,
    );
    return;
  }

  // 2) Pemicu kata kunci → mulai survei yang cocok (mis. responden ketik "isi survey")
  // Survei yang tak satu pun pertanyaannya berlaku bagi saluran ini (semuanya "Instagram
  // saja", misalnya) diperlakukan seperti survei tanpa pertanyaan: pesannya jatuh ke Auto
  // Reply / Agen AI, bukan dibalas pembuka yang langsung disusul kata penutup.
  // Pesan yang hanya menyapa dibalas salamnya (lib/sapaan.ts): sebelum formulir bila sapaan itu
  // juga memulai survei, atau bersama arahan survei di langkah 4.
  const sapaan = await sapaanDari(contact, ev.text, mulaiProses);
  const cocok = await surveiDiminta(contact.id, phone, ev.text);
  // Kata pemicu survei yang diatur untuk saluran LAIN ("WhatsApp saja" diketik lewat DM
  // Instagram, atau sebaliknya): diam total — tidak dimulai, dan tidak jatuh ke Auto Reply,
  // Agen AI, maupun balasan bawaan. Pesannya tetap tercatat di kotak masuk.
  if (cocok && "diam" in cocok) return;
  const triggered = cocok?.survey;
  if (triggered && adaPertanyaanBerlaku(triggered.questions, saluranDari(phone))) {
    // Survei "sekali saja": tolak halus, jangan diamkan (responden perlu tahu alasannya).
    if (await alreadyCompleted(triggered, contact.id)) {
      if (sapaan?.murni && (await balasSapaan(ev.vendor, phone, contact.id, sapaan))) return;
      await reply(ev.vendor, phone, ALREADY_DONE_TEXT, contact.id);
      return;
    }
    // Penerima blast sering membalas dengan kata pemicu atau tombol "Mulai Survei": itu tetap
    // balasan atas broadcast, walau jalannya lewat sini dan bukan langkah 3.
    await startSurvey(triggered, contact.id, phone, ev.vendor, {
      blast: await blastTerkirimKe(contact.id, triggered.id),
      pemicu: cocok!.kata ? tandaPemicu(triggered, cocok!.kata) : undefined,
      sapaan,
    });
    return;
  }

  // 3) Mulai survei dari blast terkait. Hanya blast yang benar-benar terkirim: pesan orang yang
  // blastnya gagal atau masih mengantre bukan balasan atasnya.
  const recipient = await prisma.blastRecipient.findFirst({
    where: { contactId: contact.id, status: { in: STATUS_TERKIRIM }, blast: { surveyId: { not: null } } },
    orderBy: { createdAt: "desc" },
    include: { blast: { include: { survey: { include: { questions: { orderBy: { order: "asc" } } } } } } },
  });
  if (
    recipient?.blast?.survey &&
    saluranSurveiBoleh(recipient.blast.survey.saluranSurvei, saluranDari(phone)) &&
    adaPertanyaanBerlaku(recipient.blast.survey.questions, saluranDari(phone))
  ) {
    // Pernah selesai SEKALI saja — apa pun pengaturan boleh-ulang — cukup untuk berhenti
    // menawarkan otomatis. BUKAN alreadyCompleted(): helper itu mengembalikan false untuk
    // survei boleh-ulang, sehingga mesin menawarkan formulir lagi pada SETIAP pesan dalam
    // jendela 24 jam dan Auto Reply / Agen AI tak pernah kebagian. Tugas jalur blast
    // (mengubah penerima jadi responden) tuntas pada pengisian pertama; mengulang tetap
    // bisa lewat kata pemicu.
    //
    // Respons yang ditolak kuota SENGAJA ikut terhitung di sini: orangnya sudah dibalas
    // bahwa kuota penuh, dan menawarinya formulir lagi pada pesan berikutnya hanya akan
    // berujung penolakan yang sama.
    const pernahSelesai = await prisma.surveyResponse.findFirst({
      where: { surveyId: recipient.blast.survey.id, contactId: contact.id, completedAt: { not: null } },
      select: { id: true },
    });
    const blastPada = waktuKirimBlast(recipient);
    if (
      shouldStartSurveyFromBlast({
        blastSentAt: blastPada,
        alreadyCompleted: Boolean(pernahSelesai),
        text: ev.text ?? "",
      })
    ) {
      const survei = recipient.blast.survey;
      // Hanya survei yang AKTIF yang boleh dimulai. Dulu jalur ini tidak memeriksa status:
      // balasan atas blast yang dikirim sebelum survei ditutup tetap memulai survei itu.
      if (survei.status === "active") {
        await startSurvey(survei, contact.id, phone, ev.vendor, {
          blast: { id: recipient.blastId, pada: blastPada },
          sapaan,
        });
        return;
      }
      // Blast survei yang sudah DITUTUP: "survei sudah berakhir" hanya bila tidak ada survei lain
      // yang bisa diikuti, atau orangnya masih punya pengisian belum selesai di survei itu. Selain
      // itu (survei baru sudah berjalan), balasan atas blast lama — sering
      // sekadar "halo" — dijawab seperti pesan biasa oleh Auto Reply / Agen AI, yang tahu survei
      // aktif dan kata pemicunya. Kabar "sudah berakhir" di situ membuat orang mengira tidak ada
      // survei sama sekali (laporan lapangan: "halo" dibalas survei berakhir, padahal survei
      // Desember sedang berjalan). Yang HANYA menyapa disapa balik di langkah 4.
      if (
        survei.status === "closed" &&
        ((!sapaan?.murni && !(await adaSurveiUntukSaluran(saluranDari(phone)))) ||
          (await masihMengisi(contact.id, survei.id)))
      ) {
        await balasSurveiBerakhir(ev.vendor, phone, contact.id, survei.id, survei.pesanSurveiBerakhir);
        return;
      }
      // Draf, atau ditutup sementara survei lain berjalan — jatuh ke Auto Reply / Agen AI.
    }
    // Sengaja TIDAK return: pesan diteruskan ke Auto Reply / Agen AI. Dulu di sini
    // dibalas "jawaban Anda sudah kami terima" lalu berhenti, sehingga kontak yang
    // pernah diblast tak pernah bisa mendapat balasan sapaan. Pesan itu tetap dikirim
    // pada jalur pemicu eksplisit di atas, tempat ia memang bermakna.
  }

  // 3a) Kata pemicu survei yang sudah DITUTUP: dijawab bahwa surveinya sudah berakhir.
  // Dulu tidak cocok dengan survei mana pun, lalu jatuh ke Auto Reply / Agen AI — yang tidak
  // tahu survei itu — atau didiamkan sama sekali.
  //
  // Sengaja SETELAH jalur blast: kata pemicu survei lama yang umum ("survei", "ikut") tidak
  // boleh menyerobot balasan atas blast survei yang masih berjalan. Dan pesan yang memuat
  // kata berhenti ("stop survei") dilewatkan ke 3b — permintaan berhenti harus tercatat,
  // bukan dijawab "survei sudah berakhir".
  //
  // Selama survei LAIN bisa diikuti dari saluran ini, kabar "sudah berakhir" hanya untuk orang
  // yang masih punya pengisian BELUM SELESAI di survei lama itu — ia perlu tahu formulirnya tak
  // lagi berlaku. Selain itu kata pemicu survei lama — sering kata umum seperti "halo" atau
  // "isi" — dijawab Auto Reply / Agen AI yang tahu survei aktif, bukan dikabari "sudah berakhir"
  // seolah tidak ada survei sama sekali (laporan lapangan: "halo" dibalas survei berakhir,
  // padahal survei Desember sedang berjalan).
  if (!isOptOutMessage(ev.text ?? "")) {
    const berakhir = await findSurveiBerakhir(ev.text ?? "", saluranDari(phone));
    if (berakhir) {
      // Sapaan yang kebetulan kata pemicu survei lama disapa balik di langkah 4, yang juga
      // menjelaskan ada-tidaknya survei.
      const lainBerjalan = sapaan?.murni || (await adaSurveiUntukSaluran(saluranDari(phone)));
      if ("diam" in berakhir) {
        if (!lainBerjalan) return;
      } else if (!lainBerjalan || (await masihMengisi(contact.id, berakhir.id))) {
        await balasSurveiBerakhir(ev.vendor, phone, contact.id, berakhir.id, berakhir.pesanSurveiBerakhir);
        return;
      }
    }
  }

  // 3b) Permintaan berhenti/berlangganan yang tidak persis satu perintah — mis. "STOP.",
  // "berhenti ya", "saya mau berhenti". Diperiksa DI SINI, paling belakang, karena:
  //  • kontak sudah dipastikan tidak sedang mengisi survei, jadi jawaban survei pendek
  //    tidak mungkin disalahartikan; dan
  //  • pemicu survei sudah dicek lebih dulu, sehingga "mulai survei" tetap memulai survei
  //    dan tidak tertangkap sebagai perintah berlangganan.
  // Membiarkan permintaan berhenti tak terjawab jauh lebih mahal: responden akan
  // memblokir atau melaporkan nomor, dan itu menekan quality rating di Meta.
  if (isOptOutMessage(ev.text ?? "")) {
    await doOptOut(contact.id, ev.vendor, phone);
    return;
  }
  if (isOptInMessage(ev.text ?? "")) {
    await doOptIn(contact, ev.vendor, phone);
    return;
  }

  // 4) Auto Reply / balasan sapaan / Agen AI
  await balasOtomatis(ev.vendor, phone, contact.id, ev.text ?? "", sapaan);
}

// Balasan untuk pesan yang tidak ditangani mesin survei: aturan Auto Reply, lalu Agen AI.
//
// KECUALI saat tidak ada survei yang aktif sama sekali. Setelah survei ditutup, responden
// masih bertanya-tanya ("kapan hasilnya?", "masih bisa ikut?"), dan Agen AI — yang tidak
// punya survei untuk ditawarkan — menjawab setiap pesan dengan kalimat penolakan yang sama
// dari promptnya, berulang-ulang, dan tiap balasan ditagih. Di keadaan itu:
//  • aturan Auto Reply tetap berlaku (isinya ditulis operator);
//  • selain itu dikirim "pesan saat survei sudah berakhir" milik survei terakhir orang ini,
//    SEKALI — pesan berikutnya dalam 24 jam tidak dibalas otomatis (balasSurveiBerakhir).
//    Operator tetap bisa membalas manual dari kotak masuk.
// Belum pernah ada survei yang ditutup → perilaku lama (Agen AI).
//
// "Bot diam" menyala (lihat services/modeBot.ts) → tidak ada apa pun. Diperiksa di sini, di
// depan, bukan hanya di reply(): Agen AI tidak boleh dipanggil sama sekali — tokennya tetap
// ditagih walaupun balasannya akhirnya tidak dikirim.
//
// Pesan yang hanya menyapa dijawab balasSapaan() — setelah aturan Auto Reply (tulisan operator
// menang), sebelum Agen AI (hemat token) dan sebelum pesan survei berakhir.
async function balasOtomatis(
  vendor: string,
  phone: string,
  contactId: string,
  text: string,
  sapaan: Sapaan | null,
): Promise<void> {
  if (await botSedangDiam()) return;
  if (sapaan?.murni) {
    const aturan = await findAutoResponse(contactId, text, { tanpaAi: true });
    if (aturan) {
      await reply(vendor, phone, aturan.text, contactId, aturan.source);
      return;
    }
    if (await balasSapaan(vendor, phone, contactId, sapaan)) return;
  }
  if (!(await prisma.survey.count({ where: { status: "active" } }))) {
    const survei = await surveiBerakhirUntukKontak(contactId);
    if (survei) {
      const aturan = await findAutoResponse(contactId, text, { tanpaAi: true });
      if (aturan) await reply(vendor, phone, aturan.text, contactId, aturan.source);
      // Pesan tanpa teks (stiker, gambar) tidak dibalas — sama seperti Auto Reply.
      else if (text.trim()) await balasSurveiBerakhir(vendor, phone, contactId, survei.id, survei.pesanSurveiBerakhir);
      return;
    }
  }
  const auto = await findAutoResponse(contactId, text);
  if (auto) await reply(vendor, phone, auto.text, contactId, auto.source);
  else if (apakahInstagram(phone) && text.trim()) await balasBawaanInstagram(vendor, phone, contactId);
}

type Sapaan = { salam: string; murni: boolean; atur: PengaturanSapaan; mulaiProses: Date };

// Sapaan di pesan ini; null bila bukan, fiturnya dimatikan, atau orangnya sedang berhenti
// berlangganan (ia tidak boleh diajak ikut survei hanya karena menyapa).
async function sapaanDari(
  contact: { subscribed: boolean },
  teks: string | undefined,
  mulaiProses: Date,
): Promise<Sapaan | null> {
  if (!teks?.trim() || !contact.subscribed) return null;
  const atur = await bacaPengaturanSapaan();
  const s = atur.aktif ? kenaliSapaan(teks, atur.tambahan) : null;
  return s ? { ...s, atur, mulaiProses } : null;
}

// Sapa balik + arahan sesuai keadaan survei bagi orang ini. true = sudah ditangani, termasuk saat
// sengaja tidak dibalas karena sudah disapa balik dalam 12 jam terakhir. false = biarkan jalur
// biasa: operator sedang mengobrol dengannya, dan "pagi kak" itu menjawab operator, bukan membuka
// percakapan dengan bot.
async function balasSapaan(vendor: string, phone: string, contactId: string, s: Sapaan): Promise<boolean> {
  const keluar = await prisma.message.findMany({
    where: { contactId, direction: "out", createdAt: { gte: new Date(Date.now() - JEDA_SAPAAN_MS) } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { isBot: true, payload: true, deliveryStatus: true },
  });
  if (keluar[0] && !keluar[0].isBot) return false;
  const saluran = saluranDari(phone);

  // Formulirnya masih ditunggu: ingatkan formulir itu, jangan tawarkan survei lain (memulai yang lain
  // membuang formulir yang belum diisi) dan jangan katakan "belum ada survei".
  const menunggu = await prisma.surveyResponse.findFirst({
    where: {
      contactId,
      completedAt: null,
      startedAt: { gte: new Date(Date.now() - SEHARI_MS) },
      survey: { status: "active", saluranSurvei: { in: ["semua", saluran] } },
      OR: [{ metode: "form" }, { metode: null, survey: { mode: "flow" } }],
    },
    orderBy: { startedAt: "desc" },
    select: { kataPemicu: true, startedAt: true, survey: { select: { id: true, title: true } } },
  });
  // Formulirnya sedang atau baru saja dikirim (salam dan "isi survei" tiba hampir bersamaan): jangan
  // disusul "formulir yang kami kirim sebelumnya".
  if (menunggu && menunggu.startedAt.getTime() > s.mulaiProses.getTime() - 30_000) return true;
  if (menunggu) {
    const { id, title } = menunggu.survey;
    const teks = isiTemplatSapaan("formulirMenunggu", s.atur.formulirMenunggu, { salam: s.salam, judul: title });
    await kirimSapaan(vendor, phone, contactId, teks, { ajakanSurveyId: id, ajakanKata: menunggu.kataPemicu ?? "" });
    return true;
  }

  const ajakan = await ajakanSurveiTerbaru(contactId, phone, vendor, { lewatiYangPernahDiisi: true });
  // Pesan "survei berakhir" sudah mengabarkan hal yang sama — kecuali sesudahnya ada survei baru
  // yang belum sempat ditawarkan, atau pesannya gagal sampai.
  const sudahDikabari = keluar.some((m) => {
    const p = m.payload as { berakhirSurveyId?: unknown; ajakanSurveyId?: unknown } | null;
    return p?.berakhirSurveyId && m.deliveryStatus !== "failed" && (!ajakan || p.ajakanSurveyId === ajakan.surveyId);
  });
  if (sudahDikabari) return true;
  if (ajakan) {
    const teks = isiTemplatSapaan("adaSurvei", s.atur.adaSurvei, {
      salam: s.salam,
      judul: ajakan.judul,
      kata: ajakan.kata,
    });
    const penanda = { ajakanSurveyId: ajakan.surveyId, ajakanKata: ajakan.kata };
    await kirimSapaan(vendor, phone, contactId, teks, penanda, s.mulaiProses);
    return true;
  }
  const diisi = await prisma.surveyResponse.findFirst({
    where: {
      contactId,
      completedAt: { not: null },
      ditolakKuotaPada: null,
      survey: { status: "active", saluranSurvei: { in: ["semua", saluran] } },
    },
    orderBy: { completedAt: "desc" },
    select: { survey: { select: { title: true } } },
  });
  const teks = diisi
    ? isiTemplatSapaan("sudahMengisi", s.atur.sudahMengisi, { salam: s.salam, judul: diisi.survey.title })
    : isiTemplatSapaan("tanpaSurvei", s.atur.tanpaSurvei, { salam: s.salam });
  await kirimSapaan(vendor, phone, contactId, teks);
  return true;
}

// Dikirim paling banyak sekali per 12 jam per kontak, dengan kunci yang sama seperti balasan bawaan
// Instagram: "Assalamualaikum" dan "selamat siang" sering datang sebagai dua pesan beruntun.
const JEDA_SAPAAN_MS = 12 * 60 * 60 * 1000;
async function kirimSapaan(
  vendor: string,
  phone: string,
  contactId: string,
  teks: string,
  penanda: Record<string, string> = {},
  // Batal bila kontak ini memulai survei sejak saat itu: "Assalamualaikum" dan "isi survei" yang tiba
  // bersamaan diproses berdampingan, dan ajakan "Balas YA" tidak boleh menyusul formulirnya.
  batalBilaMulaiSejak?: Date,
): Promise<void> {
  await kirimSekali(vendor, phone, contactId, {
    batalBilaMulaiSejak,
    kunci: `sapaan:${contactId}`,
    teks,
    sejak: new Date(Date.now() - JEDA_SAPAAN_MS),
    sudah: { payload: { path: ["sapaan"], equals: "1" } },
    penanda: { ...penanda, sapaan: "1" },
    gagal: "Balasan sapaan gagal dikirim.",
  });
}

// Balasan bawaan untuk DM Instagram yang tidak memicu survei dan tidak dijawab Auto Reply
// maupun Agen AI. Di Instagram, orang datang dari postingan atau iklan dan sering mengetik
// kata yang sedikit berbeda; kebisuan terbaca seperti akun yang tidak aktif. Sekali per 24
// jam per kontak, supaya tidak membalas setiap pesan obrolan. Hanya Instagram: di WhatsApp
// pesan layanan berbayar setelah jatah gratis, dan nomornya sudah punya Auto Reply sendiri.
//
// Ajakan mengirim kata kunci hanya bila memang ada survei yang bisa diikuti (aktif, pemicunya
// menyala, kuotanya belum penuh). Selain itu teks netral: mengajak orang mengetik kata kunci
// lalu langsung menolaknya karena kuota penuh lebih buruk daripada tidak mengajak.
export const BALASAN_BAWAAN_IG =
  "Halo, terima kasih sudah menghubungi Populi Center. 🙏 Untuk ikut survei, kirim kata kunci survei yang tertera di postingan atau iklan kami. Pesan lain akan dibaca tim kami.";
export const BALASAN_NETRAL_IG =
  "Halo, terima kasih sudah menghubungi Populi Center. 🙏 Pesan Anda akan dibaca tim kami.";
const JEDA_BALASAN_BAWAAN_MS = 24 * 60 * 60 * 1000;

async function adaSurveiTerbuka(): Promise<boolean> {
  // Hanya survei yang boleh diikuti lewat Instagram: survei "WhatsApp saja" tidak menjawab kata
  // pemicunya di DM, jadi mengajak mengetiknya hanya berujung diam.
  const aktif = await prisma.survey.count({
    where: {
      status: "active",
      triggerEnabled: true,
      triggerKeywords: { isEmpty: false },
      saluranSurvei: { in: ["semua", "instagram"] },
    },
  });
  return aktif > 0 && !(await statusKuotaSurveiAktif()).semuaPenuh;
}

async function balasBawaanInstagram(vendor: string, phone: string, contactId: string): Promise<void> {
  const sejak = new Date(Date.now() - JEDA_BALASAN_BAWAAN_MS);
  // Kontak yang sedang/baru dilayani Agen AI tidak disapa ulang: setelah kuota balasan AI
  // habis, Agen AI sengaja diam karena percakapannya sudah dialihkan ke tim.
  const dilayaniAi = await prisma.message.findFirst({
    where: { contactId, direction: "out", source: "ai", createdAt: { gte: sejak } },
    select: { id: true },
  });
  if (dilayaniAi) return;
  const teks = (await adaSurveiTerbuka()) ? BALASAN_BAWAAN_IG : BALASAN_NETRAL_IG;

  await kirimSekali(vendor, phone, contactId, {
    kunci: `bawaan-ig:${contactId}`,
    teks,
    sejak,
    sudah: { text: { in: [BALASAN_BAWAAN_IG, BALASAN_NETRAL_IG] } },
    gagal: "Balasan bawaan Instagram gagal dikirim ke Meta.",
  });
}

// Kirim balasan yang paling banyak sekali sejak `sejak`; `sudah` mengenali kiriman sebelumnya.
//
// Diperiksa dan dicatat di bawah kunci per kontak: dua pesan beruntun diproses bersamaan, dan
// tanpa kunci keduanya lolos pemeriksaan sebelum salah satunya sempat tercatat. Barisnya
// ditulis DULU, baru dikirim; kiriman yang gagal ditandai gagal supaya tidak menghalangi
// balasan berikutnya setelah masalahnya (token, izin) diperbaiki.
async function kirimSekali(
  vendor: string,
  phone: string,
  contactId: string,
  p: {
    kunci: string;
    teks: string;
    sejak: Date;
    sudah: Prisma.MessageWhereInput;
    penanda?: Record<string, string>;
    gagal: string;
    batalBilaMulaiSejak?: Date | undefined;
  },
): Promise<void> {
  const baris = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${p.kunci}))`;
    const sudah = await tx.message.findFirst({
      where: {
        AND: [p.sudah, { OR: [{ deliveryStatus: null }, { deliveryStatus: { not: "failed" } }] }],
        contactId,
        direction: "out",
        createdAt: { gte: p.sejak },
      },
      select: { id: true },
    });
    if (sudah) return null;
    if (
      p.batalBilaMulaiSejak &&
      (await tx.surveyResponse.findFirst({
        where: { contactId, startedAt: { gte: p.batalBilaMulaiSejak } },
        select: { id: true },
      }))
    )
      return null;
    return tx.message.create({
      data: {
        contactId,
        direction: "out",
        vendor,
        text: p.teks,
        isBot: true,
        source: "autoreply",
        ...(p.penanda ? { payload: p.penanda } : {}),
      },
      select: { id: true },
    });
  });
  if (!baris) return;
  // Galat jaringan dicatat sebagai gagal, bukan dilempar: barisnya sudah tertulis, dan tanpa status
  // gagal ia menahan balasan berikutnya sampai jedanya lewat.
  const hasil = await getProvider(vendor)
    .sendText({ to: phone, text: p.teks })
    .catch((err: unknown) => {
      logError("backend", err, { kunci: p.kunci });
      return { vendorMessageId: "", status: "failed" as const, raw: { error: String(err) } };
    });
  await prisma.message.update({
    where: { id: baris.id },
    data: {
      vendorMessageId: hasil.vendorMessageId || null,
      payload: { ...((hasil.raw ?? {}) as object), ...p.penanda },
      ...(hasil.status === "failed" ? { deliveryStatus: "failed", failedReason: p.gagal } : {}),
    },
  });
}

// Survei yang sudah ditutup yang paling relevan bagi kontak ini: survei terakhir yang ia isi
// atau yang blastnya ia terima, bila survei itu sudah ditutup; selain itu survei yang paling
// baru dibuat di antara yang sudah ditutup.
async function surveiBerakhirUntukKontak(contactId: string) {
  const pilih = { id: true, status: true, pesanSurveiBerakhir: true } as const;
  const [respons, blast] = await Promise.all([
    prisma.surveyResponse.findFirst({
      where: { contactId },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true, survey: { select: pilih } },
    }),
    prisma.blastRecipient.findFirst({
      where: { contactId, blast: { surveyId: { not: null } } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, blast: { select: { survey: { select: pilih } } } },
    }),
  ]);
  const dariBlast = blast?.blast.survey ?? null;
  const terakhir =
    respons && (!blast || respons.startedAt >= blast.createdAt) ? respons.survey : (dariBlast ?? respons?.survey);
  if (terakhir?.status === "closed") return terakhir;
  return prisma.survey.findFirst({ where: { status: "closed" }, orderBy: { createdAt: "desc" }, select: pilih });
}

const ALREADY_DONE_TEXT = "Terima kasih, jawaban Anda untuk survei ini sudah kami terima sebelumnya. 🙏";

// Survei "sekali saja": sudah pernah DISELESAIKAN kontak ini?
// Respons yang belum selesai tidak dihitung — responden yang batal mengisi tetap boleh mengulang.
// Respons yang ditolak kuota juga tidak: orangnya belum pernah benar-benar ikut, dan bila
// kuotanya dinaikkan ia harus bisa mengisi — bukan dibalas "jawaban Anda sudah kami terima".
async function alreadyCompleted(survey: { id: string; oncePerContact: boolean }, contactId: string): Promise<boolean> {
  if (!survey.oncePerContact) return false;
  return sudahPernahDiterima(survey.id, contactId);
}

async function sudahPernahDiterima(surveyId: string, contactId: string): Promise<boolean> {
  const done = await prisma.surveyResponse.findFirst({
    where: { surveyId, contactId, completedAt: { not: null }, ditolakKuotaPada: null },
    select: { id: true },
  });
  return Boolean(done);
}

// Cari survei aktif yang kata kunci pemicunya cocok dengan teks masuk (lib/pemicu.ts), beserta
// kata pemicu yang cocok — dicatat sebagai penanda asal responden. { diam: true } bila hanya
// survei yang diatur untuk saluran lain yang cocok.
async function findTriggeredSurvey(text: string, saluran: Saluran) {
  if (!text.trim()) return null;
  // Diurutkan pasti (yang terlama dulu): bila dua survei aktif memakai kata pemicu yang tidak
  // saling memuat, urutan inilah yang menentukan — tanpa orderBy, Postgres bebas mengubahnya.
  const surveys = await prisma.survey.findMany({
    where: { triggerEnabled: true, status: "active" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { questions: { orderBy: { order: "asc" } } },
  });
  return cocokkanPemicuSaluran(text, surveys, saluran);
}

// Ada survei AKTIF yang bisa dimulai dari saluran ini lewat kata pemicu? Kuota tidak diperiksa:
// survei yang kuotanya penuh tetap "berjalan", dan Agen AI-lah yang menjelaskannya.
async function adaSurveiUntukSaluran(saluran: Saluran): Promise<boolean> {
  const n = await prisma.survey.count({
    where: {
      status: "active",
      triggerEnabled: true,
      triggerKeywords: { isEmpty: false },
      saluranSurvei: { in: ["semua", saluran] },
    },
  });
  return n > 0;
}

// Kontak ini masih punya pengisian yang belum selesai di survei itu (mis. formulir yang belum
// dikirim saat surveinya ditutup)?
async function masihMengisi(contactId: string, surveyId: string): Promise<boolean> {
  const r = await prisma.surveyResponse.findFirst({
    where: { contactId, surveyId, completedAt: null },
    select: { id: true },
  });
  return Boolean(r);
}

// Kata pemicu yang memulai respons, dan labelnya saat ini (kosong = kata pemicunya sendiri).
function tandaPemicu(survey: { labelPemicu?: unknown }, kata: string): { kata: string; penanda: string } {
  return { kata, penanda: labelPemicu(survey.labelPemicu, kata) ?? kata };
}

// Survei yang sudah DITUTUP dan kata pemicunya cocok dengan pesan ini — aturan cocok yang
// SAMA dengan findTriggeredSurvey. Sakelar pemicu tidak ikut diperiksa: banyak tim mematikannya
// saat menutup survei, padahal responden masih mengetik kata yang sama. Yang terbaru didahulukan
// bila beberapa survei lama memakai kata yang sama. Survei yang diatur untuk saluran lain: diam.
async function findSurveiBerakhir(text: string, saluran: Saluran) {
  if (!text.trim()) return null;
  const surveys = await prisma.survey.findMany({
    where: { status: "closed", triggerKeywords: { isEmpty: false } },
    orderBy: { createdAt: "desc" },
    select: { id: true, triggerKeywords: true, pesanSurveiBerakhir: true, saluranSurvei: true },
  });
  const cocok = cocokkanPemicuSaluran(text, surveys, saluran);
  return cocok && "diam" in cocok ? cocok : (cocok?.survey ?? null);
}

type SurveyLite = {
  id: string;
  title: string;
  description: string | null;
  mode: string;
  flowId: string | null;
  flowCta: string | null;
  bannerUrl: string | null; // gambar pembuka (header pesan flow / caption di mode chat)
  pesanKuotaPenuh: string | null; // balasan saat kuota penuh (null = teks umum bawaan)
  pembukaInstagram: string | null; // pengganti description untuk responden Instagram
  questions: QLite[];
};

const STATUS_TERKIRIM: RecipientStatus[] = ["sent", "delivered", "read"];

// Saat blast benar-benar terkirim. Antrean blast besar bisa berjalan berjam-jam sesudah penerimanya
// dibuat; penerima dari sebelum kolom ini ada memakai waktu dibuatnya.
const waktuKirimBlast = (r: { terkirimPada: Date | null; createdAt: Date }): Date => r.terkirimPada ?? r.createdAt;

// Blast survei ini yang sampai ke kontak dan masih dalam jendela balasan. Blast yang lebih lama
// tidak lagi menjelaskan kenapa ia datang sekarang.
async function blastTerkirimKe(contactId: string, surveyId: string): Promise<{ id: string; pada: Date } | undefined> {
  const r = await prisma.blastRecipient.findFirst({
    where: { contactId, status: { in: STATUS_TERKIRIM }, blast: { surveyId } },
    orderBy: { createdAt: "desc" },
    select: { blastId: true, terkirimPada: true, createdAt: true },
  });
  if (!r) return undefined;
  const pada = waktuKirimBlast(r);
  return Date.now() - pada.getTime() <= BLAST_REPLY_WINDOW_MS ? { id: r.blastId, pada } : undefined;
}

// Ketukan iklan hanya menjelaskan SATU kedatangan: tanpa ini, survei lain yang diisi orang yang
// sama dalam 72 jam ikut tercatat dari iklan. Bersyarat pada waktu yang tadi dibaca, supaya
// ketukan baru yang masuk bersamaan tidak ikut terhapus.
async function habiskanIklan(contactId: string, iklanPada: Date | null | undefined): Promise<void> {
  if (!iklanPada) return;
  await prisma.contact.updateMany({
    where: { id: contactId, iklanPada },
    data: { iklanId: null, iklanJudul: null, iklanPada: null },
  });
}

// Mulai survei: mode flow → kirim formulir WhatsApp Flow; selain itu → chat per pesan.
async function startSurvey(
  survey: SurveyLite,
  contactId: string,
  phone: string,
  vendor: string,
  opsi: {
    blast?: { id: string; pada: Date } | undefined;
    warisan?:
      (AsalTercatat & { blastId: string | null; kataPemicu?: string | null; penanda?: string | null }) | undefined;
    pemicu?: { kata: string; penanda: string } | undefined;
    // Salam di pesan yang memulai survei ini: dijawab lebih dulu, baru formulir/pertanyaannya.
    sapaan?: Sapaan | null;
  } = {},
): Promise<void> {
  const provider = getProvider(vendor);

  // Kuota diperiksa SEBELUM apa pun dikirim. Untuk kontak hasil impor, provinsinya sudah
  // diketahui dari atribut, sehingga penerima dari provinsi yang kuotanya penuh ditolak
  // tanpa satu pesan survei pun terkirim. Untuk responden organik yang baru pertama kali
  // datang, provinsinya belum diketahui di titik ini — yang berlaku hanya batas global, dan
  // batas provinsinya diperiksa lagi begitu ia menjawab pertanyaan wilayah.
  const kontak = await prisma.contact.findUnique({
    where: { id: contactId },
    select: {
      attributes: true,
      iklanId: true,
      iklanJudul: true,
      iklanPada: true,
    },
  });
  const kodeProv = await provinsiAwal(survey.id, contactId, kontak?.attributes);
  const kuota = await bolehMulaiSurvei(survey.id, kodeProv);
  if (!kuota.boleh) {
    // Dijawab, bukan didiamkan: kebisuan terbaca seperti nomor mati dan merusak kepercayaan
    // justru pada orang yang bersedia ikut.
    await balasKuotaPenuh(vendor, phone, contactId, survey.id, survey.pesanKuotaPenuh);
    return;
  }

  // Salam dikirim SESUDAH responsnya tercatat dan sebelum formulir/pertanyaannya: selama menunggu
  // vendor mengirim salam, pesan kedua yang menyusul harus sudah melihat sesinya — kalau tidak, ia
  // memulai survei yang sama sekali lagi. Salam yang gagal tidak boleh membatalkan surveinya.
  const kirimSalam = async (): Promise<void> => {
    if (!opsi.sapaan) return;
    const { salam, atur } = opsi.sapaan;
    const teks = isiTemplatSapaan("sebelumSurvei", atur.sebelumSurvei, { salam, judul: survey.title });
    await kirimSapaan(vendor, phone, contactId, teks).catch((err: unknown) =>
      logError("backend", err, { surveyId: survey.id }),
    );
  };

  // Asal responden, dicatat sekali saat dimulai (lib/jalurRespons.ts).
  const asal = tentukanJalur({ kontak, blastPada: opsi.blast?.pada, warisan: opsi.warisan });
  const blastId = opsi.warisan?.blastId ?? opsi.blast?.id;
  // Kata pemicu & penanda: yang baru diketik, atau milik respons yang digantikan (formulir yang
  // sama dikirim ulang) — orangnya masih dalam kedatangan yang sama.
  const tanda = opsi.pemicu
    ? { kataPemicu: opsi.pemicu.kata, penanda: opsi.pemicu.penanda }
    : opsi.warisan?.kataPemicu
      ? { kataPemicu: opsi.warisan.kataPemicu, penanda: opsi.warisan.penanda ?? opsi.warisan.kataPemicu }
      : {};
  // Saluran dicatat eksplisit, bukan dari nilai bawaan kolom ("whatsapp"): kontak Instagram
  // memakai mesin yang sama, dan hanya alamatnya yang membedakan mereka.
  const saluran = saluranDari(phone);

  // Formulir hanya bila vendornya punya WhatsApp Flow. Instagram tidak punya, jadi survei
  // mode Form di sana selalu berjalan sebagai chatbot — pemeriksaan alamat di sini hanya
  // pagar tambahan bila kelak adaptornya berubah.
  if (survey.flowId && bisaKirimFormulir(survey, vendor, phone) && provider.sendFlow) {
    const resp = await prisma.surveyResponse.create({
      data: {
        surveyId: survey.id,
        contactId,
        currentStep: 0,
        ...(kodeProv ? { kodeProvinsi: kodeProv } : {}),
        ...(blastId ? { blastId } : {}),
        ...asal,
        ...tanda,
        saluran,
        metode: "form",
      },
    });
    await kirimSalam();
    const body = survey.description ? `${survey.title}\n\n${survey.description}` : survey.title;
    const flowInput = {
      to: phone,
      flowId: survey.flowId,
      flowToken: `resp_${resp.id}`,
      cta: survey.flowCta || "Isi Survei",
      bodyText: body,
      screen: "SURVEY",
    };
    let result = await provider.sendFlow({
      ...flowInput,
      ...(survey.bannerUrl ? { headerImageUrl: survey.bannerUrl } : {}),
    });
    // Gagal-aman: banner hanyalah estetika — jangan sampai formulir survei batal terkirim
    // karena gambarnya ditolak Meta (URL tak bisa diunduh, ukuran/rasio, dll).
    // Ulangi TANPA banner, dan catat penyebab aslinya agar bisa ditelusuri.
    if (result.status === "failed" && survey.bannerUrl) {
      logError("backend", new Error("Banner Flow ditolak — mengirim ulang tanpa banner"), {
        surveyId: survey.id,
        bannerUrl: survey.bannerUrl,
        metaResponse: result.raw,
      });
      result = await provider.sendFlow(flowInput);
    }
    // Formulir benar-benar tak terkirim → buang respons yang terlanjur dibuat, supaya
    // kontak tidak tercatat "sedang mengisi" padahal tak pernah menerima apa pun
    // (dan pemicu berikutnya tetap bisa memulai survei).
    if (result.status === "failed") {
      logError("backend", new Error("Formulir Flow gagal dikirim"), {
        surveyId: survey.id,
        metaResponse: result.raw,
      });
      await prisma.surveyResponse.delete({ where: { id: resp.id } }).catch(() => {});
      return;
    }
    await habiskanIklan(contactId, kontak?.iklanPada);
    await prisma.message.create({
      data: {
        contactId,
        direction: "out",
        vendor,
        vendorMessageId: result.vendorMessageId || null,
        text: `[flow] ${survey.title}`,
        payload: result.raw as object,
        isBot: true,
      },
    });
    return;
  }
  // Fallback / mode chat. Pertanyaan pertama = pertanyaan pertama yang BERLAKU bagi saluran
  // ini (lib/saluranPertanyaan.ts) — survei yang dibuka pertanyaan "Instagram saja" dimulai
  // dari pertanyaan kedua bagi responden WhatsApp. Pemanggil sudah memastikan ada.
  const awal = langkahBerlaku(survey.questions, 0, saluran);
  const pertama = survey.questions[awal];
  if (!pertama) {
    logError("backend", new Error("Survei tidak punya pertanyaan untuk saluran responden ini"), {
      surveyId: survey.id,
      saluran,
    });
    return;
  }
  await prisma.surveyResponse.create({
    data: {
      surveyId: survey.id,
      contactId,
      currentStep: awal,
      ...(kodeProv ? { kodeProvinsi: kodeProv } : {}),
      ...(blastId ? { blastId } : {}),
      ...asal,
      ...tanda,
      saluran,
      metode: "chatbot",
    },
  });
  await kirimSalam();
  await habiskanIklan(contactId, kontak?.iklanPada);
  const first = formatQuestion(pertama);
  // Responden Instagram boleh mendapat pembuka sendiri: di sana survei selalu chatbot, dan
  // petunjuk menjawabnya perlu lebih rinci daripada deskripsi untuk formulir WhatsApp.
  const pembuka =
    apakahInstagram(phone) && survey.pembukaInstagram?.trim() ? survey.pembukaInstagram : survey.description;
  const intro = pembuka ? `${pembuka}\n\n${first}` : first;

  // Banner: kirim sebagai gambar ber-caption supaya tetap SATU pesan (bukan gambar
  // lalu teks terpisah). Vendor tanpa dukungan gambar → jatuh ke teks biasa.
  if (survey.bannerUrl && typeof provider.sendImage === "function") {
    try {
      const result = await provider.sendImage({ to: phone, link: survey.bannerUrl, caption: intro });
      if (result.status !== "failed") {
        await prisma.message.create({
          data: {
            contactId,
            direction: "out",
            vendor,
            vendorMessageId: result.vendorMessageId || null,
            text: intro,
            payload: result.raw as object,
            isBot: true,
          },
        });
        return;
      }
      // Gagal kirim gambar (mis. URL tak bisa diunduh Meta) → jangan biarkan survei
      // batal; lanjut kirim versi teksnya.
      logError("backend", new Error("Banner survei gagal dikirim, memakai teks biasa"), {
        surveyId: survey.id,
        bannerUrl: survey.bannerUrl,
      });
    } catch (e) {
      logError("backend", e, { surveyId: survey.id, kind: "bannerSurvei" });
    }
  }
  await reply(vendor, phone, intro, contactId);
}

// Terima balasan WhatsApp Flow (response_json) → simpan jawaban & tandai selesai.
async function handleFlowReply(ev: NormalizedInbound, contactId: string, phone: string, vendor: string): Promise<void> {
  const resp = ev.flowResponse ?? {};
  const token = String((resp as any).flow_token ?? "");
  const withQuestions = { survey: { include: { questions: { orderBy: { order: "asc" as const } } } } };

  let surveyResponse: any = null;

  // Token sesi/pemicu: resp_<responseId>
  if (token.startsWith("resp_")) {
    const r = await prisma.surveyResponse.findUnique({ where: { id: token.slice(5) }, include: withQuestions });
    if (r && r.contactId === contactId) surveyResponse = r;
  }
  // Token broadcast: srv_<surveyId> → cari/ buat respons untuk kontak ini
  if (!surveyResponse && token.startsWith("srv_")) {
    const surveyId = token.slice(4);
    surveyResponse = await prisma.surveyResponse.findFirst({
      where: { contactId, surveyId, completedAt: null },
      orderBy: { startedAt: "desc" },
      include: withQuestions,
    });
    if (!surveyResponse) {
      const survey = await prisma.survey.findUnique({
        where: { id: surveyId },
        select: {
          id: true,
          title: true,
          oncePerContact: true,
          pesanKuotaPenuh: true,
          status: true,
          pesanSurveiBerakhir: true,
        },
      });
      if (survey) {
        // Tombol formulir di template blast tetap bisa ditekan lagi kapan pun, jadi
        // jalur inilah penjaga aturan sekali-isi. Tanpa pemeriksaan ini, tiap submit
        // ulang MEMBUAT RESPONS BARU: satu orang bisa "memilih" berkali-kali dan
        // penghitung respons menggelembung diam-diam (kejadian nyata saat uji blast).
        // Tolak halus dengan pesan yang sama seperti jalur kata pemicu.
        if (survey.oncePerContact && (await sudahPernahDiterima(surveyId, contactId))) {
          await reply(vendor, phone, ALREADY_DONE_TEXT, contactId);
          return;
        }
        // Provinsi dari atribut impor ikut distempel, sama seperti startSurvey(). Tanpa ini,
        // penerima blast yang formulirnya tidak memuat pertanyaan wilayah lolos dari kuota
        // provinsinya sama sekali — padahal provinsinya sudah diketahui sejak diimpor.
        const kontak = await prisma.contact.findUnique({ where: { id: contactId }, select: { attributes: true } });
        const kodeProv = await provinsiAwal(surveyId, contactId, kontak?.attributes);
        // Sudah pernah ditolak kuota di survei ini, dan kuotanya masih penuh: jangan buat
        // respons baru. Tanpa penjaga ini setiap ketukan tombol melahirkan satu respons
        // tertolak lengkap dengan jawabannya — angka "respons" di aplikasi menggelembung
        // jauh di atas jumlah baris Excel, gejala yang justru membuat orang curiga datanya
        // rusak. Orang yang BARU pertama kali mengisi tetap disimpan, lalu diputuskan
        // tutupRespons() seperti biasa.
        const pernahDitolak = await prisma.surveyResponse.findFirst({
          where: { surveyId, contactId, ditolakKuotaPada: { not: null } },
          select: { id: true },
        });
        if (survey.status === "closed") {
          // Survei sudah ditutup: formulir PERTAMA tetap disimpan (tidak dihitung — diputuskan
          // tutupRespons), tetapi ketukan berikutnya tidak melahirkan respons baru lagi. Begitu
          // pula orang yang sudah pernah mengisi sampai selesai sebelum survei ditutup —
          // jawabannya sudah ada, salinan yang tidak dihitung tidak menambah apa pun.
          const sudahAdaJawaban = await prisma.surveyResponse.findFirst({
            where: { surveyId, contactId, completedAt: { not: null } },
            select: { id: true },
          });
          if (sudahAdaJawaban) {
            await balasSurveiBerakhir(vendor, phone, contactId, surveyId, survey.pesanSurveiBerakhir, survey.title);
            return;
          }
        } else if (pernahDitolak && !(await bolehMulaiSurvei(surveyId, kodeProv)).boleh) {
          await balasKuotaPenuh(vendor, phone, contactId, surveyId, survey.pesanKuotaPenuh);
          return;
        }
        // Token srv_ hanya ada di tombol formulir pada template blast, jadi asalnya broadcast.
        surveyResponse = await prisma.surveyResponse.create({
          data: {
            surveyId,
            contactId,
            currentStep: 0,
            jalurMasuk: "broadcast",
            saluran: saluranDari(phone),
            metode: "form",
            ...(kodeProv ? { kodeProvinsi: kodeProv } : {}),
          },
          include: withQuestions,
        });
      }
    }
  }
  // Fallback: respons FORMULIR belum selesai milik kontak ini. Menurut metode respons, bukan
  // mode survei: sesi chatbot pada survei mode Form tidak menunggu formulir, dan jawabannya
  // tidak boleh ditimpa isi formulir yang nyasar (lihat caraForm).
  if (!surveyResponse) {
    surveyResponse = await prisma.surveyResponse.findFirst({
      where: {
        contactId,
        completedAt: null,
        OR: [{ metode: "form" }, { metode: null, survey: { mode: "flow" } }],
      },
      orderBy: { startedAt: "desc" },
      include: withQuestions,
    });
  }
  if (!surveyResponse) return;
  if (surveyResponse.completedAt) {
    // Sudah pernah diproses. Yang ditolak kuota ditangani, bukan didiamkan — formulir yang
    // dikirim lagi tanpa jawaban apa pun terbaca seperti jawabannya hilang.
    if (surveyResponse.ditolakKuotaPada) {
      // Kuotanya mungkin sudah dinaikkan sejak ia ditolak. Formulir yang ditolak di akhir
      // sudah membawa jawaban lengkap, jadi cukup dipulihkan lewat kunci yang sama — tanpa
      // respons baru dan tanpa menulis jawaban dua kali.
      const lengkap = surveyResponse.currentStep >= surveyResponse.survey.questions.length;
      const masihDitutup =
        surveyResponse.alasanDitolakKuota === ALASAN_DITUTUP && surveyResponse.survey.status === "closed";
      const hasil = masihDitutup ? "masih-ditutup" : lengkap ? await pulihkanRespons(surveyResponse.id) : "masih-penuh";
      if (hasil === "dipulihkan") {
        await penutupLaluSheets(vendor, phone, contactId, surveyResponse.id, surveyResponse.survey);
      } else if (hasil === "masih-penuh") {
        await balasKuotaPenuh(vendor, phone, contactId, surveyResponse.surveyId, surveyResponse.survey.pesanKuotaPenuh);
      } else if (hasil === "masih-ditutup") {
        await balasSurveiBerakhir(
          vendor,
          phone,
          contactId,
          surveyResponse.surveyId,
          surveyResponse.survey.pesanSurveiBerakhir,
          surveyResponse.survey.title,
        );
      }
      // "sudah-diterima": ia sudah punya respons lain yang diterima — sama seperti respons
      // selesai biasa yang dikirim ulang, tidak perlu dibalas.
    }
    return;
  }
  const flowResp = resp as Record<string, unknown>;
  const questions = surveyResponse.survey.questions as QLite[];

  // Flow di Meta memakai id pertanyaan lain (survei diubah / Flow dibuat dari survei lain).
  // Tanpa peringatan ini kegagalan bersifat SENYAP: responden ditandai "selesai" tapi 0 jawaban.
  if (flowOutOfSync(flowResp, questions)) {
    logError(
      "backend",
      new Error(
        `Flow tidak sinkron: response_json memakai nama field lain dari pertanyaan survei "${surveyResponse.survey.title}". ` +
          `Regenerate Flow JSON dari survei ini lalu update & publish ulang Flow di Meta.`,
      ),
      { surveyId: surveyResponse.surveyId, responseId: surveyResponse.id },
    );
  }

  // Pertanyaan yang sudah diubah ke saluran lain tetapi Flow-nya belum diterbitkan ulang:
  // jawabannya tetap disimpan (parseFlowAnswers), tetapi formulirnya tidak lagi cocok dengan
  // pengaturan survei — operator perlu tahu.
  const takBerlaku = pertanyaanTakBerlakuDiFormulir(flowResp, questions);
  if (takBerlaku.length) {
    const judul = new Map(questions.map((q) => [q.id, q.text]));
    logError(
      "backend",
      new Error(
        `Flow belum diterbitkan ulang: formulir survei "${surveyResponse.survey.title}" masih memuat pertanyaan ` +
          `yang kini bukan untuk WhatsApp. Buat ulang Flow JSON dari survei ini lalu terbitkan ulang di Meta.`,
      ),
      {
        surveyId: surveyResponse.surveyId,
        responseId: surveyResponse.id,
        pertanyaan: takBerlaku.map((id) => (judul.get(id) ?? id).slice(0, 60)),
      },
    );
  }

  const semuaJawaban = parseFlowAnswers(flowResp, questions);

  // Nomor HP di formulir tidak bisa dipaksa formatnya oleh Flow; nomor yang tidak sah dianggap
  // tidak dijawab. Dicatat (tanpa nomornya) supaya operator tahu ada responden yang nomor
  // imbalannya perlu ditanyakan ulang, alih-alih hanya melihat sel kosong.
  const nomorDitolak = questions.filter(
    (q) =>
      q.type === "phone" &&
      String(flowResp[fieldName(q.id)] ?? "").trim() !== "" &&
      !semuaJawaban.some((a) => a.questionId === q.id),
  );
  if (nomorDitolak.length)
    logError("backend", new Error("Nomor HP di formulir Flow tidak sah dan tidak disimpan"), {
      surveyId: surveyResponse.surveyId,
      responseId: surveyResponse.id,
      pertanyaan: nomorDitolak.map((q) => q.text.slice(0, 60)),
    });

  // Percabangan ditegakkan DI SERVER, bukan hanya di Flow.
  //
  // Komponen If pada Flow bekerja di sisi klien, dan payload "complete" mendaftar SEMUA
  // field layar tanpa syarat. Responden yang sempat mengisi lalu mengubah jawaban pemicunya
  // membuat komponennya hilang dari layar — tetapi nilainya masih ada di state formulir dan
  // tetap terkirim. Dua-duanya terjadi nyata di produksi: satu responden menolak informed
  // consent namun 20 jawaban berikutnya tetap tersimpan, dan responden yang menjawab tidak
  // tahu suatu program tetap membawa nilai pada pertanyaan lanjutan "jika Anda tahu…".
  //
  // Mesin chat tidak pernah punya masalah ini — ia memang tidak mengirim pertanyaan yang
  // dilompati. Ini menyamakan Flow dengan perilaku yang sudah benar itu.
  const { diterima: answers, ditolak } = saringJawaban(questions, semuaJawaban);
  if (ditolak.length) {
    const judul = new Map(questions.map((q) => [q.id, q.text]));
    logError("backend", new Error("Jawaban di luar jalur percabangan ditolak"), {
      surveyId: surveyResponse.surveyId,
      responseId: surveyResponse.id,
      jumlahDitolak: ditolak.length,
      pertanyaan: ditolak.map((a) => (judul.get(a.questionId) ?? a.questionId).slice(0, 60)),
      catatan:
        "Formulir membawa jawaban atas pertanyaan yang seharusnya dilewati responden ini. " +
        "Bila sering berulang, periksa apakah Flow yang terbit di Meta sudah memuat aturan percabangan survei ini.",
    });
  }
  for (const a of answers)
    await prisma.answer.create({ data: { responseId: surveyResponse.id, questionId: a.questionId, value: a.value } });

  // Jawaban responden MENIMPA tebakan dari atribut impor: yang mengisi tahu domisilinya
  // sendiri, sedangkan atribut impor bisa usang atau salah kolom.
  //
  // Sumbernya bisa pertanyaan bertipe "wilayah", atau pertanyaan lain yang ditunjuk survei
  // lewat questionProvinsiId — instrumen yang sudah berjalan memakai tipe "choice" berisi
  // nama provinsi, dan tanpa penunjuk itu responden baru tidak pernah distempel.
  //
  // Pertanyaan wilayah yang tidak berlaku bagi saluran ini (mis. "Instagram saja") tidak ada di
  // formulir, jadi tidak dipilih sebagai sumbernya.
  // Wilayah dari formulir lama (lihat takBerlaku di atas) tetap dipakai bila memang terjawab.
  const idProvinsi =
    questions.find(
      (q) =>
        q.type === "wilayah" &&
        (pertanyaanBerlaku(q, saluranDari(phone)) || answers.some((a) => a.questionId === q.id)),
    )?.id ??
    surveyResponse.survey.questionProvinsiId ??
    null;
  if (idProvinsi) {
    const jawab = answers.find((a) => a.questionId === idProvinsi);
    if (jawab) await stempelProvinsi(surveyResponse.id, kodeProvinsiDari(jawab.value));
  }

  // Kuota diperiksa ULANG di sini. Di mode Flow seluruh jawaban — termasuk provinsi — baru
  // tiba sekarang, jadi pemeriksaan saat formulir dikirim hanya bisa memakai batas global.
  // Dulu respons ini langsung diterima, dan kuota Jawa Barat 2 terisi 3.
  //
  // Jawabannya tetap tersimpan, hanya ditandai ditolak: tidak dihitung, tidak ikut ekspor
  // maupun Google Sheets, tetapi masih ada bila klien kelak menaikkan kuotanya.
  const menolakIkut = disaringKeluar(questions, answers);
  const tutup = await tutupRespons(surveyResponse.id, {
    currentStep: surveyResponse.survey.questions.length,
    // Penolak consent tetap "selesai" tapi tidak membawa data, jadi tidak dihitung ke
    // kuota. Ditandai di sini supaya pemeriksaan kuota — yang berjalan pada setiap pesan
    // masuk dan setiap pengiriman blast — tidak perlu menelusuri tabel jawaban.
    consentDitolak: menolakIkut,
  });
  if (!tutup.diterima) {
    if (tutup.alasan === ALASAN_DITUTUP)
      await kirimPesanBerakhir(
        vendor,
        phone,
        contactId,
        surveyResponse.surveyId,
        surveyResponse.survey.pesanSurveiBerakhir,
        // Yang menyatakan tidak bersedia tidak "mengisi" apa pun — cukup kabar berakhirnya.
        menolakIkut ? undefined : surveyResponse.survey.title,
      );
    else
      await kirimPesanKuota(vendor, phone, contactId, surveyResponse.surveyId, surveyResponse.survey.pesanKuotaPenuh);
    return;
  }
  await penutupLaluSheets(vendor, phone, contactId, surveyResponse.id, surveyResponse.survey);
}

async function advanceSurvey(
  responseId: string,
  step: number,
  questions: QLite[],
  contactId: string,
  phone: string,
  vendor: string,
  ev: NormalizedInbound,
  survei: {
    id: string;
    title: string;
    closingMessage: string | null;
    penutupInstagram: string | null;
    pesanKuotaPenuh: string | null;
    pesanSurveiBerakhir: string | null;
    mintaLokasi: boolean;
    pesanMintaLokasi: string | null;
    lokasiPesanTerpisah: boolean;
    // Pertanyaan yang ditunjuk survei sebagai sumber provinsi (selain tipe "wilayah").
    questionProvinsiId: string | null;
  },
): Promise<void> {
  const current = questions[step];
  if (!current) {
    // Langkahnya sudah melewati pertanyaan terakhir (survei diubah di tengah pengisian).
    // Jalur selesai yang jarang, tapi tetap lewat pemeriksaan kuota yang sama — kalau
    // tidak, inilah pintu belakang tempat respons di luar kuota masuk ke Google Sheets.
    const tutup = await tutupRespons(responseId);
    if (tutup.diterima) await enqueueSheetSync(responseId);
    else await kirimPesanKuota(vendor, phone, contactId, survei.id, survei.pesanKuotaPenuh);
    return;
  }

  const text = (ev.text ?? "").trim();

  // Skip (pertanyaan opsional)
  let savedValue: string;
  if (!current.required && SKIP_WORDS.includes(text.toLowerCase())) {
    savedValue = "[dilewati]";
    await saveAnswer(responseId, current.id, savedValue);
  } else {
    const v = validateAnswer(current, ev);
    if (!v.ok) {
      // Jawaban tidak valid → beri tahu & ulangi pertanyaan, jangan maju.
      await reply(vendor, phone, `${v.error}\n\n${formatQuestion(current)}`, contactId);
      return;
    }
    savedValue = v.value;
    await saveAnswer(responseId, current.id, savedValue);
    if (current.type === "wilayah" || current.id === survei.questionProvinsiId) {
      const kode = kodeProvinsiDari(savedValue);
      await stempelProvinsi(responseId, kode);
      // Provinsinya baru diketahui SEKARANG, jadi kuota provinsinya baru bisa diperiksa
      // sekarang. Bila sudah penuh, sisa pertanyaan tidak dikirim — tiap pertanyaan satu
      // pesan — dan sesinya ditutup supaya kontak tidak terkunci di survei yang takkan
      // menerimanya. Makin awal pertanyaan wilayah, makin sedikit yang terbuang.
      //
      // Harganya: respons ini hanya berisi jawaban sampai pertanyaan wilayah, jadi tidak
      // bisa dipulihkan menjadi data utuh kalau kuotanya kelak dinaikkan. Orangnya tetap
      // bisa mengisi ulang dari awal — penolakan kuota tidak dihitung "sudah pernah mengisi".
      //
      // Hanya bila MASIH ADA pertanyaan sesudahnya. Bila jawaban wilayah ini mengakhiri
      // jalurnya (pertanyaan terakhir, atau cabang "akhiri"), tidak ada pesan yang bisa
      // dihemat — biarkan pemeriksaan terkunci di titik selesai yang memutuskan. Di sana
      // currentStep dicatat sampai akhir, sehingga respons yang jawabannya lengkap tidak
      // salah tergolong "dihentikan di tengah" dan tetap bisa dipulihkan.
      const masihLanjut = Boolean(questions[langkahBerikutUntuk(questions, step, savedValue, saluranDari(phone))]);
      const cek = kode && masihLanjut ? await bolehMulaiSurvei(survei.id, kode) : null;
      if (cek && !cek.boleh) {
        // false = respons ini sudah diputuskan pesan lain yang diproses bersamaan.
        if (await tolakKarenaKuota(responseId, cek.alasan))
          await kirimPesanKuota(vendor, phone, contactId, survei.id, survei.pesanKuotaPenuh);
        return;
      }
    }
    if (disaringKeluar([current], [{ questionId: current.id, value: savedValue }]))
      await prisma.surveyResponse.update({ where: { id: responseId }, data: { consentDitolak: true } });
  }

  // Skip logic: pertanyaan berikutnya bisa dilompati / survei diakhiri sesuai jawaban. Pertanyaan
  // yang tidak berlaku bagi saluran responden ikut dilewati, termasuk yang dituju percabangan;
  // tidak ada lagi yang berlaku = survei selesai.
  const nextStep = langkahBerikutUntuk(questions, step, savedValue, saluranDari(phone));
  const next = questions[nextStep];
  if (next) {
    await prisma.surveyResponse.update({ where: { id: responseId }, data: { currentStep: nextStep } });
    await reply(vendor, phone, formatQuestion(next), contactId);
    return;
  }
  // Pemeriksaan terakhir, terkunci: jatah yang tadi masih ada bisa saja sudah diambil
  // responden lain yang selesai lebih dulu.
  const tutup = await tutupRespons(responseId, { currentStep: questions.length });
  if (!tutup.diterima) {
    if (tutup.alasan === ALASAN_DITUTUP)
      await kirimPesanBerakhir(vendor, phone, contactId, survei.id, survei.pesanSurveiBerakhir, survei.title);
    else await kirimPesanKuota(vendor, phone, contactId, survei.id, survei.pesanKuotaPenuh);
    return;
  }
  await penutupLaluSheets(vendor, phone, contactId, responseId, survei);
}

// Kata penutup (dan permintaan lokasi), LALU baris Google Sheets — berurutan. Barisnya
// ditulis setelah permintaan lokasi tercatat atau dibatalkan, jadi kolom lokasinya langsung
// berisi keadaan akhir ("Tidak dibagikan", atau kosong bila permintaannya tak pernah sampai).
// Dulu baris diantrekan lebih dulu: job sinkron bisa membaca keadaan di tengah pengiriman,
// dan perlu job susulan untuk membetulkannya — dua kali jatah tulis Google per responden.
// finally: kegagalan mengirim penutup tidak boleh membuat barisnya tidak pernah terantre.
async function penutupLaluSheets(
  vendor: string,
  phone: string,
  contactId: string,
  responseId: string,
  survei: Parameters<typeof kirimPenutup>[4],
): Promise<void> {
  try {
    await kirimPenutup(vendor, phone, contactId, responseId, survei);
  } finally {
    await enqueueSheetSync(responseId);
  }
}

// Kata penutup — dan, bila survei meminta lokasi, permintaan lokasinya dalam pesan yang SAMA.
//
// Bawaannya satu pesan, bukan dua: sejak Oktober 2026 pesan service ikut ditagih per pesan,
// dan penutup + permintaan terpisah berarti dua tagihan per responden. Survei boleh
// memilih pesan terpisah (Survey.lokasiPesanTerpisah) dengan sadar akan biaya itu.
//
// HANYA vendor yang punya pesan bertombol "Kirim lokasi" (Meta). Di vendor lain responden
// harus berbagi lewat lampiran, dan di sana janji privasinya tidak bisa ditepati: Baileys
// adalah perangkat tertaut, jadi titik persis, nama tempat, dan lokasi langsung (live)
// ikut tersimpan di ponsel operator; bentuk pesan lokasi Qontak tidak terdokumentasi.
//
// Tidak diminta dari penolak persetujuan: orang yang baru saja menyatakan tidak bersedia
// ikut tidak semestinya diminta data pribadi lagi.
const BATAS_BADAN_INTERAKTIF = 1024;

async function kirimPenutup(
  vendor: string,
  phone: string,
  contactId: string,
  responseId: string,
  survei: {
    closingMessage: string | null;
    penutupInstagram: string | null;
    mintaLokasi: boolean;
    pesanMintaLokasi: string | null;
    lokasiPesanTerpisah: boolean;
  },
): Promise<void> {
  // Kata penutup dan permintaan lokasi juga balasan otomatis — dan permintaan lokasi tidak
  // lewat reply(). Biasanya tidak pernah terjadi saat bot diam (penutup hanya untuk respons
  // yang DITERIMA), kecuali formulir lama yang dipulihkan setelah semua survei ditutup.
  if (await botSedangDiam()) return;
  const penutup = closingText(
    apakahInstagram(phone) && survei.penutupInstagram?.trim() ? survei.penutupInstagram : survei.closingMessage,
  );
  const provider = getProvider(vendor);
  // Instagram tidak bisa membagikan lokasi sama sekali (lampiran lokasi tidak dikirim ke
  // webhook), jadi permintaannya — termasuk petunjuk lewat lampiran — tidak dikirim, dan
  // lokasiDimintaPada tetap kosong: Status Lokasi "tidak diminta", bukan "tidak dibagikan".
  if (!survei.mintaLokasi || typeof provider.sendLocationRequest !== "function" || apakahInstagram(phone)) {
    await reply(vendor, phone, penutup, contactId);
    return;
  }
  const r = await prisma.surveyResponse.findUnique({ where: { id: responseId }, select: { consentDitolak: true } });
  if (r?.consentDitolak) {
    await reply(vendor, phone, penutup, contactId);
    return;
  }

  // Dicatat SEBELUM dikirim: lokasi yang dibagikan sangat cepat tidak boleh tiba lebih dulu
  // daripada catatan permintaannya — tanpa catatan itu ia dibuang sebagai pesan liar.
  await prisma.surveyResponse.update({
    where: { id: responseId },
    data: { lokasiDimintaPada: new Date(), lokasiPesanId: null },
  });

  const minta = survei.pesanMintaLokasi?.trim() || PESAN_MINTA_LOKASI_BAWAAN;
  // Digabung kecuali survei memilih pesan terpisah. Badan pesan bertombol dibatasi Meta 1024
  // karakter: penutup yang terlalu panjang juga dikirim sendiri lebih dulu — memotongnya
  // justru membuang kalimat permintaan lokasinya.
  const gabung = `${penutup}\n\n${minta}`;
  const satuPesan = !survei.lokasiPesanTerpisah && gabung.length <= BATAS_BADAN_INTERAKTIF;
  const teks = satuPesan ? gabung : minta;

  // Catatan permintaan dibatalkan bila permintaannya TIDAK PERNAH sampai ke responden —
  // kalau tidak, ia tercatat "tidak membagikan" padahal tak pernah diminta, dan lokasi
  // yang ia kirim untuk keperluan lain dalam 24 jam tertangkap sebagai jawaban survei.
  // Yang menentukan "sampai" hanya hasil KIRIM. Galat menulis riwayat pesan sesudahnya
  // tidak mengubahnya: pesan yang sudah sampai tidak boleh dikirim ulang (dua tagihan),
  // dan catatan permintaan yang sudah sampai tidak boleh hilang.
  let sampai = false;
  const catatPesan = (hasil: SendResult, text: string) =>
    prisma.message.create({
      data: {
        contactId,
        direction: "out",
        vendor,
        vendorMessageId: hasil.vendorMessageId || null,
        text,
        payload: hasil.raw as object,
        isBot: true,
        source: "survey",
      },
    });
  try {
    if (!satuPesan) await reply(vendor, phone, penutup, contactId);

    let hasil: SendResult | null = null;
    try {
      hasil = await provider.sendLocationRequest({ to: phone, text: teks });
    } catch (err) {
      logError("backend", err, { scope: "kirimPenutup", responseId });
    }
    if (hasil && hasil.status !== "failed") {
      sampai = true;
      // ID pesan permintaan disimpan: Meta menyertakannya (context.id) pada lokasi yang
      // dikirim lewat tombol ini, jadi lokasinya bisa dicocokkan ke respons yang tepat.
      await prisma.surveyResponse.update({
        where: { id: responseId },
        data: { lokasiPesanId: hasil.vendorMessageId || null },
      });
      await catatPesan(hasil, teks);
      return;
    }
    if (hasil) {
      logError("backend", new Error("Permintaan lokasi ditolak vendor — memakai teks biasa"), {
        responseId,
        vendorResponse: hasil.raw,
      });
    }

    // Cadangan: teks biasa, lokasi dibagikan lewat lampiran.
    const cadanganTeks = `${teks}\n\n${PETUNJUK_LOKASI_TANPA_TOMBOL}`;
    const cadangan = await provider.sendText({ to: phone, text: cadanganTeks });
    sampai = cadangan.status !== "failed";
    await catatPesan(cadangan, cadanganTeks);
  } finally {
    if (!sampai)
      await prisma.surveyResponse.updateMany({
        where: { id: responseId, lokasiDiterimaPada: null },
        data: { lokasiDimintaPada: null },
      });
  }
}

// Simpan lokasi yang dibagikan sebagai jawaban atas permintaan yang masih berlaku (24 jam).
// false = tidak ada permintaan yang menunggu; lokasinya bukan untuk survei mana pun.
//
// Respons mana yang dijawab:
//  1. yang pesan permintaannya dijawab (contextId — lokasi lewat tombol di pesan itu);
//  2. selain itu, permintaan TERAKHIR kontak ini. Bukan "permintaan terakhir yang belum
//     terjawab": dengan aturan itu lokasi yang dibagikan ulang — atau webhook yang dikirim
//     Meta dua kali — pindah ke permintaan lebih lama yang sengaja diabaikan responden,
//     padahal persetujuan berbagi lokasi berlaku per permintaan.
// Permintaan yang sudah terjawab tidak ditimpa: lokasi berikutnya diabaikan.
//
// Provinsi dihitung dari titik ASLI, lalu yang disimpan hanya titik yang dibulatkan (±1,1 km).
async function simpanLokasi(
  lokasi: { latitude: number; longitude: number },
  contextId: string | undefined,
  contactId: string,
  phone: string,
  vendor: string,
): Promise<boolean> {
  const pilih = {
    id: true,
    lokasiDimintaPada: true,
    lokasiDiterimaPada: true,
    survey: { select: { balasanLokasi: true } },
  } as const;
  const r =
    (contextId
      ? await prisma.surveyResponse.findFirst({ where: { contactId, lokasiPesanId: contextId }, select: pilih })
      : null) ??
    (await prisma.surveyResponse.findFirst({
      where: { contactId, lokasiDimintaPada: { not: null } },
      orderBy: { lokasiDimintaPada: "desc" },
      select: pilih,
    }));
  if (!r?.lokasiDimintaPada || r.lokasiDimintaPada.getTime() < Date.now() - BERLAKU_PERMINTAAN_MS) return false;
  if (r.lokasiDiterimaPada) return true;

  const asli = { lat: lokasi.latitude, lng: lokasi.longitude };
  const kodeProvinsiLokasi = await provinsiDariTitik(asli);
  const bulat = bulatkanKoordinat(asli);
  const { count } = await prisma.surveyResponse.updateMany({
    where: { id: r.id, lokasiDiterimaPada: null },
    data: { lokasiDiterimaPada: new Date(), lokasiLat: bulat.lat, lokasiLng: bulat.lng, kodeProvinsiLokasi },
  });
  if (count) {
    // Barisnya di Google Sheets sudah terkirim saat responden selesai — kolom lokasinya
    // diperbarui sekarang.
    await enqueueSheetLokasi(r.id);
    await reply(vendor, phone, r.survey.balasanLokasi?.trim() || TERIMA_KASIH_LOKASI, contactId);
  }
  return true;
}

// Balasan "kuota penuh" untuk tindakan yang BERULANG — mengetik kata pemicu lagi, atau
// mengirim ulang formulir yang sudah diproses. Tidak dikirim dua kali berturut-turut dalam
// 24 jam: tiap balasan memakan jatah pesan service, isinya tidak pernah berubah, dan orang
// yang mengulang sepuluh kali cukup diberi tahu sekali. Bila sudah ada pesan LAIN
// sesudahnya, pesan ini dikirim lagi — percakapannya sudah berpindah.
//
// Penolakan di titik SELESAI tidak lewat sini, melainkan kirimPesanKuota() langsung. Orang
// yang baru mengisi formulir sampai habis harus selalu mendapat jawaban, walaupun kemarin
// ia sudah pernah menerima kalimat yang sama.
//
// Kuncinya per SURVEI, bukan per kontak: teks bawaannya sama untuk semua survei, dan orang
// yang ditolak survei A lalu pertama kali mencoba survei B tetap harus dijawab.
async function balasKuotaPenuh(
  vendor: string,
  phone: string,
  contactId: string,
  surveyId: string,
  teksSurvei: string | null | undefined,
): Promise<void> {
  const terakhir = await prisma.message.findFirst({
    where: { contactId, direction: "out" },
    orderBy: { createdAt: "desc" },
    select: { payload: true, createdAt: true },
  });
  const penanda = (terakhir?.payload as { kuotaSurveyId?: unknown } | null)?.kuotaSurveyId;
  if (terakhir && penanda === surveyId && Date.now() - terakhir.createdAt.getTime() < SEHARI_MS) return;
  await kirimPesanKuota(vendor, phone, contactId, surveyId, teksSurvei);
}

// Pesan kuota penuh, ditandai id surveinya di payload pesan — penanda itulah yang dibaca
// balasKuotaPenuh() untuk mengenali pengulangan. Disimpan di payload supaya tidak perlu
// kolom baru hanya untuk ini.
async function kirimPesanKuota(
  vendor: string,
  phone: string,
  contactId: string,
  surveyId: string,
  teksSurvei: string | null | undefined,
): Promise<void> {
  await reply(vendor, phone, pesanKuotaPenuh(teksSurvei), contactId, "survey", { kuotaSurveyId: surveyId });
}

// Pesan "survei sudah berakhir", ditandai id surveinya di payload — pola yang sama dengan
// pesan kuota. Dikirim langsung (tanpa penahan) untuk orang yang baru saja mengisi sampai
// habis: ia harus selalu tahu kenapa jawabannya tidak dihitung.
async function kirimPesanBerakhir(
  vendor: string,
  phone: string,
  contactId: string,
  surveyId: string,
  teksSurvei: string | null | undefined,
  // Judul survei itu, bila orangnya BARU SAJA mengirim jawaban untuknya.
  judulDijawab?: string,
): Promise<void> {
  // Bila ada survei lain yang bisa diikuti, kabar "sudah berakhir" disusul ajakan ke survei itu —
  // mis. formulir November yang baru dikirim saat survei Desember berjalan. Tanpa ajakan, orang
  // yang jelas bersedia mengisi berhenti di kabar penolakan.
  const ajakan = await ajakanSurveiTerbaru(contactId, phone, vendor, { kecualiSurveyId: surveyId });
  const berakhir = teksSurveiBerakhir(teksSurvei, judulDijawab);
  await reply(vendor, phone, ajakan ? `${berakhir}\n\n${ajakan.teks}` : berakhir, contactId, "survey", {
    berakhirSurveyId: surveyId,
    ...(ajakan ? { ajakanSurveyId: ajakan.surveyId, ajakanKata: ajakan.kata } : {}),
  });
}

// "Ya", "mau kak" — juga yang dibuka atau ditutup salam: "Ya, selamat siang".
async function setujuIkut(teks: string): Promise<boolean> {
  if (isSetuju(teks)) return true;
  // Tanda tanya diperiksa di teks asli: menyisihkan salam ikut membuang tanda bacanya.
  if (teks.includes("?") || teks.length > 200) return false;
  const sisa = tanpaSalam(teks, (await bacaPengaturanSapaan()).tambahan);
  return sisa !== null && isSetuju(sisa);
}

// Survei yang diminta pesan ini: lewat kata pemicu, atau lewat persetujuan ("ya") atas ajakan yang
// baru dikirim bot — diperlakukan sama seperti mengetik kata pemicu yang disebut di ajakan itu.
// Kata pemicu survei saluran LAIN berarti diam, kecuali pesannya memang menjawab ajakan bot.
async function surveiDiminta(contactId: string, phone: string, teks: string | undefined) {
  const pemicu = await findTriggeredSurvey(teks ?? "", saluranDari(phone));
  if (pemicu && !("diam" in pemicu)) return pemicu;
  return (await ajakanDisetujui(contactId, phone, teks)) ?? pemicu;
}

// Survei yang baru saja ditawarkan kepada kontak ini dan sekarang ia setujui ("ya", "mau kak").
// Bentuk hasilnya sama dengan findTriggeredSurvey, jadi pemanggil memperlakukannya seperti kata
// pemicu. null bila pesannya bukan persetujuan, atau persetujuannya bukan untuk ajakan itu:
//   • ajakannya bukan lagi pesan keluar TERAKHIR — "ya" itu menjawab balasan operator atau bot;
//   • sudah lewat 24 jam;
//   • ada blast yang terkirim sesudahnya (blast tidak tercatat di tabel Message);
//   • surveinya sudah tidak bisa diikuti dari saluran ini.
async function ajakanDisetujui(contactId: string, phone: string, teks: string | undefined) {
  if (!teks || !(await setujuIkut(teks))) return null;
  const terakhir = await prisma.message.findFirst({
    where: { contactId, direction: "out" },
    orderBy: { createdAt: "desc" },
    select: { payload: true, createdAt: true },
  });
  const p = terakhir?.payload as { ajakanSurveyId?: unknown; ajakanKata?: unknown } | null | undefined;
  if (!terakhir || typeof p?.ajakanSurveyId !== "string" || typeof p.ajakanKata !== "string") return null;
  if (Date.now() - terakhir.createdAt.getTime() > SEHARI_MS) return null;
  const blast = await prisma.blastRecipient.findFirst({
    where: { contactId, status: { in: STATUS_TERKIRIM } },
    orderBy: { createdAt: "desc" },
    select: { terkirimPada: true, createdAt: true },
  });
  if (blast && waktuKirimBlast(blast) > terakhir.createdAt) return null;
  const survey = await prisma.survey.findFirst({
    where: {
      id: p.ajakanSurveyId,
      status: "active",
      // Pemicunya dimatikan sesudah ajakan dikirim = surveinya tidak lagi terbuka lewat kata pemicu;
      // formulir yang sudah ditunggu orang ini tetap boleh diminta ulang.
      OR: [{ triggerEnabled: true }, { responses: { some: { contactId, completedAt: null } } }],
      saluranSurvei: { in: ["semua", saluranDari(phone)] },
    },
    include: { questions: { orderBy: { order: "asc" } } },
  });
  return survey ? { survey, kata: p.ajakanKata } : null;
}

// Ajakan ke survei terbaru yang BENAR-BENAR bisa diikuti orang ini dari salurannya: aktif, bisa
// dimulai lewat kata pemicu, punya pertanyaan untuk saluran itu, kuota seluruh surveinya belum
// penuh, dan — untuk survei "sekali saja" — belum pernah ia isi. Mengajak lalu menolak lebih
// buruk daripada tidak mengajak. null bila tidak ada.
//
// Kata yang disebut: kata pemicu yang memuat "survei"/"survey" (lebih mudah dipahami daripada
// sapaan seperti "halo") dengan kata PALING SEDIKIT — kata khas QR/poster ("survei WA dari
// Instagram") panjang, dan menyebutnya akan mencatat orang ini dengan penanda QR padahal ia
// datang dari jalur lain. Seri: urutan di daftar. Tanpa kata seperti itu: kata pemicu pertama.
async function ajakanSurveiTerbaru(
  contactId: string,
  phone: string,
  vendor: string,
  // lewatiYangPernahDiisi: survei boleh-ulang yang sudah ia isi pun tidak ditawarkan lagi.
  opsi: { kecualiSurveyId?: string; lewatiYangPernahDiisi?: boolean },
): Promise<{ surveyId: string; judul: string; kata: string; teks: string } | null> {
  const saluran = saluranDari(phone);
  const kontak = await prisma.contact.findUnique({ where: { id: contactId }, select: { attributes: true } });
  const daftar = await prisma.survey.findMany({
    where: {
      ...(opsi.kecualiSurveyId ? { id: { not: opsi.kecualiSurveyId } } : {}),
      status: "active",
      triggerEnabled: true,
      triggerKeywords: { isEmpty: false },
      saluranSurvei: { in: ["semua", saluran] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      title: true,
      mode: true,
      flowId: true,
      triggerKeywords: true,
      oncePerContact: true,
      questions: { select: { options: true } },
    },
  });
  for (const s of daftar) {
    const kata = s.triggerKeywords.map((k) => k.trim()).filter(Boolean);
    const umum = kata.filter((k) => /surve[iy]/i.test(k));
    const pilihan = umum.length
      ? umum.reduce((a, b) => (b.split(/\s+/).length < a.split(/\s+/).length ? b : a))
      : kata[0];
    if (!pilihan || !adaPertanyaanBerlaku(s.questions, saluran)) continue;
    if ((s.oncePerContact || opsi.lewatiYangPernahDiisi) && (await sudahPernahDiterima(s.id, contactId))) continue;
    // Provinsinya sudah diketahui (atribut impor, atau respons sebelumnya): orang yang baru ditolak
    // kuota provinsinya tidak diajak ke survei yang sama lalu ditolak sekali lagi.
    const kodeProv = await provinsiAwal(s.id, contactId, kontak?.attributes);
    if (!(await bolehMulaiSurvei(s.id, kodeProv)).boleh) continue;
    const formulir = bisaKirimFormulir(s, vendor, phone);
    const teks = teksAjakanSurvei({ judul: s.title, kata: pilihan, formulir });
    return { surveyId: s.id, judul: s.title, kata: pilihan, teks };
  }
  return null;
}

// Untuk tindakan yang BERULANG — mengetik kata pemicu lagi, menekan tombol formulir lagi,
// bertanya lagi setelah survei usai: dikirim paling banyak SEKALI dalam 24 jam per kontak.
//
// Berbeda dari balasKuotaPenuh(), yang dilihat bukan hanya pesan keluar TERAKHIR. Setelah
// survei usai, operator sering membalas manual dari kotak masuk dan aturan Auto Reply bisa
// menjawab di sela-sela; dulu balasan itu memutus penahan, sehingga pesan berikutnya dibalas
// "survei sudah berakhir" lagi. Penahannya juga tidak per survei: pesan berakhir survei A
// sudah memberi tahu orang itu, dan menyusulkan pesan berakhir survei B (dipilih dari jalur
// lain) hanya mengulang kabar yang sama.
async function balasSurveiBerakhir(
  vendor: string,
  phone: string,
  contactId: string,
  surveyId: string,
  teksSurvei: string | null | undefined,
  judulDijawab?: string,
): Promise<void> {
  const keluar = await prisma.message.findMany({
    where: { contactId, direction: "out", createdAt: { gte: new Date(Date.now() - SEHARI_MS) } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { payload: true },
  });
  if (keluar.some((m) => (m.payload as { berakhirSurveyId?: unknown } | null)?.berakhirSurveyId)) return;
  await kirimPesanBerakhir(vendor, phone, contactId, surveyId, teksSurvei, judulDijawab);
}

const SEHARI_MS = 24 * 60 * 60 * 1000;

async function saveAnswer(responseId: string, questionId: string, value: string): Promise<void> {
  await prisma.answer.create({ data: { responseId, questionId, value } });
}

// `source` mencatat ASAL balasan otomatis (survey | autoreply | ai | optout).
// Kolom itulah yang dipakai menghitung kuota balasan AI per kontak.
async function reply(
  vendor: string,
  to: string,
  text: string,
  contactId?: string,
  source: "survey" | "autoreply" | "ai" | "optout" = "survey",
  // Keterangan tambahan yang ikut disimpan di payload pesan (mis. penanda pesan kuota).
  penanda?: Record<string, string>,
): Promise<void> {
  if (!to) return;
  // Bot diam saat tidak ada survei berjalan: tak satu pun balasan otomatis dikirim — satu
  // penjagaan untuk semua jalur (pesan survei berakhir, Auto Reply, Agen AI). Konfirmasi
  // STOP (source "optout") diputuskan sendiri oleh doOptOut/doOptIn; lihat services/modeBot.ts.
  if (source !== "optout" && (await botSedangDiam())) return;
  const result = await getProvider(vendor).sendText({ to, text });
  await prisma.message.create({
    data: {
      contactId: contactId ?? null,
      direction: "out",
      vendor,
      vendorMessageId: result.vendorMessageId || null,
      text,
      payload: penanda ? { ...((result.raw as object) ?? {}), ...penanda } : (result.raw as object),
      isBot: true,
      source,
    },
  });
}
