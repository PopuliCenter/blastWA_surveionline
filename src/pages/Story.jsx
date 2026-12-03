import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { confirmDialog } from "../lib/confirm";
import { statusSurvei } from "../lib/labelStatus";
import { apakahStoryIg, namaBerkas, nomorWa, petunjukBawaan, tautanWa, teksSebar } from "../lib/bahanStory";
import {
  PageHeader,
  Card,
  Button,
  Input,
  Select,
  Textarea,
  Notice,
  Loading,
  Empty,
  Tabs,
  useLoader,
  useIsMobile,
  theme,
} from "../lib/ui";
import { GAYA, LEBAR, TINGGI, gambarStory } from "./story/gambarStory";

const KUNCI_NOMOR = "populi.nomorStory";
const nomorTersimpan = () => {
  try {
    return localStorage.getItem(KUNCI_NOMOR) || "";
  } catch {
    return "";
  }
};

// Nomor yang dituju tautan: yang terakhir dipakai di browser ini, atau nomor Meta Cloud API.
function useNomorSurvei() {
  const [nomor, setNomor] = useState(nomorTersimpan);
  const disentuh = useRef(Boolean(nomor));
  useEffect(() => {
    if (disentuh.current) return;
    api
      .getWaQuality()
      .then((q) => {
        if (!disentuh.current && q?.display_phone_number) setNomor(q.display_phone_number);
      })
      .catch(() => {}); // vendor lain atau belum tersambung: nomornya diketik sendiri
  }, []);
  const ubah = (v) => {
    disentuh.current = true;
    setNomor(v);
    try {
      if (nomorWa(v)) localStorage.setItem(KUNCI_NOMOR, v);
    } catch {
      /* penyimpanan browser dimatikan: nomornya cukup untuk sesi ini */
    }
  };
  return [nomor, ubah];
}

const salin = async (teks, setPesan, kalimat) => {
  try {
    await navigator.clipboard.writeText(teks);
    setPesan({ kind: "success", text: kalimat });
  } catch {
    setPesan({ kind: "error", text: "Browser menolak menyalin. Seleksi teksnya lalu salin manual." });
  }
};

