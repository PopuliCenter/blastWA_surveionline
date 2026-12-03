import { useCallback, useState } from "react";
import { api } from "../../lib/api";
import { Card, Button, Badge, Textarea, Modal, Notice, Toggle, useLoader, useDirty, theme } from "../../lib/ui";
import { TEMPLAT_SAPAAN_BAWAAN } from "./templatSapaan";

// Balasan sapaan (lihat backend lib/sapaan.ts & services/balasanSapaan.ts): pesan yang HANYA
// menyapa dijawab salam yang sepadan, lalu arahan sesuai ada-tidaknya survei.

const CONTOH = {
  salam: "Wa'alaikumsalam warahmatullahi wabarakatuh, selamat siang",
  judul: "Survei Contoh",
  kata: "isi survei",
};
// Isian yang tidak tersedia di suatu templat dikirim KOSONG — pratinjaunya harus sama.
const isi = (t, isian) =>
  t.replace(/\{(salam|judul|kata|kata_pemicu)\}/g, (_, k) => {
    const nama = k === "kata_pemicu" ? "kata" : k;
    return isian.includes(`{${nama}}`) ? CONTOH[nama] : "";
  });
const takTersedia = (t, isian) =>
  [...new Set(t.match(/\{(?:salam|judul|kata|kata_pemicu)\}/g) || [])].filter(
    (k) => !isian.includes(k === "{kata_pemicu}" ? "{kata}" : k),
  );

const TEMPLAT = [
  ["sebelumSurvei", "Sapaannya juga kata pemicu — dikirim tepat sebelum formulir", ["{salam}", "{judul}"]],
  ["adaSurvei", "Ada survei yang bisa diikuti", ["{salam}", "{judul}", "{kata}"]],
  ["formulirMenunggu", "Formulirnya sudah dikirim dan belum diisi", ["{salam}", "{judul}"]],
  ["sudahMengisi", "Sudah mengisi survei yang berjalan", ["{salam}", "{judul}"]],
  ["tanpaSurvei", "Tidak ada survei yang bisa diikuti", ["{salam}"]],
];

// Aturan Auto Reply yang menjawab sapaan lebih dulu menang atas kartu ini — sebutkan, supaya tidak
// terlihat seperti kartunya tidak bekerja. Diuji dengan cara cocok yang sama seperti backend.
const CONTOH_SAPAAN = (
  "assalamualaikum|assalamu'alaikum|salam|shalom|halo|hallo|hai|hi|hei|hey|hello|permisi|punten|p|pagi|siang|sore|malam|" +
  "selamat pagi|selamat siang|selamat sore|selamat malam"
).split("|");
const menjawab = (r, pesan) => {
  const k = r.keyword.trim().toLowerCase();
  if (!k) return false;
  return r.matchType === "exact" ? pesan === k : r.matchType === "starts" ? pesan.startsWith(k) : pesan.includes(k);
};

