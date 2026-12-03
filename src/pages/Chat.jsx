import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { confirmDialog } from "../lib/confirm";
import { apakahInstagram, namaAtauNomor } from "../lib/labelNomor";
import {
  PageHeader,
  Button,
  Badge,
  Modal,
  Notice,
  Loading,
  Empty,
  useLoader,
  useSelection,
  Checkbox,
  BulkBar,
  useIsMobile,
  useMediaQuery,
  theme,
  Icon,
} from "../lib/ui";
import { FILTERS, sessionInfo, shortTime } from "./chatbox/constants";
import { bacaDraf, tulisDraf } from "./chatbox/draf";
import { Conversation } from "./chatbox/Conversation";
import { DetailsPanel } from "./chatbox/DetailsPanel";

export default function Chat({ readOnly = false }) {
  const isMobile = useIsMobile();
  const detailsInline = useMediaQuery("(min-width: 1100px)");
  // `searchInput` = isi kotak; `search` = yang sudah tenang (debounce) dan dikirim ke
  // server. Pencarian kini menjangkau SEMUA percakapan (nama/nomor/isi pesan), bukan
  // cuma halaman yang termuat.
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [urut, setUrut] = useState("terbaru");
  const convos = useLoader(
    useCallback(async () => {
      const d = await api.conversationsPage({ page, search, filter, urut });
      // Daftarnya menyusut (dibalas, dihapus) sampai halaman ini tak ada lagi.
      if (!d.items.length && page > 1) setPage(1);
      return d;
    }, [page, search, filter, urut]),
  );
  const { setData } = convos;
  // Percakapan yang diklik, apa adanya saat diklik. Yang ditampilkan versi terbarunya (`active`).
  const [dipilih, setDipilih] = useState(null);
  const activeId = dipilih?.id ?? null;
  const [showDetails, setShowDetails] = useState(false);
  const [actionErr, setActionErr] = useState("");
  const sel = useSelection();
  const [bulkBusy, setBulkBusy] = useState(false);

  const all = convos.data?.items || [];
  const total = convos.data?.total ?? all.length;
  const pageSize = convos.data?.pageSize || 200;
  const counts = convos.data?.counts || {}; // dari SELURUH percakapan, bukan halaman ini
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const curPage = Math.min(page, pageCount);
  // Percakapan yang baru dibalas keluar dari "Perlu dibalas", tetapi panelnya harus tetap terbuka:
  // server mengirimkannya terpisah (`terbuka`).
  const terbuka = convos.data?.terbuka;
  const active = all.find((c) => c.id === activeId) || (terbuka?.id === activeId ? terbuka : dipilih);

  // Tenangkan ketikan 350 ms sebelum jadi query server; hasil baru mulai dari halaman 1.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const ambil = useCallback(
    () => api.conversationsPage({ page, search, filter, urut, buka: activeId }),
    [page, search, filter, urut, activeId],
  );
  // Sesudah membalas atau menandai selesai: segarkan tanpa memunculkan "Memuat…".
  const segarkan = useCallback(async () => setData(await ambil()), [ambil, setData]);

  // Auto-update senyap tiap 5 detik. Jawaban yang tiba setelah saringannya diganti dibuang —
  // kalau tidak, isi tab lama sempat tampil di tab baru.
  useEffect(() => {
    let hidup = true;
    const id = setInterval(() => {
      if (document.hidden) return; // jeda saat tab tak terlihat → hemat kuota/baterai
      ambil()
        .then((d) => hidup && setData(d))
        .catch(() => {});
    }, 5000);
    return () => {
      hidup = false;
      clearInterval(id);
    };
  }, [ambil, setData]);

  // Pilihan dilepas saat daftarnya berganti: yang tak lagi terlihat tidak boleh ikut terhapus.
  const gantiDaftar = (ubah) => {
    ubah();
    setPage(1);
    sel.clear();
  };

  const bulkDeleteConvos = async () => {
    if (!sel.size) return;
    if (
      !(await confirmDialog({
        title: "Hapus percakapan",
        message: `Hapus ${sel.size} percakapan terpilih? Riwayat pesannya akan dihapus (kontak tetap ada).`,
        confirmText: "Hapus",
        tone: "danger",
      }))
    )
      return;
    setBulkBusy(true);
    setActionErr("");
    try {
      const ids = sel.list();
      await api.bulkDeleteConversations(ids);
      if (ids.includes(activeId)) setDipilih(null);
      sel.clear();
      await convos.reload();
    } catch (e) {
      setActionErr(e.message);
    } finally {
      setBulkBusy(false);
    }
  };

  const resolve = async (id, resolved) => {
    setActionErr("");
    try {
      await api.resolveConversation(id, resolved);
      await segarkan();
    } catch (e) {
      setActionErr(e.message);
    }
  };

  // ── Sub-render: daftar percakapan ──
  const listPanel = (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        height: "100%",
        borderRight: isMobile ? "none" : `1px solid ${theme.border}`,
      }}
    >
      {/* Search + sort */}
      <div style={{ padding: 12, borderBottom: `1px solid ${theme.border}`, display: "grid", gap: 8 }}>
        <div style={{ position: "relative" }}>
          <span style={{ position: "absolute", left: 11, top: 9, color: theme.textMuted }}>
            <Icon name="search" size={15} />
          </span>
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Cari nama, nomor, isi pesan..."
            aria-label="Cari di semua percakapan"
            style={{
              width: "100%",
              padding: "8px 10px 8px 32px",
              border: `1px solid ${theme.border}`,
              borderRadius: 9,
              fontSize: 13,
              outline: "none",
              boxSizing: "border-box",
            }}
          />
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => gantiDaftar(() => setFilter(f.key))}
              title={f.ket}
              aria-pressed={filter === f.key}
              style={{
                padding: "5px 10px",
                borderRadius: 999,
                border: `1px solid ${filter === f.key ? theme.primary : theme.border}`,
                background: filter === f.key ? theme.primarySoft : theme.surface,
                color: filter === f.key ? theme.primary : theme.textMuted,
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {f.label}
              {counts[f.key] ? ` (${counts[f.key]})` : ""}
            </button>
          ))}
          <button
            onClick={() => gantiDaftar(() => setUrut(urut === "terbaru" ? "terlama" : "terbaru"))}
            title="Urutkan"
            style={{
              marginLeft: "auto",
              padding: "5px 10px",
              borderRadius: 999,
              border: `1px solid ${theme.border}`,
              background: theme.surface,
              color: theme.textMuted,
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {urut === "terbaru" ? "Terbaru" : "Terlama"}
          </button>
        </div>
      </div>

      {sel.size && !readOnly ? (
        <div style={{ padding: "8px 12px 0" }}>
          <BulkBar
            count={sel.size}
            total={all.length}
            allSelected={all.length > 0 && all.every((c) => sel.has(c.id))}
            noun="percakapan"
            busy={bulkBusy}
            onToggleAll={() => (all.every((c) => sel.has(c.id)) ? sel.clear() : sel.setAll(all.map((c) => c.id)))}
            onClear={sel.clear}
            onDelete={bulkDeleteConvos}
          />
        </div>
      ) : null}

      {/* List */}
      <div style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
        {convos.loading ? (
          <Loading />
        ) : all.length ? (
          all.map((c) => {
            const sess = sessionInfo(c);
            return (
              <div
                key={c.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "0 13px",
                  borderBottom: `1px solid ${theme.border}`,
                  background: sel.has(c.id) ? theme.primarySoft : activeId === c.id ? theme.primarySoft : "transparent",
                }}
              >
                {readOnly ? null : <Checkbox checked={sel.has(c.id)} onChange={() => sel.toggle(c.id)} />}
                <button
                  onClick={() => {
                    setDipilih(c);
                    setShowDetails(false);
                  }}
                  style={{
                    display: "flex",
                    gap: 10,
                    flex: 1,
                    minWidth: 0,
                    textAlign: "left",
                    padding: "11px 0",
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ position: "relative", flexShrink: 0 }}>
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: "50%",
                        background: theme.surfaceAlt,
                        color: theme.text,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontWeight: 700,
                        fontSize: 15,
                      }}
                    >
                      {namaAtauNomor(c).slice(0, 1).toUpperCase()}
                    </div>
                    {sess.active ? (
                      <span
                        style={{
                          position: "absolute",
                          right: -1,
                          bottom: -1,
                          width: 11,
                          height: 11,
                          borderRadius: "50%",
                          background: theme.green,
                          border: `2px solid ${theme.surface}`,
                        }}
                      />
                    ) : null}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                      <span
                        style={{
                          fontWeight: 600,
                          fontSize: 13.5,
                          color: theme.text,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {namaAtauNomor(c)}
                      </span>
                      <span style={{ color: theme.textMuted, fontSize: 11, flexShrink: 0 }}>{shortTime(c.lastAt)}</span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 6,
                        alignItems: "center",
                        marginTop: 3,
                      }}
                    >
                      <span
                        style={{
                          color: theme.textMuted,
                          fontSize: 12,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {c.lastDirection === "out" ? "↪ " : ""}
                        {c.lastMessage || "—"}
                      </span>
                      <span style={{ display: "flex", gap: 5, alignItems: "center", flexShrink: 0 }}>
                        {/* Penanda saluran: kontak IG yang sudah bernama tak terbedakan dari kontak WA. */}
                        {apakahInstagram(c.phone) ? <Badge tone="purple">IG</Badge> : null}
                        {c.resolved ? (
                          <Badge tone="green">selesai</Badge>
                        ) : c.unread > 0 ? (
                          <span
                            style={{
                              minWidth: 18,
                              height: 18,
                              padding: "0 5px",
                              borderRadius: 999,
                              background: theme.red,
                              color: "#fff",
                              fontSize: 11,
                              fontWeight: 700,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            {c.unread}
                          </span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                </button>
              </div>
            );
          })
        ) : (
          <Empty icon="chat" title="Tidak ada percakapan" note={filter !== "all" ? "Coba filter lain." : undefined} />
        )}
      </div>

      {/* Pager tampil hanya bila percakapan melebihi satu halaman (200) — kasus biasa
          tetap sebersih dulu, kasus ramai tidak lagi memotong diam-diam. */}
      {pageCount > 1 ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "8px 12px",
            borderTop: `1px solid ${theme.border}`,
          }}
        >
          <Button variant="secondary" size="sm" onClick={() => setPage(curPage - 1)} disabled={curPage <= 1}>
            Sebelumnya
          </Button>
          <span style={{ fontSize: 12, color: theme.textMuted, whiteSpace: "nowrap" }} title={`${total} percakapan`}>
            {curPage} / {pageCount}
          </span>
          <Button variant="secondary" size="sm" onClick={() => setPage(curPage + 1)} disabled={curPage >= pageCount}>
            Berikutnya
          </Button>
        </div>
      ) : null}
    </div>
  );

  const detailsPanel = active ? <DetailsPanel key={active.id} convo={active} readOnly={readOnly} /> : null;
  const modalDetail =
    showDetails && active ? (
      <Modal
        title="Detail Kontak"
        onClose={() => {
          tulisDraf("catatan", active.id, "");
          setShowDetails(false);
        }}
        width={420}
        dirty={() => Boolean(bacaDraf("catatan", active.id).trim())}
        dismissible
      >
        <DetailsPanel key={active.id} convo={active} bare readOnly={readOnly} />
      </Modal>
    ) : null;

  // ── Mobile: master-detail ──
  if (isMobile) {
    return (
      <div>
        <PageHeader
          title="Chat"
          subtitle="Percakapan WhatsApp dan Instagram."
          actions={[
            <Button key="r" variant="ghost" icon="refresh" onClick={convos.reload}>
              Refresh
            </Button>,
          ]}
        />
        <Notice>{convos.error || actionErr}</Notice>
        <div
          style={{
            ...cardWrap,
            height: "calc(100vh - 180px)",
            minHeight: 420,
            display: "flex",
            flexDirection: "column",
          }}
        >
          {active ? (
            <Conversation
              key={active.id}
              convo={active}
              onBack={() => setDipilih(null)}
              onReload={segarkan}
              onResolve={resolve}
              onShowDetails={() => setShowDetails(true)}
              isMobile
              readOnly={readOnly}
            />
          ) : (
            listPanel
          )}
        </div>
        {modalDetail}
      </div>
    );
  }

  // ── Desktop / tablet ──
  const cols = detailsInline ? "300px 1fr 320px" : "300px 1fr";
  return (
    <div>
      <PageHeader
        title="Chat"
        subtitle="Percakapan WhatsApp dan Instagram."
        actions={[
          <Button key="r" variant="ghost" icon="refresh" onClick={convos.reload}>
            Refresh
          </Button>,
        ]}
      />
      <Notice>{convos.error || actionErr}</Notice>
      <div
        style={{
          ...cardWrap,
          display: "grid",
          gridTemplateColumns: cols,
          height: "calc(100vh - 170px)",
          minHeight: 480,
        }}
      >
        {listPanel}
        <div
          style={{
            minWidth: 0,
            minHeight: 0,
            height: "100%",
            overflow: "hidden",
            borderRight: detailsInline ? `1px solid ${theme.border}` : "none",
          }}
        >
          {active ? (
            <Conversation
              key={active.id}
              convo={active}
              onReload={segarkan}
              onResolve={resolve}
              onShowDetails={detailsInline ? null : () => setShowDetails(true)}
              readOnly={readOnly}
            />
          ) : (
            <div
              style={{
                display: "flex",
                height: "100%",
                alignItems: "center",
                justifyContent: "center",
                color: theme.textMuted,
                fontSize: 13.5,
              }}
            >
              Pilih percakapan untuk mulai membalas
            </div>
          )}
        </div>
        {detailsInline ? (
          <div style={{ minHeight: 0, height: "100%", overflowY: "auto" }}>
            {detailsPanel || (
              <div
                style={{
                  display: "flex",
                  height: "100%",
                  alignItems: "center",
                  justifyContent: "center",
                  color: theme.textMuted,
                  fontSize: 12.5,
                  padding: 16,
                  textAlign: "center",
                }}
              >
                Detail kontak muncul di sini
              </div>
            )}
          </div>
        ) : null}
      </div>
      {detailsInline ? null : modalDetail}
    </div>
  );
}

const cardWrap = {
  background: theme.surface,
  border: `1px solid ${theme.border}`,
  borderRadius: 14,
  overflow: "hidden",
};
