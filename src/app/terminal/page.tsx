"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useBearBull } from "@/components/BearBullProvider";
import { CandlestickChart } from "@/components/CandlestickChart";
import { DepthCurveChart } from "@/components/DepthCurveChart";
import { OrderBookLadder } from "@/components/OrderBookLadder";
import { TradeTicket, type StockSummary } from "@/components/TradeTicket";
import { CausalWaterfallCard } from "@/components/CausalWaterfallCard";
import type { MatchingPolicyName } from "@/lib/engine/matching-engine";
import type { CausalDagRecord } from "@/lib/engine/simulation";

export default function TerminalPage() {
  const {
    sim,
    simRunning,
    simTick,
    latestRecord,
    priceCandles,
    startSim,
    pauseSim,
    resetSim,
    injectShock,
    syncRunToServer,
    activeServerRunId,
    dbHealth,
  } = useBearBull();

  const [chartTab, setChartTab] = useState<"candles" | "depth">("candles");
  const [policy, setPolicy] = useState<MatchingPolicyName>(
    sim.genome.matching_policy
  );
  const [bbxStock, setBbxStock] = useState<StockSummary>({
    stock_id: 1,
    ticker: "BBX",
    company_name: "BearBull Exchange Core",
    current_price: latestRecord?.mid ?? 100.0,
    tick_size: 0.01,
    price_source: "ENGINE",
  });
  const [prefillPrice, setPrefillPrice] = useState<number | null>(null);
  const [selectedCausal, setSelectedCausal] = useState<CausalDagRecord | null>(
    null
  );
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!dbHealth.connected) return;
    fetch("/api/market/stocks?limit=50")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const found = (data?.items ?? []).find(
          (s: StockSummary) => s.ticker === "BBX"
        );
        if (found) setBbxStock(found);
      })
      .catch(() => undefined);
  }, [dbHealth.connected]);

  const snap = latestRecord?.snapshot ?? sim.snapshot();
  const mid = snap.mid ?? 100.12;
  const spread = snap.spread ?? 0.01;
  const health = latestRecord?.market_health ?? {
    health_score: 90,
    state: "Healthy & Liquid",
    reasons: ["Active market maker quoting & balanced flow"],
  };
  const recentTrades = [...sim.causalDag].reverse().slice(0, 35);

  function handlePolicyChange(next: MatchingPolicyName) {
    setPolicy(next);
    sim.engine.setPolicy(next);
    sim.genome.matching_policy = next;
  }

  async function handlePersistRun() {
    setSyncMsg("Persisting simulation run to MySQL...");
    const runId = await syncRunToServer();
    if (runId) {
      setSyncMsg(`Run ${runId} persisted & linked to Path A order routing.`);
    } else {
      setSyncMsg("Saved locally (connect MySQL to persist simulation_runs).");
    }
  }

  return (
    <div className="terminal-fullscreen-wrap">
      {/* Header Strip */}
      <div className="terminal-header-strip">
        <div className="terminal-stat-group">
          <div className="stat-box">
            <span className="stat-box-label">SYMBOL</span>
            <span className="stat-box-val" style={{ color: "var(--acid-cyan)" }}>
              BBX / INR
            </span>
          </div>
          <div className="stat-box">
            <span className="stat-box-label">MID-PRICE</span>
            <span className="stat-box-val">₹{mid.toFixed(2)}</span>
          </div>
          <div className="stat-box">
            <span className="stat-box-label">SPREAD</span>
            <span className="stat-box-val" style={{ color: "var(--acid-cyan)" }}>
              ₹{spread.toFixed(2)}
            </span>
          </div>
          <div className="stat-box">
            <span className="stat-box-label">REGIME</span>
            <span
              className="stat-box-val"
              style={{
                color:
                  sim.regime === "Flash Crash" ||
                  sim.regime === "Liquidity Crisis"
                    ? "var(--acid-red)"
                    : "var(--acid-green)",
              }}
            >
              {sim.regime.toUpperCase()}
            </span>
          </div>
          <div className="stat-box">
            <span className="stat-box-label">TICK</span>
            <span className="stat-box-val">{simTick}</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-3 items-center">
          <select
            value={policy}
            onChange={(e) =>
              handlePolicyChange(e.target.value as MatchingPolicyName)
            }
            className="db-select"
            style={{ width: 170, padding: "8px 10px", fontSize: 11.5 }}
          >
            <option value="price_time">PRICE-TIME FIFO</option>
            <option value="price_size">PRICE-SIZE</option>
          </select>

          <button
            type="button"
            className="btn-obys btn-obys-primary"
            onClick={() => (simRunning ? pauseSim() : startSim())}
          >
            {simRunning ? "⏸ Pause" : "▶ Resume"}
          </button>

          <button
            type="button"
            className="btn-obys"
            onClick={() => resetSim({ policy })}
          >
            ↺ Reset
          </button>

          <button
            type="button"
            className="btn-obys"
            style={{
              background: "var(--acid-red)",
              color: "#000",
              borderColor: "var(--acid-red)",
            }}
            onClick={() => injectShock("flash_crash", 1.5, 50)}
          >
            ⚡ Flash Crash
          </button>

          <button
            type="button"
            className="btn-obys"
            style={{ borderColor: "var(--acid-cyan)", color: "var(--acid-cyan)" }}
            onClick={handlePersistRun}
          >
            {activeServerRunId ? `Synced (${activeServerRunId})` : "Persist Run"}
          </button>

          <Link href="/" className="btn-obys">
            ✕ Exit
          </Link>
        </div>
      </div>

      {syncMsg && (
        <div className="db-msg-box ok mb-4" style={{ marginTop: 0 }}>
          {syncMsg}
        </div>
      )}

      {/* 3-Column Spacious Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr_360px] gap-6 items-start">
        {/* Left: Market Health, Shocks & Human Trade Ticket */}
        <div className="obys-terminal-card">
          <div className="obys-terminal-card-header">
            <span className="card-header-label">Market Health</span>
            <span
              className="font-mono-num"
              style={{
                color:
                  health.health_score > 70
                    ? "var(--acid-green)"
                    : health.health_score > 40
                    ? "var(--acid-amber)"
                    : "var(--acid-red)",
              }}
            >
              {health.health_score}/100
            </span>
          </div>
          <div style={{ padding: 20 }}>
            <div
              style={{
                height: 6,
                background: "#000",
                borderRadius: 3,
                overflow: "hidden",
                marginBottom: 16,
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${health.health_score}%`,
                  background:
                    health.health_score > 70
                      ? "var(--acid-green)"
                      : health.health_score > 40
                      ? "var(--acid-amber)"
                      : "var(--acid-red)",
                }}
              />
            </div>
            <ul
              className="flex flex-col gap-1.5 mb-6"
              style={{ fontSize: 12, color: "var(--text-muted)" }}
            >
              {health.reasons.map((r, i) => (
                <li key={i}>• {r}</li>
              ))}
            </ul>

            <div
              className="font-display font-extrabold uppercase tracking-wider mb-3"
              style={{ fontSize: 11, color: "var(--text-muted)" }}
            >
              In-Flight Market Shocks
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="btn-obys"
                style={{ width: "100%", fontSize: 11, padding: 10 }}
                onClick={() => injectShock("flash_crash", 1.5, 50)}
              >
                💥 Flash Crash
              </button>
              <button
                type="button"
                className="btn-obys"
                style={{ width: "100%", fontSize: 11, padding: 10 }}
                onClick={() => injectShock("liquidity_crisis", 1.5, 50)}
              >
                💧 Liquidity Withdrawal
              </button>
              <button
                type="button"
                className="btn-obys"
                style={{ width: "100%", fontSize: 11, padding: 10 }}
                onClick={() => injectShock("volatility_spike", 1.5, 50)}
              >
                🌊 Volatility Surge
              </button>
              <button
                type="button"
                className="btn-obys"
                style={{
                  width: "100%",
                  fontSize: 11,
                  padding: 10,
                  color: "var(--acid-green)",
                }}
                onClick={() => injectShock("positive_news", 1.5, 40)}
              >
                📈 Earnings Leap
              </button>
            </div>

            <div
              className="font-display font-extrabold uppercase tracking-wider"
              style={{
                fontSize: 11,
                color: "var(--acid-cyan)",
                margin: "22px 0 12px",
                paddingTop: 16,
                borderTop: "1px solid var(--border-line)",
              }}
            >
              Human Trade Ticket (BBX)
            </div>
            <TradeTicket
              stock={{ ...bbxStock, current_price: mid }}
              defaultOrderType="MARKET"
              prefillPrice={prefillPrice}
            />
          </div>
        </div>

        {/* Center: Candlesticks / Depth Curve + Causal Waterfall */}
        <div className="flex flex-col gap-6">
          <div className="obys-terminal-card">
            <div className="obys-terminal-card-header">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setChartTab("candles")}
                  className="card-header-label cursor-pointer"
                  style={{
                    color:
                      chartTab === "candles"
                        ? "var(--acid-green)"
                        : "var(--text-muted)",
                    background: "none",
                    border: "none",
                  }}
                >
                  Mid-Price Candlesticks (OHLCV)
                </button>
                <span style={{ color: "var(--text-dim)" }}>|</span>
                <button
                  type="button"
                  onClick={() => setChartTab("depth")}
                  className="card-header-label cursor-pointer"
                  style={{
                    color:
                      chartTab === "depth"
                        ? "var(--acid-cyan)"
                        : "var(--text-muted)",
                    background: "none",
                    border: "none",
                  }}
                >
                  Depth Curve
                </button>
              </div>
              <div
                className="flex gap-3.5 font-mono-num"
                style={{ fontSize: 11 }}
              >
                <span style={{ color: "var(--acid-cyan)" }}>■ MA(9)</span>
                <span style={{ color: "var(--acid-green)" }}>■ Bull</span>
                <span style={{ color: "var(--acid-red)" }}>■ Bear</span>
              </div>
            </div>
            <div style={{ padding: 12 }}>
              {chartTab === "candles" ? (
                <CandlestickChart candles={priceCandles} height={420} />
              ) : (
                <DepthCurveChart
                  bids={snap.bids}
                  asks={snap.asks}
                  height={420}
                />
              )}
            </div>
          </div>

          <div className="obys-terminal-card">
            <div className="obys-terminal-card-header">
              <span className="card-header-label">
                Causal Event DAG &amp; Latency Waterfall
              </span>
              <span
                className="font-mono-num"
                style={{ fontSize: 11, color: "var(--text-muted)" }}
              >
                OFI: {(latestRecord?.ofi ?? 0).toFixed(2)} · MICROPRICE: ₹
                {(latestRecord?.microprice ?? mid).toFixed(3)}
              </span>
            </div>
            <div style={{ padding: 16 }}>
              <CausalWaterfallCard
                record={selectedCausal ?? recentTrades[0] ?? null}
              />
            </div>
          </div>
        </div>

        {/* Right: Order Book & Trade Tape */}
        <div className="flex flex-col gap-6">
          <div className="obys-terminal-card">
            <div className="obys-terminal-card-header">
              <span className="card-header-label">Level-2 Order Book</span>
              <span
                className="font-mono-num"
                style={{ fontSize: 10, color: "var(--text-muted)" }}
              >
                PRICE / SIZE / ORD
              </span>
            </div>
            <div style={{ padding: 8 }}>
              <OrderBookLadder
                snapshot={snap}
                onSelectPrice={(p) => setPrefillPrice(p)}
              />
            </div>
          </div>

          <div className="obys-terminal-card">
            <div className="obys-terminal-card-header">
              <span className="card-header-label">Live Trade Tape</span>
              <span
                className="font-mono-num"
                style={{ fontSize: 10, color: "var(--acid-cyan)" }}
              >
                CLICK TO TRACE
              </span>
            </div>
            <div style={{ height: 280, overflowY: "auto" }}>
              {recentTrades.map((t) => (
                <button
                  key={t.trade_id}
                  type="button"
                  onClick={() => setSelectedCausal(t)}
                  className="w-full grid grid-cols-[60px_1fr_70px_70px] px-3 py-2 font-mono-num text-xs border-b border-white/5 hover:bg-white/5 text-left"
                >
                  <span
                    className="font-extrabold uppercase"
                    style={{
                      color:
                        t.side === "buy"
                          ? "var(--acid-green)"
                          : "var(--acid-red)",
                    }}
                  >
                    {t.side}
                  </span>
                  <span className="font-semibold">₹{t.price.toFixed(2)}</span>
                  <span>{t.quantity}</span>
                  <span
                    style={{ color: "var(--acid-cyan)", textAlign: "right" }}
                  >
                    #{t.trade_id}
                  </span>
                </button>
              ))}
              {recentTrades.length === 0 && (
                <div
                  className="p-6 text-center font-mono-num text-xs"
                  style={{ color: "var(--text-muted)" }}
                >
                  No trades executed yet.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
