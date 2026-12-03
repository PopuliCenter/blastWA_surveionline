import { useEffect, useMemo, useState, lazy, Suspense } from "react";
import { api, getToken, setToken } from "./lib/api";
import {
  theme,
  fontStack,
  card,
  Icon,
  Button,
  Input,
  PasswordInput,
  Modal,
  Notice,
  Loading,
  useIsMobile,
  temaTersimpan,
  pasangTema,
  gayaTersimpan,
  pasangGaya,
  buram,
} from "./lib/ui";
import { LegalModal } from "./lib/legal";
import { canSeePage } from "./lib/izinHalaman";
import { kosongkanDraf } from "./pages/chatbox/draf";
import ComingSoon from "./pages/ComingSoon"; // kecil & dipakai beberapa menu → biarkan statis

// Halaman berat dimuat saat dibuka saja (code-splitting) → bundle awal ringan di HP.
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Contacts = lazy(() => import("./pages/Contacts"));
const Chat = lazy(() => import("./pages/Chat"));
const Broadcast = lazy(() => import("./pages/Broadcast"));
const Templates = lazy(() => import("./pages/Templates"));
const Story = lazy(() => import("./pages/Story"));
const Surveys = lazy(() => import("./pages/Surveys"));
const Reports = lazy(() => import("./pages/Reports"));
const AutoReply = lazy(() => import("./pages/AutoReply"));
const AiAgent = lazy(() => import("./pages/AiAgent"));
const Sheets = lazy(() => import("./pages/Sheets"));
const Biaya = lazy(() => import("./pages/Biaya"));
const WhatsAppAccount = lazy(() => import("./pages/WhatsAppAccount"));
const InstagramAccount = lazy(() => import("./pages/InstagramAccount"));
const Webhook = lazy(() => import("./pages/Webhook"));
const Admin = lazy(() => import("./pages/Admin"));
const Log = lazy(() => import("./pages/Log"));

const NAV = [
  {
    group: "Utama",
    items: [
      { id: "dashboard", label: "Dashboard", icon: "dashboard" },
      { id: "wa-account", label: "Akun WhatsApp", icon: "whatsapp" },
      { id: "instagram", label: "Akun Instagram", icon: "instagram" },
      { id: "contacts", label: "Kontak", icon: "contacts" },
    ],
  },
  {
    group: "Pesan",
    items: [
      { id: "chat", label: "Chat", icon: "chat" },
      { id: "broadcast", label: "Broadcast", icon: "broadcast" },
      { id: "templates", label: "Template", icon: "template" },
      { id: "story", label: "Bahan Story", icon: "story" },
    ],
  },
  {
    group: "Survei",
    items: [
      { id: "surveys", label: "Survei", icon: "survey" },
      { id: "reports", label: "Laporan", icon: "report" },
    ],
  },
  {
    group: "Otomasi",
    items: [
      { id: "autoreply", label: "Auto Reply", icon: "autoreply" },
      { id: "ai", label: "Agen AI", icon: "ai" },
      { id: "sheets", label: "Google Sheets", icon: "sheet" },
      { id: "leads", label: "Daily Leads", icon: "leads", soon: true },
      { id: "invoice", label: "Biaya & Invoice", icon: "invoice" },
    ],
  },
  {
    group: "Sistem",
    items: [
      { id: "webhook", label: "Webhook", icon: "webhook" },
      { id: "log", label: "Log Galat", icon: "alert" },
      { id: "admin", label: "Admin", icon: "admin" },
    ],
  },
];

