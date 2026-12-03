// Klien API backend Populi WA. Ganti pemakaian localStorage di PopuliApp.jsx
// dengan fungsi-fungsi ini (lihat docs/FRONTEND-INTEGRATION.md).
import { pesanGalatApi } from "./pesanGalat";

const BASE = import.meta.env.VITE_API_URL || "http://localhost:3000";
const TOKEN_KEY = "populi.token";

export const apiBase = BASE;

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    setToken(null);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("populi:logout"));
    throw new Error("Sesi berakhir, silakan login ulang.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(pesanGalatApi(data, res.status));
  return data;
}

// Unduhan berkas (bukan JSON) — mis. gambar dari responden. Galat tetap dibaca sebagai JSON.
async function requestBlob(path, { signal } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { headers, signal });
  if (res.status === 401) {
    setToken(null);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("populi:logout"));
    throw new Error("Sesi berakhir, silakan login ulang.");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(pesanGalatApi(data, res.status));
  }
  return res.blob();
}

export const api = {
  // Auth
  login: (username, password) =>
    request("/api/auth/login", { method: "POST", auth: false, body: { username, password } }),
  me: () => request("/api/auth/me"),
  changePassword: (currentPassword, newPassword) =>
    request("/api/auth/change-password", { method: "POST", body: { currentPassword, newPassword } }),

  // Surveys
  listSurveys: () => request("/api/surveys"),
  getKuota: (id) => request(`/api/surveys/${id}/kuota`),
  saveKuota: (id, data) => request(`/api/surveys/${id}/kuota`, { method: "PUT", body: data }),
  // provinsi: daftar kode provinsi ("tanpa" = provinsi tak diketahui); kosong/undefined = semua.
  pulihkanKuota: (id, provinsi) =>
    request(`/api/surveys/${id}/kuota/pulihkan`, { method: "POST", body: provinsi?.length ? { provinsi } : {} }),
  createSurvey: (data) => request("/api/surveys", { method: "POST", body: data }),
  arsipSurvei: (ids, arsip) => request("/api/surveys/arsip", { method: "POST", body: { ids, arsip } }),
  updateSurvey: (id, data) => request(`/api/surveys/${id}`, { method: "PUT", body: data }),
  duplicateSurvey: (id) => request(`/api/surveys/${id}/gandakan`, { method: "POST" }),
  deleteSurvey: (id) => request(`/api/surveys/${id}`, { method: "DELETE" }),
  surveyResponses: (id) => request(`/api/surveys/${id}/responses`),
  // Garis batas provinsi untuk peta sebaran di Laporan ({ tersedia: false } bila belum dipasang).
  petaProvinsi: () => request("/api/peta/provinsi"),
  bulkDeleteResponses: (ids) => request("/api/surveys/responses/bulk-delete", { method: "POST", body: { ids } }),
  surveyFlowJson: (id) => request(`/api/surveys/${id}/flow-json`),

  // Bahan Story: tautan berpenanda per pemasang story
  listStory: () => request("/api/story"),
  buatStory: (data) => request("/api/story", { method: "POST", body: data }),
  hapusStory: (surveyId, kata) => request("/api/story/hapus", { method: "POST", body: { surveyId, kata } }),
  qrStory: (teks) => request(`/api/story/qr?teks=${encodeURIComponent(teks)}`),

  // Segments
  listSegments: () => request("/api/segments"),
  createSegment: (data) => request("/api/segments", { method: "POST", body: data }),
  renameSegment: (id, name) => request(`/api/segments/${id}`, { method: "PUT", body: { name } }),
  addSegmentContacts: (id, contacts) => request(`/api/segments/${id}/contacts`, { method: "POST", body: { contacts } }),
  segmentContacts: (id) => request(`/api/segments/${id}/contacts`),
  removeSegmentContact: (id, contactId) => request(`/api/segments/${id}/contacts/${contactId}`, { method: "DELETE" }),
  deleteSegment: (id) => request(`/api/segments/${id}`, { method: "DELETE" }),
  bulkDeleteSegments: (ids) => request("/api/segments/bulk-delete", { method: "POST", body: { ids } }),

  // Blasts
  listBlasts: () => request("/api/blasts"),
  createBlast: (data) => request("/api/blasts", { method: "POST", body: data }),
  blastReport: (id) => request(`/api/blasts/${id}/report`),
  deleteBlast: (id) => request(`/api/blasts/${id}`, { method: "DELETE" }),
  bulkDeleteBlasts: (ids) => request("/api/blasts/bulk-delete", { method: "POST", body: { ids } }),

  // Vendors
  listVendors: () => request("/api/vendors"),
  setVendorCredentials: (vendor, credentials) =>
    request(`/api/vendors/${vendor}/credentials`, { method: "PUT", body: credentials }),
  setVendorActive: (vendor, active) => request(`/api/vendors/${vendor}/active`, { method: "PUT", body: { active } }),

  // WhatsApp Langsung (Baileys / scan QR)
  baileysStatus: () => request("/api/baileys/status"),
  baileysConnect: () => request("/api/baileys/connect", { method: "POST" }),
  baileysLogout: () => request("/api/baileys/logout", { method: "POST" }),
  checkNumbersWA: (phones) => request("/api/baileys/check-numbers", { method: "POST", body: { phones } }),
  baileysTyping: (phone) => request(`/api/baileys/typing/${encodeURIComponent(phone)}`),

  // Reports
  stats: () => request("/api/stats"),
  webhookLogs: (limit = 100) => request(`/api/webhook-logs?limit=${limit}`),
  // Log galat terstruktur (berkas .log di server) — hanya superadmin.
  errorLog: ({ limit = 100, halaman = 1, sumber = "", cari = "" } = {}) =>
    request(
      `/api/log?limit=${limit}&halaman=${halaman}` +
        (sumber ? `&sumber=${encodeURIComponent(sumber)}` : "") +
        (cari ? `&cari=${encodeURIComponent(cari)}` : ""),
    ),

  // Biaya & invoice
  listTarif: () => request("/api/tarif"),
  createTarif: (data) => request("/api/tarif", { method: "POST", body: data }),
  updateTarif: (id, data) => request(`/api/tarif/${id}`, { method: "PUT", body: data }),
  deleteTarif: (id) => request(`/api/tarif/${id}`, { method: "DELETE" }),
  biayaSurvei: () => request("/api/biaya/survei"),
  getProfilInvoice: () => request("/api/profil-invoice"),
  saveProfilInvoice: (data) => request("/api/profil-invoice", { method: "PUT", body: data }),
  hitungBiaya: ({ dari, sampai, marginPersen = 0 }) =>
    request(`/api/biaya?dari=${dari}&sampai=${sampai}&marginPersen=${marginPersen}`),

  // Users (superadmin)
  listUsers: () => request("/api/users"),
  createUser: (data) => request("/api/users", { method: "POST", body: data }),
  updateUser: (id, data) => request(`/api/users/${id}`, { method: "PUT", body: data }),
  deleteUser: (id) => request(`/api/users/${id}`, { method: "DELETE" }),

  // Contacts
  listContacts: (search = "") => request(`/api/contacts${search ? `?search=${encodeURIComponent(search)}` : ""}`),
  // Versi ber-halaman (amplop { items, total, page, pageSize }) — dipakai halaman Kontak.
  // listContacts lama tetap array polos untuk pemanggil lain (segmen, impor, modal blast).
  listContactsPage: ({ page = 1, pageSize = 100, search = "" } = {}) =>
    request(`/api/contacts?page=${page}&pageSize=${pageSize}${search ? `&search=${encodeURIComponent(search)}` : ""}`),
  createContact: (data) => request("/api/contacts", { method: "POST", body: data }),
  bulkContacts: (contacts) => request("/api/contacts/bulk", { method: "POST", body: { contacts } }),
  updateContact: (id, data) => request(`/api/contacts/${id}`, { method: "PUT", body: data }),
  deleteContact: (id) => request(`/api/contacts/${id}`, { method: "DELETE" }),
  bulkDeleteContacts: (ids) => request("/api/contacts/bulk-delete", { method: "POST", body: { ids } }),
  // Kontak untuk diunduh: yang dipilih (ids), atau semua yang cocok dengan pencarian.
  exportContacts: ({ ids, search } = {}) => request("/api/contacts/export", { method: "POST", body: { ids, search } }),
  bulkDeleteConversations: (ids) => request("/api/conversations/bulk-delete", { method: "POST", body: { ids } }),

  // Chat
  // Angka seluruh kotak masuk: { all, reply, unread, active, resolved }.
  conversationsRingkas: () => request("/api/conversations/ringkas"),
  // Amplop { items, total, counts, terbuka, page, pageSize }. Saringan, pencarian, dan urutan
  // dikerjakan server. `buka` = id percakapan yang sedang dibuka di layar.
  conversationsPage: ({ page = 1, search = "", filter = "all", urut = "terbaru", buka = "" } = {}) => {
    const q = new URLSearchParams({ page, filter, urut });
    if (search) q.set("search", search);
    if (buka) q.set("buka", buka);
    return request(`/api/conversations?${q}`);
  },
  contactMessages: (id, batas = 200) => request(`/api/contacts/${id}/messages?batas=${batas}`),
  contactSurveys: (id) => request(`/api/contacts/${id}/survei`),
  // Gambar/stiker pesan masuk, diambil dari Meta saat dibuka (Blob).
  mediaPesan: (id, opts) => requestBlob(`/api/messages/${id}/media`, opts),
  sendMessage: (id, text) => request(`/api/contacts/${id}/messages`, { method: "POST", body: { text } }),
  resolveConversation: (id, resolved) => request(`/api/contacts/${id}/resolve`, { method: "POST", body: { resolved } }),
  listNotes: (id) => request(`/api/contacts/${id}/notes`),
  addNote: (id, text) => request(`/api/contacts/${id}/notes`, { method: "POST", body: { text } }),

  // Auto Reply
  listAutoReplies: () => request("/api/auto-replies"),
  createAutoReply: (data) => request("/api/auto-replies", { method: "POST", body: data }),
  updateAutoReply: (id, data) => request(`/api/auto-replies/${id}`, { method: "PUT", body: data }),
  deleteAutoReply: (id) => request(`/api/auto-replies/${id}`, { method: "DELETE" }),
  modeBot: () => request("/api/mode-bot"),
  simpanModeBot: (data) => request("/api/mode-bot", { method: "PUT", body: data }),
  balasanSapaan: () => request("/api/balasan-sapaan"),
  simpanBalasanSapaan: (data) => request("/api/balasan-sapaan", { method: "PUT", body: data }),
  saranSapaan: () => request("/api/balasan-sapaan/saran"),

  // AI Agent
  getAiAgent: () => request("/api/ai-agent"),
  updateAiAgent: (data) => request("/api/ai-agent", { method: "PUT", body: data }),
  testAiAgent: (message) => request("/api/ai-agent/test", { method: "POST", body: { message } }),

  // Google Sheets
  getSheets: () => request("/api/sheets"),
  updateSheets: (data) => request("/api/sheets", { method: "PUT", body: data }),
  testSheets: () => request("/api/sheets/test", { method: "POST" }),
  backfillSheets: () => request("/api/sheets/backfill", { method: "POST" }),

  // Template pesan WhatsApp
  listTemplates: () => request("/api/templates"),
  createTemplate: (data) => request("/api/templates", { method: "POST", body: data }),
  updateTemplate: (id, data) => request(`/api/templates/${id}`, { method: "PUT", body: data }),
  deleteTemplate: (id) => request(`/api/templates/${id}`, { method: "DELETE" }),
  submitTemplate: (id) => request(`/api/templates/${id}/submit`, { method: "POST" }),
  syncTemplates: () => request("/api/templates/sync", { method: "POST" }),
  // Upload file media (header template). multipart → tidak lewat request() yang ber-JSON.
  // Balikan { path: "/uploads/<nama>" } → susun URL absolut dengan apiBase.
  uploadMedia: async (file) => {
    const fd = new FormData();
    fd.append("file", file);
    const headers = {};
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${BASE}/api/uploads`, { method: "POST", headers, body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  },

  // Pengaman pengiriman (anti-banned)
  getSendingPolicy: () => request("/api/sending-policy"),
  updateSendingPolicy: (data) => request("/api/sending-policy", { method: "PUT", body: data }),
  getWaQuality: () => request("/api/wa/quality"),
  getWaTemplates: () => request("/api/wa/templates"),
  checkQontak: () => request("/api/qontak/check"),
  getConsentSummary: () => request("/api/contacts-consent-summary"),
};
