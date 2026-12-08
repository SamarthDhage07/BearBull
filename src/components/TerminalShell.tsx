"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useBearBull } from "./BearBullProvider";
import { CreativeParallaxOverlay } from "./CreativeParallaxOverlay";
import { ParallaxIntro } from "./ParallaxIntro";
import { formatINR } from "@/lib/format";

const FEATURES_ITEMS = [
  {
    href: "/terminal",
    num: "01 //",
    title: "Live Trading Terminal",
    desc: "Price-Time FIFO book, OHLCV candles & trade tape.",
  },
  {
    href: "/agents",
    num: "02 //",
    title: "11 Agent Archetypes",
    desc: "Market makers, momentum, OU reversion & spoofers.",
  },
  {
    href: "/markets",
    num: "03 //",
    title: "Markets & Order Ticket",
    desc: "Persistent MySQL equities, depth & live execution.",
  },
  {
    href: "/benchmarks",
    num: "04 //",
    title: "Systems Benchmark",
    desc: "Array+Bitmap vs Red-Black Tree tail latency profiling.",
  },
  {
    href: "/shocks",
    num: "05 //",
    title: "Shock Simulator",
    desc: "Flash crashes, liquidity withdrawal & news surges.",
  },
  {
    href: "/report",
    num: "06 //",
    title: "Scientific Report",
    desc: "Automated hypothesis, empirical results & PDF export.",
  },
];

