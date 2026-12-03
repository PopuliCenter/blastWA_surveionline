import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { Button, Notice, Loading, Empty, theme, Icon, useLoader } from "../../lib/ui";
import { BATAS_PESAN, sessionInfo, shortTime } from "./constants";
import { bacaDraf, tulisDraf } from "./draf";
import { MediaPesan } from "./MediaPesan";
import { apakahInstagram, labelNomor, namaAtauNomor } from "../../lib/labelNomor";

// Teks pengganti yang disimpan untuk pesan media tanpa keterangan ("[image]", "[sticker]").
// Untuk gambar/stiker yang bisa dibuka, label ini diganti tombol "Lihat"; keterangan gambar
// yang ditulis responden tetap ditampilkan.
const PENGGANTI_MEDIA = /^\[(image|sticker)\]$/;

// ── Percakapan (tengah) ─────────────────────────────────────────────────────
// readOnly = peran "viewer": boleh membaca percakapan, tidak boleh membalas atau
// mengubah status. Backend menolaknya (403); ini menghilangkan tombolnya.
//
// Pemanggil WAJIB memberi key={convo.id}: kotak balasan, galat kirim, dan daftar pesan milik satu
// orang tidak boleh terbawa ke orang berikutnya.
export function Conversation({ convo, onBack, onReload, onResolve, onShowDetails, isMobile, readOnly = false }) {
  const [batas, setBatas] = useState(BATAS_PESAN[0]);
  const { data, loading, error, setData } = useLoader(
    useCallback(() => api.contactMessages(convo.id, batas), [convo.id, batas]),
  );
  const [text, setTeks] = useState(() => bacaDraf("pesan", convo.id));
  const setText = (v) => {
    setTeks(v);
    tulisDraf("pesan", convo.id, v);
  };
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState("");
  const scrollRef = useRef(null);
  const msgs = data || [];
  const sess = sessionInfo(convo);

  // Gulung HANYA kotak pesan ke bawah (bukan seluruh halaman) saat ada pesan baru /
  // saat membuka percakapan. Memakai scrollTop container, bukan scrollIntoView (yang menggulung
  // seluruh dokumen sehingga header ikut terdorong).
  const idTerakhir = msgs.at(-1)?.id;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [idTerakhir]);

  // Memuat pesan lebih lama menambah isi di ATAS: posisi baca dipertahankan, dihitung dari bawah.
  const dariBawah = useRef(null);
  const batasBerikut = BATAS_PESAN[BATAS_PESAN.indexOf(batas) + 1];
  const muatLama = () => {
    const el = scrollRef.current;
    dariBawah.current = el ? el.scrollHeight - el.scrollTop : null;
    setBatas(batasBerikut);
  };
  const idPertama = msgs[0]?.id;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && dariBawah.current !== null) el.scrollTop = el.scrollHeight - dariBawah.current;
    dariBawah.current = null;
  }, [idPertama]);

  // Auto-update senyap: segarkan pesan thread ini tiap 4 detik (balasan masuk muncul otomatis).
  useEffect(() => {
    let hidup = true;
    const id = setInterval(() => {
      if (document.hidden) return; // jeda saat tab tak terlihat
      api
        .contactMessages(convo.id, batas)
        .then((d) => hidup && setData(d))
        .catch(() => {});
    }, 4000);
    return () => {
      hidup = false;
      clearInterval(id);
    };
  }, [convo.id, batas, setData]);

  // Typing indicator (khusus jalur Baileys — Meta tak mengirim status mengetik).
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (convo.vendor !== "baileys") {
      setTyping(false);
      return;
    }
    let alive = true;
    const tick = () => {
      if (document.hidden) return; // jeda saat tab tak terlihat
      api
        .baileysTyping(convo.phone)
        .then((r) => {
          if (alive) setTyping(!!r.typing);
        })
        .catch(() => {});
    };
    tick();
    const id = setInterval(tick, 2500);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [convo.vendor, convo.phone]);

  const send = async () => {
    const isi = text.trim();
    if (!isi) return;
    setSending(true);
    setSendErr("");
    // Drafnya dilepas sebelum dikirim: operator yang berpindah lalu kembali selagi pesannya berjalan
    // tidak boleh menemukan teks yang sama dan mengirimnya dua kali.
    tulisDraf("pesan", convo.id, "");
    try {
      await api.sendMessage(convo.id, isi);
      setTeks("");
      // Disegarkan senyap seperti polling, bukan reload(): reload menampilkan "Memuat…" di
      // tempat daftar pesan, dan gambar/stiker yang sudah dibuka ikut hilang menjadi tombol
      // lagi — tepat saat operator membalas tentang gambar itu.
      setData(await api.contactMessages(convo.id, batas));
      await onReload?.();
    } catch (e) {
      setSendErr(e.message);
      if (!bacaDraf("pesan", convo.id)) tulisDraf("pesan", convo.id, isi);
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      {/* Header */}
      <div
        style={{
          padding: "11px 14px",
          borderBottom: `1px solid ${theme.border}`,
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}
      >
        {isMobile ? (
          <button
            onClick={onBack}
            aria-label="Kembali"
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: theme.primary,
              display: "flex",
              padding: 0,
            }}
          >
            <Icon name="back" size={20} />
          </button>
        ) : null}
        <div
          style={{
            width: 38,
            height: 38,
            borderRadius: "50%",
            background: theme.surfaceAlt,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            color: theme.text,
            flexShrink: 0,
          }}
        >
          {namaAtauNomor(convo).slice(0, 1).toUpperCase()}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontWeight: 700,
              fontSize: 14,
              color: theme.text,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {namaAtauNomor(convo)}
          </div>
          <div
            style={{
              fontSize: 11.5,
              color: typing ? theme.green : sess.tone === "green" ? theme.green : theme.textMuted,
            }}
          >
            {labelNomor(convo.phone, convo.igUsername)} • {typing ? "sedang menulis…" : sess.label}
          </div>
        </div>
        <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
          {readOnly ? null : (
            <Button
              variant={convo.resolved ? "secondary" : "success"}
              size="sm"
              icon={convo.resolved ? "refresh" : "check"}
              onClick={() => onResolve(convo.id, !convo.resolved)}
              title={convo.resolved ? "Buka kembali percakapan" : "Tandai selesai"}
            >
              {convo.resolved ? "Buka" : "Selesai"}
            </Button>
          )}
          {onShowDetails ? (
            <Button variant="secondary" size="sm" icon="contacts" title="Detail kontak" onClick={onShowDetails} />
          ) : null}
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        style={{ flex: 1, overflowY: "auto", minHeight: 0, padding: 16, background: theme.surfaceAlt }}
      >
        {batasBerikut && msgs.length >= batas ? (
          <div style={{ textAlign: "center", marginBottom: 12 }}>
            <Button variant="secondary" size="sm" icon="up" onClick={muatLama} disabled={loading}>
              {loading ? "Memuat..." : "Muat pesan lebih lama"}
            </Button>
          </div>
        ) : null}
        {loading && !data ? (
          <Loading />
        ) : error ? (
          <Notice>{error}</Notice>
        ) : msgs.length ? (
          msgs.map((m) => (
            <div
              key={m.id}
              style={{
                display: "flex",
                justifyContent: m.direction === "out" ? "flex-end" : "flex-start",
                marginBottom: 8,
              }}
            >
              <div
                style={{
                  maxWidth: "78%",
                  padding: "8px 12px",
                  borderRadius: m.direction === "out" ? "12px 4px 12px 12px" : "4px 12px 12px 12px",
                  fontSize: 13.5,
                  // Pesan yang TIDAK sampai harus terlihat berbeda sejak pandangan pertama.
                  // Sebelumnya gelembungnya identik dengan yang berhasil, sehingga saat
                  // pengiriman diblokir Meta layar ini tetap tampak normal selama berjam-jam.
                  background:
                    m.deliveryStatus === "failed"
                      ? theme.redSoft
                      : m.direction === "out"
                        ? m.isBot
                          ? theme.bubbleBot
                          : theme.bubbleOut
                        : theme.surface,
                  color: theme.text,
                  border:
                    m.deliveryStatus === "failed"
                      ? `1px solid ${theme.red}`
                      : m.direction === "out"
                        ? "none"
                        : `1px solid ${theme.border}`,
                  boxShadow: "0 1px 1px rgba(0,0,0,.06)",
                }}
              >
                {m.direction === "out" ? (
                  <div
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      color: m.isBot ? theme.primary : theme.green,
                      marginBottom: 2,
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <Icon name={m.isBot ? "ai" : "contacts"} size={12} />
                    {m.isBot ? "Bot" : "Anda"}
                  </div>
                ) : null}
                {m.media && PENGGANTI_MEDIA.test(m.text ?? "") ? (
                  <div style={{ color: theme.textMuted, fontStyle: "italic" }}>
                    {m.media === "sticker" ? "Stiker" : "Gambar"}
                  </div>
                ) : (
                  <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{m.text}</div>
                )}
                {m.media ? <MediaPesan pesanId={m.id} jenis={m.media} /> : null}
                {m.deliveryStatus === "failed" ? (
                  <div
                    title={m.failedReason || undefined}
                    style={{
                      marginTop: 6,
                      paddingTop: 6,
                      borderTop: `1px solid ${theme.red}`,
                      fontSize: 11.5,
                      color: theme.red,
                      fontWeight: 600,
                      display: "-webkit-box",
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                      wordBreak: "break-word",
                    }}
                  >
                    Tidak sampai ke penerima{m.failedReason ? ` — ${m.failedReason}` : ""}
                  </div>
                ) : null}
                <div style={{ fontSize: 10.5, color: theme.textMuted, marginTop: 3, textAlign: "right" }}>
                  {shortTime(m.createdAt)}
                </div>
              </div>
            </div>
          ))
        ) : (
          <Empty icon="chat" title="Belum ada pesan" />
        )}
      </div>

      {/* Composer */}
      {sendErr ? (
        <div style={{ padding: "8px 14px 0" }}>
          <Notice>{sendErr}</Notice>
        </div>
      ) : null}
      {readOnly ? (
        <div
          style={{
            padding: 12,
            borderTop: `1px solid ${theme.border}`,
            fontSize: 12.5,
            color: theme.textMuted,
            textAlign: "center",
          }}
        >
          Akun Anda hanya dapat membaca percakapan.
        </div>
      ) : sess.active ? (
        <div style={{ display: "flex", gap: 8, padding: 12, borderTop: `1px solid ${theme.border}` }}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !sending && send()}
            placeholder="Ketik balasan..."
            aria-label="Ketik balasan"
            style={{
              flex: 1,
              minWidth: 0,
              padding: "10px 12px",
              border: `1px solid ${theme.border}`,
              borderRadius: 9,
              fontSize: 13.5,
              outline: "none",
            }}
          />
          <Button icon="send" onClick={send} disabled={sending || !text.trim()}>
            {sending ? "..." : "Kirim"}
          </Button>
        </div>
      ) : (
        <div
          style={{
            padding: "12px 14px",
            borderTop: `1px solid ${theme.border}`,
            background: theme.yellowSoft,
            color: theme.yellow,
            fontSize: 12.5,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Icon name="autoreply" size={16} />
          <span>
            {/* Instagram tidak punya templat maupun broadcast: satu-satunya jalan adalah menunggu
                responden mengirim DM lagi. */}
            {apakahInstagram(convo.phone)
              ? "Sesi 24 jam berakhir. Instagram tidak mendukung templat/broadcast — tunggu responden mengirim DM lagi untuk membuka sesi."
              : convo.sessionExpiresAt
                ? "Sesi 24 jam berakhir. Balasan teks bebas tidak bisa dikirim — gunakan template (lewat Broadcast) untuk follow up."
                : "Kontak belum pernah membalas. Mulai dengan template lewat Broadcast agar sesi terbuka."}
          </span>
        </div>
      )}
    </div>
  );
}