/** Gambar dan teks untuk satu tautan. Dipasang ulang (key) setiap kali tautannya berganti. */
function BahanTautan({ survei, tautan, nomor }) {
  const isMobile = useIsMobile();
  const [judul, setJudul] = useState(survei.title);
  const [keterangan, setKeterangan] = useState("Suara Anda penting. Isi surveinya langsung lewat WhatsApp.");
  const [petunjuk, setPetunjuk] = useState(() => petunjukBawaan(tautan.label));
  const [gaya, setGaya] = useState("gelap");
  const [qr, setQr] = useState(null); // { url, gambar }
  const [tergambar, setTergambar] = useState(null); // isian yang gambarnya sudah jadi
  const [pesan, setPesan] = useState(null);
  const kanvas = useRef(null);
  const url = tautanWa(nomor, tautan.kata);
  const teks = teksSebar({ judul, keterangan, tautan: url });

  useEffect(() => {
    let berlaku = true;
    api
      .qrStory(url)
      .then((r) => berlaku && setQr({ url, gambar: r.gambar }))
      .catch((e) => berlaku && setPesan({ kind: "error", text: `QR gagal dibuat: ${e.message}` }));
    return () => {
      berlaku = false;
    };
  }, [url]);

  // QR milik tautan sebelumnya tidak boleh sempat tergambar, apalagi terunduh.
  const gambarQr = qr?.url === url ? qr.gambar : null;
  const isi = useMemo(
    () => ({ judul, keterangan, petunjuk, gaya, nomor, qr: gambarQr }),
    [judul, keterangan, petunjuk, gaya, nomor, gambarQr],
  );
  const siap = tergambar === isi;
  useEffect(() => {
    if (!isi.qr) return undefined;
    let berlaku = true;
    gambarStory(kanvas.current, isi, () => berlaku)
      .then((jadi) => jadi && berlaku && setTergambar(isi))
      .catch((e) => berlaku && setPesan({ kind: "error", text: e.message }));
    return () => {
      berlaku = false;
    };
  }, [isi]);

  const berkas = () =>
    new Promise((ya, tidak) =>
      kanvas.current.toBlob(
        (b) =>
          b
            ? ya(new File([b], namaBerkas(tautan.label), { type: "image/png" }))
            : tidak(new Error("Gambar gagal dibuat.")),
        "image/png",
      ),
    );
  const unduh = async () => {
    try {
      const f = await berkas();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      setPesan({ kind: "error", text: e.message });
    }
  };
  // Menu berbagi ponsel: gambar dan teksnya langsung dibawa ke WhatsApp → Status saya.
  const bisaBagikan = useMemo(() => {
    try {
      return Boolean(navigator.canShare?.({ files: [new File(["x"], "x.png", { type: "image/png" })] }));
    } catch {
      return false;
    }
  }, []);
  const bagikan = async () => {
    try {
      await navigator.share({ files: [await berkas()], text: teks });
    } catch (e) {
      if (e?.name !== "AbortError") setPesan({ kind: "error", text: "Tidak bisa dibagikan. Pakai Unduh gambar." });
    }
  };

  const ig = apakahStoryIg(tautan.label);
  return (
    <Card title={`Bahan: ${tautan.label}`}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: isMobile ? "minmax(0,1fr)" : "minmax(0,1fr) 300px",
          gap: 22,
          alignItems: "start",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <Input label="Judul di gambar" value={judul} maxLength={160} onChange={(e) => setJudul(e.target.value)} />
          <Textarea
            label="Keterangan"
            hint="Opsional. Tampil di gambar dan di teks siap salin."
            rows={2}
            value={keterangan}
            maxLength={200}
            onChange={(e) => setKeterangan(e.target.value)}
          />
          <Input
            label="Petunjuk di bawah QR"
            value={petunjuk}
            maxLength={100}
            onChange={(e) => setPetunjuk(e.target.value)}
          />
          <div style={{ fontSize: 12.5, color: theme.text, fontWeight: 600, marginBottom: 6 }}>Warna gambar</div>
          <Tabs
            tabs={Object.entries(GAYA).map(([id, g]) => ({ id, label: g.nama }))}
            active={gaya}
            onChange={setGaya}
            style={{ marginBottom: 14 }}
          />
          <Textarea
            label={ig ? "Tautan untuk stiker" : "Teks siap salin"}
            readOnly
            rows={ig ? 2 : 7}
            value={ig ? url : teks}
            onFocus={(e) => e.target.select()}
          />
          {pesan ? <Notice kind={pesan.kind}>{pesan.text}</Notice> : null}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {bisaBagikan ? (
              <Button icon="send" disabled={!siap} onClick={bagikan}>
                Bagikan
              </Button>
            ) : null}
            <Button variant={bisaBagikan ? "secondary" : "primary"} icon="download" disabled={!siap} onClick={unduh}>
              Unduh gambar
            </Button>
            {ig ? null : (
              <Button variant="secondary" icon="copy" onClick={() => salin(teks, setPesan, "Teks disalin.")}>
                Salin teks
              </Button>
            )}
            <Button variant="secondary" icon="link" onClick={() => salin(url, setPesan, "Tautan disalin.")}>
              Salin tautan
            </Button>
          </div>
          <div style={{ fontSize: 12.5, color: theme.textMuted, marginTop: 14, lineHeight: 1.6 }}>
            {ig
              ? "Cara pasang: unduh gambar → buat Story di Instagram → tambahkan stiker Tautan → tempel tautannya."
              : "Cara pasang: unduh gambar → buat Status di WhatsApp → pilih gambarnya → tempel teks sebagai keterangan."}{" "}
            Responden mengetuk tautan, pesannya sudah terisi, lalu menekan Kirim. Kalau isi pesannya diganti total,
            surveinya tidak dimulai.
          </div>
        </div>
        <div style={{ minWidth: 0 }}>
          <canvas
            ref={kanvas}
            width={LEBAR}
            height={TINGGI}
            role="img"
            aria-label={`Pratinjau gambar story: ${judul}`}
            style={{
              display: "block",
              width: "100%",
              maxWidth: 300,
              margin: "0 auto",
              borderRadius: 14,
              border: `1px solid ${theme.border}`,
              background: theme.surfaceAlt,
            }}
          />
        </div>
      </div>
    </Card>
  );
}

