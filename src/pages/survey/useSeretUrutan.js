import { useCallback, useEffect, useRef, useState } from "react";

// Menyeret butir daftar untuk mengubah urutannya — tanpa pustaka.
//
// Pointer events, bukan drag-and-drop bawaan peramban: yang bawaan tidak jalan di layar sentuh, dan
// daftar pertanyaan juga disusun dari ponsel. Yang diseret hanya PEGANGANNYA, supaya menggulir layar
// dengan jari dan menyeleksi teks pertanyaan tetap bekerja seperti biasa.
//
// Urutan baru diberikan sekali, saat dilepas. Selama diseret, daftar tidak disusun ulang; yang tampil
// hanya garis penanda tempat jatuhnya ("celah" ke-c = sebelum butir ke-c, c = jumlah → paling bawah).

const TEPI = 90; // jarak dari tepi layar yang mulai menggulir
const LAJU = 1.1; // piksel per milidetik di ujung tepi — menurut waktu, jadi sama di layar 60 maupun 144 Hz

// Celah tempat titik y jatuh, menurut tengah tiap butir. MURNI.
export function celahDari(kotak, y) {
  const i = kotak.findIndex((k) => y < k.top + k.height / 2);
  return i < 0 ? kotak.length : i;
}

// Urutan akhir butir `dari` bila dilepas di celah itu. MURNI.
export const tujuanCelah = (dari, celah) => (celah > dari ? celah - 1 : celah);

// Pembungkus terdekat yang bisa digulir; bila tidak ada, halamannya sendiri.
function penggulir(el) {
  for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement)
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  return document.scrollingElement || document.documentElement;
}

export function useSeretUrutan(onPindah) {
  const daftarRef = useRef(null);
  const labelRef = useRef(null);
  const berhentiRef = useRef(null); // membatalkan seretan yang sedang berjalan
  const onPindahRef = useRef(onPindah);
  useEffect(() => {
    onPindahRef.current = onPindah;
  });
  const [seret, setSeret] = useState(null); // { dari, celah }

  // Halaman ditutup di tengah seretan: jangan tinggalkan pendengar dan kursor "menggenggam".
  useEffect(() => () => berhentiRef.current?.(), []);

  const mulai = useCallback((e, dari) => {
    if (e.button !== 0 || berhentiRef.current || !daftarRef.current) return;
    e.preventDefault();
    const idPenunjuk = e.pointerId;
    const wadah = penggulir(daftarRef.current);
    const gayaLama = { userSelect: document.body.style.userSelect, cursor: document.body.style.cursor };
    Object.assign(document.body.style, { userSelect: "none", cursor: "grabbing" });
    let [x, y, celah, bingkai, tadi] = [e.clientX, e.clientY, dari, 0, performance.now()];

    const perbarui = () => {
      const kotak = [...(daftarRef.current?.children || [])].map((el) => el.getBoundingClientRect());
      const baru = celahDari(kotak, y);
      if (labelRef.current) labelRef.current.style.transform = `translate(${x + 16}px, ${y + 12}px)`;
      if (baru === celah) return;
      celah = baru;
      setSeret({ dari, celah });
    };
    const gulir = (kini) => {
      const selang = Math.min(50, Math.max(0, kini - tadi));
      tadi = kini;
      const atas = TEPI - y;
      const bawah = y - (window.innerHeight - TEPI);
      const dorong = atas > 0 ? -atas : bawah > 0 ? bawah : 0;
      if (dorong) {
        wadah.scrollTop += Math.max(-1, Math.min(1, dorong / TEPI)) * LAJU * selang;
        perbarui();
      }
      bingkai = requestAnimationFrame(gulir);
    };
    const gerak = (ev) => {
      if (ev.pointerId !== idPenunjuk) return;
      [x, y] = [ev.clientX, ev.clientY];
      perbarui();
    };
    const berhenti = () => {
      cancelAnimationFrame(bingkai);
      window.removeEventListener("pointermove", gerak);
      window.removeEventListener("pointerup", lepas);
      window.removeEventListener("pointercancel", batal);
      window.removeEventListener("keydown", tombol, true);
      Object.assign(document.body.style, gayaLama);
      berhentiRef.current = null;
      setSeret(null);
    };
    const lepas = (ev) => {
      if (ev.pointerId !== idPenunjuk) return;
      const ke = tujuanCelah(dari, celah);
      berhenti();
      if (ke !== dari) onPindahRef.current(dari, ke);
    };
    const batal = (ev) => ev.pointerId === idPenunjuk && berhenti();
    const tombol = (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      berhenti();
    };
    window.addEventListener("pointermove", gerak);
    window.addEventListener("pointerup", lepas);
    window.addEventListener("pointercancel", batal);
    window.addEventListener("keydown", tombol, true);
    berhentiRef.current = berhenti;
    setSeret({ dari, celah });
    bingkai = requestAnimationFrame(gulir);
    // Labelnya baru ada setelah render berikutnya.
    requestAnimationFrame(perbarui);
  }, []);

  return { daftarRef, labelRef, seret, mulai };
}