function LoginPage({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [legal, setLegal] = useState(null); // "privacy" | "terms" | null

  const handleLogin = async () => {
    setLoading(true);
    setError("");
    try {
      const { token, user } = await api.login(username.trim(), password);
      setToken(token);
      onLogin(user);
    } catch (e) {
      setError(e.message || "Login gagal.");
    } finally {
      setLoading(false);
    }
  };

  // Kaca hanya terlihat sebagai kaca bila ada yang dibiaskannya: dua cincin di belakang kartu,
  // mengulang bentuk cincin logo Populi. Sebagian besar badannya di luar kartu, supaya bidang di
  // belakang teks tetap tenang.
  const cincin = { position: "absolute", borderRadius: "50%", pointerEvents: "none" };
  const isianKaca = { background: theme.glassIsi };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: `linear-gradient(135deg, ${theme.primarySoft} 0%, ${theme.bg} 60%)`,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        padding: 24,
        fontFamily: fontStack,
        overflow: "hidden",
      }}
    >
      <div style={{ position: "relative", width: "100%", maxWidth: 410 }}>
        <div
          aria-hidden="true"
          style={{
            ...cincin,
            width: 250,
            height: 250,
            top: -96,
            right: -112,
            border: `44px solid ${theme.glassOranye}`,
          }}
        />
        <div
          aria-hidden="true"
          style={{ ...cincin, width: 300, height: 300, bottom: -118, left: -196, background: theme.glassBiru }}
        />
        <div
          style={{
            ...card,
            position: "relative",
            padding: "36px 32px 28px",
            background: theme.glass,
            border: `1px solid ${theme.glassLine}`,
            boxShadow: theme.shadowFloat,
            backdropFilter: "blur(22px) saturate(1.35)",
            WebkitBackdropFilter: "blur(22px) saturate(1.35)",
          }}
        >
          <div style={{ textAlign: "center", marginBottom: 26 }}>
            <img src="/logopopuli.png" alt="Populi" style={{ height: 60, objectFit: "contain", marginBottom: 16 }} />
            <h1 style={{ margin: "0 0 6px", fontSize: 21, fontWeight: 700, color: theme.text }}>Populi WA Platform</h1>
            <p style={{ margin: 0, color: theme.textMuted, fontSize: 13 }}>Survei, broadcast, & automasi WhatsApp.</p>
          </div>
          <div onKeyDown={(e) => e.key === "Enter" && !loading && username && password && handleLogin()}>
            <Input
              label="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Masukkan username"
              style={isianKaca}
            />
            <PasswordInput
              label="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan password"
              style={isianKaca}
              error={error}
            />
          </div>
          <Button onClick={handleLogin} disabled={loading || !username || !password} style={{ width: "100%" }}>
            {loading ? "Memverifikasi..." : "Masuk"}
          </Button>
          <div
            style={{
              marginTop: 18,
              paddingTop: 14,
              borderTop: `1px solid ${theme.glassLine}`,
              fontSize: 11.5,
              color: theme.textMuted,
              textAlign: "center",
            }}
          >
            © 2026 Populi Center · v1.0.0
            <br />
            <span onClick={() => setLegal("privacy")} style={{ color: theme.primary, cursor: "pointer" }}>
              Kebijakan Privasi
            </span>
            {" · "}
            <span onClick={() => setLegal("terms")} style={{ color: theme.primary, cursor: "pointer" }}>
              Syarat &amp; Ketentuan
            </span>
          </div>
        </div>
      </div>
      {legal ? <LegalModal initialTab={legal} onClose={() => setLegal(null)} /> : null}
    </div>
  );
}

