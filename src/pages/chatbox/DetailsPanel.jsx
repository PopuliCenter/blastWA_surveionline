import { useCallback, useState } from "react";
import { api } from "../../lib/api";
import { Badge, Button, Loading, Notice, theme, fmtDate, useLoader } from "../../lib/ui";
import { sessionInfo, STATUS_SURVEI } from "./constants";
import { bacaDraf, tulisDraf } from "./draf";
import { ALAMAT_IG, apakahInstagram, labelNomor, labelUsername, namaAtauNomor } from "../../lib/labelNomor";

// ── Panel detail (kanan) ────────────────────────────────────────────────────
function DetailRow({ label, value }) {
  return (
    <div style={{ marginBottom: 11 }}>
      <div style={{ fontSize: 11, color: theme.textMuted, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, color: theme.text }}>{value}</div>
    </div>
  );
}

function Judul({ children }) {
  return (
    <div
      style={{
        fontSize: 12,
        fontWeight: 700,
        color: theme.text,
        marginBottom: 10,
        textTransform: "uppercase",
        letterSpacing: 0.4,
      }}
    >
      {children}
    </div>
  );
}

// Keadaan survei orang ini, supaya operator tidak perlu mencarinya di halaman Respons.
function SurveiKontak({ id, lastAt }) {
  const { data, error } = useLoader(
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lastAt: muat ulang saat ada pesan baru, misalnya formulir yang baru dikirim
    useCallback(() => api.contactSurveys(id), [id, lastAt]),
  );
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  if (!data.length) return <div style={{ fontSize: 12.5, color: theme.textMuted }}>Belum pernah memulai survei.</div>;
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      {data.map((r) => (
        <div key={r.id}>
          <div style={{ fontSize: 13, color: theme.text, wordBreak: "break-word" }}>{r.judul}</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
            <Badge tone={STATUS_SURVEI[r.status]?.tone}>{STATUS_SURVEI[r.status]?.label ?? r.status}</Badge>
            <span style={{ fontSize: 11.5, color: theme.textMuted }}>{fmtDate(r.selesai || r.mulai)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// Pemanggil WAJIB memberi key={convo.id}, seperti Conversation. Catatan setengah jadi disimpan per
// percakapan (draf.js).
// readOnly = peran "viewer": detail boleh dibaca, catatan tidak boleh diubah.
export function DetailsPanel({ convo, bare, readOnly = false }) {
  const notes = useLoader(useCallback(() => api.listNotes(convo.id), [convo.id]));
  const [noteText, setNoteText] = useState(() => bacaDraf("catatan", convo.id));
  const [adding, setAdding] = useState(false);
  const sess = sessionInfo(convo);
  const setDraft = (v) => {
    setNoteText(v);
    tulisDraf("catatan", convo.id, v);
  };

  const addNote = async () => {
    if (!noteText.trim()) return;
    setAdding(true);
    try {
      await api.addNote(convo.id, noteText.trim());
      setDraft("");
      await notes.reload();
    } finally {
      setAdding(false);
    }
  };

  const body = (
    <div style={{ padding: bare ? 0 : 16 }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginBottom: 16 }}>
        <div
          style={{
            width: 60,
            height: 60,
            borderRadius: "50%",
            background: theme.primarySoft,
            color: theme.primary,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            fontSize: 24,
            marginBottom: 8,
          }}
        >
          {namaAtauNomor(convo).slice(0, 1).toUpperCase()}
        </div>
        <div style={{ fontWeight: 700, fontSize: 15, color: theme.text }}>{convo.name || "(tanpa nama)"}</div>
        <div style={{ fontSize: 12.5, color: theme.textMuted }}>{labelNomor(convo.phone, convo.igUsername)}</div>
        <div style={{ marginTop: 8 }}>
          <Badge tone={sess.tone}>{sess.label}</Badge>
        </div>
      </div>

      <div style={{ borderTop: `1px solid ${theme.border}`, paddingTop: 14, marginBottom: 14 }}>
        <Judul>Detail Percakapan</Judul>
        <DetailRow label="Vendor" value={convo.vendor ? convo.vendor.toUpperCase() : "—"} />
        {/* ID lengkap hanya di sini: di daftar cukup potongannya, tapi untuk mencocokkan dengan
            baris di Sheets/ekspor (kolom Nomor = ig:<ID>) operator perlu angka utuhnya. */}
        {/* Username bisa diganti pemiliknya kapan saja (diperbarui saat survei baru dimulai),
            jadi ID tetap ditampilkan di sampingnya sebagai pengenal yang stabil. */}
        {apakahInstagram(convo.phone) && labelUsername(convo.igUsername) ? (
          <DetailRow label="Username Instagram" value={labelUsername(convo.igUsername)} />
        ) : null}
        {apakahInstagram(convo.phone) ? (
          <DetailRow label="ID Instagram" value={convo.phone.slice(ALAMAT_IG.length) || "—"} />
        ) : null}
        <DetailRow label="Dibuat" value={fmtDate(convo.firstAt)} />
        <DetailRow label="Aktivitas terakhir" value={fmtDate(convo.lastAt)} />
        <DetailRow
          label="Status sesi"
          value={
            sess.active
              ? sess.detail
              : convo.sessionExpiresAt
                ? `Kedaluwarsa ${fmtDate(convo.sessionExpiresAt)}`
                : "Belum dibuka"
          }
        />
        <DetailRow label="Status" value={convo.resolved ? "Selesai" : "Terbuka"} />
      </div>

      <div style={{ borderTop: `1px solid ${theme.border}`, paddingTop: 14, marginBottom: 18 }}>
        <Judul>Survei</Judul>
        <SurveiKontak id={convo.id} lastAt={convo.lastAt} />
      </div>

      <div style={{ borderTop: `1px solid ${theme.border}`, paddingTop: 14 }}>
        <Judul>Catatan</Judul>
        {readOnly ? null : (
          <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
            <input
              value={noteText}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !adding && addNote()}
              placeholder="Tambah catatan..."
              style={{
                flex: 1,
                padding: "8px 10px",
                border: `1px solid ${theme.border}`,
                borderRadius: 9,
                fontSize: 12.5,
                outline: "none",
                boxSizing: "border-box",
              }}
            />
            <Button size="sm" icon="plus" onClick={addNote} disabled={adding || !noteText.trim()} />
          </div>
        )}
        {notes.loading ? (
          <Loading />
        ) : (notes.data || []).length ? (
          <div style={{ display: "grid", gap: 8 }}>
            {(notes.data || []).map((n, i) => (
              <div key={i} style={{ background: theme.surfaceAlt, borderRadius: 9, padding: "8px 11px" }}>
                <div style={{ fontSize: 12.5, color: theme.text, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {n.text}
                </div>
                <div style={{ fontSize: 10.5, color: theme.textMuted, marginTop: 3 }}>{fmtDate(n.at)}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: theme.textMuted }}>Belum ada catatan.</div>
        )}
      </div>
    </div>
  );

  return body;
}
