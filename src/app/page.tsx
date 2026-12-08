"use client";

import React from "react";
import Link from "next/link";
import { useBearBull } from "@/components/BearBullProvider";

const CORE_CARDS = [
  {
    num: "01",
    orb: "TRADE",
    title: "LIVE TRADING TERMINAL",
    desc: "Price-time priority order matching core with live Level-2 order book ladder, OHLCV candlesticks, and real-time trade tape.",
    cta: "OPEN TERMINAL",
    href: "/terminal",
  },
  {
    num: "02",
    orb: "AGENTS",
    title: "11 AGENT ARCHETYPES",
    desc: "Avellaneda-Stoikov market makers, momentum traders, OU mean reversion, TWAP schedulers, and adversarial spoofers with pinned PRNGs.",
    cta: "INSPECT AGENTS",
    href: "/agents",
  },
  {
    num: "03",
    orb: "MARKETS",
    title: "EQUITY MARKETS & ORDERS",
    desc: "Persistent Railway MySQL order book with FULLTEXT equity search, atomic trade settlement, wallet ledger, and portfolio P&L.",
    cta: "LAUNCH MARKETS",
    href: "/markets",
  },
  {
    num: "04",
    orb: "BENCHMARK",
    title: "SYSTEMS BENCHMARK",
    desc: "Profiling contiguous Array+Bitmap vs Red-Black Tree vs Skip List order books across p50, p95, p99, and p99.9 tail latencies.",
    cta: "RUN BENCHMARK",
    href: "/benchmarks",
  },
  {
    num: "05",
    orb: "SHOCK",
    title: "SHOCK SIMULATOR",
    desc: "Inject flash crashes, liquidity crises, and volatility surges into the active book to evaluate emergent liquidity recovery.",
    cta: "TRIGGER SHOCKS",
    href: "/shocks",
  },
  {
    num: "06",
    orb: "REPORT",
    title: "RESEARCH REPORT",
    desc: "Automated scientific reports separating Hypothesis, Empirical Results, and Interpretation with 95% bootstrap confidence intervals.",
    cta: "VIEW REPORT",
    href: "/report",
  },
];