export function KartuSapaan({ rules }) {
  const { data: d, error, setData } = useLoader(useCallback(() => api.balasanSapaan(), []));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [atur, setAtur] = useState(false);

  const simpan = async (baru) => {
    setBusy(true);
    setErr("");
    try {
      setData(await api.simpanBalasanSapaan(baru));
      return true;
    } catch (e) {
      setErr(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const mendahului = rules.filter(
    (r) => r.enabled && [...CONTOH_SAPAAN, ...(d?.tambahan || [])].some((s) => menjawab(r, s)),
  );

  return (
    <Card style={{ marginBottom: 16 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 14,
          alignItems: "flex-start",
          flexWrap: "wrap",
        }}
      >
        <div style={{ flex: "1 1 320px", minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <strong style={{ color: theme.text }}>Balasan sapaan</strong>
            {d ? <Badge tone={d.aktif ? "green" : "default"}>{d.aktif ? "aktif" : "nonaktif"}</Badge> : null}
          </div>
          <div style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 6, lineHeight: 1.55 }}>
            Pesan yang hanya menyapa (salam, selamat pagi/siang/sore/malam, hai, halo, permisi, &quot;P&quot;) disapa
            balik, lalu diarahkan: ajakan bila ada survei yang bisa diikuti, atau kabar bila belum ada. Paling banyak
            sekali per 12 jam per orang. Bila sapaannya juga kata pemicu survei, formulir menyusul langsung.
          </div>
          {d?.aktif && mendahului.length ? (
            <div style={{ fontSize: 12.5, marginTop: 8, color: theme.text, lineHeight: 1.55 }}>
              Aturan di bawah lebih dulu menjawab: {mendahului.map((r) => `“${r.keyword}”`).join(", ")}. Nonaktifkan
              bila ingin memakai balasan sapaan ini.
            </div>
          ) : null}
        </div>
        {d ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Button variant="secondary" size="sm" icon="edit" onClick={() => setAtur(true)}>
              Atur teks
            </Button>
            <Toggle
              checked={d.aktif}
              onChange={(v) => !busy && simpan({ aktif: v })}
              label={d.aktif ? "Menyala" : "Mati"}
            />
          </div>
        ) : null}
      </div>
      {error || (err && !atur) ? (
        <div style={{ marginTop: 12 }}>
          <Notice>{error || err}</Notice>
        </div>
      ) : null}
      {atur ? (
        <ModalSapaan
          awal={d}
          busy={busy}
          err={err}
          onClose={() => {
            setErr("");
            setAtur(false);
          }}
          onSave={async (f) => {
            if (await simpan(f)) setAtur(false);
          }}
        />
      ) : null}
    </Card>
  );
}

function ModalSapaan({ awal: pengaturan, busy, err, onClose, onSave }) {
  // Dibekukan saat jendela dibuka: hanya kolom yang DIUBAH di sini yang dikirim, supaya layar yang sudah
  // lama terbuka tidak mengembalikan teks yang baru disunting operator lain.
  const [awal] = useState(pengaturan);
  const [f, setF] = useState({ ...awal, tambahan: awal.tambahan.join("\n") });
  const saran = useLoader(useCallback(() => api.saranSapaan(), []));
  const dirty = useDirty(f);
  const daftar = f.tambahan
    .split("\n")
    .map((k) => k.trim())
    .filter(Boolean);
  const belum = (saran.data || []).filter((s) => !daftar.some((k) => k.toLowerCase() === s.teks));

  return (
    <Modal title="Balasan sapaan" onClose={onClose} width={640} dirty={dirty}>
      {TEMPLAT.map(([kunci, label, isian]) => (
        <Textarea
          key={kunci}
          label={label}
          value={f[kunci]}
          onChange={(e) => setF({ ...f, [kunci]: e.target.value })}
          placeholder={TEMPLAT_SAPAAN_BAWAAN[kunci]}
          maxLength={1000}
          hint={
            <span style={{ lineHeight: 1.5 }}>
              Kosongkan untuk teks bawaan. Isian: {isian.join(", ")}.
              {kunci === "adaSurvei" ? " Balasan YA juga diterima, jadi sebutkan salah satunya." : ""}
              <span style={{ display: "block", marginTop: 4, whiteSpace: "pre-wrap", color: theme.text }}>
                {isi(f[kunci].trim() || TEMPLAT_SAPAAN_BAWAAN[kunci], isian)}
              </span>
              {takTersedia(f[kunci], isian).length ? (
                <span style={{ display: "block", marginTop: 4, color: theme.red }}>
                  {takTersedia(f[kunci], isian).join(", ")} tidak tersedia di teks ini dan akan kosong.
                </span>
              ) : null}
            </span>
          }
        />
      ))}
      <Textarea
        label="Sapaan tambahan (satu per baris)"
        value={f.tambahan}
        onChange={(e) => setF({ ...f, tambahan: e.target.value })}
        placeholder={"cth: tabik pun\nspada"}
        hint="Untuk sapaan khas responden yang belum dikenali. Dijawab “Halo”."
      />
      {belum.length ? (
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12.5, color: theme.textMuted, marginBottom: 8, lineHeight: 1.5 }}>
            Pesan pembuka yang sering masuk 60 hari terakhir dan belum dikenali. Ketuk yang memang sapaan:
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {belum.map((s) => (
              <Button
                key={s.teks}
                variant="secondary"
                size="sm"
                icon="plus"
                onClick={() => setF({ ...f, tambahan: [...daftar, s.teks].join("\n") })}
              >
                {s.teks} ({s.orang} orang)
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {err ? <Notice>{err}</Notice> : null}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button variant="ghost" onClick={onClose}>
          Batal
        </Button>
        <Button
          onClick={() =>
            onSave({
              ...Object.fromEntries(TEMPLAT.filter(([k]) => f[k] !== awal[k]).map(([k]) => [k, f[k]])),
              ...(daftar.join("\n") !== awal.tambahan.join("\n") ? { tambahan: daftar } : {}),
            })
          }
          disabled={busy}
        >
          {busy ? "Menyimpan..." : "Simpan"}
        </Button>
      </div>
    </Modal>
  );
}
