import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { normalizePhone } from "../lib/phone.js";
import { alamatInstagram, apakahInstagram } from "../lib/saluranKontak.js";
import { parsePage, parsePageSize, CONTACT_PAGE_SIZES, CONVO_PAGE_SIZES, MESSAGE_LIMITS } from "../lib/pageParams.js";
import {
  bacaSaringan,
  daftarPercakapan,
  ringkasPercakapan,
  satuPercakapan,
  surveiKontak,
} from "../services/percakapan.js";
import { getProvider } from "../providers/registry.js";
import { bisaUnduhMedia, mediaDariPayload } from "../lib/mediaPesan.js";
import { suppressNumber, unsuppressNumber, suppressedSince, suppressedAmong } from "../lib/optOutList.js";
import { logError } from "../lib/errorLog.js";
import { env } from "../env.js";

// Pencarian kontak: nomor/alamat, nama, dan username Instagram. Layar menampilkan kontak IG
// sebagai "@username", jadi operator akan mengetik persis itu — awalan "@" dibuang untuk
// kolom username, yang disimpan tanpa "@".
function cariKontak(q: string) {
  const username = q.replace(/^@+/, "");
  return [
    { phone: { contains: q } },
    { name: { contains: q, mode: "insensitive" as const } },
    ...(username ? [{ igUsername: { contains: username, mode: "insensitive" as const } }] : []),
  ];
}

