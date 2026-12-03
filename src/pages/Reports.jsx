import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import {
  exportResponses,
  ditolakKuota,
  adaKolomKonsistensi,
  adaKolomLokasi,
  labelStatusLokasi,
  tidakKonsisten,
} from "../lib/exportSurvey";
import { ringkasLokasi, URUTAN_STATUS } from "../lib/petaSebaran";
import { pilihanSurvei } from "../lib/arsipSurvei";
import { PetaSebaran } from "./survey/PetaSebaran";
import { PetaWilayah } from "./survey/PetaWilayah";
import {
  tally,
  distribusiWilayah,
  distribusiPilihanGanda,
  nilaiTampil,
  ringkasKonsistensi,
} from "../lib/ringkasJawaban";
import { TYPE_LABEL } from "./survey/constants";
import {
  PageHeader,
  Card,
  Button,
  Select,
  StatCard,
  Badge,
  Notice,
  Loading,
  Empty,
  StatStrip,
  useLoader,
  useIsMobile,
  theme,
  Icon,
} from "../lib/ui";

const INTERNAL = new Set(["chatResolved", "chatResolvedAt", "notes"]);
// Distribusi digambar dengan SATU warna, bukan palet berputar. Warna yang berganti tiap
// baris tidak membawa informasi apa pun di sini — labelnya sudah menempel di tiap bar, dan
// peringkatnya sudah disampaikan panjang bar beserta urutannya. Yang ditambahkannya hanya
// pekerjaan bagi mata: mencari pola pada warna yang sebenarnya acak.

// Daftar distribusi yang bisa panjang sekali. Pertanyaan provinsi punya 38 kategori, dan
// pada survei dengan 27 pertanyaan satu halaman laporan jadi berkilo-kilo piksel — ekornya
// yang panjang justru bagian yang paling sedikit memberi informasi.
//
// Yang disembunyikan DISEBUTKAN jumlahnya: berapa kategori dan berapa responden. Ringkasan
// yang menyembunyikan tanpa mengaku membuat pembaca menyimpulkan dari data yang tidak utuh
// tanpa tahu bahwa ia tidak utuh.
const BATAS_AWAL = 8;

function Distribusi({ data, total, batas = BATAS_AWAL }) {
  const isMobile = useIsMobile();
  const [semua, setSemua] = useState(false);
  if (!data.length) return null;

  const tampil = semua ? data : data.slice(0, batas);
  const sisa = data.length - tampil.length;
  const sisaJumlah = semua ? 0 : data.slice(batas).reduce((a, b) => a + b[1], 0);
  const sisaPersen = total ? Math.round((sisaJumlah / total) * 100) : 0;

  // Dua kolom hanya saat daftarnya memang panjang DAN sedang dibuka penuh; di bawah itu
  // satu kolom lebih mudah dibaca karena mata tidak perlu berpindah-pindah lajur.
  const duaKolom = semua && !isMobile && tampil.length > 12;

  return (
    <div style={{ maxWidth: duaKolom ? "100%" : 560 }}>
      <div
        style={{
          display: duaKolom ? "grid" : "block",
          gridTemplateColumns: duaKolom ? "minmax(0,1fr) minmax(0,1fr)" : undefined,
          columnGap: 26,
        }}
      >
        {tampil.map(([v, c]) => (
          <BarRow key={v} label={v} count={c} total={total} />
        ))}
      </div>

      {sisa > 0 ? (
        <button
          onClick={() => setSemua(true)}
          style={{
            border: `1px dashed ${theme.border}`,
            background: "transparent",
            color: theme.textMuted,
            borderRadius: 9,
            padding: "7px 11px",
            fontSize: 12.5,
            cursor: "pointer",
            width: "100%",
            textAlign: "left",
            marginTop: 2,
          }}
        >
          <strong style={{ color: theme.text }}>{sisa} kategori lainnya</strong> — {sisaJumlah} responden ({sisaPersen}
          %). Klik untuk menampilkan.
        </button>
      ) : null}

      {semua && data.length > batas ? (
        <button
          onClick={() => setSemua(false)}
          style={{
            border: "none",
            background: "transparent",
            color: theme.primary,
            fontSize: 12.5,
            fontWeight: 600,
            cursor: "pointer",
            padding: "7px 0 0",
          }}
        >
          Ringkas kembali
        </button>
      ) : null}
    </div>
  );
}