export default function HomePage() {
  const { latestRecord } = useBearBull();
  const mid = latestRecord?.mid ?? 100.12;

  return (
    <div>
      {/* 1. OBYS EDITORIAL SPACIOUS HERO */}
      <div className="obys-hero">
        <div className="hero-index-tag">
          <span>01</span> // <span>MARKET-SYSTEM COUPLING PLATFORM</span>
        </div>

        <h1 className="hero-giant-title">
          ELECTRONIC <br />
          <span className="outline-text">MARKET LAB</span> &amp; <br />
          QUANT SIMULATION
        </h1>

        {/* Floating Parallax Depth Badges */}
        <div
          className="hero-parallax-tag"
          data-parallax-speed="0.25"
          style={{ top: "22%", right: "10%" }}
        >
          ● LOB BITMAP: 82ns p50
        </div>
        <div
          className="hero-parallax-tag"
          data-parallax-speed="-0.2"
          style={{
            top: "42%",
            right: "18%",
            color: "var(--acid-cyan)",
            borderColor: "rgba(0,229,255,0.3)",
          }}
        >
          ◆ 11 PRD ARCHETYPES
        </div>
        <div
          className="hero-parallax-tag"
          data-parallax-speed="0.35"
          style={{
            top: "62%",
            right: "8%",
            color: "var(--acid-amber)",
            borderColor: "rgba(255,183,0,0.3)",
          }}
        >
          ▲ PRICE-TIME FIFO ENGINE
        </div>

        <div className="hero-bottom-bar">
          <p className="hero-desc-large">
            A high-performance research platform coupling price-time matching
            engines with autonomous quantitative agents. Execute strategies,
            analyze microstructure, and benchmark microsecond execution.
          </p>
          <div className="hero-cta-group">
            <Link href="/terminal" className="btn-obys btn-obys-primary">
              Launch Exchange ↗
            </Link>
            <Link href="/markets" className="btn-obys btn-obys-acid">
              Open Markets
            </Link>
          </div>
        </div>
      </div>

      {/* 2. SPACIOUS MODULAR SECTION 02: PLATFORM CAPABILITIES */}
      <div className="obys-section">
        <div className="section-head-bar">
          <div>
            <div className="section-index-num">02 // RESEARCH CAPABILITIES</div>
            <h2 className="section-title-bold">CORE PLATFORM SUITE</h2>
          </div>
          <span className="font-mono-num" style={{ color: "var(--text-muted)" }}>
            6 INTEGRATED MODULES
          </span>
        </div>

        <div className="obys-grid-3">
          {CORE_CARDS.map((c) => (
            <Link
              key={c.href}
              href={c.href}
              className="obys-card"
              data-orb-text={c.orb}
            >
              <div>
                <div className="card-num-watermark">{c.num}</div>
                <h3 className="card-heading-bold">{c.title}</h3>
                <p className="card-text-muted">{c.desc}</p>
              </div>
              <div className="card-arrow-action">
                {c.cta} <span>→</span>
              </div>
            </Link>
          ))}
        </div>
      </div>

      {/* KINETIC TYPOGRAPHIC PARALLAX RIBBON */}
      <div className="kinetic-parallax-container">
        <div className="kinetic-track kinetic-slide-left">
          <div className="kinetic-text-huge">
            <span>HFT MATCHING ENGINE</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="outline">82ns BITMAP LATENCY</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="accent">11 AUTONOMOUS AGENTS</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span>STOIKOV MICROPRICE</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="outline">RAILWAY MYSQL LEDGER</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span>HFT MATCHING ENGINE</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="outline">82ns BITMAP LATENCY</span>{" "}
            <span className="kinetic-bullet-star">★</span>
          </div>
        </div>
        <div className="kinetic-track kinetic-slide-right">
          <div className="kinetic-text-huge">
            <span className="outline">CONTIGUOUS LOB MEMORY</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="accent">98,400 OPS/SEC</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span>ZERO HEAP ALLOCATION</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="outline">AVELLANEDA-STOIKOV</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span>REAL-TIME OFI</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="outline">CONTIGUOUS LOB MEMORY</span>{" "}
            <span className="kinetic-bullet-star">★</span>
            <span className="accent">98,400 OPS/SEC</span>{" "}
            <span className="kinetic-bullet-star">★</span>
          </div>
        </div>
      </div>

      {/* SECTION 03: MULTI-PLANE PARALLAX VISUAL SHOWCASE GALLERY */}
      <div className="parallax-showcase-section">
        <div className="parallax-gallery-grid">
          <div>
            <div className="section-index-num">03 // DYNAMIC PARALLAX ENGINE</div>
            <h2 className="section-title-bold" style={{ marginBottom: 24 }}>
              MICROSTRUCTURE <br />
              <span style={{ color: "var(--acid-green)" }}>IN MOTION</span>
            </h2>
            <p className="hero-desc-large" style={{ marginBottom: 32 }}>
              Watch market dynamics unfold across multiple visual depth planes.
              Live order flows, stochastic inventory boundaries, and execution
              microstructure slide dynamically with user scroll.
            </p>

            <div className="flex flex-wrap gap-4">
              <div className="parallax-badge-float" data-parallax-speed="0.15">
                <span>●</span> DETERMINISTIC SEED PRNG
              </div>
              <div
                className="parallax-badge-float"
                data-parallax-speed="-0.2"
                style={{
                  borderColor: "var(--acid-cyan)",
                  color: "var(--acid-cyan)",
                  background: "rgba(0,229,255,0.1)",
                }}
              >
                <span>◆</span> L2 DEPTH DELTAS
              </div>
              <div
                className="parallax-badge-float"
                data-parallax-speed="0.3"
                style={{
                  borderColor: "var(--acid-amber)",
                  color: "var(--acid-amber)",
                  background: "rgba(255,183,0,0.1)",
                }}
              >
                <span>▲</span> RESILIENCE SCORE
              </div>
            </div>

            <div style={{ marginTop: 36 }}>
              <Link
                href="/terminal"
                className="btn-obys btn-obys-primary"
                style={{ padding: "16px 32px" }}
              >
                Explore Terminal Depth →
              </Link>
            </div>
          </div>

          {/* Multi-Layer Floating Parallax Cards */}
          <div className="parallax-card-stack">
            <div
              className="parallax-float-card layer-main"
              data-parallax-speed="0.15"
              data-orb-text="DEPTH"
            >
              <div className="flex justify-between items-center font-mono-num text-[11px]">
                <span style={{ color: "var(--text-muted)" }}>
                  LIVE ORDER BOOK DEPTH CANOPY
                </span>
                <span style={{ color: "var(--acid-green)" }}>FIFO ENGINE</span>
              </div>
              <div className="font-display text-3xl font-black tracking-tight">
                ₹{mid.toFixed(2)}{" "}
                <span
                  className="font-mono-num text-sm font-bold"
                  style={{ color: "var(--acid-cyan)" }}
                >
                  LIVE
                </span>
              </div>
              <div
                style={{
                  height: 120,
                  background: "#181818",
                  border: "1px solid var(--border-line)",
                  borderRadius: 4,
                  display: "flex",
                  alignItems: "flex-end",
                  padding: 10,
                  gap: 6,
                }}
              >
                <div style={{ flex: 1, background: "var(--acid-green)", height: "30%", opacity: 0.8, borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-green)", height: "50%", opacity: 0.9, borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-green)", height: "80%", borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-green)", height: "60%", opacity: 0.7, borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-cyan)", height: "95%", borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-red)", height: "75%", opacity: 0.7, borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-red)", height: "85%", borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-red)", height: "45%", opacity: 0.8, borderRadius: 2 }} />
                <div style={{ flex: 1, background: "var(--acid-red)", height: "25%", opacity: 0.6, borderRadius: 2 }} />
              </div>
            </div>

            <div
              className="parallax-float-card layer-overlap-top"
              data-parallax-speed="-0.3"
              data-parallax-rotate="true"
              data-orb-text="QUANT"
            >
              <div
                className="font-mono-num text-[10px] font-bold mb-1.5"
                style={{ color: "var(--acid-green)" }}
              >
                [MARKET MAKER POLICY]
              </div>
              <div className="font-display text-base font-extrabold mb-2">
                AV-STOIKOV SPREAD SKEW
              </div>
              <div className="font-mono-num text-[11px] text-[#a0a0a0]">
                r(s,q) = s - q·γ·σ²·(T-t)
              </div>
              <div
                className="mt-3 font-mono-num text-[11px] font-bold"
                style={{ color: "var(--acid-green)" }}
              >
                ✓ Deterministic Seed PRNG
              </div>
            </div>

            <div
              className="parallax-float-card layer-overlap-bottom"
              data-parallax-speed="0.45"
              data-orb-text="LATENCY"
            >
              <div className="flex justify-between items-center mb-2 font-mono-num text-[10px]">
                <span style={{ color: "var(--acid-green)", fontWeight: 800 }}>
                  CONTIGUOUS BITMAP LOB
                </span>
                <span
                  style={{
                    background: "var(--acid-green)",
                    color: "#000",
                    padding: "2px 6px",
                    borderRadius: 2,
                    fontWeight: 900,
                  }}
                >
                  p50
                </span>
              </div>
              <div className="font-display text-3xl font-black text-white leading-none">
                82{" "}
                <span
                  className="font-mono-num text-base"
                  style={{ color: "var(--acid-green)" }}
                >
                  ns
                </span>
              </div>
              <div className="font-mono-num text-[11px] text-[#888] mt-1.5">
                98,400 ops/sec • Zero L2 Heap Alloc
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
