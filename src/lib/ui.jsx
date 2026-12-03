import { useCallback, useEffect, useId, useRef, useState } from "react";
import { confirmDialog, isConfirmOpen } from "./confirmBus";
import { isChanged, needsDiscardConfirm } from "./formGuard";

// ===== Tema =====
// Nilainya TIDAK ada di sini, melainkan di :root pada index.css. Objek ini hanya menunjuk
// ke variabel CSS, dan itulah yang membuat mode gelap mungkin: seluruh gaya komponen
// ditulis sebagai inline style, dan inline style tidak bisa menyatakan media query maupun
// keadaan tema. Dengan var(), mengganti satu atribut pada <html> sudah mengubah seluruh
// aplikasi — tanpa render ulang, tanpa kedipan, dan tanpa satu pun halaman perlu diubah.
//
// Konsekuensinya: nilai di sini tidak bisa dibaca atau dihitung dari JavaScript. Yang dulu
// ditulis `${theme.primary}33` untuk membuat garis tipis harus memakai token *Line di
// bawah; menempelkan alpha ke "var(--primary)" menghasilkan nilai tak sah dan gayanya
// hilang tanpa pesan apa pun.
export const theme = {
  bg: "var(--bg)",
  surface: "var(--surface)",
  surfaceAlt: "var(--surface-alt)",
  border: "var(--border)",
  text: "var(--text)",
  textMuted: "var(--text-muted)",
  primary: "var(--primary)",
  primarySoft: "var(--primary-soft)",
  green: "var(--green)",
  greenSoft: "var(--green-soft)",
  yellow: "var(--yellow)",
  yellowSoft: "var(--yellow-soft)",
  red: "var(--red)",
  redSoft: "var(--red-soft)",
  purple: "var(--purple)",
  purpleSoft: "var(--purple-soft)",
  // Garis tipis berwarna, menggantikan penggabungan hex + alpha.
  primaryLine: "var(--primary-line)",
  redLine: "var(--red-line)",
  greenLine: "var(--green-line)",
  yellowLine: "var(--yellow-line)",
  bubbleBot: "var(--bubble-bot)",
  bubbleOut: "var(--bubble-out)",
  overlay: "var(--overlay)",
  // Kaca buram (halaman login). Nilainya per tema di index.css, termasuk pengganti padatnya bagi
  // pemakai yang meminta transparansi dikurangi.
  glass: "var(--glass)",
  glassLine: "var(--glass-line)",
  glassIsi: "var(--glass-isi)",
  glassBiru: "var(--glass-biru)",
  glassOranye: "var(--glass-oranye)",
  shadowFloat: "var(--shadow-float)",
  // Lapisan yang berubah menjadi kaca pada gaya "kaca" dan padat pada gaya standar (index.css).
  // Pakai HANYA untuk yang mengambang; isi yang dibaca lama tetap `surface`.
  latar: "var(--latar)", // latar halaman
  melayang: "var(--melayang)", // sidebar
  melayangTebal: "var(--melayang-tebal)", // modal, laci & kepala ponsel: pekat, ada isi di baliknya
  garisMelayang: "var(--garis-melayang)",
  bilah: "var(--bilah)", // bilah lengket di atas isi yang bergulir
  kartu: "var(--kartu)", // kartu isi: sedikit tembus cahaya latar, tanpa blur
  garisKartu: "var(--garis-kartu)",
  kartuRingkas: "var(--kartu-ringkas)", // kartu angka — tanpa blur
  bayangMelayang: "var(--bayang-melayang)",
};

// Blur latar untuk lapisan di atas; "none" pada gaya standar. Elemen ber-backdrop-filter menjadi acuan
// bagi anak `position: fixed` di dalamnya, jadi jangan dipasang pada pembungkus yang merender Modal.
export const buram = { backdropFilter: "var(--buram)", WebkitBackdropFilter: "var(--buram)" };

// ===== Mode gelap =====
// Bawaannya gelap; "ikut sistem" adalah pilihan yang disimpan seperti yang lain. Bawaan ini juga
// tertulis di skrip index.html, yang memasangnya sebelum React dimuat — ubah keduanya.
const KUNCI_TEMA = "populi.tema";

export function temaTersimpan() {
  try {
    const v = localStorage.getItem(KUNCI_TEMA);
    return v === "light" || v === "sistem" ? v : "dark";
  } catch {
    return "dark";
  }
}

// Dipanggil sekali sedini mungkin (main.jsx) dan setiap kali pemakai mengganti pilihan.
export function pasangTema(mode) {
  const el = document.documentElement;
  if (mode === "dark" || mode === "light") el.setAttribute("data-theme", mode);
  else el.removeAttribute("data-theme"); // tanpa atribut → media query sistem yang berlaku
  try {
    localStorage.setItem(KUNCI_TEMA, mode);
  } catch {
    /* mode privat — pilihannya cukup berlaku untuk sesi ini */
  }
}