export default function Story() {
  const isMobile = useIsMobile();
  const { data, loading, error, reload, setData } = useLoader(useCallback(() => api.listStory(), []));
  const [surveyId, setSurveyId] = useState("");
  const [dipilih, setDipilih] = useState(null); // kata pemicu tautan yang bahannya dibuka
  const [jalur, setJalur] = useState("wa");
  const [nama, setNama] = useState("");
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState("");
  const [nomor, setNomor] = useNomorSurvei();
  const bahan = useRef(null);

  const kepala = (
    <PageHeader
      title="Bahan Story"
      subtitle="Gambar, teks, dan tautan siap pasang di Status WhatsApp atau Instagram Story. Responden dari tiap tautan tercatat terpisah."
      actions={
        <Button variant="secondary" icon="refresh" disabled={loading} onClick={reload}>
          Muat ulang
        </Button>
      }
    />
  );
  if (!data)
    return (
      <div>
        {kepala}
        {error ? <Notice>{error}</Notice> : <Loading />}
      </div>
    );

  // Yang sedang berjalan didahulukan; itulah yang hampir selalu dicari di sini.
  const urut = ["active", "draft", "closed"].flatMap((st) => data.filter((s) => s.status === st));
  const survei = urut.find((s) => s.id === surveyId) ?? urut[0];
  const tautan = survei?.tautan.find((t) => t.kata === dipilih);
  const tujuan = nomorWa(nomor);
  const ubahTautan = (ubah) =>
    setData((d) => d.map((s) => (s.id === survei.id ? { ...s, tautan: ubah(s.tautan) } : s)));
  const jalankan = async (kerja) => {
    setSibuk(true);
    setGalat("");
    try {
      await kerja();
    } catch (e) {
      setGalat(e.message);
    } finally {
      setSibuk(false);
    }
  };
  const buka = (kata) => {
    setDipilih(kata);
    // Di ponsel bahannya ada di bawah daftar, jauh dari tombol yang baru ditekan.
    setTimeout(() => bahan.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };
  const buat = (e) => {
    e.preventDefault();
    if (sibuk) return;
    jalankan(async () => {
      const t = await api.buatStory({ surveyId: survei.id, jalur, nama });
      ubahTautan((lama) => [...lama, t]);
      setNama("");
      buka(t.kata);
    });
  };
  const hapus = async (t) => {
    const ya = await confirmDialog({
      title: "Hapus tautan",
      message: `"${t.label}" tidak akan memulai survei lagi, termasuk dari story atau QR yang sudah tersebar. Respons yang sudah masuk tetap tersimpan.`,
      confirmText: "Hapus tautan",
      tone: "danger",
    });
    if (!ya) return;
    jalankan(async () => {
      await api.hapusStory(survei.id, t.kata);
      ubahTautan((lama) => lama.filter((x) => x.kata !== t.kata));
      if (dipilih === t.kata) setDipilih(null);
    });
  };
  const nyalakan = async () => {
    const ya = await confirmDialog({
      title: "Nyalakan kata pemicu",
      message: `Semua kata pemicu survei "${survei.title}" akan memulai survei, bukan hanya tautan story.`,
      confirmText: "Nyalakan",
    });
    if (!ya) return;
    jalankan(async () => {
      await api.updateSurvey(survei.id, { triggerEnabled: true });
      await reload();
    });
  };

  const ditutup = survei?.status === "closed";
  return (
    <div>
      {kepala}
      {error ? <Notice>{error}</Notice> : null}
      {!survei ? (
        <Card>
          <Empty icon="survey" title="Belum ada survei" note="Buat survei dulu di menu Survei, lalu kembali ke sini." />
        </Card>
      ) : (
        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "minmax(0,1fr)" }}>
          <Card>
            <div
              style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0,1fr)" : "1fr 1fr", columnGap: 16 }}
            >
              <Select
                label="Survei"
                value={survei.id}
                onChange={(e) => {
                  setSurveyId(e.target.value);
                  setDipilih(null);
                  setGalat("");
                }}
                options={urut.map((s) => ({
                  value: s.id,
                  label: s.status === "active" ? s.title : `${s.title} (${statusSurvei(s.status).label.toLowerCase()})`,
                }))}
              />
              <Input
                label="Nomor WhatsApp survei"
                value={nomor}
                inputMode="tel"
                placeholder="cth: 0812 3456 7890"
                onChange={(e) => setNomor(e.target.value)}
                hint="Nomor yang menjalankan survei ini, bukan nomor pemasang story."
                error={nomor && !tujuan ? "Nomor belum lengkap." : undefined}
              />
            </div>
            {survei.status === "draft" ? (
              <Notice kind="warning">
                Survei ini masih draf. Tautannya baru memulai survei setelah diaktifkan di menu Survei.
              </Notice>
            ) : null}
            {ditutup ? (
              <Notice kind="info">
                Survei ini sudah ditutup. Orang yang mengetuk tautannya mendapat pesan bahwa survei telah berakhir.
              </Notice>
            ) : null}
            {survei.saluranSurvei === "instagram" ? (
              <Notice kind="warning">
                Survei ini diatur untuk Instagram saja, jadi tautan WhatsApp tidak akan dijawab. Ubah salurannya di
                builder survei bila ingin memakai story.
              </Notice>
            ) : null}
            {!survei.triggerEnabled && !ditutup ? (
              <Notice kind="warning">
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ flex: "1 1 260px" }}>
                    Kata pemicu survei ini sedang mati, jadi tautannya belum memulai survei.
                  </span>
                  <Button variant="secondary" size="sm" disabled={sibuk} onClick={nyalakan}>
                    Nyalakan
                  </Button>
                </div>
              </Notice>
            ) : null}
          </Card>

          <Card title="Tautan story">
            {ditutup ? null : (
              <form
                onSubmit={buat}
                style={{
                  display: "grid",
                  gridTemplateColumns: isMobile ? "minmax(0,1fr)" : "180px minmax(0,1fr) auto",
                  columnGap: 12,
                  alignItems: "start",
                }}
              >
                <Select
                  label="Dipasang di"
                  value={jalur}
                  onChange={(e) => setJalur(e.target.value)}
                  options={[
                    { value: "wa", label: "Story WA" },
                    { value: "ig", label: "Story IG" },
                  ]}
                />
                <Input
                  label="Nama pemasang"
                  value={nama}
                  maxLength={30}
                  placeholder="cth: Budi"
                  hint="Opsional, paling banyak 3 kata. Nama ini terlihat oleh responden."
                  onChange={(e) => setNama(e.target.value)}
                />
                <Button
                  type="submit"
                  icon="plus"
                  disabled={sibuk}
                  style={isMobile ? { marginBottom: 14 } : { marginTop: 25 }}
                >
                  Buat tautan
                </Button>
              </form>
            )}
            {galat ? <Notice>{galat}</Notice> : null}
            {survei.tautan.length ? (
              <div style={{ border: `1px solid ${theme.border}`, borderRadius: 10, overflow: "hidden" }}>
                {survei.tautan.map((t, i) => (
                  <div
                    key={t.kata}
                    style={{
                      display: "flex",
                      gap: 12,
                      alignItems: "center",
                      flexWrap: "wrap",
                      padding: "10px 14px",
                      borderTop: i ? `1px solid ${theme.border}` : "none",
                      background: t.kata === dipilih ? theme.primarySoft : "transparent",
                    }}
                  >
                    <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: theme.text }}>{t.label}</div>
                      <div
                        title={t.kata}
                        style={{
                          fontSize: 12.5,
                          color: theme.textMuted,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {t.kata}
                      </div>
                    </div>
                    <div style={{ fontSize: 12.5, color: theme.textMuted }}>
                      <strong style={{ color: theme.text }}>{t.mulai}</strong> mulai •{" "}
                      <strong style={{ color: theme.text }}>{t.selesai}</strong> selesai
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <Button variant="secondary" size="sm" icon="image" onClick={() => buka(t.kata)}>
                        Buka bahan
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        icon="trash"
                        title={`Hapus tautan ${t.label}`}
                        disabled={sibuk}
                        onClick={() => hapus(t)}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Empty
                icon="story"
                title="Belum ada tautan"
                note={
                  ditutup ? "Survei ini tidak punya tautan berpenanda." : "Buat satu tautan untuk tiap pemasang story."
                }
              />
            )}
            <div style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 10, lineHeight: 1.5 }}>
              Kata pemicu berlabel penanda dari builder survei ikut tampil di sini. &ldquo;Selesai&rdquo; hanya
              menghitung respons yang terpakai.
            </div>
          </Card>

          <div ref={bahan} style={{ minWidth: 0, scrollMarginTop: isMobile ? 60 : 16 }}>
            {tautan && !tujuan ? (
              <Notice kind="info">Isi nomor WhatsApp survei di atas untuk membuat gambar dan tautannya.</Notice>
            ) : null}
            {tautan && tujuan ? (
              <BahanTautan key={`${survei.id} ${tautan.kata}`} survei={survei} tautan={tautan} nomor={tujuan} />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
