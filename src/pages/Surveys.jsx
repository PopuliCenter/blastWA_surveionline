import { useCallback, useMemo, useState } from "react";
import { api } from "../lib/api";
import { confirmDialog } from "../lib/confirm";
import { statusSurvei } from "../lib/labelStatus";
import { kelompokkanArsip, layakDiarsipkan } from "../lib/arsipSurvei";
import {
  PageHeader,
  Card,
  Button,
  Badge,
  Input,
  Select,
  Notice,
  Loading,
  Empty,
  Pagination,
  Tabs,
  Icon,
  useLoader,
  useIsMobile,
  theme,
} from "../lib/ui";
import { SurveyBuilder } from "./survey/SurveyBuilder";
import { SurveyResponses } from "./survey/SurveyResponses";
import { SurveyPreviewModal } from "./survey/SurveyPreviewModal";
import { SurveyGuide } from "./survey/SurveyGuide";
import { SurveyKuotaModal } from "./survey/SurveyKuotaModal";

// Survei menumpuk per gelombang: empat bulan survei bulanan sudah jadi selusin kartu,
// dan mencari satu di antaranya berarti memindai seluruh halaman dengan mata.
const PER_HALAMAN = 12;

export default function Surveys() {
  const isMobile = useIsMobile();
  const { data, loading, error, reload } = useLoader(useCallback(() => api.listSurveys(), []));
  const [modal, setModal] = useState(null);
  const [responsesFor, setResponsesFor] = useState(null);
  const [previewFor, setPreviewFor] = useState(null);
  const [kuotaFor, setKuotaFor] = useState(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [err, setErr] = useState("");
  // Keterangan yang dibawa ke builder — mis. apa saja yang tidak ikut saat menggandakan.
  const [infoBuilder, setInfoBuilder] = useState("");
  const [menggandakan, setMenggandakan] = useState(false);
  const [cari, setCari] = useState("");
  const [status, setStatus] = useState("");
  const [halaman, setHalaman] = useState(1);
  // Bawaannya daftar: judul survei di sini panjang dan nyaris seragam ("Survei Nasional
  // Online Populi Center <bulan> 2026"), dan yang membedakannya justru ada di ekor judul.
  // Pada kartu sempit ekor itu turun ke baris kedua atau terpotong; pada baris selebar
  // halaman ia terbaca sekali lihat. Pilihannya diingat per browser.
  const [tampilan, setTampilan] = useState(() => {
    try {
      return localStorage.getItem("populi.survei.tampilan") === "kotak" ? "kotak" : "daftar";
    } catch {
      return "daftar";
    }
  });
  const gantiTampilan = (v) => {
    setTampilan(v);
    try {
      localStorage.setItem("populi.survei.tampilan", v);
    } catch {
      /* mode privat / penyimpanan diblokir — pilihannya cukup berlaku untuk sesi ini */
    }
  };
  // "utama" | "arsip". Arsip hanya soal tampilan: survei yang disisihkan tetap punya respons, ekspor,
  // dan balasan "survei berakhir" seperti biasa.
  const [tab, setTab] = useState("utama");
  const [tahunDitutup, setTahunDitutup] = useState(() => new Set());
  const [kabar, setKabar] = useState("");
  const seluruhnya = useMemo(() => data || [], [data]);
  const semua = useMemo(
    () => seluruhnya.filter((s) => Boolean(s.diarsipkanPada) === (tab === "arsip")),
    [seluruhnya, tab],
  );
  const jumlahArsip = seluruhnya.filter((s) => s.diarsipkanPada).length;
  const saranArsip = useMemo(() => layakDiarsipkan(seluruhnya), [seluruhnya]);

  // Penyaringan di klien: jumlah survei dihitung lusinan, bukan ribuan seperti kontak,
  // jadi memindahkannya ke server hanya menambah perjalanan tanpa menambah kecepatan.
  const tersaring = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return semua.filter(
      (s) =>
        (!status || s.status === status) &&
        (!q || s.title.toLowerCase().includes(q) || (s.description || "").toLowerCase().includes(q)),
    );
  }, [semua, cari, status]);

  const pageCount = Math.max(1, Math.ceil(tersaring.length / PER_HALAMAN));
  // Saringan baru bisa memendekkan hasil sampai di bawah posisi halaman sekarang;
  // tanpa jepitan ini layar jadi kosong padahal datanya ada.
  const curPage = Math.min(halaman, pageCount);
  const start = (curPage - 1) * PER_HALAMAN;
  const surveys = tersaring.slice(start, start + PER_HALAMAN);

  const run = async (fn) => {
    setErr("");
    try {
      await fn();
      await reload();
    } catch (e) {
      setErr(e.message);
    }
  };
  const save = async (draft, id) =>
    run(async () => {
      if (id) await api.updateSurvey(id, draft);
      else await api.createSurvey(draft);
      setModal(null);
      setInfoBuilder("");
    });
  // Salinan langsung dibuka di builder: menggandakan hampir selalu diikuti menyunting,
  // dan pemakai perlu tahu apa saja yang SENGAJA tidak ikut tersalin.
  //
  // Tombolnya dimatikan selama permintaan berjalan: klik ganda membuat dua salinan, dan
  // salinan kedua menggantikan yang pertama di builder yang sudah terbuka.
  const gandakan = (s) => {
    if (menggandakan) return;
    setMenggandakan(true);
    return run(async () => {
      const baru = await api.duplicateSurvey(s.id);
      setInfoBuilder(
        `Salinan dari "${s.title}" sudah dibuat sebagai draf, lengkap dengan pertanyaan dan kuotanya. ` +
          "Respons tidak ikut tersalin. Kata pemicu dikosongkan supaya tidak berebut dengan survei aslinya" +
          (s.mode === "flow"
            ? ", dan Flow ID juga dikosongkan: buat Flow JSON baru dari salinan ini lalu terbitkan sebagai Flow baru di Meta."
            : "."),
      );
      setModal(baru);
    }).finally(() => setMenggandakan(false));
  };
  const arsipkan = (daftar, arsip) => {
    setKabar("");
    return run(async () => {
      const { jumlah } = await api.arsipSurvei(
        daftar.map((s) => s.id),
        arsip,
      );
      const apa = daftar.length === 1 ? `"${daftar[0].title}"` : `${jumlah} survei`;
      setKabar(arsip ? `${apa} dipindahkan ke tab Arsip.` : `${apa} dikembalikan ke daftar utama.`);
    });
  };
  const delSurvey = async (s) => {
    const withResp = s.responses ? ` beserta ${s.responses} respons yang sudah masuk` : "";
    if (
      !(await confirmDialog({
        title: "Hapus survei",
        message: `Hapus survei "${s.title}"${withResp}? Tindakan ini permanen dan tidak bisa dibatalkan.`,
        confirmText: "Hapus",
        tone: "danger",
      }))
    )
      return;
    run(() => api.deleteSurvey(s.id));
  };

  // Daftar respons juga mengambil alih halaman: satu survei bisa mengumpulkan ribuan
  // responden, yang butuh ruang untuk pencarian, saringan, dan paginasi.
  if (responsesFor) return <SurveyResponses survey={responsesFor} onClose={() => setResponsesFor(null)} />;

  // Builder mengambil alih seluruh halaman — pertanyaan & pengaturannya terlalu banyak untuk modal.
  if (modal !== null)
    return (
      <SurveyBuilder
        // Satu instans per survei. Tanpa key, React memakai ulang builder yang sedang
        // terbuka untuk survei lain — isinya masih survei pertama, tapi simpannya ke yang kedua.
        key={modal.id || "baru"}
        survey={modal.id ? modal : null}
        error={err}
        info={infoBuilder}
        onClose={() => {
          setErr("");
          setInfoBuilder("");
          setModal(null);
        }}
        onSave={(d) => save(d, modal.id)}
      />
    );

  // Badge dan tombol dipakai kedua tampilan. Diekstrak supaya daftar dan kotak tidak
  // pelan-pelan berbeda isi — perbedaan semacam itu baru ketahuan setelah dilaporkan.
  const badgeSurvei = (s) => (
    <>
      <Badge tone={statusSurvei(s.status).tone}>{statusSurvei(s.status).label}</Badge>
      {s.mode === "flow" ? <Badge tone="blue">flow</Badge> : null}
      {s.triggerEnabled ? <Badge tone="purple">bot</Badge> : null}
      {s.oncePerContact ? <Badge tone="yellow">sekali isi</Badge> : null}
    </>
  );

  // Yang tidak dihitung, dirinci menurut sebabnya: kuota penuh, atau masuk setelah ditutup.
  const ringkasDitolak = (s) => {
    const ditutup = s.responsesDitolakDitutup ?? 0;
    const kuota = (s.responsesDitolakKuota ?? 0) - ditutup;
    const bagian = [kuota ? `${kuota} ditolak kuota` : "", ditutup ? `${ditutup} masuk setelah ditutup` : ""];
    const isi = bagian.filter(Boolean).join(", ");
    return isi ? ` (${isi})` : "";
  };

  const ringkasanSurvei = (s) =>
    `${s.questions.length} pertanyaan • ${s.responses} respons` +
    ringkasDitolak(s) +
    (s.triggerEnabled && s.triggerKeywords?.length
      ? ` • pemicu: ${s.triggerKeywords.slice(0, 3).join(", ")}${s.triggerKeywords.length > 3 ? "…" : ""}`
      : "");

  const aksiSurvei = (s) => (
    <>
      {/* Jumlahnya sudah tertulis di baris ringkasan. Mengulangnya di label membuat lebar
          tombol ikut membesar — "Respons (1240)" akan memaksa baris tombol membungkus. */}
      <Button variant="secondary" size="sm" icon="survey" onClick={() => setResponsesFor(s)}>
        Respons
      </Button>
      <Button variant="secondary" size="sm" icon="eye" onClick={() => setPreviewFor(s)}>
        Preview
      </Button>
      <Button variant="secondary" size="sm" icon="survey" onClick={() => setKuotaFor(s)}>
        Kuota
      </Button>
      <Button variant="secondary" size="sm" icon="edit" onClick={() => setModal(s)}>
        Edit
      </Button>
      {/* Tombol ikon saja — label "Gandakan" akan menambah lebar baris tombol dan memaksanya
          membungkus di tampilan kotak. */}
      <Button
        variant="secondary"
        size="sm"
        icon="copy"
        title="Gandakan survei"
        onClick={() => gandakan(s)}
        disabled={menggandakan}
      />
      {/* Survei yang berjalan tidak bisa diarsipkan: tersembunyi padahal masih menerima responden. */}
      {s.status !== "active" ? (
        <Button
          variant="secondary"
          size="sm"
          icon={s.diarsipkanPada ? "unarchive" : "archive"}
          title={s.diarsipkanPada ? "Keluarkan dari arsip" : "Arsipkan survei"}
          onClick={() => arsipkan([s], !s.diarsipkanPada)}
        />
      ) : null}
      {/* Tanpa marginLeft:"auto" — di baris flex-wrap, margin auto menyerap seluruh sisa
          ruang sehingga tombol ini terdorong ke baris kedua padahal sebenarnya masih muat. */}
      <Button variant="danger" size="sm" icon="trash" title="Hapus survei" onClick={() => delSurvey(s)} />
    </>
  );

  // Dipakai daftar utama maupun tiap bulan di arsip.
  const daftarSurvei = (surveys) =>
    tampilan === "daftar" ? (
      <Card pad={0}>
        {surveys.map((s, i) => (
          <div
            key={s.id}
            style={{
              display: "flex",
              gap: 14,
              alignItems: "center",
              flexWrap: "wrap",
              padding: "14px 18px",
              borderTop: i ? `1px solid ${theme.border}` : "none",
              minWidth: 0,
            }}
          >
            {/* flex-basis 320px: di layar lebar blok teks dan tombol berbagi satu baris,
                    di layar sempit tombol turun sendiri tanpa perlu media query. */}
            <div style={{ flex: "1 1 320px", minWidth: 0 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
                {/* Membungkus, TIDAK dipotong dengan elipsis. Judul survei di sini nyaris
                        seragam dan yang membedakannya ada di EKOR ("… 1-5 Oktober 2026");
                        elipsis memotong tepat bagian itu, sehingga di layar sempit semua
                        survei terbaca sama. Dibatasi dua baris supaya tinggi baris tetap. */}
                <span
                  title={s.title}
                  style={{
                    fontWeight: 700,
                    fontSize: 15,
                    color: theme.text,
                    minWidth: 0,
                    lineHeight: 1.35,
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {s.title}
                </span>
                {badgeSurvei(s)}
              </div>
              <div
                title={s.description || undefined}
                style={{
                  color: theme.textMuted,
                  fontSize: 12.5,
                  marginTop: 4,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {ringkasanSurvei(s)}
                {s.description ? ` • ${s.description}` : ""}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{aksiSurvei(s)}</div>
          </div>
        ))}
      </Card>
    ) : (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(310px,1fr))", gap: 16 }}>
        {surveys.map((s) => (
          <Card
            key={s.id}
            style={{ display: "flex", flexDirection: "column" }}
            bodyStyle={{ display: "flex", flexDirection: "column", flex: 1 }}
          >
            {/* Judul memakai lebar penuh; badge turun ke bawahnya supaya judul panjang
                    tidak terdesak jadi banyak baris. */}
            <div style={{ fontWeight: 700, fontSize: 15.5, color: theme.text, lineHeight: 1.35 }}>{s.title}</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>{badgeSurvei(s)}</div>
            {s.description ? (
              /* Dibatasi 2 baris — deskripsi panjang membuat tinggi kartu tak terduga,
                     dan seluruh baris grid ikut memanjang mengikuti yang tertinggi. */
              <div
                title={s.description}
                style={{
                  color: theme.textMuted,
                  fontSize: 12.5,
                  marginTop: 8,
                  lineHeight: 1.5,
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                }}
              >
                {s.description}
              </div>
            ) : null}
            <div style={{ color: theme.textMuted, fontSize: 12, marginTop: 8 }}>{ringkasanSurvei(s)}</div>
            {/* marginTop auto → baris tombol menempel di dasar kartu, sejajar antar kartu */}
            <div style={{ display: "flex", gap: 8, marginTop: "auto", paddingTop: 12, flexWrap: "wrap" }}>
              {aksiSurvei(s)}
            </div>
          </Card>
        ))}
      </div>
    );

  return (
    <div>
      <PageHeader
        title="Survei"
        subtitle="Buat survei & lihat jawaban responden."
        actions={[
          <Button key="g" variant="secondary" icon="doc" onClick={() => setGuideOpen((v) => !v)}>
            {guideOpen ? "Tutup Panduan" : "Panduan"}
          </Button>,
          <Button key="r" variant="ghost" icon="refresh" onClick={reload}>
            Refresh
          </Button>,
          <Button key="n" icon="plus" onClick={() => setModal({})}>
            Buat Survei
          </Button>,
        ]}
      />
      {guideOpen ? <SurveyGuide /> : null}
      <Notice>{error || err}</Notice>

      <Notice kind="success">{kabar}</Notice>

      {jumlahArsip || tab === "arsip" ? (
        <Tabs
          style={{ marginBottom: 14 }}
          active={tab}
          onChange={(t) => {
            setTab(t);
            setStatus("");
            setHalaman(1);
            setKabar("");
          }}
          tabs={[
            { id: "utama", label: `Survei (${seluruhnya.length - jumlahArsip})` },
            { id: "arsip", label: `Arsip (${jumlahArsip})` },
          ]}
        />
      ) : null}

      {tab === "utama" && saranArsip.length ? (
        <Card style={{ marginBottom: 16 }} pad={14}>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 320px", minWidth: 0, fontSize: 13, color: theme.text, lineHeight: 1.55 }}>
              <strong>{saranArsip.length} survei dari tahun lalu sudah ditutup.</strong> Pindahkan ke Arsip supaya
              daftar ini tidak menumpuk. Respons dan laporannya tetap bisa dibuka, dan bisa dikembalikan kapan saja.
            </div>
            <Button variant="secondary" size="sm" icon="archive" onClick={() => arsipkan(saranArsip, true)}>
              Arsipkan semua
            </Button>
          </div>
        </Card>
      ) : null}

      {semua.length ? (
        <Card style={{ marginBottom: 16 }} pad={14}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "minmax(0,1fr)" : "minmax(0,1fr) minmax(0,190px) auto",
              gap: 10,
              alignItems: "end",
            }}
          >
            <Input
              label="Cari survei"
              placeholder="Judul atau deskripsi"
              value={cari}
              onChange={(e) => {
                setCari(e.target.value);
                setHalaman(1);
              }}
            />
            <Select
              label="Status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setHalaman(1);
              }}
              options={[
                { value: "", label: `Semua status (${semua.length})` },
                ...(tab === "arsip" ? [] : [{ value: "active", label: "Berjalan" }]),
                { value: "draft", label: "Draf" },
                { value: "closed", label: "Ditutup" },
              ]}
            />
            <div style={{ display: "flex", gap: 6 }}>
              <Button
                variant={tampilan === "daftar" ? "primary" : "secondary"}
                icon="menu"
                title="Tampilkan sebagai daftar"
                onClick={() => gantiTampilan("daftar")}
              />
              <Button
                variant={tampilan === "kotak" ? "primary" : "secondary"}
                icon="dashboard"
                title="Tampilkan sebagai kotak"
                onClick={() => gantiTampilan("kotak")}
              />
            </div>
          </div>
        </Card>
      ) : null}

      {loading ? (
        <Loading />
      ) : tab === "arsip" && tersaring.length ? (
        <div style={{ display: "grid", gap: 14, gridTemplateColumns: "minmax(0,1fr)" }}>
          {kelompokkanArsip(tersaring).map((t) => {
            // Saat mencari, semua tahun terbuka: hasil yang tersembunyi di balik lipatan terbaca
            // seperti tidak ditemukan.
            const buka = Boolean(cari.trim() || status) || !tahunDitutup.has(t.tahun);
            return (
              <section key={t.tahun}>
                <button
                  type="button"
                  aria-expanded={buka}
                  onClick={() =>
                    setTahunDitutup((x) => {
                      const n = new Set(x);
                      if (n.has(t.tahun)) n.delete(t.tahun);
                      else n.add(t.tahun);
                      return n;
                    })
                  }
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    width: "100%",
                    padding: "10px 14px",
                    border: `1px solid ${theme.border}`,
                    borderRadius: 11,
                    background: theme.surfaceAlt,
                    color: theme.text,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <Icon name={buka ? "up" : "down"} size={16} />
                  <strong style={{ fontSize: 15 }}>{t.tahun || "Tanpa tanggal"}</strong>
                  <span style={{ color: theme.textMuted, fontSize: 12.5 }}>{t.jumlah} survei</span>
                </button>
                {buka
                  ? t.bulan.map((b) => (
                      <div key={b.bulan} style={{ marginTop: 12 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: theme.textMuted, margin: "0 0 8px 4px" }}>
                          {b.nama}
                        </div>
                        {daftarSurvei(b.survei)}
                      </div>
                    ))
                  : null}
              </section>
            );
          })}
        </div>
      ) : surveys.length ? (
        daftarSurvei(surveys)
      ) : semua.length ? (
        <Card>
          <Empty icon="search" title="Tidak ada survei yang cocok" note="Ubah kata pencarian atau pilih status lain." />
        </Card>
      ) : (
        <Card>
          {tab === "arsip" ? (
            <Empty
              icon="archive"
              title="Arsip kosong"
              note="Tekan ikon arsip pada survei yang sudah ditutup untuk menyisihkannya ke sini."
            />
          ) : jumlahArsip ? (
            <Empty
              icon="survey"
              title="Semua survei sudah diarsipkan"
              note="Buat survei baru, atau buka tab Arsip untuk melihat yang lama."
            />
          ) : (
            <Empty icon="survey" title="Belum ada survei" note="Buat survei lalu kirim lewat Broadcast." />
          )}
        </Card>
      )}

      {tab === "utama" && tersaring.length > PER_HALAMAN ? (
        <Card pad={0} style={{ marginTop: 16 }}>
          <Pagination
            page={curPage}
            pageCount={pageCount}
            pageSize={PER_HALAMAN}
            total={tersaring.length}
            start={start}
            onPage={setHalaman}
            noun="survei"
          />
        </Card>
      ) : null}

      {previewFor ? <SurveyPreviewModal survey={previewFor} onClose={() => setPreviewFor(null)} /> : null}
      {kuotaFor ? <SurveyKuotaModal survey={kuotaFor} onClose={() => setKuotaFor(null)} onPulih={reload} /> : null}
    </div>
  );
}