// ===== Gaya tampilan: standar | kaca =====
// Dipasang sedini mungkin oleh skrip di index.html; kunci dan bawaannya (kaca) harus sama.
const KUNCI_GAYA = "populi.gaya";

export function gayaTersimpan() {
  try {
    return localStorage.getItem(KUNCI_GAYA) === "standar" ? "standar" : "kaca";
  } catch {
    return "kaca";
  }
}

export function pasangGaya(gaya) {
  const el = document.documentElement;
  if (gaya === "kaca") el.setAttribute("data-gaya", "kaca");
  else el.removeAttribute("data-gaya");
  try {
    localStorage.setItem(KUNCI_GAYA, gaya);
  } catch {
    /* mode privat — pilihannya cukup berlaku untuk sesi ini */
  }
}

// Bayangan BERLAPIS, bukan satu bayangan datar. Cahaya nyata menghasilkan bayangan kontak
// yang rapat dan tajam ditambah bayangan ruang yang luas dan samar; satu lapis saja selalu
// terbaca sebagai stiker yang ditempel. Ketiganya sengaja nyaris tak terlihat sendiri-sendiri
// — yang dicari kedalaman, bukan efek.
export const card = {
  background: theme.kartu,
  border: `1px solid ${theme.garisKartu}`,
  borderRadius: 14,
  boxShadow: "var(--bayang-kartu)",
};

export const fontStack = "'Inter','Segoe UI',system-ui,sans-serif";