function Sidebar({
  active,
  setActive,
  currentUser,
  onLogout,
  onChangePassword,
  mobile,
  onClose,
  collapsed,
  onToggleCollapse,
  unread = 0,
}) {
  const mini = !mobile && collapsed;
  // Tiga keadaan, bukan dua. "Ikut sistem" adalah bawaannya dan harus bisa dituju kembali:
  // sekali pemakai memilih terang atau gelap, pilihan itu menang selamanya atas sistem, dan
  // tanpa jalan pulang satu-satunya cara membatalkannya adalah menghapus penyimpanan situs.
  const [tema, setTema] = useState(temaTersimpan);
  const temaBerikut = { sistem: "light", light: "dark", dark: "sistem" };
  const temaIkon = { sistem: "monitor", light: "sun", dark: "moon" };
  const temaNama = { sistem: "ikut sistem", light: "terang", dark: "gelap" };
  const gantiTema = () => {
    const v = temaBerikut[tema];
    pasangTema(v);
    setTema(v);
  };
  // Standar atau kaca; berlaku di terang maupun gelap.
  const [gaya, setGaya] = useState(gayaTersimpan);
  const gantiGaya = () => {
    const v = gaya === "kaca" ? "standar" : "kaca";
    pasangGaya(v);
    setGaya(v);
  };

  const asideStyle = mobile
    ? {
        width: "100%",
        background: "transparent", // warnanya dari laci pembungkusnya
        padding: "16px 14px",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        minHeight: "100vh",
      }
    : {
        width: mini ? 74 : 250,
        background: theme.melayang,
        borderRight: `1px solid ${theme.border}`,
        padding: mini ? "18px 10px" : "18px 14px",
        position: "sticky",
        top: 0,
        height: "100vh",
        boxSizing: "border-box",
        // Hanya daftar menu yang bergulir (lihat <nav>): nama, tema, gaya, dan Keluar harus selalu
        // terlihat, termasuk di layar pendek.
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        transition: "width .16s ease",
      };
  return (
    <aside style={asideStyle}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: mini ? "0 0 16px" : "0 8px 18px",
          justifyContent: mini ? "center" : "flex-start",
        }}
      >
        {!mini ? <img src="/logopopuli.png" alt="Populi" style={{ height: 30, objectFit: "contain" }} /> : null}
        {!mini && !mobile ? <div style={{ fontWeight: 800, fontSize: 16, color: theme.text }}>Populi</div> : null}
        {mobile ? (
          <>
            <div style={{ fontWeight: 800, fontSize: 16, color: theme.text }}>Populi</div>
            <button
              onClick={onClose}
              aria-label="Tutup menu"
              style={{
                marginLeft: "auto",
                border: "none",
                background: "transparent",
                cursor: "pointer",
                color: theme.textMuted,
                display: "flex",
              }}
            >
              <Icon name="close" size={22} />
            </button>
          </>
        ) : null}
        {!mobile ? (
          <button
            onClick={onToggleCollapse}
            aria-label={mini ? "Buka sidebar" : "Tutup sidebar"}
            title={mini ? "Buka sidebar" : "Tutup sidebar"}
            style={{
              marginLeft: mini ? 0 : "auto",
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: theme.textMuted,
              display: "flex",
              padding: 2,
            }}
          >
            <Icon name="sidebar" size={20} />
          </button>
        ) : null}
      </div>
      <nav style={mobile ? { flex: 1 } : { flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden" }}>
        {NAV.map((sec) => {
          const items = sec.items.filter((it) => canSeePage(currentUser.role, it.id));
          if (!items.length) return null;
          return (
            <div key={sec.group} style={{ marginBottom: mini ? 8 : 14 }}>
              {!mini ? (
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    letterSpacing: 0.6,
                    textTransform: "uppercase",
                    color: theme.textMuted,
                    padding: "0 10px 7px",
                  }}
                >
                  {sec.group}
                </div>
              ) : (
                <div style={{ height: 1, background: theme.border, margin: "0 6px 8px" }} />
              )}
              <div style={{ display: "grid", gap: 2 }}>
                {items.map((it) => {
                  const on = active === it.id;
                  return (
                    <button
                      key={it.id}
                      onClick={() => setActive(it.id)}
                      title={mini ? it.label : undefined}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 11,
                        width: "100%",
                        padding: mini ? "11px 0" : "9px 10px",
                        borderRadius: 9,
                        border: "none",
                        background: on ? theme.primarySoft : "transparent",
                        color: on ? theme.primary : theme.text,
                        fontWeight: on ? 600 : 500,
                        fontSize: 13.5,
                        textAlign: "left",
                        cursor: "pointer",
                        justifyContent: mini ? "center" : "flex-start",
                        position: "relative",
                      }}
                    >
                      <Icon name={it.icon} size={18} />
                      {!mini ? <span style={{ flex: 1 }}>{it.label}</span> : null}
                      {!mini && it.soon ? (
                        <span
                          style={{
                            fontSize: 9.5,
                            color: theme.yellow,
                            background: theme.yellowSoft,
                            padding: "2px 6px",
                            borderRadius: 6,
                            fontWeight: 700,
                          }}
                        >
                          SOON
                        </span>
                      ) : null}
                      {mini && it.soon ? (
                        <span
                          style={{
                            position: "absolute",
                            top: 6,
                            right: 12,
                            width: 6,
                            height: 6,
                            borderRadius: "50%",
                            background: theme.yellow,
                          }}
                        />
                      ) : null}
                      {/* Jumlah percakapan yang perlu dibalas */}
                      {!mini && it.id === "chat" && unread > 0 ? (
                        <span
                          title={`${unread} percakapan perlu dibalas`}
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
                          {unread > 99 ? "99+" : unread}
                        </span>
                      ) : null}
                      {mini && it.id === "chat" && unread > 0 ? (
                        <span
                          style={{
                            position: "absolute",
                            top: 6,
                            right: 12,
                            width: 8,
                            height: 8,
                            borderRadius: "50%",
                            background: theme.red,
                            border: `2px solid ${theme.surface}`,
                          }}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
      <div
        style={{
          borderTop: `1px solid ${theme.border}`,
          paddingTop: 12,
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexDirection: mini ? "column" : "row",
          flexWrap: mini ? "nowrap" : "wrap",
        }}
      >
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: "50%",
            background: theme.primary,
            color: "#fff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            flexShrink: 0,
          }}
        >
          {(currentUser.name || currentUser.username || "?").slice(0, 1).toUpperCase()}
        </div>
        {!mini ? (
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: theme.text,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {currentUser.name || currentUser.username}
            </div>
            <div style={{ fontSize: 11.5, color: theme.textMuted }}>{currentUser.role}</div>
          </div>
        ) : null}
        {/* Baris sendiri di bawah nama: empat ikon sebaris dengannya memeras nama jadi satu huruf. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexDirection: mini ? "column" : "row",
            ...(mini ? {} : { flexBasis: "100%", justifyContent: "space-between" }),
          }}
        >
          <button
            onClick={onChangePassword}
            title="Ganti password"
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: theme.textMuted,
              display: "flex",
            }}
          >
            <Icon name="settings" size={17} />
          </button>
          <button
            onClick={gantiTema}
            title={`Tampilan: ${temaNama[tema]}. Klik untuk ${temaNama[temaBerikut[tema]]}.`}
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: theme.textMuted,
              display: "flex",
            }}
          >
            <Icon name={temaIkon[tema]} size={17} />
          </button>
          <button
            onClick={gantiGaya}
            aria-pressed={gaya === "kaca"}
            title={gaya === "kaca" ? "Gaya: kaca. Klik untuk standar." : "Gaya: standar. Klik untuk kaca."}
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: gaya === "kaca" ? theme.primary : theme.textMuted,
              display: "flex",
            }}
          >
            <Icon name="layers" size={17} />
          </button>
          <button
            onClick={onLogout}
            title="Keluar"
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: theme.textMuted,
              display: "flex",
            }}
          >
            <Icon name="logout" size={18} />
          </button>
        </div>
      </div>
    </aside>
  );
}

export default function PopuliApp() {
  const [currentUser, setCurrentUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [active, setActive] = useState(() => localStorage.getItem("populi.activePage") || "dashboard");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("populi.sidebarCollapsed") === "1");
  const [showChangePw, setShowChangePw] = useState(false);
  const isMobile = useIsMobile();

  useEffect(() => {
    localStorage.setItem("populi.activePage", active);
  }, [active]);
  useEffect(() => {
    localStorage.setItem("populi.sidebarCollapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  useEffect(() => {
    if (!getToken()) {
      setAuthReady(true);
      return;
    }
    api
      .me()
      .then((r) => setCurrentUser(r.user))
      .catch(() => setToken(null))
      .finally(() => setAuthReady(true));
  }, []);

  useEffect(() => {
    const onLogout = () => {
      setCurrentUser(null);
      setActive("dashboard");
    };
    window.addEventListener("populi:logout", onLogout);
    return () => window.removeEventListener("populi:logout", onLogout);
  }, []);

  // Tutup drawer otomatis saat berpindah ke layar lebar
  useEffect(() => {
    if (!isMobile) setDrawerOpen(false);
  }, [isMobile]);

  // Keluar (atau sesi habis): draf balasan tidak boleh tertinggal untuk pemakai berikutnya.
  useEffect(() => {
    if (!currentUser) kosongkanDraf();
  }, [currentUser]);

  // Lencana menu Chat = angka tab "Perlu dibalas", disegarkan tiap 10 detik.
  const [unreadTotal, setUnreadTotal] = useState(0);
  useEffect(() => {
    if (!currentUser) return;
    let alive = true;
    const tick = () => {
      if (document.hidden) return; // jeda saat tab tak terlihat
      api
        .conversationsRingkas()
        .then((r) => {
          if (alive) setUnreadTotal(r?.reply || 0);
        })
        .catch(() => {});
    };
    tick();
    const id = setInterval(tick, 10000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [currentUser]);

  const logout = () => {
    setToken(null);
    setCurrentUser(null);
    setActive("dashboard");
  };
  const openChangePw = () => {
    setShowChangePw(true);
    setDrawerOpen(false);
  };
  const selectPage = (id) => {
    setActive(id);
    setDrawerOpen(false);
  };

  const pages = useMemo(
    () => ({
      dashboard: <Dashboard />,
      "wa-account": <WhatsAppAccount />,
      // Memegang kredensial Meta, jadi hanya superadmin (SUPERADMIN_PAGES) — sama seperti
      // wa-account, yang juga tidak dijaga ulang di sini karena canSeePage sudah mengalihkan.
      instagram: <InstagramAccount />,
      // readOnly diteruskan eksplisit lewat props (bukan global tersembunyi) — hanya dua
      // halaman ini yang boleh dilihat viewer sekaligus punya tombol pengubah data.
      contacts: <Contacts readOnly={currentUser?.role === "viewer"} />,
      chat: <Chat readOnly={currentUser?.role === "viewer"} />,
      broadcast: <Broadcast />,
      templates: <Templates />,
      story: <Story />,
      surveys: <Surveys />,
      reports: <Reports />,
      autoreply: <AutoReply />,
      ai: <AiAgent />,
      sheets: <Sheets />,
      invoice: <Biaya />,
      leads: (
        <ComingSoon
          title="Daily Leads"
          icon="leads"
          desc="Kumpulkan & kelola leads harian dari percakapan WhatsApp secara otomatis."
          features={["Tangkap leads dari chat", "Pipeline & status", "Ekspor ke CRM"]}
        />
      ),
      webhook: <Webhook />,
      log: currentUser?.role === "superadmin" ? <Log /> : <Dashboard />,
      admin: currentUser?.role === "superadmin" ? <Admin currentUser={currentUser} /> : <Dashboard />,
    }),
    [currentUser],
  );

  // Halaman aktif dipulihkan dari localStorage, jadi viewer bisa MENDARAT di halaman
  // terlarang tanpa mengklik apa pun — mis. tersimpan "sheets" dari sesi admin di
  // browser yang sama. Alihkan ke Dashboard.
  const activePage = canSeePage(currentUser?.role, active) ? active : "dashboard";

  if (!authReady)
    return (
      <div
        style={{
          minHeight: "100vh",
          background: theme.latar,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Loading />
      </div>
    );
  if (!currentUser) return <LoginPage onLogin={setCurrentUser} />;

  if (isMobile) {
    return (
      <div style={{ minHeight: "100vh", background: theme.latar, color: theme.text, fontFamily: fontStack }}>
        <header
          style={{
            position: "sticky",
            top: 0,
            zIndex: 40,
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "11px 14px",
            background: theme.melayangTebal,
            ...buram,
            borderBottom: `1px solid ${theme.border}`,
          }}
        >
          <button
            onClick={() => setDrawerOpen(true)}
            aria-label="Buka menu"
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              color: theme.text,
              display: "flex",
              padding: 2,
            }}
          >
            <Icon name="menu" size={24} />
          </button>
          <img src="/logopopuli.png" alt="Populi" style={{ height: 26, objectFit: "contain" }} />
          <div style={{ fontWeight: 800, fontSize: 15.5, color: theme.text }}>Populi</div>
        </header>

        {drawerOpen ? (
          <>
            <div
              onClick={() => setDrawerOpen(false)}
              style={{ position: "fixed", inset: 0, background: theme.overlay, zIndex: 50 }}
            />
            <div
              style={{
                position: "fixed",
                top: 0,
                left: 0,
                bottom: 0,
                width: 270,
                maxWidth: "84vw",
                background: theme.melayangTebal,
                ...buram,
                zIndex: 55,
                boxShadow: theme.shadowFloat,
                overflowY: "auto",
              }}
            >
              <Sidebar
                active={active}
                setActive={selectPage}
                currentUser={currentUser}
                onLogout={logout}
                onChangePassword={openChangePw}
                mobile
                onClose={() => setDrawerOpen(false)}
                unread={unreadTotal}
              />
            </div>
          </>
        ) : null}

        <main style={{ padding: "16px 14px", minWidth: 0 }}>
          <Suspense fallback={<Loading />}>{pages[activePage] || pages.dashboard}</Suspense>
        </main>
        {showChangePw ? <ChangePasswordModal onClose={() => setShowChangePw(false)} /> : null}
      </div>
    );
  }

  return (
    <div
      style={{ display: "flex", minHeight: "100vh", background: theme.latar, color: theme.text, fontFamily: fontStack }}
    >
      <Sidebar
        active={active}
        setActive={setActive}
        currentUser={currentUser}
        onLogout={logout}
        onChangePassword={openChangePw}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        unread={unreadTotal}
      />
      <main style={{ flex: 1, padding: "26px 30px", maxWidth: 1200, minWidth: 0, width: "100%" }}>
        <Suspense fallback={<Loading />}>{pages[activePage] || pages.dashboard}</Suspense>
      </main>
      {showChangePw ? <ChangePasswordModal onClose={() => setShowChangePw(false)} /> : null}
    </div>
  );
}

function ChangePasswordModal({ onClose }) {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setErr("");
    if (next.length < 8) return setErr("Password baru minimal 8 karakter.");
    if (next !== confirm) return setErr("Konfirmasi password tidak sama.");
    if (next === cur) return setErr("Password baru harus berbeda dari yang lama.");
    setSaving(true);
    try {
      await api.changePassword(cur, next);
      setOk(true);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Ganti Password" onClose={onClose} width={440} dirty={() => !ok && Boolean(cur || next || confirm)}>
      {ok ? (
        <div>
          <Notice kind="success">Password berhasil diganti. Gunakan password baru saat login berikutnya.</Notice>
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <Button onClick={onClose}>Tutup</Button>
          </div>
        </div>
      ) : (
        <div>
          <Notice>{err}</Notice>
          <PasswordInput label="Password lama" value={cur} onChange={(e) => setCur(e.target.value)} autoFocus />
          <PasswordInput
            label="Password baru (min. 8 karakter)"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <PasswordInput label="Ulangi password baru" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
            <Button variant="ghost" onClick={onClose}>
              Batal
            </Button>
            <Button onClick={submit} disabled={!cur || !next || !confirm || saving}>
              {saving ? "Menyimpan..." : "Simpan"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