function BarRow({ label, count, total, color }) {
  const pct = total ? Math.round((count / total) * 100) : 0;
  return (
    <div style={{ marginBottom: 9 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 8,
          fontSize: 12.5,
          color: theme.text,
          marginBottom: 4,
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
        <span style={{ color: theme.textMuted, flexShrink: 0 }}>
          {count} • {pct}%
        </span>
      </div>
      <div style={{ height: 8, background: theme.surfaceAlt, borderRadius: 999, overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            width: `${pct}%`,
            background: color || theme.primary,
            borderRadius: 999,
            transition: "width .3s",
          }}
        />
      </div>
    </div>
  );
}

export default function Reports() {
  const surveys = useLoader(useCallback(() => api.listSurveys(), []));
  const [sid, setSid] = useState("");
  const [upper, setUpper] = useState(false);
  const list = surveys.data || [];
  const survey = list.find((s) => s.id === sid) || null;

  useEffect(() => {
    if (!sid && list.length) setSid((list.find((s) => !s.diarsipkanPada) || list[0]).id);
  }, [list, sid]);

  const resp = useLoader(useCallback(() => (sid ? api.surveyResponses(sid) : Promise.resolve([])), [sid]));
  // Yang ditolak kuota keluar dari SELURUH laporan. Distribusi, tabulasi silang, dan berkas
  // unduhan dihitung dari daftar yang sama, jadi cukup disaring di sini sekali — dan angka
  // di layar tidak pernah berselisih dengan isi berkasnya.
  const semua = useMemo(() => (resp.data || []).filter((r) => !ditolakKuota(r)), [resp.data]);
  // Pilihan peneliti, bukan bawaan: respons "Tidak konsisten" keluar dari angka, tabulasi, dan berkas
  // unduhan. Hanya untuk survei yang dipilih saat kotaknya dicentang.
  const [kecualikanUntuk, setKecualikanUntuk] = useState("");
  const kecualikan = Boolean(sid) && kecualikanUntuk === sid;
  const konsistensi = useMemo(
    () => (survey && adaKolomKonsistensi(survey, semua) ? ringkasKonsistensi(semua) : null),
    [survey, semua],
  );
  const responses = useMemo(() => (kecualikan ? semua.filter((r) => !tidakKonsisten(r)) : semua), [semua, kecualikan]);
  const dikecualikan = semua.length - responses.length;
  const unduh = (format) =>
    survey &&
    exportResponses(survey, responses, format, { upper, akhiran: dikecualikan ? "-tanpa-tidak-konsisten" : "" });

  const perResponse = useMemo(
    () =>
      responses.map((r) => {
        const m = {};
        (r.answers || []).forEach((a) => {
          m[a.question] = a.value;
        });
        return m;
      }),
    [responses],
  );

  const lokasi = useMemo(
    () => (survey && adaKolomLokasi(survey, responses) ? ringkasLokasi(responses) : null),
    [survey, responses],
  );

  const questions = useMemo(() => survey?.questions || [], [survey]);
  // Jawaban per pertanyaan, dihitung sekali per data — bukan di tiap render. Peta Wilayah
  // menggambar ulang lapisannya setiap kali daftar ini berganti, dan memilih pembobot atau
  // pertanyaan tabulasi silang tidak boleh ikut menutup tooltip yang sedang dibaca.
  const nilaiPerPertanyaan = useMemo(
    () => questions.map((q) => perResponse.map((m) => m[q.text]).filter((v) => v !== undefined && v !== "")),
    [questions, perResponse],
  );
  const total = responses.length;
  const completed = responses.filter((r) => r.completedAt).length;
  // Tingkat penyelesaian menggambarkan surveinya, jadi tidak ikut menyusut saat ada yang dikecualikan.
  const penyelesaian = semua.length ? Math.round((semua.filter((r) => r.completedAt).length / semua.length) * 100) : 0;

  // Kolom pembobot yang tersedia
  const attrKeys = useMemo(() => {
    const s = new Set();
    responses.forEach((r) =>
      Object.keys(r.attributes || {}).forEach((k) => {
        if (!INTERNAL.has(k)) s.add(k);
      }),
    );
    return [...s];
  }, [responses]);
  const [demo, setDemo] = useState("");
  useEffect(() => {
    if (demo && !attrKeys.includes(demo)) setDemo("");
  }, [attrKeys, demo]);

  const demoTally = useMemo(
    () => (demo ? tally(responses.map((r) => r.attributes?.[demo]).filter((v) => v !== undefined && v !== "")) : []),
    [demo, responses],
  );

  // Tabulasi silang: pembobot (demo) × pertanyaan
  const [ctQ, setCtQ] = useState("");
  const crosstab = useMemo(() => {
    if (!demo || !ctQ) return null;
    const colSet = new Set();
    const rowMap = new Map();
    responses.forEach((r, idx) => {
      const dv = r.attributes?.[demo];
      if (dv === undefined || dv === "") return;
      const av = perResponse[idx]?.[ctQ];
      if (av === undefined || av === "") return;
      const D = String(dv),
        A = String(av);
      colSet.add(A);
      if (!rowMap.has(D)) rowMap.set(D, new Map());
      const rm = rowMap.get(D);
      rm.set(A, (rm.get(A) || 0) + 1);
    });
    return { cols: [...colSet], rows: [...rowMap.entries()] };
  }, [demo, ctQ, responses, perResponse]);

  if (surveys.loading)
    return (
      <div>
        <PageHeader title="Laporan" />
        <Loading />
      </div>
    );

  return (
    <div>
      <PageHeader
        title="Laporan Survei"
        subtitle="Ringkasan & analisis jawaban responden, termasuk pembobot demografi."
      />
      <Notice>{surveys.error || resp.error}</Notice>

      {!list.length ? (
        <Card>
          <Empty icon="report" title="Belum ada survei" note="Buat survei dulu untuk melihat laporan." />
        </Card>
      ) : (
        <>
          <Card style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <Select
                  label="Pilih survei"
                  value={sid}
                  onChange={(e) => setSid(e.target.value)}
                  // Jumlah yang DIHITUNG — sama dengan "Total Responden" di bawah, yang juga
                  // mengecualikan respons yang ditolak kuota.
                  options={pilihanSurvei(
                    list,
                    (s) => `${s.title} (${s.responses - (s.responsesDitolakKuota || 0)} respons)`,
                  )}
                  style={{ marginBottom: 0 }}
                />
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                {konsistensi ? (
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12.5,
                      color: theme.textMuted,
                      cursor: "pointer",
                    }}
                    title="Keluarkan respons berlabel Tidak konsisten dari angka, tabulasi, dan unduhan"
                  >
                    <input
                      type="checkbox"
                      checked={kecualikan}
                      onChange={(e) => setKecualikanUntuk(e.target.checked ? sid : "")}
                    />{" "}
                    Kecualikan &ldquo;Tidak konsisten&rdquo;
                  </label>
                ) : null}
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12.5,
                    color: theme.textMuted,
                    cursor: "pointer",
                  }}
                  title="Ubah semua nilai jadi huruf kapital saat ekspor"
                >
                  <input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} /> HURUF KAPITAL
                </label>
                <Button variant="secondary" icon="download" onClick={() => unduh("xlsx")} disabled={!total}>
                  Export Excel
                </Button>
                <Button variant="secondary" icon="download" onClick={() => unduh("csv")} disabled={!total}>
                  CSV
                </Button>
              </div>
            </div>
          </Card>

          {kecualikan && !resp.loading ? (
            <Notice kind="info">
              {dikecualikan} dari {semua.length} respons berlabel &ldquo;Tidak konsisten&rdquo; dikecualikan dari angka,
              tabulasi, dan unduhan di halaman ini.
            </Notice>
          ) : null}

          {resp.loading ? (
            <Loading />
          ) : !total ? (
            <Card>
              {semua.length ? (
                <Empty
                  icon="report"
                  title="Tidak ada yang tersisa"
                  note="Semua respons survei ini berlabel Tidak konsisten dan sedang dikecualikan."
                />
              ) : (
                <Empty icon="report" title="Belum ada respons" note="Survei ini belum punya jawaban masuk." />
              )}
            </Card>
          ) : (
            <>
              {/* Ringkasan */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))",
                  gap: 16,
                  marginBottom: 16,
                }}
              >
                <StatCard label="Total Responden" value={total} tone="blue" icon="contacts" />
                <StatCard
                  label="Selesai"
                  value={completed}
                  note={`${penyelesaian}% tingkat penyelesaian`}
                  tone="green"
                  icon="check"
                />
                <StatCard label="Pertanyaan" value={questions.length} tone="purple" icon="survey" />
                <StatCard
                  label="Kolom Pembobot"
                  value={attrKeys.length}
                  note={attrKeys.slice(0, 3).join(", ") || "—"}
                  tone="yellow"
                  icon="leads"
                />
              </div>

              {/* Distribusi pembobot */}
              <Card
                title="Distribusi Responden (Pembobot)"
                style={{ marginBottom: 16 }}
                actions={
                  <Select
                    value={demo}
                    onChange={(e) => setDemo(e.target.value)}
                    options={[
                      { value: "", label: attrKeys.length ? "Pilih pembobot…" : "Tidak ada pembobot" },
                      ...attrKeys.map((k) => ({ value: k, label: k })),
                    ]}
                    style={{ marginBottom: 0, minWidth: 180 }}
                  />
                }
              >
                {demo && demoTally.length ? (
                  <Distribusi data={demoTally} total={total} />
                ) : (
                  <div style={{ color: theme.textMuted, fontSize: 13 }}>
                    {attrKeys.length
                      ? "Pilih kolom pembobot untuk melihat distribusi."
                      : "Impor kontak dengan kolom pembobot (Kontak → Impor Massal) agar muncul di sini."}
                  </div>
                )}
              </Card>

              {lokasi?.diminta ? <KartuLokasi lokasi={lokasi} /> : null}

              {konsistensi?.total ? (
                <Card title="Asesmen Konsistensi Jawaban" style={{ marginBottom: 16 }}>
                  <Distribusi data={konsistensi.data} total={konsistensi.total} />
                  <div style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 10, lineHeight: 1.5 }}>
                    Dari {konsistensi.total} respons yang bisa dinilai, termasuk yang sedang dikecualikan. Aturannya ada
                    di editor survei; respons yang ditandai bisa dilihat di halaman Respons.
                  </div>
                </Card>
              ) : null}

              {/* Ringkasan jawaban per pertanyaan */}
              <Card title="Ringkasan Jawaban per Pertanyaan" style={{ marginBottom: 16 }}>
                <div style={{ display: "grid", gap: 18 }}>
                  {questions.map((q, qi) => {
                    const values = nilaiPerPertanyaan[qi];
                    const answered = values.length;
                    return (
                      <div
                        key={q.id || qi}
                        style={{ borderTop: qi ? `1px solid ${theme.border}` : "none", paddingTop: qi ? 14 : 0 }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 10 }}>
                          <div style={{ fontWeight: 600, fontSize: 13.5, color: theme.text }}>
                            {qi + 1}. {q.text}
                          </div>
                          <div style={{ flexShrink: 0 }}>
                            <Badge tone="blue">{TYPE_LABEL[q.type] || q.type}</Badge>{" "}
                            <span style={{ color: theme.textMuted, fontSize: 11.5 }}>{answered} jawaban</span>
                          </div>
                        </div>
                        {answered === 0 ? (
                          <div style={{ color: theme.textMuted, fontSize: 12.5 }}>Belum ada jawaban.</div>
                        ) : (
                          <QuestionBreakdown q={q} values={values} total={answered} />
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>

              {/* Tabulasi silang */}
              <Card title="Tabulasi Silang (Pembobot × Pertanyaan)">
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
                  <Select
                    value={demo}
                    onChange={(e) => setDemo(e.target.value)}
                    options={[
                      { value: "", label: "Pilih pembobot…" },
                      ...attrKeys.map((k) => ({ value: k, label: k })),
                    ]}
                    style={{ marginBottom: 0, minWidth: 170 }}
                  />
                  <Select
                    value={ctQ}
                    onChange={(e) => setCtQ(e.target.value)}
                    options={[
                      { value: "", label: "Pilih pertanyaan…" },
                      // Nomor HP tidak ditabulasi: tiap nilainya unik dan merupakan data pribadi.
                      ...questions
                        .filter((q) => q.type !== "phone")
                        .map((q) => ({ value: q.text, label: q.text.slice(0, 40) })),
                    ]}
                    style={{ marginBottom: 0, minWidth: 200 }}
                  />
                </div>
                {crosstab && crosstab.rows.length ? (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ borderCollapse: "collapse", fontSize: 12.5, width: "100%", minWidth: 360 }}>
                      <thead>
                        <tr>
                          <th style={thStyle}>{demo} \ Jawaban</th>
                          {crosstab.cols.map((c) => (
                            <th key={c} style={thStyle}>
                              {/* Wilayah tanpa kode resminya, sama dengan berkas ekspor. Cukup
                                  saat ditampilkan: satu provinsi selalu satu kode, jadi kode
                                  tidak pernah memisahkan kategori yang seharusnya satu. */}
                              {nilaiTampil(
                                questions.find((q) => q.text === ctQ),
                                c,
                              )}
                            </th>
                          ))}
                          <th style={thStyle}>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {crosstab.rows.map(([rv, rm]) => {
                          const rowTotal = [...rm.values()].reduce((a, b) => a + b, 0);
                          return (
                            <tr key={rv}>
                              <td style={{ ...tdStyle, fontWeight: 600 }}>{rv}</td>
                              {crosstab.cols.map((c) => (
                                <td key={c} style={tdStyle}>
                                  {rm.get(c) || 0}
                                </td>
                              ))}
                              <td style={{ ...tdStyle, fontWeight: 600 }}>{rowTotal}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ color: theme.textMuted, fontSize: 12.5 }}>
                    Pilih pembobot & pertanyaan untuk melihat tabulasi silang.
                  </div>
                )}
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}

const thStyle = {
  textAlign: "left",
  padding: "8px 12px",
  borderBottom: `2px solid ${theme.border}`,
  color: theme.textMuted,
  fontWeight: 600,
  whiteSpace: "nowrap",
};
const tdStyle = { padding: "7px 12px", borderBottom: `1px solid ${theme.border}`, color: theme.text };

function QuestionBreakdown({ q, values, total }) {
  // Nomor HP / e-wallet (mis. untuk imbalan) adalah data pribadi, dan Laporan dibagikan lebih
  // luas daripada berkas ekspor. Cukup jumlah yang mengisi — nomornya ada di ekspor.
  if (q.type === "phone") {
    return (
      <div style={{ color: theme.textMuted, fontSize: 12.5 }}>
        {total} responden mengisi nomor. Isinya tidak ditampilkan di Laporan karena merupakan data pribadi — lihat
        ekspor bila diperlukan untuk mengirim imbalan.
      </div>
    );
  }
  if (q.type === "rating" || q.type === "number") {
    const nums = values.map(Number).filter((n) => Number.isFinite(n));
    const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    const min = nums.length ? Math.min(...nums) : 0;
    const max = nums.length ? Math.max(...nums) : 0;
    const dist = tally(values);
    return (
      <div>
        <div style={{ display: "flex", gap: 18, marginBottom: 12, flexWrap: "wrap" }}>
          <Stat label="Rata-rata" value={avg.toFixed(2)} />
          <Stat label="Min" value={min} />
          <Stat label="Maks" value={max} />
        </div>
        {/* Rating diurutkan menurut NILAInya, bukan menurut jumlah: 1..5 yang melompat-lompat
            tidak bisa dibaca sebagai sebaran. Skalanya pendek, jadi tak perlu diringkas. */}
        <Distribusi data={[...dist].sort((a, b) => Number(a[0]) - Number(b[0]))} total={total} batas={99} />
      </div>
    );
  }
  if (q.type === "choice" || q.type === "boolean" || q.type === "consent") {
    const dist = tally(values);
    return <Distribusi data={dist} total={total} />;
  }
  if (q.type === "wilayah") {
    const d = distribusiWilayah(values);
    // Peta sebaran per provinsi di atas, grafiknya tetap di bawah. Provinsi selalu;
    // kabupaten/kota menyusul bila pertanyaannya sampai tingkat itu. 38 provinsi dan ratusan
    // kabupaten/kota diringkas seperti distribusi lain — sisanya disebut jumlahnya dan bisa
    // dibuka.
    return (
      <div style={{ display: "grid", gap: 14 }}>
        <PetaWilayah values={values} kabKota={Boolean(d.kabKota)} />
        {d.kabKota ? (
          <>
            <SubJudul>Per provinsi</SubJudul>
            <Distribusi data={d.provinsi} total={total} />
            <SubJudul>Per kabupaten/kota</SubJudul>
            <Distribusi data={d.kabKota} total={d.kabKota.reduce((n, [, c]) => n + c, 0)} />
          </>
        ) : (
          <Distribusi data={d.provinsi} total={total} />
        )}
      </div>
    );
  }
  if (q.type === "multichoice") {
    return (
      <div>
        <div style={{ color: theme.textMuted, fontSize: 11.5, marginBottom: 8 }}>
          Satu responden boleh memilih lebih dari satu, jadi persentasenya bisa berjumlah lebih dari 100%.
        </div>
        <Distribusi data={distribusiPilihanGanda(q, values)} total={total} />
      </div>
    );
  }
  // text / image: tampilkan beberapa contoh
  return (
    <div style={{ display: "grid", gap: 6 }}>
      {values.slice(0, 8).map((v, i) => (
        <div
          key={i}
          style={{
            background: theme.surfaceAlt,
            borderRadius: 8,
            padding: "7px 11px",
            fontSize: 12.5,
            color: theme.text,
          }}
        >
          {v}
        </div>
      ))}
      {values.length > 8 ? (
        <div style={{ color: theme.textMuted, fontSize: 12 }}>
          …dan {values.length - 8} jawaban lain (lihat export untuk lengkap).
        </div>
      ) : null}
    </div>
  );
}

// Pemeriksaan wilayah dari lokasi yang dibagikan: apakah responden benar-benar berada di
// provinsi yang ia sebut, dan di mana saja mereka tersebar.
function KartuLokasi({ lokasi }) {
  const { diminta, dibagikan, status } = lokasi;
  const persen = (n, dari) => (dari ? Math.round((n / dari) * 100) : 0);
  const statusTampil = URUTAN_STATUS.filter((s) => status[s]).map((s) => [labelStatusLokasi(s), status[s]]);
  return (
    <Card title="Lokasi Responden" style={{ marginBottom: 16 }}>
      <div style={{ marginBottom: 16 }}>
        <StatStrip
          items={[
            { label: "Dimintai lokasi", value: diminta, tone: "blue" },
            { label: `Membagikan (${persen(dibagikan, diminta)}%)`, value: dibagikan, tone: "purple" },
            { label: "Sesuai provinsinya", value: status.sesuai, tone: "green" },
            { label: "Beda provinsi", value: status["tidak-sesuai"], tone: "red" },
          ]}
        />
      </div>
      <div style={{ display: "grid", gap: 18 }}>
        <div style={{ display: "grid", gap: 14 }}>
          <SubJudul>Pemeriksaan wilayah</SubJudul>
          <Distribusi data={statusTampil} total={diminta} />
          <div style={{ fontSize: 11.5, color: theme.textMuted, lineHeight: 1.5, maxWidth: 560 }}>
            Provinsi lokasi dibandingkan dengan provinsi yang disebut responden.
            {status["tidak-sesuai"]
              ? ' "Beda provinsi" belum tentu salah — responden bisa sedang bepergian — tapi layak diperiksa ulang (Survei → Respons → tab Beda provinsi).'
              : ""}
          </div>
        </div>
        {dibagikan ? (
          <>
            <div style={{ display: "grid", gap: 14 }}>
              <SubJudul>Peta sebaran</SubJudul>
              <PetaSebaran titik={lokasi.titik} perProvinsi={lokasi.perProvinsi} />
            </div>
            <div style={{ display: "grid", gap: 14 }}>
              <SubJudul>Provinsi lokasi</SubJudul>
              <Distribusi data={lokasi.distribusiProvinsi} total={dibagikan} />
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}

function SubJudul({ children }) {
  return <div style={{ fontSize: 12, fontWeight: 700, color: theme.textMuted, marginBottom: -6 }}>{children}</div>;
}

function Stat({ label, value }) {
  return (
    <div>
      <div style={{ fontSize: 11.5, color: theme.textMuted }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: theme.text }}>{value}</div>
    </div>
  );
}
