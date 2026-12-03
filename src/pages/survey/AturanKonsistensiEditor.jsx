import { useRef, useState } from "react";
import { Button, Input, Textarea, Select, Badge, theme, card } from "../../lib/ui";
import {
  MAKS_ATURAN_KONSISTENSI,
  MAKS_NAMA_ATURAN,
  aturanKosong,
  galatAturanKonsistensi,
  pertanyaanAturan,
  pilihanJawaban,
  pilihanTakTerpakai,
  samakan,
  saranAturan,
} from "../../lib/aturanKonsistensi";

// Penyunting aturan asesmen konsistensi jawaban — dipakai builder survei. Penilaiannya di backend
// (lib/asesmenKonsistensi.ts); di sini aturannya disusun, diusulkan dari pertanyaan, dan diperiksa.

const JENIS = {
  pasangan: {
    label: "Pasangan jawaban",
    jelas: "Ditandai bila SEMUA syarat di bawah terpenuhi sekaligus.",
  },
  "pilihan-sama": {
    label: "Pilihan berlapis",
    jelas:
      "Ditandai bila respondennya berganti pilihan, padahal kedua pilihan itu ditawarkan di kedua pertanyaan. Dihitung satu pelanggaran walau berganti berkali-kali.",
  },
  selisih: {
    label: "Jarak skor",
    jelas: "Ditandai bila kedua skor berjarak terlalu jauh.",
  },
  rentang: {
    label: "Angka wajar",
    jelas: "Ditandai bila angkanya di luar batas ini, atau jawaban yang diketik tidak memuat angka.",
  },
};
const ringkas = (t, n = 70) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const duaKolom = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10 };
const teksPilihan = (p) => p.map((g) => g.join(" = ")).join("\n");
const bacaPilihan = (t) =>
  t
    .split("\n")
    .map((b) =>
      b
        .split("=")
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .filter((g) => g.length);

function PilihPertanyaan({ label, value, onChange, questions, boleh }) {
  const ada = !value || questions.some((q) => q.id === value);
  return (
    <Select
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={ada ? undefined : "Pertanyaan ini sudah dihapus — pilih yang lain."}
      options={[
        { value: "", label: "Pilih pertanyaan…" },
        ...(ada ? [] : [{ value, label: "(pertanyaan dihapus)" }]),
        ...questions.flatMap((q, i) =>
          boleh(q) || q.id === value ? [{ value: q.id, label: `${i + 1}. ${ringkas(q.text)}` }] : [],
        ),
      ]}
    />
  );
}

// Kotak centang sengaja di dalam <div>, bukan Field: Field membungkus isinya dengan <label>.
function Centang({ daftar, dipilih, onChange }) {
  return (
    <div style={{ display: "grid", gap: 6, marginBottom: 14 }}>
      {daftar.map(({ nilai, label }) => (
        <label
          key={nilai}
          style={{
            display: "flex",
            gap: 8,
            alignItems: "flex-start",
            fontSize: 13,
            color: theme.text,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={dipilih.includes(nilai)}
            onChange={(e) => onChange(e.target.checked ? [...dipilih, nilai] : dipilih.filter((x) => x !== nilai))}
            style={{ marginTop: 2, accentColor: theme.primary, flexShrink: 0 }}
          />
          <span style={{ lineHeight: 1.45, overflowWrap: "anywhere" }}>{label}</span>
        </label>
      ))}
    </div>
  );
}

const TAK_DINILAI = new Set(["image", "phone", "date", "wilayah"]);

function SyaratEditor({ s, nomor, questions, onChange, onHapus }) {
  const q = questions.find((x) => x.id === s.pertanyaan);
  const pilihan = pilihanJawaban(q);
  // Jawaban yang dipilih tetapi sudah tidak ada di daftar pilihan (tulisannya diubah) tetap
  // ditampilkan: kalau disembunyikan, aturannya diam-diam tidak pernah kena.
  const kini = (n) => pilihan?.find((p) => samakan(p) === samakan(n))?.trim();
  const hilang = pilihan ? (s.nilai || []).filter((n) => !kini(n)) : [];
  // Disamakan dengan ejaan pilihan sekarang: spasi ganda atau huruf besar yang berbeda bukan jawaban lain.
  const dipilih = [...new Set((s.nilai || []).map((n) => kini(n) ?? n))];
  return (
    <div style={{ borderLeft: `3px solid ${theme.border}`, paddingLeft: 12, marginBottom: 6 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <PilihPertanyaan
            label={nomor ? "DAN pertanyaan" : "Bila pertanyaan"}
            value={s.pertanyaan}
            questions={questions}
            boleh={(x) => !TAK_DINILAI.has(x.type)}
            onChange={(id) => {
              const p = pilihanJawaban(questions.find((x) => x.id === id));
              onChange(p ? { pertanyaan: id, nilai: [] } : { pertanyaan: id, min: "", maks: "" });
            }}
          />
        </div>
        {onHapus ? (
          <Button
            variant="ghost"
            size="sm"
            icon="trash"
            title="Hapus syarat ini"
            onClick={onHapus}
            style={{ marginTop: 22 }}
          />
        ) : null}
      </div>
      {q ? (
        <Select
          aria-label="Cara membandingkan jawaban"
          value={s.bukan ? "bukan" : "ya"}
          onChange={(e) => onChange({ ...s, bukan: e.target.value === "bukan" })}
          options={[
            { value: "ya", label: pilihan ? "dijawab salah satu dari" : "bernilai antara" },
            { value: "bukan", label: pilihan ? "dijawab SELAIN (penolakan tidak dihitung)" : "bernilai DI LUAR" },
          ]}
        />
      ) : null}
      {q && pilihan ? (
        <Centang
          daftar={[
            ...pilihan.map((p) => ({ nilai: p.trim(), label: p })),
            ...hilang.map((p) => ({ nilai: p, label: `${p} — sudah tidak ada di pilihan pertanyaan ini` })),
          ]}
          dipilih={dipilih}
          onChange={(nilai) => onChange({ pertanyaan: s.pertanyaan, bukan: s.bukan, nilai })}
        />
      ) : null}
      {q && !pilihan ? (
        <BatasAngka
          min={s.min ?? ""}
          maks={s.maks ?? ""}
          onChange={(b) =>
            onChange({ pertanyaan: s.pertanyaan, bukan: s.bukan, min: s.min ?? "", maks: s.maks ?? "", ...b })
          }
        />
      ) : null}
    </div>
  );
}

function BatasAngka({ min, maks, onChange }) {
  return (
    <div style={duaKolom}>
      <Input label="Paling kecil" inputMode="decimal" value={min} onChange={(e) => onChange({ min: e.target.value })} />
      <Input
        label="Paling besar"
        inputMode="decimal"
        value={maks}
        onChange={(e) => onChange({ maks: e.target.value })}
      />
    </div>
  );
}

function PilihanSama({ a, questions, onChange }) {
  // Teks yang sedang diketik disimpan apa adanya: diurai lalu disusun ulang di tiap ketikan akan
  // menelan spasi dan baris baru yang baru saja diketik.
  const [teks, setTeks] = useState(() => teksPilihan(a.pilihan));
  const takTerpakai = pilihanTakTerpakai(a, questions);
  return (
    <>
      <div style={{ fontSize: 12.5, fontWeight: 600, color: theme.text, marginBottom: 8 }}>
        Pertanyaan yang dibandingkan
      </div>
      <Centang
        daftar={[
          ...questions.flatMap((q, i) =>
            q.type === "choice" || a.pertanyaan.includes(q.id) ? [{ nilai: q.id, label: `${i + 1}. ${q.text}` }] : [],
          ),
          ...a.pertanyaan
            .filter((id) => !questions.some((q) => q.id === id))
            .map((id) => ({ nilai: id, label: "(pertanyaan dihapus)" })),
        ]}
        dipilih={a.pertanyaan}
        onChange={(pertanyaan) => onChange({ ...a, pertanyaan })}
      />
      <Textarea
        label="Pilihan yang dibandingkan (satu per baris)"
        value={teks}
        onChange={(e) => {
          setTeks(e.target.value);
          onChange({ ...a, pilihan: bacaPilihan(e.target.value) });
        }}
        placeholder={"Gibran Rakabuming = Gibran Rakabuming Raka\nPrabowo Subianto"}
        hint={
          'Tulis persis seperti di pertanyaannya. Nama yang ditulis berbeda digabung dengan "=". Jangan masukkan "Menolak menjawab" atau "Belum memutuskan".'
        }
      />
      {takTerpakai.length ? (
        <div style={{ color: theme.red, fontSize: 12, lineHeight: 1.5, marginTop: -6, marginBottom: 12 }}>
          Tidak dibandingkan karena tidak ada di sedikitnya dua pertanyaan yang dicentang:{" "}
          {takTerpakai.map((g) => g[0]).join(", ")}. Periksa ejaannya.
        </div>
      ) : null}
    </>
  );
}

const berangka = (q) => ["rating", "number", "text"].includes(q.type);

function IsiAturan({ a, questions, onChange }) {
  if (a.jenis === "pilihan-sama") return <PilihanSama a={a} questions={questions} onChange={onChange} />;
  if (a.jenis === "pasangan") {
    const setSyarat = (syarat) => onChange({ ...a, syarat });
    return (
      <>
        {a.syarat.map((s, i) => (
          <SyaratEditor
            key={i}
            s={s}
            nomor={i}
            questions={questions}
            onChange={(baru) => setSyarat(a.syarat.map((x, j) => (j === i ? baru : x)))}
            onHapus={a.syarat.length > 2 ? () => setSyarat(a.syarat.filter((_, j) => j !== i)) : null}
          />
        ))}
        {a.syarat.length < 6 ? (
          <Button variant="ghost" size="sm" icon="plus" onClick={() => setSyarat([...a.syarat, { pertanyaan: "" }])}>
            Tambah syarat
          </Button>
        ) : null}
      </>
    );
  }
  if (a.jenis === "selisih")
    return (
      <>
        {[0, 1].map((i) => (
          <PilihPertanyaan
            key={i}
            label={i ? "Dibandingkan dengan" : "Pertanyaan skor"}
            value={a.pertanyaan[i]}
            questions={questions}
            boleh={berangka}
            onChange={(id) => onChange({ ...a, pertanyaan: a.pertanyaan.map((x, j) => (j === i ? id : x)) })}
          />
        ))}
        <Input
          label="Ditandai bila berjarak paling sedikit"
          inputMode="decimal"
          value={a.min}
          onChange={(e) => onChange({ ...a, min: e.target.value })}
          placeholder="cth: 7"
        />
      </>
    );
  return (
    <>
      <PilihPertanyaan
        label="Pertanyaan"
        value={a.pertanyaan}
        questions={questions}
        boleh={berangka}
        onChange={(id) => onChange({ ...a, pertanyaan: id })}
      />
      <BatasAngka min={a.min} maks={a.maks} onChange={(b) => onChange({ ...a, ...b })} />
    </>
  );
}

function KartuAturan({ a, questions, onChange, onHapus }) {
  return (
    <div style={{ border: `1px solid ${theme.border}`, borderRadius: 11, padding: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
        <Badge tone="blue">{JENIS[a.jenis].label}</Badge>
        <Button variant="danger" size="sm" icon="trash" title="Hapus aturan ini" onClick={onHapus} />
      </div>
      <div style={{ fontSize: 12, color: theme.textMuted, lineHeight: 1.5, marginBottom: 10 }}>
        {JENIS[a.jenis].jelas}
      </div>
      <div style={{ ...duaKolom, gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))" }}>
        <Input
          label="Nama aturan"
          value={a.nama}
          maxLength={MAKS_NAMA_ATURAN}
          onChange={(e) => onChange({ ...a, nama: e.target.value })}
          placeholder="cth: Puas tetapi skor rendah"
          hint="Tampil di kolom Catatan Konsistensi."
        />
        <Select
          label="Bobot"
          value={a.bobot}
          onChange={(e) => onChange({ ...a, bobot: e.target.value })}
          options={[
            { value: "kuat", label: "Kuat — hampir pasti janggal" },
            { value: "lemah", label: "Lemah — bisa saja wajar" },
          ]}
        />
      </div>
      <IsiAturan a={a} questions={questions} onChange={onChange} />
    </div>
  );
}

function Usulan({ daftar, questions, penuh, onTambah }) {
  const nomor = (a) =>
    [...new Set(pertanyaanAturan(a))].map((id) => questions.findIndex((q) => q.id === id) + 1).sort((x, y) => x - y);
  return (
    <div style={{ background: theme.surfaceAlt, borderRadius: 11, padding: 12, marginBottom: 14 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <strong style={{ fontSize: 13, color: theme.text }}>Usulan dari pertanyaan survei ini</strong>
        <Button variant="secondary" size="sm" icon="plus" disabled={penuh} onClick={() => onTambah(daftar)}>
          Tambahkan semua ({daftar.length})
        </Button>
      </div>
      <div style={{ display: "grid", gap: 6 }}>
        {daftar.map((a) => (
          <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: theme.text, lineHeight: 1.45 }}>
              {a.nama}{" "}
              <span style={{ color: theme.textMuted }}>
                ({JENIS[a.jenis].label.toLowerCase()}, pertanyaan {nomor(a).join(", ")})
              </span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              icon="plus"
              title={`Tambahkan ${a.nama}`}
              disabled={penuh}
              onClick={() => onTambah([a])}
            />
          </div>
        ))}
      </div>
      <div style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 8, lineHeight: 1.5 }}>
        Usulan belum berlaku sebelum ditambahkan. Periksa isinya sebelum menyimpan survei.
      </div>
    </div>
  );
}

export function AturanKonsistensiEditor({ nilai, onChange, questions }) {
  const nomor = useRef(0);
  const idBaru = () => `k${Date.now()}-${++nomor.current}`;
  const usulan = saranAturan(questions, nilai);
  const galat = nilai.length ? galatAturanKonsistensi(nilai) : null;
  const penuh = nilai.length >= MAKS_ATURAN_KONSISTENSI;
  const tambah = (daftar) =>
    onChange([...nilai, ...daftar.map((a) => ({ ...a, id: idBaru() }))].slice(0, MAKS_ATURAN_KONSISTENSI));

  return (
    <div style={{ ...card, padding: 16, marginTop: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 6 }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: theme.text }}>Asesmen konsistensi jawaban</div>
        <Badge tone={nilai.length ? "blue" : "default"}>{nilai.length} aturan</Badge>
      </div>
      <div style={{ fontSize: 12.5, color: theme.textMuted, lineHeight: 1.55, marginBottom: 14 }}>
        Menandai respons yang jawabannya saling bertentangan. 2 pelanggaran kuat = <strong>Tidak konsisten</strong>; 1
        kuat atau 2 lemah = <strong>Perlu dicek</strong>. Tidak ada respons yang dibuang. Perubahan aturan langsung
        berlaku di Respons, Laporan, dan Excel; baris Google Sheets yang sudah ada baru ikut setelah{" "}
        <code>npm run lengkapi:sheets</code> dijalankan di server.
      </div>

      {usulan.length ? <Usulan daftar={usulan} questions={questions} penuh={penuh} onTambah={tambah} /> : null}

      {nilai.length ? (
        <div style={{ display: "grid", gap: 10, marginBottom: 14 }}>
          {nilai.map((a) => (
            <KartuAturan
              key={a.id}
              a={a}
              questions={questions}
              onChange={(baru) => onChange(nilai.map((x) => (x.id === a.id ? baru : x)))}
              onHapus={() => onChange(nilai.filter((x) => x.id !== a.id))}
            />
          ))}
        </div>
      ) : null}
      {galat ? <div style={{ color: theme.red, fontSize: 12.5, marginBottom: 10 }}>{galat}</div> : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {Object.entries(JENIS).map(([jenis, j]) => (
          <Button
            key={jenis}
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={penuh || !questions.length}
            onClick={() => onChange([...nilai, aturanKosong(jenis, idBaru())])}
          >
            {j.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