// ===== Ikon (stroke SVG) =====
export function Icon({ name, size = 18 }) {
  const c = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  };
  const I = {
    dashboard: (
      <svg {...c}>
        <rect x="3" y="3" width="7" height="9" rx="1" />
        <rect x="14" y="3" width="7" height="5" rx="1" />
        <rect x="14" y="12" width="7" height="9" rx="1" />
        <rect x="3" y="16" width="7" height="5" rx="1" />
      </svg>
    ),
    whatsapp: (
      <svg {...c}>
        <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5Z" />
        <path d="M8.5 9c0 4 2.5 6.5 6.5 6.5" />
      </svg>
    ),
    instagram: (
      <svg {...c}>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="0.5" fill="currentColor" />
      </svg>
    ),
    contacts: (
      <svg {...c}>
        <path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2" />
        <circle cx="10" cy="7" r="4" />
        <path d="M21 21v-2a4 4 0 0 0-3-3.9" />
      </svg>
    ),
    chat: (
      <svg {...c}>
        <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
      </svg>
    ),
    broadcast: (
      <svg {...c}>
        <circle cx="6" cy="12" r="2" />
        <path d="M11 8a6 6 0 0 1 0 8" />
        <path d="M14 5a10 10 0 0 1 0 14" />
      </svg>
    ),
    story: (
      <svg {...c}>
        <circle cx="12" cy="12" r="9" strokeDasharray="3 3" />
        <circle cx="12" cy="12" r="3.5" />
      </svg>
    ),
    survey: (
      <svg {...c}>
        <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
        <rect x="9" y="3" width="6" height="4" rx="1" />
        <path d="M9 12h6M9 16h4" />
      </svg>
    ),
    autoreply: (
      <svg {...c}>
        <path d="M9 17H7A4 4 0 0 1 7 9h1" />
        <path d="M15 7h2a4 4 0 0 1 0 8h-1" />
        <path d="M8 13h8" />
      </svg>
    ),
    leads: (
      <svg {...c}>
        <path d="M3 3v18h18" />
        <path d="M7 14l3-3 3 3 5-6" />
      </svg>
    ),
    ai: (
      <svg {...c}>
        <rect x="4" y="7" width="16" height="12" rx="3" />
        <path d="M12 7V4" />
        <circle cx="9" cy="13" r="1" fill="currentColor" />
        <circle cx="15" cy="13" r="1" fill="currentColor" />
      </svg>
    ),
    sheet: (
      <svg {...c}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 10h18M9 4v16M15 10v10" />
      </svg>
    ),
    invoice: (
      <svg {...c}>
        <path d="M6 2h9l4 4v16l-2-1-2 1-2-1-2 1-2-1-2 1V2Z" />
        <path d="M9 7h5M9 11h6M9 15h4" />
      </svg>
    ),
    webhook: (
      <svg {...c}>
        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
        <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
      </svg>
    ),
    monitor: (
      <svg {...c}>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M9 20h6M12 16v4" />
      </svg>
    ),
    // Dua lembar bertumpuk: gaya kaca.
    layers: (
      <svg {...c}>
        <rect x="3" y="3" width="12" height="12" rx="3" />
        <path d="M18 9a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-6a3 3 0 0 1-3-3" />
      </svg>
    ),
    sun: (
      <svg {...c}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    ),
    moon: (
      <svg {...c}>
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
      </svg>
    ),
    alert: (
      <svg {...c}>
        <path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
    ),
    settings: (
      <svg {...c}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h.1a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1Z" />
      </svg>
    ),
    admin: (
      <svg {...c}>
        <path d="M12 2 4 6v6c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6Z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
    plus: (
      <svg {...c}>
        <line x1="12" y1="5" x2="12" y2="19" />
        <line x1="5" y1="12" x2="19" y2="12" />
      </svg>
    ),
    edit: (
      <svg {...c}>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    ),
    trash: (
      <svg {...c}>
        <polyline points="3 6 5 6 21 6" />
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      </svg>
    ),
    search: (
      <svg {...c}>
        <circle cx="11" cy="11" r="7" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
    ),
    send: (
      <svg {...c}>
        <line x1="22" y1="2" x2="11" y2="13" />
        <polygon points="22 2 15 22 11 13 2 9 22 2" />
      </svg>
    ),
    refresh: (
      <svg {...c}>
        <polyline points="23 4 23 10 17 10" />
        <polyline points="1 20 1 14 7 14" />
        <path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15" />
      </svg>
    ),
    logout: (
      <svg {...c}>
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <polyline points="16 17 21 12 16 7" />
        <line x1="21" y1="12" x2="9" y2="12" />
      </svg>
    ),
    close: (
      <svg {...c}>
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    ),
    check: (
      <svg {...c}>
        <polyline points="20 6 9 17 4 12" />
      </svg>
    ),
    sparkle: (
      <svg {...c}>
        <path d="M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8Z" />
      </svg>
    ),
    upload: (
      <svg {...c}>
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="17 8 12 3 7 8" />
        <line x1="12" y1="3" x2="12" y2="15" />
      </svg>
    ),
    download: (
      <svg {...c}>
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" y1="15" x2="12" y2="3" />
      </svg>
    ),
    eye: (
      <svg {...c}>
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
    eyeOff: (
      <svg {...c}>
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </svg>
    ),
    sidebar: (
      <svg {...c}>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <line x1="9" y1="3" x2="9" y2="21" />
      </svg>
    ),
    up: (
      <svg {...c}>
        <polyline points="18 15 12 9 6 15" />
      </svg>
    ),
    down: (
      <svg {...c}>
        <polyline points="6 9 12 15 18 9" />
      </svg>
    ),
    menu: (
      <svg {...c}>
        <line x1="3" y1="6" x2="21" y2="6" />
        <line x1="3" y1="12" x2="21" y2="12" />
        <line x1="3" y1="18" x2="21" y2="18" />
      </svg>
    ),
    back: (
      <svg {...c}>
        <line x1="19" y1="12" x2="5" y2="12" />
        <polyline points="12 19 5 12 12 5" />
      </svg>
    ),
    report: (
      <svg {...c}>
        <line x1="3" y1="21" x2="21" y2="21" />
        <rect x="4" y="11" width="4" height="7" />
        <rect x="10" y="6" width="4" height="12" />
        <rect x="16" y="9" width="4" height="9" />
      </svg>
    ),
    template: (
      <svg {...c}>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <line x1="3" y1="9" x2="21" y2="9" />
        <line x1="9" y1="21" x2="9" y2="9" />
      </svg>
    ),
    image: (
      <svg {...c}>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="M21 15l-5-5L5 21" />
      </svg>
    ),
    grip: (
      <svg {...c} strokeWidth={2.6}>
        {[6, 12, 18].flatMap((y) => [
          <line key={`a${y}`} x1="9" y1={y} x2="9.01" y2={y} />,
          <line key={`b${y}`} x1="15" y1={y} x2="15.01" y2={y} />,
        ])}
      </svg>
    ),
    archive: (
      <svg {...c}>
        <rect x="3" y="4" width="18" height="5" rx="1" />
        <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" />
        <line x1="10" y1="13" x2="14" y2="13" />
      </svg>
    ),
    unarchive: (
      <svg {...c}>
        <rect x="3" y="4" width="18" height="5" rx="1" />
        <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" />
        <polyline points="9.5 14.5 12 12 14.5 14.5" />
        <line x1="12" y1="12" x2="12" y2="17" />
      </svg>
    ),
    copy: (
      <svg {...c}>
        <rect x="9" y="9" width="12" height="12" rx="2" />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </svg>
    ),
    doc: (
      <svg {...c}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="13" y2="17" />
      </svg>
    ),
    link: (
      <svg {...c}>
        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
        <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
      </svg>
    ),
    phone: (
      <svg {...c}>
        <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.6A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1L8 9.6a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.8.3 1.7.5 2.6.6a2 2 0 0 1 1.7 2Z" />
      </svg>
    ),
  };
  return I[name] || <span style={{ width: size, display: "inline-block" }} />;
}

export function Badge({ tone = "default", children }) {
  const map = {
    default: [theme.surfaceAlt, theme.textMuted],
    green: [theme.greenSoft, theme.green],
    yellow: [theme.yellowSoft, theme.yellow],
    red: [theme.redSoft, theme.red],
    blue: [theme.primarySoft, theme.primary],
    purple: [theme.purpleSoft, theme.purple],
  };
  const [bg, fg] = map[tone] || map.default;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "3px 9px",
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 600,
        background: bg,
        color: fg,
      }}
    >
      {children}
    </span>
  );
}

