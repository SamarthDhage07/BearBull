"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useBearBull } from "@/components/BearBullProvider";
import { DbOfflineBanner, LoadingState } from "@/components/StatusBanners";
import { formatINR, formatPct } from "@/lib/format";

export default function AnalyticsPage() {
  const { dbHealth, activeServerRunId, syncRunToServer } = useBearBull();

  const [userLb, setUserLb] = useState<Array<Record<string, unknown>>>([]);
  const [agentLb, setAgentLb] = useState<{
    run_id: number | null;
    items: Array<Record<string, unknown>>;
  }>({ run_id: null, items: [] });
  const [stockAnalytics, setStockAnalytics] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [loadingDb, setLoadingDb] = useState(true);

  const [mcResult, setMcResult] = useState<Record<string, unknown> | null>(null);
  const [mcRunning, setMcRunning] = useState(false);
  const [cfField, setCfField] = useState("market_maker");
  const [cfValue, setCfValue] = useState("12");
  const [cfResult, setCfResult] = useState<Record<string, unknown> | null>(null);
  const [cfRunning, setCfRunning] = useState(false);

  const loadDbAnalytics = useCallback(async () => {
    if (!dbHealth.connected) {
      setLoadingDb(false);
      return;
    }
    setLoadingDb(true);
    try {
      const [uRes, aRes, sRes] = await Promise.all([
        fetch("/api/analytics/leaderboard?limit=15"),
        fetch("/api/analytics/agents?limit=15"),
        fetch("/api/market/stocks?limit=10"),
      ]);
      if (uRes.ok) setUserLb((await uRes.json()).items ?? []);
      if (aRes.ok) setAgentLb(await aRes.json());
      if (sRes.ok) {
        const stocks = (await sRes.json()).items ?? [];
        const firstId = stocks[0]?.stock_id;
        if (firstId) {
          const anRes = await fetch(
            `/api/analytics/stock/${firstId}?interval=1D`
          );
          if (anRes.ok) setStockAnalytics(await anRes.json());
        }
      }
    } finally {
      setLoadingDb(false);
    }
  }, [dbHealth.connected]);

  useEffect(() => {
    void loadDbAnalytics();
  }, [loadDbAnalytics]);

  async function runMonteCarlo() {
    setMcRunning(true);
    try {
      const res = await fetch("/api/v1/experiments/monte_carlo?n_trials=15", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "mc_suite", seed: 42, ticks: 120 }),
      });
      if (res.ok) setMcResult(await res.json());
    } finally {
      setMcRunning(false);
    }
  }

  async function runCounterfactual() {
    setCfRunning(true);
    try {
      const rid = activeServerRunId ?? (await syncRunToServer());
      if (!rid) return;
      const res = await fetch(`/api/v1/experiments/${rid}/counterfactual`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          field: cfField,
          new_value: Number(cfValue) || cfValue,
        }),
      });
      if (res.ok) setCfResult(await res.json());
    } finally {
      setCfRunning(false);
    }
  }

  const seriesTail = Array.isArray(stockAnalytics?.series)
    ? [...(stockAnalytics.series as Array<Record<string, unknown>>)]
        .slice(-12)
        .reverse()
    : [];

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">
            12 // SQL ANALYTICS &amp; RANKINGS
          </div>
          <h2 className="section-title-bold">LEADERBOARDS &amp; SMA</h2>
        </div>
      </div>

      {/* Monte Carlo + Counterfactual Suite */}
      <div className="db-split-2 mb-6">
        <div className="db-panel">
          <div className="db-panel-head">
            <span className="db-panel-title">
              Monte Carlo Multi-Seed Suite (15 Trials)
            </span>
            <button
              type="button"
              disabled={mcRunning}
              onClick={runMonteCarlo}
              className="btn-obys btn-obys-acid"
              style={{ padding: "6px 14px", fontSize: 10.5 }}
            >
              {mcRunning ? "Running..." : "Run Suite"}
            </button>
          </div>
          {mcResult ? (
            <div className="grid grid-cols-2 gap-3 font-mono-num text-xs">
              {(
                [
                  ["Spread (₹)", mcResult.spread_stats],
                  ["Realized Vol", mcResult.volatility_stats],
                  ["Trade Count", mcResult.trades_stats],
                  ["MM Avg PnL (₹)", mcResult.market_maker_pnl_stats],
                ] as Array<[string, Record<string, unknown>]>
              ).map(([label, st]) => (
                <div
                  key={label}
                  className="p-3 rounded bg-[#18181b] border border-white/10"
                >
                  <div className="text-[#a0a0a0] text-[10px] uppercase">
                    {label}
                  </div>
                  <div className="text-base font-bold mt-0.5">
                    {String(st?.mean ?? 0)}
                  </div>
                  <div className="text-[10px] text-[#00e5ff]">
                    95% CI: [{(st?.ci_95 as number[])?.[0]},{" "}
                    {(st?.ci_95 as number[])?.[1]}]
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="font-mono-num text-xs text-[#a0a0a0]">
              Execute 15 pinned-seed Monte Carlo trials to compute 95% bootstrap
              confidence intervals.
            </p>
          )}
        </div>

        <div className="db-panel">
          <div className="db-panel-head">
            <span className="db-panel-title">
              Counterfactual Single-Variable Fork
            </span>
            <button
              type="button"
              disabled={cfRunning}
              onClick={runCounterfactual}
              className="btn-obys btn-obys-primary"
              style={{ padding: "6px 14px", fontSize: 10.5 }}
            >
              {cfRunning ? "Forking..." : "Fork & Compare"}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div className="db-form-row" style={{ marginBottom: 0 }}>
              <label>Variable</label>
              <select
                value={cfField}
                onChange={(e) => setCfField(e.target.value)}
                className="db-select"
              >
                <option value="market_maker">market_maker count</option>
                <option value="momentum">momentum count</option>
                <option value="latency_sensitive">latency_sensitive count</option>
                <option value="matching_policy">matching_policy</option>
              </select>
            </div>
            <div className="db-form-row" style={{ marginBottom: 0 }}>
              <label>New Value</label>
              <input
                value={cfValue}
                onChange={(e) => setCfValue(e.target.value)}
                className="db-input"
              />
            </div>
          </div>
          {cfResult && (
            <div className="db-msg-box ok">
              Fork {String(cfResult.changed_field)}: Trades{" "}
              {String(
                (cfResult.comparison as Record<string, unknown>)?.parent_trades
              )}{" "}
              →{" "}
              {String(
                (cfResult.comparison as Record<string, unknown>)?.cf_trades
              )}
            </div>
          )}
        </div>
      </div>

      {!dbHealth.connected ? (
        <DbOfflineBanner screen="Analytics & Leaderboards" />
      ) : loadingDb ? (
        <LoadingState label="Loading MySQL leaderboards & SMA analytics..." />
      ) : (
        <>
          <div className="db-split-2">
            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">
                  Trader Leaderboard (v_leaderboard_users)
                </span>
              </div>
              <table className="db-table">
                <thead>
                  <tr>
                    <th>RANK</th>
                    <th>TRADER</th>
                    <th>EQUITY</th>
                    <th>RETURN</th>
                  </tr>
                </thead>
                <tbody>
                  {userLb.map((u) => (
                    <tr key={String(u.user_id)}>
                      <td>#{String(u.rank_pos)}</td>
                      <td>
                        <b>{String(u.username)}</b>
                      </td>
                      <td>{formatINR(u.total_equity as number)}</td>
                      <td
                        style={{
                          color:
                            Number(u.total_return_pct) >= 0
                              ? "var(--acid-green)"
                              : "var(--acid-red)",
                        }}
                      >
                        {formatPct(u.total_return_pct as number)}
                      </td>
                    </tr>
                  ))}
                  {userLb.length === 0 && (
                    <tr>
                      <td colSpan={4}>No traders yet</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">
                  Agent Leaderboard (v_leaderboard_agents)
                </span>
                <span className="db-pill">
                  {agentLb.run_id ? `Run #${agentLb.run_id}` : "No runs yet"}
                </span>
              </div>
              <table className="db-table">
                <thead>
                  <tr>
                    <th>RANK</th>
                    <th>AGENT</th>
                    <th>ARCHETYPE</th>
                    <th>EQUITY</th>
                    <th>PNL</th>
                  </tr>
                </thead>
                <tbody>
                  {agentLb.items.map((a) => (
                    <tr key={String(a.agent_id)}>
                      <td>#{String(a.rank_pos)}</td>
                      <td>
                        <b>{String(a.display_name)}</b>
                      </td>
                      <td>
                        <span className="db-pill cyan">
                          {String(a.archetype)}
                        </span>
                      </td>
                      <td>{formatINR(a.equity as number)}</td>
                      <td
                        style={{
                          color:
                            Number(a.unrealized_pnl) >= 0
                              ? "var(--acid-green)"
                              : "var(--acid-red)",
                        }}
                      >
                        {formatINR(a.unrealized_pnl as number)}
                      </td>
                    </tr>
                  ))}
                  {agentLb.items.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ color: "var(--text-muted)" }}>
                        Persist a simulation in Terminal to populate DB agent
                        snapshots.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {stockAnalytics && (
            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">
                  SQL Stock Analytics (sp_stock_analytics + fn_sma) —{" "}
                  {String(
                    (stockAnalytics.stock as Record<string, unknown>)?.ticker
                  )}
                </span>
                <div className="font-mono-num text-xs">
                  SMA(5):{" "}
                  <b style={{ color: "var(--acid-cyan)" }}>
                    {formatINR(stockAnalytics.sma_5 as number)}
                  </b>{" "}
                  · SMA(20):{" "}
                  <b style={{ color: "var(--acid-green)" }}>
                    {formatINR(stockAnalytics.sma_20 as number)}
                  </b>
                </div>
              </div>
              <div className="db-table-wrap">
                <table className="db-table">
                  <thead>
                    <tr>
                      <th>DATE</th>
                      <th>CLOSE</th>
                      <th>SMA(5)</th>
                      <th>SMA(20)</th>
                      <th>ROLLING VOL %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {seriesTail.map((r, idx) => (
                      <tr key={idx}>
                        <td>{String(r.bucket_start).slice(0, 10)}</td>
                        <td>{formatINR(r.close as number)}</td>
                        <td>{formatINR(r.sma_5 as number)}</td>
                        <td>{formatINR(r.sma_20 as number)}</td>
                        <td>
                          {Number(r.rolling_volatility_pct ?? 0).toFixed(2)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
