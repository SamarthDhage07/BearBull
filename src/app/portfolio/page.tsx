"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useBearBull } from "@/components/BearBullProvider";
import { LineChart } from "@/components/LineChart";
import {
  AuthRequiredBanner,
  DbOfflineBanner,
  ErrorBanner,
  LoadingState,
} from "@/components/StatusBanners";
import { formatINR, formatPct } from "@/lib/format";

export default function PortfolioPage() {
  const { dbHealth, user, authLoading } = useBearBull();
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);
  const [holdings, setHoldings] = useState<Array<Record<string, unknown>>>([]);
  const [allocation, setAllocation] = useState<Record<string, unknown> | null>(
    null
  );
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!dbHealth.connected || !user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [sRes, hRes, aRes, histRes] = await Promise.all([
        fetch("/api/portfolio"),
        fetch("/api/portfolio/holdings"),
        fetch("/api/portfolio/allocation"),
        fetch("/api/portfolio/history"),
      ]);
      if (!sRes.ok) throw new Error("Failed to load portfolio");
      setSummary(await sRes.json());
      setHoldings((await hRes.json()).items ?? []);
      setAllocation(await aRes.json());
      setHistory((await histRes.json()).items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load portfolio");
    } finally {
      setLoading(false);
    }
  }, [dbHealth.connected, user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const totalPnl = Number(summary?.total_pnl ?? 0);
  const unrealized = Number(summary?.unrealized_pnl ?? 0);
  const bySector = (allocation?.by_sector as Array<Record<string, unknown>>) ?? [];

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">
            10 // HOLDINGS, P&amp;L &amp; ALLOCATION
          </div>
          <h2 className="section-title-bold">PORTFOLIO &amp; P&amp;L</h2>
        </div>
        <Link href="/markets" className="btn-obys btn-obys-acid">
          Trade Stocks →
        </Link>
      </div>

      {!dbHealth.connected ? (
        <DbOfflineBanner screen="Portfolio & P&L" />
      ) : authLoading || loading ? (
        <LoadingState label="Loading portfolio & holdings..." />
      ) : !user ? (
        <AuthRequiredBanner screen="Portfolio & P&L" />
      ) : error ? (
        <ErrorBanner message={error} />
      ) : (
        <>
          <div className="db-kpi-grid">
            <div className="db-kpi-card">
              <div className="db-kpi-label">Total Equity</div>
              <div className="db-kpi-val">
                {formatINR(summary?.total_equity as number)}
              </div>
            </div>
            <div className="db-kpi-card">
              <div className="db-kpi-label">Holdings Value</div>
              <div className="db-kpi-val" style={{ color: "var(--acid-cyan)" }}>
                {formatINR(summary?.holdings_market_value as number)}
              </div>
            </div>
            <div className="db-kpi-card">
              <div className="db-kpi-label">Unrealized P&amp;L</div>
              <div
                className="db-kpi-val"
                style={{
                  color:
                    unrealized >= 0 ? "var(--acid-green)" : "var(--acid-red)",
                }}
              >
                {formatINR(unrealized)}
              </div>
            </div>
            <div className="db-kpi-card">
              <div className="db-kpi-label">Total P&amp;L (Realized + Unreal)</div>
              <div
                className="db-kpi-val"
                style={{
                  color:
                    totalPnl >= 0 ? "var(--acid-green)" : "var(--acid-red)",
                }}
              >
                {formatINR(totalPnl)}
              </div>
            </div>
          </div>

          <div className="db-panel">
            <div className="db-panel-head">
              <span className="db-panel-title">
                Holdings (v_portfolio_holdings)
              </span>
            </div>
            <div className="db-table-wrap">
              <table className="db-table">
                <thead>
                  <tr>
                    <th>STOCK</th>
                    <th>QTY</th>
                    <th>AVG BUY</th>
                    <th>LTP</th>
                    <th>MKT VALUE</th>
                    <th>UNREALIZED P&amp;L</th>
                    <th>REALIZED P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings.map((h) => {
                    const upnl = Number(h.unrealized_pnl ?? 0);
                    const rpnl = Number(h.realized_pnl ?? 0);
                    return (
                      <tr key={String(h.holding_id)}>
                        <td>
                          <b>{String(h.ticker)}</b>
                          <br />
                          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
                            {String(h.company_name)}
                          </span>
                        </td>
                        <td>
                          {Number(h.quantity).toFixed(2)}{" "}
                          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
                            (res: {Number(h.reserved_quantity).toFixed(2)})
                          </span>
                        </td>
                        <td>{formatINR(h.avg_buy_price as number)}</td>
                        <td>{formatINR(h.current_price as number)}</td>
                        <td>{formatINR(h.market_value as number)}</td>
                        <td
                          style={{
                            color:
                              upnl >= 0 ? "var(--acid-green)" : "var(--acid-red)",
                          }}
                        >
                          {formatINR(upnl)} ({formatPct(h.unrealized_pnl_pct as number)})
                        </td>
                        <td
                          style={{
                            color:
                              rpnl >= 0 ? "var(--acid-green)" : "var(--acid-red)",
                          }}
                        >
                          {formatINR(rpnl)}
                        </td>
                      </tr>
                    );
                  })}
                  {holdings.length === 0 && (
                    <tr>
                      <td
                        colSpan={7}
                        style={{ textAlign: "center", color: "var(--text-muted)" }}
                      >
                        No equity holdings yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="db-split-2">
            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">
                  Equity Curve (portfolio_snapshots)
                </span>
              </div>
              <LineChart
                values={history.map((r) => Number(r.total_value))}
                color="#25f284"
                height={220}
                emptyText="No snapshot history recorded yet (run EOD in Admin)."
              />
            </div>

            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">Sector Allocation</span>
                <span className="db-pill">
                  Cash {String(allocation?.cash_weight_pct ?? 100)}%
                </span>
              </div>
              {bySector.length === 0 ? (
                <div
                  className="font-mono-num text-xs"
                  style={{ color: "var(--text-muted)" }}
                >
                  100% Cash
                </div>
              ) : (
                bySector.map((a) => (
                  <div key={String(a.sector_name)} className="mb-3">
                    <div className="flex justify-between font-mono-num text-xs mb-1">
                      <span>{String(a.sector_name)}</span>
                      <span>
                        {formatINR(a.market_value as number)} (
                        {String(a.weight_pct)}%)
                      </span>
                    </div>
                    <div
                      style={{
                        height: 8,
                        background: "#111",
                        borderRadius: 4,
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${Math.min(100, Number(a.weight_pct))}%`,
                          background: "var(--acid-cyan)",
                        }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