export function TerminalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    dbHealth,
    user,
    wallet,
    authModalOpen,
    openAuthModal,
    closeAuthModal,
    authMode,
    setAuthMode,
    refreshSession,
    logout,
    latestRecord,
    sim,
    injectShock,
  } = useBearBull();

  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [orbEnabled, setOrbEnabled] = useState(true);

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMsg, setAuthMsg] = useState<{ text: string; ok: boolean } | null>(
    null
  );
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const [showChangePw, setShowChangePw] = useState(false);
  const [currPw, setCurrPw] = useState("");
  const [newPw, setNewPw] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("bearbull_orb_enabled");
      if (saved !== null) setOrbEnabled(saved === "true");
    } catch {
      // ignore
    }
  }, []);

  const toggleOrb = () => {
    setOrbEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("bearbull_orb_enabled", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
        setFeaturesOpen(false);
        closeAuthModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeAuthModal]);

  const commands = useMemo(
    () => [
      { name: "🏠 Home Overview Page", run: () => router.push("/") },
      {
        name: "📈 Live Trading Terminal (Exchange)",
        run: () => router.push("/terminal"),
      },
      {
        name: "🤖 11 Agent Archetypes & Strategy Lab",
        run: () => router.push("/agents"),
      },
      {
        name: "⚡ LOB Data Structure Benchmark Lab",
        run: () => router.push("/benchmarks"),
      },
      { name: "💥 Market Shock Simulator", run: () => router.push("/shocks") },
      {
        name: "📄 Automated Scientific Research Report",
        run: () => router.push("/report"),
      },
      {
        name: "🏛️ Markets Dashboard & Trade Ticket",
        run: () => router.push("/markets"),
      },
      {
        name: "💼 Portfolio & P&L Analytics",
        run: () => router.push("/portfolio"),
      },
      {
        name: "💳 Wallet & Ledger Statement",
        run: () => router.push("/wallet"),
      },
      {
        name: "🧾 Orders & Trade History",
        run: () => router.push("/orders"),
      },
      {
        name: "📊 Leaderboards & Stock SQL Analytics",
        run: () => router.push("/analytics"),
      },
      ...(user?.role === "ADMIN"
        ? [
            {
              name: "🛡️ Admin Console (ADMIN)",
              run: () => router.push("/admin"),
            },
          ]
        : []),
      {
        name: "🔐 Sign In / Account Modal",
        run: () => openAuthModal("login"),
      },
      {
        name: "⚡ Trigger Instant Flash Crash",
        run: () => {
          injectShock("flash_crash", 2.0, 50);
          router.push("/terminal");
        },
      },
      {
        name: "💧 Trigger Liquidity Withdrawal Crisis",
        run: () => {
          injectShock("liquidity_crisis", 1.5, 60);
          router.push("/terminal");
        },
      },
    ],
    [router, user, openAuthModal, injectShock]
  );

  const filteredCommands = commands.filter((c) =>
    c.name.toLowerCase().includes(cmdQuery.toLowerCase())
  );

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthMsg(null);
    setSubmittingAuth(true);
    try {
      const endpoint =
        authMode === "register" ? "/api/auth/register" : "/api/auth/login";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          authMode === "register"
            ? { username, email, password }
            : { username, password }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthMsg({ text: data.detail || "Authentication failed", ok: false });
        return;
      }
      await refreshSession();
      setUsername("");
      setPassword("");
      setEmail("");
      closeAuthModal();
    } catch {
      setAuthMsg({ text: "Network error during authentication", ok: false });
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setAuthMsg(null);
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current_password: currPw,
        new_password: newPw,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthMsg({ text: data.detail || "Password update failed", ok: false });
      return;
    }
    setCurrPw("");
    setNewPw("");
    setShowChangePw(false);
    setAuthMsg({ text: "Password updated successfully.", ok: true });
  }

  const mid = latestRecord?.mid ?? 100.12;
  const spread = latestRecord?.spread ?? 0.01;
  const regime = (latestRecord?.regime ?? sim.regime).toUpperCase();

  return (
    <>
      <ParallaxIntro />
      <CreativeParallaxOverlay orbEnabled={orbEnabled} />

      {/* Editorial Top Navbar */}
      <header className="obys-nav">
        <Link href="/" className="obys-brand">
          <div className="brand-text-huge">
            BEAR<span>BULL</span>
          </div>
          <span className="brand-pill-tag">QUANT / V1.0</span>
        </Link>

        <nav className="obys-menu">
          <Link
            href="/"
            className={`obys-menu-item ${pathname === "/" ? "active" : ""}`}
          >
            Home
          </Link>

          <div
            className={`features-dropdown-wrap ${featuresOpen ? "open" : ""}`}
            onMouseLeave={() => setFeaturesOpen(false)}
          >
            <button
              type="button"
              className="obys-menu-item"
              onClick={() => setFeaturesOpen((v) => !v)}
            >
              Features <span style={{ fontSize: 10 }}>▼</span>
            </button>
            <div className="dropdown-menu-obys">
              {FEATURES_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setFeaturesOpen(false)}
                  className="dropdown-item-card"
                >
                  <span className="dropdown-item-num">{item.num}</span>
                  <span className="dropdown-item-title">{item.title}</span>
                  <span className="dropdown-item-desc">{item.desc}</span>
                </Link>
              ))}
            </div>
          </div>

          <Link
            href="/markets"
            className={`obys-menu-item ${pathname === "/markets" ? "active" : ""}`}
          >
            Markets
          </Link>
          <Link
            href="/portfolio"
            className={`obys-menu-item ${pathname === "/portfolio" ? "active" : ""}`}
          >
            Portfolio
          </Link>
          <Link
            href="/wallet"
            className={`obys-menu-item ${pathname === "/wallet" ? "active" : ""}`}
          >
            Wallet
          </Link>
          <Link
            href="/orders"
            className={`obys-menu-item ${pathname === "/orders" ? "active" : ""}`}
          >
            Orders
          </Link>
          <Link
            href="/analytics"
            className={`obys-menu-item ${pathname === "/analytics" ? "active" : ""}`}
          >
            Analytics
          </Link>
          {user?.role === "ADMIN" && (
            <Link
              href="/admin"
              className={`obys-menu-item ${pathname === "/admin" ? "active" : ""}`}
            >
              Admin
            </Link>
          )}
          <Link
            href="/report"
            className={`obys-menu-item ${pathname === "/report" ? "active" : ""}`}
          >
            Report
          </Link>
        </nav>

        <div className="obys-nav-actions">
          <div className="status-pill-group">
            <span className="status-badge-pill online hidden sm:inline-flex">
              <span className="status-dot" /> NEXT.JS LIVE
            </span>
            <span
              className={`status-badge-pill ${
                dbHealth.connected ? "online" : "warn"
              }`}
              title={dbHealth.message || dbHealth.status}
            >
              <span className="status-dot" /> DB:{" "}
              {dbHealth.connected ? "LIVE" : dbHealth.enabled ? "DOWN" : "OFF"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => openAuthModal("login")}
            className="btn-obys font-mono-num"
            style={{ padding: "8px 14px", fontSize: 11 }}
          >
            {user ? (
              <>
                <span style={{ color: "var(--acid-green)" }}>●</span>{" "}
                {user.username} ·{" "}
                {wallet ? formatINR(wallet.balance) : "₹—"}
              </>
            ) : (
              "Sign In"
            )}
          </button>

          <button
            type="button"
            onClick={toggleOrb}
            className="btn-obys font-mono-num hidden md:inline-flex"
            style={{
              padding: "8px 14px",
              fontSize: 11,
              color: orbEnabled ? "var(--acid-green)" : "var(--text-muted)",
              borderColor: orbEnabled
                ? "rgba(37, 242, 132, 0.4)"
                : "var(--border-line)",
            }}
            title="Toggle 3D Floating Cursor Orb"
          >
            {orbEnabled ? "🟢 ORB: ON" : "⚪ ORB: OFF"}
          </button>

          <Link
            href="/terminal"
            className="btn-obys btn-obys-primary hidden lg:inline-flex"
          >
            Live Exchange ↗
          </Link>

          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="btn-obys font-mono-num"
            style={{ padding: "10px 14px" }}
            title="Command Palette (Ctrl+K)"
          >
            ⌘K
          </button>
        </div>
      </header>

      {/* Running Live Marquee Ticker */}
      <div className="marquee-strip">
        <div className="marquee-content">
          {[0, 1].map((dup) => (
            <React.Fragment key={dup}>
              <div className="marquee-item">
                <span>SYMBOL:</span> <span className="cyan">BBX / INR</span>
              </div>
              <div className="marquee-dot" />
              <div className="marquee-item">
                <span>MID-PRICE:</span>{" "}
                <span className="green">₹{mid.toFixed(2)}</span>
              </div>
              <div className="marquee-dot" />
              <div className="marquee-item">
                <span>SPREAD:</span>{" "}
                <span className="cyan">₹{spread.toFixed(2)}</span>
              </div>
              <div className="marquee-dot" />
              <div className="marquee-item">
                <span>MATCHING:</span> <span>PRICE-TIME FIFO</span>
              </div>
              <div className="marquee-dot" />
              <div className="marquee-item">
                <span>ACTIVE AGENTS:</span>{" "}
                <span className="green">11 ARCHETYPES</span>
              </div>
              <div className="marquee-dot" />
              <div className="marquee-item">
                <span>REGIME:</span>{" "}
                <span
                  className={
                    regime.includes("CRASH") || regime.includes("CRISIS")
                      ? "red"
                      : "green"
                  }
                >
                  {regime}
                </span>
              </div>
              <div className="marquee-dot" />
              <div className="marquee-item">
                <span>LATENCY:</span> <span>NANOSECOND DES</span>
              </div>
              <div className="marquee-dot" />
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1">{children}</main>

      {/* Auth Modal */}
      {authModalOpen && (
        <div
          className="fixed inset-0 z-[2000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAuthModal();
          }}
        >
          <div className="db-modal-card">
            <div className="flex justify-between items-center mb-4">
              <div className="font-display text-lg font-black uppercase">
                BearBull Account
              </div>
              <button
                type="button"
                className="btn-obys"
                style={{ padding: "5px 12px" }}
                onClick={closeAuthModal}
              >
                ✕
              </button>
            </div>

            {user ? (
              <div>
                <div className="font-mono-num text-xs leading-8 mb-4 space-y-1">
                  <div>
                    User: <b>{user.username}</b> ({user.role})
                  </div>
                  <div>Email: {user.email}</div>
                  <div>
                    Wallet Balance:{" "}
                    <b style={{ color: "var(--acid-green)" }}>
                      {wallet ? formatINR(wallet.balance) : "—"}
                    </b>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowChangePw((v) => !v)}
                  className="btn-obys mb-3"
                  style={{ width: "100%" }}
                >
                  {showChangePw ? "Cancel Password Change" : "Change Password"}
                </button>

                {showChangePw && (
                  <form onSubmit={handleChangePassword} className="mb-4">
                    <div className="db-form-row">
                      <label>Current Password</label>
                      <input
                        type="password"
                        required
                        value={currPw}
                        onChange={(e) => setCurrPw(e.target.value)}
                        className="db-input"
                      />
                    </div>
                    <div className="db-form-row">
                      <label>New Password</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        className="db-input"
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn-obys btn-obys-acid"
                      style={{ width: "100%" }}
                    >
                      Update Password
                    </button>
                  </form>
                )}

                {authMsg && (
                  <div
                    className={`db-msg-box ${authMsg.ok ? "ok" : "err"} mb-3`}
                  >
                    {authMsg.text}
                  </div>
                )}

                <button
                  type="button"
                  className="btn-obys"
                  style={{
                    width: "100%",
                    borderColor: "var(--acid-red)",
                    color: "var(--acid-red)",
                  }}
                  onClick={async () => {
                    await logout();
                    closeAuthModal();
                  }}
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <div>
                <div className="db-seg-group mb-4">
                  <button
                    type="button"
                    className={`db-seg-btn ${
                      authMode === "login" ? "active-buy" : ""
                    }`}
                    onClick={() => setAuthMode("login")}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    className={`db-seg-btn ${
                      authMode === "register" ? "active-cyan" : ""
                    }`}
                    onClick={() => setAuthMode("register")}
                  >
                    Register
                  </button>
                </div>

                <form onSubmit={handleAuthSubmit}>
                  <div className="db-form-row">
                    <label>Username</label>
                    <input
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="db-input"
                      placeholder="trader1"
                    />
                  </div>
                  {authMode === "register" && (
                    <div className="db-form-row">
                      <label>Email</label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="db-input"
                        placeholder="you@bearbull.in"
                      />
                    </div>
                  )}
                  <div className="db-form-row">
                    <label>Password</label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="db-input"
                      placeholder="••••••••"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submittingAuth}
                    className="btn-obys btn-obys-acid"
                    style={{ width: "100%" }}
                  >
                    {submittingAuth
                      ? "Processing..."
                      : authMode === "register"
                      ? "Create Account →"
                      : "Sign In →"}
                  </button>

                  {authMsg && (
                    <div className={`db-msg-box ${authMsg.ok ? "ok" : "err"}`}>
                      {authMsg.text}
                    </div>
                  )}
                </form>

                <div className="mt-3.5 font-mono-num text-[11px] text-[#a0a0a0] leading-relaxed">
                  Demo accounts (when seeded): <code>trader1</code> /{" "}
                  <code>Trader@12345</code> · <code>admin</code> /{" "}
                  <code>Admin@12345</code>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Command Palette Modal (Ctrl+K) */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-[2000] bg-black/75 backdrop-blur-sm flex items-start justify-center pt-20 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCmdOpen(false);
          }}
        >
          <div
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-line)",
              width: 640,
              maxWidth: "94vw",
              borderRadius: 4,
            }}
          >
            <div
              style={{
                padding: 20,
                borderBottom: "1px solid var(--border-line)",
              }}
            >
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="TYPE A MODULE OR SHOCK COMMAND..."
                className="w-full bg-transparent text-white font-display text-base font-bold uppercase focus:outline-none"
              />
            </div>
            <div className="max-h-96 overflow-y-auto py-2">
              {filteredCommands.map((cmd, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    cmd.run();
                    setCmdOpen(false);
                    setCmdQuery("");
                  }}
                  className="w-full px-4 py-2.5 flex justify-between items-center hover:bg-white/5 text-left"
                >
                  <span className="text-sm">{cmd.name}</span>
                  <span className="db-pill cyan">GO ↵</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