export async function contactRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("onRequest", app.authenticate);
  app.addHook("onRequest", app.requireWriter); // viewer = hanya-baca

  // Daftar kontak (+ pencarian server & pagination).
  // Tanpa `page` → perilaku lama: array polos maksimal 500 — pemanggil lain (segmen,
  // impor, modal blast) tidak ikut berubah bentuk. Dengan `page` → amplop
  // { items, total, page, pageSize } untuk halaman Kontak.
  app.get("/api/contacts", async (req) => {
    const qs = req.query as { search?: string; page?: string; pageSize?: string };
    const q = qs.search?.trim();
    const where = q ? { OR: cariKontak(q) } : undefined;
    const shape = (c: {
      id: string;
      phone: string;
      name: string | null;
      igUsername: string | null;
      attributes: unknown;
      subscribed: boolean;
      optOutAt: Date | null;
      consentSource: string | null;
      createdAt: Date;
    }) => ({
      id: c.id,
      phone: c.phone,
      name: c.name,
      igUsername: c.igUsername,
      attributes: c.attributes,
      subscribed: c.subscribed,
      optOutAt: c.optOutAt,
      consentSource: c.consentSource,
      createdAt: c.createdAt,
    });
    if (qs.page === undefined) {
      const legacy = await prisma.contact.findMany({ where, orderBy: { createdAt: "desc" }, take: 500 });
      return legacy.map(shape);
    }
    const page = parsePage(qs.page);
    const pageSize = parsePageSize(qs.pageSize, CONTACT_PAGE_SIZES, 100);
    const [total, contacts] = await Promise.all([
      prisma.contact.count({ where }),
      prisma.contact.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: contacts.map(shape), total, page, pageSize };
  });

  app.post("/api/contacts", async (req, reply) => {
    const parsed = z.object({ phone: z.string().min(5), name: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    // Kontak Instagram hanya lahir dari DM yang masuk (IGSID tidak bisa diketahui dari luar).
    // Tanpa penolakan ini, "ig:…" dinormalkan menjadi nomor HP palsu.
    if (apakahInstagram(parsed.data.phone))
      return reply.code(400).send({ error: "Kontak Instagram tidak bisa ditambahkan manual" });
    const phone = normalizePhone(parsed.data.phone);
    const existing = await prisma.contact.findUnique({ where: { phone } });
    if (existing) return reply.code(409).send({ error: "nomor sudah ada" });
    // Nomor yang pernah menolak tetap boleh ditambahkan, tapi masuk dalam keadaan
    // berhenti — bukan berlangganan. Menambahkan ulang sebuah nomor tidak boleh
    // menghidupkan kembali izin menghubunginya.
    const menolakSejak = await suppressedSince(phone);
    const c = await prisma.contact.create({
      data: {
        phone,
        name: parsed.data.name,
        consentSource: "manual",
        consentAt: new Date(),
        ...(menolakSejak ? { subscribed: false, optOutAt: menolakSejak } : {}),
      },
    });
    return reply.code(201).send(c);
  });

  // Impor massal: array {phone, name?, attributes?}. Nomor dinormalisasi & di-upsert.
  // attributes = data pembobot (Jenis Kelamin, Umur, Agama, Pendidikan, Pekerjaan, Provinsi, dll)
  // disimpan di Contact.attributes (digabung, tidak menimpa state chat seperti notes/chatResolved).
  app.post("/api/contacts/bulk", async (req, reply) => {
    const parsed = z
      .object({
        contacts: z
          .array(
            z.object({
              phone: z.string().min(5),
              name: z.string().optional(),
              attributes: z.record(z.any()).optional(),
            }),
          )
          .min(1)
          .max(5000),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "format tidak valid" });

    let created = 0,
      updated = 0,
      skipped = 0,
      ditekan = 0;
    // Satu kueri untuk seluruh berkas. Memeriksa per baris berarti 5.000 perjalanan ke
    // database untuk impor 5.000 nomor.
    const menolak = await suppressedAmong(parsed.data.contacts.map((c) => normalizePhone(c.phone)));
    const seen = new Set<string>();
    for (const item of parsed.data.contacts) {
      // Baris berisi alamat Instagram (mis. berkas ekspor kontak yang diimpor ulang) dilewati:
      // dinormalkan, ia menjadi nomor HP palsu yang lalu ikut blast WhatsApp.
      const phone = apakahInstagram(item.phone) ? "" : normalizePhone(item.phone);
      if (!phone || phone.length < 8 || seen.has(phone)) {
        skipped++;
        continue;
      }
      seen.add(phone);
      const hasAttrs = item.attributes && Object.keys(item.attributes).length > 0;
      const existing = await prisma.contact.findUnique({ where: { phone } });
      if (existing) {
        const data: Record<string, unknown> = {};
        if (item.name && item.name !== existing.name) data.name = item.name;
        if (hasAttrs)
          data.attributes = {
            ...((existing.attributes as Record<string, unknown> | null) ?? {}),
            ...item.attributes,
          } as object;
        if (Object.keys(data).length) {
          await prisma.contact.update({ where: { phone }, data });
          updated++;
        } else skipped++;
      } else {
        // Nomor yang pernah menolak tetap dibuat, tapi dalam keadaan BERHENTI. Inilah
        // kasus yang dulu bocor: berkas impor lama memuat nomor yang sejak itu sudah
        // mengirim BERHENTI dan kontaknya dihapus, lalu impor membuatnya kembali sebagai
        // berlangganan — dan blast berikutnya menghubunginya lagi.
        const ditolakSejak = menolak.get(phone);
        await prisma.contact.create({
          data: {
            phone,
            name: item.name,
            attributes: hasAttrs ? (item.attributes as object) : undefined,
            consentSource: "import",
            consentAt: new Date(),
            ...(ditolakSejak ? { subscribed: false, optOutAt: ditolakSejak } : {}),
          },
        });
        created++;
        if (ditolakSejak) ditekan++;
      }
    }
    // `ditekan` dilaporkan terpisah supaya pengimpor tahu sebagian nomornya sengaja
    // masuk dalam keadaan berhenti, bukan diam-diam.
    return reply.code(201).send({ created, updated, skipped, ditekan, total: parsed.data.contacts.length });
  });

  app.put("/api/contacts/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const parsed = z
      .object({ name: z.string().optional(), phone: z.string().optional(), subscribed: z.boolean().optional() })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const data: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    // Alamat Instagram ("ig:<IGSID>") hanya lahir dari webhook Instagram dan tidak bisa
    // diganti: mengubah kontak WA menjadi alamat ig: (atau sebaliknya) memindahkan riwayat dan
    // respons ke saluran lain, mengeluarkan nomor dari blast diam-diam, dan merutekan Chat ke
    // vendor yang salah. Formulir sunting bisa mengirim balik alamat yang sama — itu diterima.
    if (parsed.data.phone) {
      const lama = await prisma.contact.findUnique({ where: { id }, select: { phone: true } });
      if (!lama) return reply.code(404).send({ error: "kontak tidak ditemukan" });
      if (apakahInstagram(lama.phone) || apakahInstagram(parsed.data.phone)) {
        if (alamatInstagram(parsed.data.phone) !== lama.phone || !apakahInstagram(parsed.data.phone))
          return reply.code(400).send({ error: "Alamat kontak Instagram tidak bisa diubah atau dibuat manual" });
      } else data.phone = normalizePhone(parsed.data.phone);
    }
    if (parsed.data.subscribed !== undefined) {
      data.subscribed = parsed.data.subscribed;
      data.optOutAt = parsed.data.subscribed ? null : new Date();
    }
    const c = await prisma.contact.update({ where: { id }, data });
    // Daftar penekan dijaga sinkron dengan tombol berhenti/berlangganan di halaman Kontak.
    // Tanpa ini, operator yang menandai sebuah nomor berhenti hanya mengubah kontaknya —
    // dan penolakan itu hilang begitu kontaknya dihapus.
    if (parsed.data.subscribed === false) await suppressNumber(c.phone, "manual");
    if (parsed.data.subscribed === true) await unsuppressNumber(c.phone);
    return c;
  });

  app.delete("/api/contacts/:id", async (req) => {
    const id = (req.params as { id: string }).id;
    await prisma.contact.delete({ where: { id } });
    return { ok: true };
  });

  // Hapus banyak kontak sekaligus
  app.post("/api/contacts/bulk-delete", async (req, reply) => {
    const parsed = z.object({ ids: z.array(z.string()).min(1).max(5000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const r = await prisma.contact.deleteMany({ where: { id: { in: parsed.data.ids } } });
    return { ok: true, deleted: r.count };
  });

  // Kontak untuk diunduh: yang dipilih (ids), atau SEMUA yang cocok dengan pencarian.
  //
  // Dibuat POST, bukan GET, dengan sengaja. Pertama, daftar id bisa ribuan dan tidak muat
  // di URL. Kedua — yang lebih penting — hook requireWriter menolak non-GET untuk peran
  // viewer, sehingga viewer tidak bisa membawa pulang seluruh basis nomor dalam satu
  // berkas. Ia tetap boleh melihat kontak di layar; memindahkan 5.000 nomor keluar sistem
  // adalah perbuatan yang berbeda bobotnya, dan pembatasannya ikut gratis di sini.
  app.post("/api/contacts/export", async (req, reply) => {
    const parsed = z
      .object({ ids: z.array(z.string()).max(50_000).optional(), search: z.string().optional() })
      .safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const { ids, search } = parsed.data;
    const q = search?.trim();
    const where = ids?.length ? { id: { in: ids } } : q ? { OR: cariKontak(q) } : {};
    // Batas atas supaya satu permintaan tidak menarik tabel sebesar apa pun ke memori.
    // Bila kena, klien diberi tahu — unduhan yang diam-diam terpotong jauh lebih buruk
    // daripada unduhan yang gagal.
    const MAKS = 50_000;
    const total = await prisma.contact.count({ where });
    if (total > MAKS) return reply.code(413).send({ error: `Terlalu banyak (${total}). Persempit dengan pencarian.` });
    const contacts = await prisma.contact.findMany({ where, orderBy: { createdAt: "desc" } });
    return contacts.map((c) => ({
      id: c.id,
      phone: c.phone,
      name: c.name,
      igUsername: c.igUsername,
      attributes: c.attributes,
      subscribed: c.subscribed,
      optOutAt: c.optOutAt,
      consentSource: c.consentSource,
      createdAt: c.createdAt,
    }));
  });

  // Hapus banyak percakapan (riwayat pesan) sekaligus — kontak tetap ada
  app.post("/api/conversations/bulk-delete", async (req, reply) => {
    const parsed = z.object({ ids: z.array(z.string()).min(1).max(5000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const r = await prisma.message.deleteMany({ where: { contactId: { in: parsed.data.ids } } });
    return { ok: true, deleted: r.count };
  });

  // === Chat / Inbox ===

  // Daftar percakapan (kontak yang punya pesan) + status sesi 24 jam, belum-dibalas, selesai.
  // Saringan, pencarian, urutan, dan halaman dikerjakan di database atas SELURUH percakapan; arti
  // tiap saringan ada di services/percakapan.ts. `buka` = percakapan yang sedang dibuka di layar,
  // dikirim sebagai `terbuka` bila tidak ada di halaman ini.
  //
  // Tanpa `page` → array polos 200 teratas: dipakai layar versi lama yang masih tersimpan di
  // peramban (service worker) sesaat setelah deploy.
  app.get("/api/conversations", async (req) => {
    const qs = req.query as Record<"search" | "page" | "pageSize" | "filter" | "urut" | "buka", string | undefined>;
    const q = typeof qs.search === "string" ? qs.search.trim() : "";
    const page = parsePage(qs.page);
    const pageSize = parsePageSize(qs.pageSize, CONVO_PAGE_SIZES, 200);
    const hasil = await daftarPercakapan({
      saringan: bacaSaringan(qs.filter),
      terlama: qs.urut === "terlama",
      page,
      pageSize,
      ...(q ? { cari: { teks: q, syaratKontak: cariKontak(q) } } : {}),
    });
    if (qs.page === undefined) return hasil.items;
    const buka = typeof qs.buka === "string" && qs.buka ? qs.buka : null;
    const terbuka = buka && !hasil.items.some((c) => c.id === buka) ? await satuPercakapan(buka) : null;
    return { ...hasil, terbuka, page, pageSize };
  });

  // Angka kotak masuk saja: lencana menu Chat dan Dashboard.
  app.get("/api/conversations/ringkas", async () => ringkasPercakapan());

  // Survei yang pernah dimulai orang ini, untuk panel detail Chat.
  app.get("/api/contacts/:id/survei", async (req) => surveiKontak((req.params as { id: string }).id));

  // Tandai percakapan selesai / buka kembali (disimpan di attributes — tanpa migrasi)
  app.post("/api/contacts/:id/resolve", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const parsed = z.object({ resolved: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const contact = await prisma.contact.findUnique({ where: { id } });
    if (!contact) return reply.code(404).send({ error: "kontak tidak ditemukan" });
    const attrs = (contact.attributes as Record<string, unknown> | null) ?? {};
    attrs.chatResolved = parsed.data.resolved;
    attrs.chatResolvedAt = parsed.data.resolved ? new Date().toISOString() : null;
    await prisma.contact.update({ where: { id }, data: { attributes: attrs as object } });
    return { ok: true, resolved: parsed.data.resolved };
  });

  // Catatan internal per percakapan (disimpan di attributes.notes)
  app.get("/api/contacts/:id/notes", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const contact = await prisma.contact.findUnique({ where: { id } });
    if (!contact) return reply.code(404).send({ error: "kontak tidak ditemukan" });
    const attrs = (contact.attributes as Record<string, unknown> | null) ?? {};
    return Array.isArray(attrs.notes) ? attrs.notes : [];
  });

  app.post("/api/contacts/:id/notes", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const parsed = z.object({ text: z.string().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "catatan kosong" });
    const contact = await prisma.contact.findUnique({ where: { id } });
    if (!contact) return reply.code(404).send({ error: "kontak tidak ditemukan" });
    const attrs = (contact.attributes as Record<string, unknown> | null) ?? {};
    const notes = Array.isArray(attrs.notes) ? (attrs.notes as unknown[]) : [];
    const note = { text: parsed.data.text, at: new Date().toISOString() };
    notes.unshift(note);
    attrs.notes = notes.slice(0, 100);
    await prisma.contact.update({ where: { id }, data: { attributes: attrs as object } });
    return reply.code(201).send(note);
  });

  // Riwayat pesan satu kontak: `batas` pesan TERBARU, urut lama → baru. Dulu diambil 200 yang
  // terlama, sehingga pada percakapan panjang pesan barunya tidak pernah tampil.
  app.get("/api/contacts/:id/messages", async (req) => {
    const id = (req.params as { id: string }).id;
    const batas = parsePageSize((req.query as { batas?: string }).batas, MESSAGE_LIMITS, 200);
    const messages = await prisma.message.findMany({
      where: { contactId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: batas,
    });
    return messages.reverse().map((m) => ({
      id: m.id,
      direction: m.direction,
      text: m.text,
      vendor: m.vendor,
      isBot: m.isBot,
      // Status antar ikut dikirim agar operator melihat pesan yang TIDAK sampai.
      // Tanpa ini, pesan gagal tampak sama persis dengan pesan berhasil di layar chat.
      deliveryStatus: m.deliveryStatus,
      failedReason: m.failedReason,
      // "image" | "sticker" bila pesan masuk ini gambar/stiker yang bisa dibuka lewat
      // GET /api/messages/:id/media (hanya vendor yang menyediakan unduhan media).
      media:
        m.direction === "in" && bisaUnduhMedia(() => getProvider(m.vendor))
          ? (mediaDariPayload(m.payload)?.jenis ?? null)
          : null,
      createdAt: m.createdAt,
    }));
  });

  // Kirim pesan teks ke kontak (hanya valid dalam jendela 24 jam sesi)
  app.post("/api/contacts/:id/messages", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const parsed = z.object({ text: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "teks kosong" });

    const contact = await prisma.contact.findUnique({ where: { id } });
    if (!contact) return reply.code(404).send({ error: "kontak tidak ditemukan" });

    // Pilih vendor: vendor pesan terakhir kontak, fallback DEFAULT_VENDOR. Kontak Instagram
    // selalu lewat Instagram — alamatnya bukan nomor yang bisa dikirimi vendor WhatsApp.
    const last = await prisma.message.findFirst({ where: { contactId: id }, orderBy: { createdAt: "desc" } });
    const vendor = apakahInstagram(contact.phone) ? "instagram" : (last?.vendor ?? env.DEFAULT_VENDOR);

    const result = await getProvider(vendor).sendText({ to: contact.phone, text: parsed.data.text });
    const msg = await prisma.message.create({
      data: {
        contactId: id,
        direction: "out",
        vendor,
        vendorMessageId: result.vendorMessageId || null,
        text: parsed.data.text,
        payload: result.raw as object,
        // Gelembungnya harus tampak gagal juga setelah pesan galat di layar hilang.
        ...(result.status === "failed"
          ? { deliveryStatus: "failed", failedReason: "Ditolak vendor saat dikirim." }
          : {}),
      },
    });
    if (result.status === "failed") {
      // Dicatat, bukan hanya dikembalikan ke layar: rinciannya dulu lenyap begitu
      // operator menutup halaman, padahal kegagalan kirim manual adalah sinyal paling
      // awal bahwa pengiriman ke vendor sedang bermasalah untuk SEMUA pesan.
      logError("backend", new Error("Kirim pesan manual gagal"), {
        contactId: id,
        vendor,
        vendorResponse: result.raw,
      });
      return reply.code(502).send({ error: "gagal kirim", detail: result.raw, message: msg });
    }
    return reply.code(201).send(msg);
  });
}