export function Button({ children, icon, variant = "primary", size = "md", ...props }) {
  const variants = {
    primary: { background: theme.primary, color: "#fff", border: "none" },
    secondary: { background: theme.surface, color: theme.text, border: `1px solid ${theme.border}` },
    ghost: { background: "transparent", color: theme.textMuted, border: "none" },
    danger: { background: theme.surface, color: theme.red, border: `1px solid ${theme.redSoft}` },
    success: { background: theme.green, color: "#fff", border: "none" },
  };
  const pad = size === "sm" ? "7px 11px" : "10px 15px";
  // Tombol ikon-saja (tanpa teks) butuh nama aksesibel untuk pembaca layar.
  const iconOnly = icon && (children === undefined || children === null || children === false);
  const a11y = iconOnly && !props["aria-label"] ? { "aria-label": props.title || icon } : {};
  return (
    <button
      {...props}
      {...a11y}
      style={{
        padding: pad,
        borderRadius: 9,
        fontSize: 13,
        fontWeight: 600,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 7,
        cursor: props.disabled ? "not-allowed" : "pointer",
        opacity: props.disabled ? 0.55 : 1,
        transition: "filter .15s, box-shadow .15s",
        fontFamily: fontStack,
        ...variants[variant],
        ...(props.style || {}),
      }}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
}

export function Field({ label, error, hint, children }) {
  return (
    <label style={{ display: "block", marginBottom: 14 }}>
      {label ? (
        <div style={{ fontSize: 12.5, color: theme.text, fontWeight: 600, marginBottom: 6 }}>{label}</div>
      ) : null}
      {children}
      {hint && !error ? <div style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 5 }}>{hint}</div> : null}
      {error ? <div style={{ color: theme.red, fontSize: 11.5, marginTop: 5 }}>{error}</div> : null}
    </label>
  );
}

const inputStyle = (error) => ({
  width: "100%",
  padding: "10px 12px",
  background: theme.surface,
  color: theme.text,
  border: `1px solid ${error ? theme.red : theme.border}`,
  borderRadius: 9,
  fontSize: 13.5,
  boxSizing: "border-box",
  fontFamily: fontStack,
  outline: "none",
});

export function Input({ label, error, hint, ...props }) {
  return (
    <Field label={label} error={error} hint={hint}>
      <input {...props} style={{ ...inputStyle(error), ...(props.style || {}) }} />
    </Field>
  );
}
// Input rahasia dengan tombol lihat/sembunyikan
export function PasswordInput({ label, error, hint, noAutofill, ...props }) {
  const [show, setShow] = useState(false);
  // noAutofill: cegah browser/password-manager mengisi & meng-generate field rahasia
  // (mis. Access Token vendor) secara otomatis. Trik readOnly-saat-load + autoComplete off.
  const [ro, setRo] = useState(Boolean(noAutofill));
  const guard = noAutofill
    ? {
        autoComplete: "off",
        autoCorrect: "off",
        autoCapitalize: "off",
        spellCheck: false,
        readOnly: ro,
        onFocus: (e) => {
          setRo(false);
          props.onFocus?.(e);
        },
        "data-lpignore": "true",
        "data-1p-ignore": true,
        "data-form-type": "other",
      }
    : {};
  return (
    <Field label={label} error={error} hint={hint}>
      <div style={{ position: "relative" }}>
        <input
          {...props}
          {...guard}
          type={show ? "text" : "password"}
          style={{ ...inputStyle(error), paddingRight: 42, ...(props.style || {}) }}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Sembunyikan" : "Tampilkan"}
          title={show ? "Sembunyikan" : "Tampilkan"}
          style={{
            position: "absolute",
            right: 6,
            top: "50%",
            transform: "translateY(-50%)",
            border: "none",
            background: "transparent",
            cursor: "pointer",
            color: theme.textMuted,
            display: "flex",
            padding: 5,
          }}
        >
          <Icon name={show ? "eyeOff" : "eye"} size={17} />
        </button>
      </div>
    </Field>
  );
}
export function Textarea({ label, error, hint, ...props }) {
  return (
    <Field label={label} error={error} hint={hint}>
      <textarea
        {...props}
        style={{ ...inputStyle(error), minHeight: 92, resize: "vertical", ...(props.style || {}) }}
      />
    </Field>
  );
}
// `hint` disertakan seperti pada Input. Tanpa itu, prop hint yang diteruskan pemanggil
// bocor ke elemen <select> sebagai atribut DOM tak dikenal: keterangannya tidak pernah
// tampil, dan React memperingatkannya di konsol — dua gejala yang mudah terlewat.
// Butir berisi `options` menjadi kelompok berjudul: { label: "Arsip 2026", options: [...] }.
export function Select({ label, error, hint, options, ...props }) {
  const butir = (o) => (
    <option key={o.value} value={o.value}>
      {o.label}
    </option>
  );
  return (
    <Field label={label} error={error} hint={hint}>
      <select {...props} style={{ ...inputStyle(error), cursor: "pointer", ...(props.style || {}) }}>
        {options.map((o) =>
          o.options ? (
            <optgroup key={`kelompok-${o.label}`} label={o.label}>
              {o.options.map(butir)}
            </optgroup>
          ) : (
            butir(o)
          ),
        )}
      </select>
    </Field>
  );
}

export function Toggle({ checked, onChange, label }) {
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
      <span
        role="switch"
        aria-checked={checked}
        aria-label={label || "Aktifkan/nonaktifkan"}
        tabIndex={0}
        onClick={() => onChange(!checked)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            onChange(!checked);
          }
        }}
        style={{
          width: 40,
          height: 23,
          borderRadius: 999,
          background: checked ? theme.green : "#cbd5e1",
          position: "relative",
          transition: "background .15s",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 2,
            left: checked ? 19 : 2,
            width: 19,
            height: 19,
            borderRadius: "50%",
            background: "#fff",
            transition: "left .15s",
            boxShadow: "0 1px 2px rgba(0,0,0,.2)",
          }}
        />
      </span>
      {label ? <span style={{ fontSize: 13, color: theme.text }}>{label}</span> : null}
    </label>
  );
}

// Segmented control / tab bar konsisten
export function Tabs({ tabs, active, onChange, style }) {
  return (
    <div
      style={{
        display: "inline-flex",
        gap: 4,
        background: theme.surfaceAlt,
        padding: 4,
        borderRadius: 11,
        flexWrap: "wrap",
        ...style,
      }}
    >
      {tabs.map((t) => {
        const on = active === t.id;
        return (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            style={{
              padding: "7px 15px",
              borderRadius: 8,
              border: "none",
              cursor: "pointer",
              fontWeight: 600,
              fontSize: 13,
              background: on ? theme.surface : "transparent",
              color: on ? theme.primary : theme.textMuted,
              boxShadow: on ? "0 1px 2px rgba(16,24,40,0.10)" : "none",
              transition: "all .15s",
            }}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

// Konfirmasi baku saat meninggalkan isian yang belum tersimpan. Dipakai Modal dan
// halaman builder supaya kalimatnya seragam di seluruh aplikasi.
export function confirmDiscard(opts = {}) {
  return confirmDialog({
    title: "Ada perubahan belum disimpan",
    message: "Kalau Anda keluar sekarang, perubahan itu hilang.",
    confirmText: "Keluar & buang",
    cancelText: "Lanjut mengisi",
    tone: "danger",
    icon: "close",
    confirmIcon: null,
    ...opts,
  });
}

// Elemen yang bisa menerima fokus di dalam sebuah wadah (untuk jebakan fokus modal).
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const focusablesIn = (el) =>
  el ? [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement) : [];

// Tumpukan modal — Esc hanya menutup yang paling atas (mis. FlowJsonModal di atas builder).
const modalStack = [];
// Kunci scroll halaman selama modal terbuka; dihitung agar modal bersarang tetap benar.
let scrollLocks = 0;
let prevBodyOverflow = "";

/**
 * Dialog dengan penutupan terjaga.
 *
 * @param dirty boolean | (() => boolean) — wajib diisi untuk modal berisi form.
 *              Kehadirannya menandai modal ini sebagai FORM, yang berakibat dua hal:
 *              (1) klik latar tidak menutupnya sama sekali — salah klik saat mengisi
 *                  form panjang tidak boleh membuang pekerjaan, sekalipun belum ada
 *                  yang diketik (menemukan lagi segmen & vendor yang tadi dipilih itu
 *                  tetap merepotkan);
 *              (2) tombol Esc dan ✕ meminta konfirmasi bila ada perubahan.
 *              Modal hanya-baca (pratinjau/laporan/penampil JSON) biarkan kosong —
 *              klik luar untuk menutup memang yang diharapkan di situ.
 * @param dismissible pengecualian: tetap bisa ditutup dengan klik latar walau punya
 *              `dirty`. Untuk panel detail yang kebetulan menyimpan draf kecil.
 */
export function Modal({ title, children, onClose, width = 600, dirty, dismissible }) {
  const isMobile = useIsMobile();
  const boxRef = useRef(null);
  const downOnOverlay = useRef(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const titleId = useId();
  const isForm = dirty !== undefined && !dismissible;

  const requestClose = useCallback(async () => {
    if (needsDiscardConfirm(dirtyRef.current) && !(await confirmDiscard({ confirmText: "Tutup & buang" }))) return;
    onClose?.();
  }, [onClose]);
  const closeRef = useRef(requestClose);
  closeRef.current = requestClose;

  // Daftar ke tumpukan modal, kunci scroll body, pasang Esc, dan kembalikan fokus saat tutup.
  useEffect(() => {
    const token = {};
    modalStack.push(token);
    if (scrollLocks++ === 0) {
      prevBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }

    const prevFocus = document.activeElement;
    // Arahkan fokus ke isian pertama bila ada; kalau tidak, ke kotak modal itu sendiri
    // (tombol tutup sengaja dilewati agar tidak jadi target fokus awal).
    const firstField = boxRef.current?.querySelector("input,select,textarea");
    (firstField || boxRef.current)?.focus?.({ preventScroll: true });

    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (isConfirmOpen()) return; // Esc itu untuk dialog konfirmasi, bukan modal di belakangnya
      if (modalStack[modalStack.length - 1] !== token) return; // bukan modal teratas
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      const i = modalStack.indexOf(token);
      if (i >= 0) modalStack.splice(i, 1);
      if (--scrollLocks === 0) document.body.style.overflow = prevBodyOverflow;
      prevFocus?.focus?.({ preventScroll: true });
    };
  }, []);

  // Jebakan fokus: Tab tidak boleh keluar dari modal.
  const onKeyDownTrap = (e) => {
    if (e.key !== "Tab") return;
    const list = focusablesIn(boxRef.current);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const overlay = isMobile ? { padding: 0, alignItems: "stretch" } : { padding: "6vh 16px", alignItems: "flex-start" };
  const box = isMobile
    ? { width: "100%", maxWidth: "100%", minHeight: "100vh", borderRadius: 0, padding: 20 }
    : { width: "100%", maxWidth: width, maxHeight: "86vh", padding: 22 };
  return (
    <div
      // Modal form (punya `dirty`) sengaja tidak menanggapi klik latar sama sekali.
      // Untuk modal hanya-baca, tutup hanya bila tekan DAN lepas sama-sama di latar —
      // supaya menyeret teks dari dalam lalu melepas di luar tidak ikut menutup.
      onMouseDown={(e) => {
        downOnOverlay.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (isForm) return;
        if (e.target === e.currentTarget && downOnOverlay.current) requestClose();
      }}
      onKeyDown={onKeyDownTrap}
      style={{
        position: "fixed",
        inset: 0,
        background: theme.overlay,
        display: "flex",
        justifyContent: "center",
        overflowY: "auto",
        zIndex: 60,
        // Blur dipasang di latar, bukan di kotaknya (lihat `buram`). Di ponsel modal memenuhi layar,
        // jadi tidak ada yang terlihat di baliknya.
        ...(isMobile ? {} : buram),
        ...overlay,
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{
          ...card,
          background: isMobile ? theme.surface : theme.melayangTebal,
          border: `1px solid ${theme.garisMelayang}`,
          boxShadow: theme.bayangMelayang,
          overflow: "auto",
          outline: "none",
          ...box,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
          <h3 id={titleId} style={{ margin: 0, fontSize: 17, color: theme.text }}>
            {title}
          </h3>
          <button
            onClick={requestClose}
            aria-label="Tutup"
            title="Tutup"
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: theme.textMuted,
              display: "flex",
            }}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: 16,
        alignItems: "flex-start",
        marginBottom: 22,
        flexWrap: "wrap",
      }}
    >
      <div>
        <h1 style={{ margin: 0, fontSize: 22, color: theme.text, fontWeight: 700 }}>{title}</h1>
        {subtitle ? <p style={{ color: theme.textMuted, margin: "5px 0 0", fontSize: 13.5 }}>{subtitle}</p> : null}
      </div>
      {actions ? <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{actions}</div> : null}
    </div>
  );
}

export function StatCard({ label, value, note, tone = "blue", icon }) {
  const map = {
    blue: [theme.primarySoft, theme.primary],
    green: [theme.greenSoft, theme.green],
    yellow: [theme.yellowSoft, theme.yellow],
    purple: [theme.purpleSoft, theme.purple],
  };
  const [bg, fg] = map[tone] || map.blue;
  return (
    <div style={{ ...card, background: theme.kartuRingkas, border: `1px solid ${theme.garisMelayang}`, padding: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div style={{ color: theme.textMuted, fontSize: 12.5, fontWeight: 500, minWidth: 0 }}>{label}</div>
        {icon ? (
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              background: bg,
              color: fg,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name={icon} size={14} />
          </span>
        ) : null}
      </div>
      <div
        style={{
          fontSize: 23,
          fontWeight: 700,
          color: theme.text,
          marginTop: 5,
          lineHeight: 1.2,
          letterSpacing: "-0.02em",
        }}
      >
        {value}
      </div>
      {note ? <div style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 4 }}>{note}</div> : null}
    </div>
  );
}

const TONE_FG = {
  default: theme.text,
  blue: theme.primary,
  green: theme.green,
  yellow: theme.yellow,
  red: theme.red,
  purple: theme.purple,
};

/**
 * Deret angka ringkas — versi padat dari StatCard untuk dipakai BERULANG di dalam
 * daftar (mis. tiap baris riwayat blast). StatCard terlalu tinggi kalau diulang;
 * pakai itu hanya untuk ringkasan sekali di atas halaman.
 *
 * @param items [{ label, value, tone }]
 * @param min lebar minimum tiap kolom. Bawaan 120 supaya empat angka jatuh rapi
 *            jadi 2×2 di layar ponsel, bukan 3+1 dengan satu sel kosong.
 */
export function StatStrip({ items, min = 120 }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(auto-fit,minmax(${min}px,1fr))`,
        gap: 1, // celah 1px di atas latar border → jadi garis pemisah rambut
        background: theme.border,
        borderRadius: 10,
        overflow: "hidden",
      }}
    >
      {items.map((it) => (
        <div key={it.label} style={{ background: theme.surfaceAlt, padding: "9px 12px" }}>
          <div
            style={{
              fontSize: 18,
              fontWeight: 700,
              lineHeight: 1.25,
              letterSpacing: "-0.02em",
              color: TONE_FG[it.tone] || TONE_FG.default,
            }}
          >
            {it.value}
          </div>
          <div style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 2 }}>{it.label}</div>
        </div>
      ))}
    </div>
  );
}

// bodyStyle: gaya tambahan untuk wadah isi. Dipakai bila isi kartu perlu jadi kolom
// flex — mis. agar baris tombol bisa didorong ke dasar kartu dengan marginTop:"auto".
export function Card({ title, actions, children, pad = 18, style, bodyStyle }) {
  return (
    <div style={{ ...card, ...style }}>
      {title || actions ? (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: `14px ${pad}px`,
            borderBottom: `1px solid ${theme.border}`,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 15, color: theme.text }}>{title}</h3>
          {actions}
        </div>
      ) : null}
      <div style={{ padding: pad, ...bodyStyle }}>{children}</div>
    </div>
  );
}

export function Notice({ kind = "error", children }) {
  if (!children) return null;
  const map = {
    error: [theme.redSoft, theme.red],
    success: [theme.greenSoft, theme.green],
    // Untuk hasil yang berhasil TAPI belum berarti beres — mis. sambungan provider AI
    // sehat sementara agennya sendiri masih nonaktif. Hijau akan terbaca sebagai lampu
    // hijau yang menyesatkan, merah berlebihan karena tak ada yang gagal.
    warning: [theme.yellowSoft, theme.yellow],
    info: [theme.primarySoft, theme.primary],
  };
  const [bg, fg] = map[kind] || map.error;
  return (
    <div style={{ background: bg, color: fg, borderRadius: 9, padding: "10px 13px", marginBottom: 14, fontSize: 13 }}>
      {children}
    </div>
  );
}

export function Loading({ children = "Memuat..." }) {
  return <div style={{ color: theme.textMuted, padding: 28, textAlign: "center", fontSize: 13.5 }}>{children}</div>;
}

export function Empty({ icon = "survey", title = "Belum ada data", note }) {
  return (
    <div style={{ textAlign: "center", padding: "40px 20px", color: theme.textMuted }}>
      <div
        style={{
          width: 48,
          height: 48,
          borderRadius: 12,
          background: theme.surfaceAlt,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: theme.textMuted,
          marginBottom: 12,
        }}
      >
        <Icon name={icon} size={22} />
      </div>
      <div style={{ color: theme.text, fontWeight: 600, fontSize: 14 }}>{title}</div>
      {note ? <div style={{ fontSize: 13, marginTop: 4 }}>{note}</div> : null}
    </div>
  );
}

// Hook media query reaktif — true bila viewport cocok dengan query
export function useMediaQuery(query) {
  const get = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

// True bila layar selebar ponsel (≤ 768px)
export function useIsMobile(breakpoint = 768) {
  return useMediaQuery(`(max-width: ${breakpoint}px)`);
}

// Hook pemuat data: loader stabil (useCallback) → fetch otomatis + reload()
export function useLoader(loader) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Hanya permintaan TERAKHIR yang dipakai: berpindah saringan dengan cepat bisa membuat jawaban
  // saringan sebelumnya tiba belakangan.
  const giliran = useRef(0);
  const reload = useCallback(() => {
    const ini = ++giliran.current;
    const terakhir = () => ini === giliran.current;
    setLoading(true);
    return loader()
      .then((d) => {
        if (terakhir()) {
          setData(d);
          setError("");
        }
        return d;
      })
      .catch((e) => {
        if (terakhir()) setError(e.message || "Gagal memuat");
      })
      .finally(() => {
        if (terakhir()) setLoading(false);
      });
  }, [loader]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, loading, error, reload, setData };
}

// Penanda "ada perubahan belum tersimpan": bandingkan isi form sekarang dengan
// snapshot saat komponen pertama dirender. Hasilnya dipasang ke prop `dirty` milik Modal.
//   const dirty = useDirty(f);
//   <Modal dirty={dirty} …>
export function useDirty(value) {
  const initial = useRef(value); // useRef hanya memakai argumen pada render pertama
  return useCallback(() => isChanged(value, initial.current), [value]);
}

// Hook seleksi banyak item (pilih untuk hapus massal)
export function useSelection() {
  const [ids, setIds] = useState(() => new Set());
  const toggle = (id) =>
    setIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setAll = (list) => setIds(new Set(list));
  const clear = () => setIds(new Set());
  return { ids, has: (id) => ids.has(id), size: ids.size, toggle, setAll, clear, list: () => [...ids] };
}

export function Checkbox({ checked, onChange, onClick }) {
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      onClick={onClick}
      style={{ width: 16, height: 16, cursor: "pointer", accentColor: theme.primary, flexShrink: 0 }}
    />
  );
}

// Bar aksi massal — muncul saat ada item terpilih
// `actions`: tombol tambahan (mis. Unduh) yang tampil sebelum tombol Hapus.
// `onDelete` opsional — ada daftar yang boleh diekspor tapi tidak boleh dihapus massal.
export function BulkBar({ count, total, allSelected, onToggleAll, onClear, onDelete, actions, noun = "item", busy }) {
  if (!count) return null;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "9px 13px",
        background: theme.primarySoft,
        border: `1px solid ${theme.primaryLine}`,
        borderRadius: 10,
        marginBottom: 12,
        flexWrap: "wrap",
      }}
    >
      <span style={{ fontSize: 13, fontWeight: 700, color: theme.primary }}>
        {count} {noun} dipilih
      </span>
      {onToggleAll ? (
        <button
          onClick={onToggleAll}
          style={{
            border: "none",
            background: "transparent",
            color: theme.primary,
            fontSize: 12.5,
            fontWeight: 600,
            cursor: "pointer",
            textDecoration: "underline",
          }}
        >
          {allSelected ? "Batalkan semua" : `Pilih semua (${total})`}
        </button>
      ) : null}
      <button
        onClick={onClear}
        style={{ border: "none", background: "transparent", color: theme.textMuted, fontSize: 12.5, cursor: "pointer" }}
      >
        Bersihkan
      </button>
      <div style={{ display: "flex", gap: 8, marginLeft: "auto", flexWrap: "wrap" }}>
        {actions}
        {onDelete ? (
          <Button variant="danger" size="sm" icon="trash" onClick={onDelete} disabled={busy}>
            {busy ? "Menghapus..." : `Hapus ${count}`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// Baris paginasi di kaki daftar. Diangkat dari halaman Kontak saat halaman Log Galat
// membutuhkan pola yang sama — daftar panjang yang harus di-scroll terus itu bukan
// sekadar tidak nyaman, ia membuat entri lama praktis tak terjangkau.
//
// `start` dihitung pemanggil karena hanya dia yang tahu apakah datanya dipotong di server
// (indeks global) atau di klien.
export function Pagination({ page, pageCount, pageSize, pageSizes, total, start, onPage, onPageSize, noun = "item" }) {
  if (!total) return null;
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 10,
        flexWrap: "wrap",
        padding: "12px 18px",
        borderTop: `1px solid ${theme.border}`,
      }}
    >
      <div style={{ fontSize: 12.5, color: theme.textMuted }}>
        Menampilkan {start + 1}–{Math.min(start + pageSize, total)} dari {total} {noun}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {pageSizes?.length ? (
          <select
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
            aria-label="Jumlah per halaman"
            style={{
              padding: "6px 9px",
              border: `1px solid ${theme.border}`,
              borderRadius: 8,
              background: theme.surface,
              color: theme.text,
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            {pageSizes.map((n) => (
              <option key={n} value={n}>
                {n} / halaman
              </option>
            ))}
          </select>
        ) : null}
        <Button variant="secondary" size="sm" onClick={() => onPage(page - 1)} disabled={page <= 1}>
          Sebelumnya
        </Button>
        <span style={{ fontSize: 12.5, color: theme.textMuted, minWidth: 78, textAlign: "center" }}>
          Hal. {page} / {pageCount}
        </span>
        <Button variant="secondary" size="sm" onClick={() => onPage(page + 1)} disabled={page >= pageCount}>
          Berikutnya
        </Button>
      </div>
    </div>
  );
}

export function fmtDate(d) {
  try {
    return new Date(d).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return String(d);
  }
}
