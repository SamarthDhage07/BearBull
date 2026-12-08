"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useBearBull } from "@/components/BearBullProvider";
import { CandlestickChart, type CandleBar } from "@/components/CandlestickChart";
import { TradeTicket } from "@/components/TradeTicket";
import {
  DbOfflineBanner,
  ErrorBanner,
  LoadingState,
} from "@/components/StatusBanners";
import { formatINR, formatPct } from "@/lib/format";

interface MarketStock {
  stock_id: number;
  ticker: string;
  company_name: string;
  sector_name: string;
  current_price: number;
  prev_close: number;
  day_change_pct: number;
  day_volume: number;
  tick_size: number;
  price_source: string;
}

interface MoverRow {
  stock_id: number;
  ticker: string;
  current_price: number;
  day_change_pct: number;
}

interface SectorRow {
  sector_id: number;
  sector_name: string;
  stock_count: number;
  avg_change_pct: number;
}

export default function MarketsPage() {
  const { dbHealth } = useBearBull();
  const [stocks, setStocks] = useState<MarketStock[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [gainers, setGainers] = useState<MoverRow[]>([]);
  const [losers, setLosers] = useState<MoverRow[]>([]);
  const [sectors, setSectors] = useState<SectorRow[]>([]);
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [interval, setIntervalType] = useState<"1D" | "1M" | "TICK">("1D");
  const [searchQ, setSearchQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [steppingFeed, setSteppingFeed] = useState(false);

  const loadMarket = useCallback(async () => {
    if (!dbHealth.connected) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const [ovRes, movRes, secRes] = await Promise.all([
        fetch("/api/market/overview"),
        fetch("/api/market/movers?limit=4"),
        fetch("/api/market/sectors"),
      ]);
      if (!ovRes.ok) throw new Error("Failed to load market overview");
      const ov = await ovRes.json();
      const mov = await movRes.json();
      const sec = await secRes.json();
      const list: MarketStock[] = ov.items ?? [];
      setStocks(list);
      setGainers(mov.gainers ?? []);
      setLosers(mov.losers ?? []);
      setSectors(sec.items ?? []);
      setSelectedId((prev) => prev ?? (list[0]?.stock_id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load market");
    } finally {
      setLoading(false);
    }
  }, [dbHealth.connected]);

  useEffect(() => {
    void loadMarket();
  }, [loadMarket]);

  useEffect(() => {
    if (!selectedId || !dbHealth.connected) return;
    fetch(
      `/api/market/stocks/${selectedId}/history?interval=${interval}&limit=90`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.items) {
          setCandles(
            data.items.map((c: Record<string, unknown>) => ({
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
              volume: Number(c.volume ?? 0),
            }))
          );
        }
      })
      .catch(() => undefined);
  }, [selectedId, interval, dbHealth.connected]);

  async function handleSearch(q: string) {
    setSearchQ(q);
    if (!dbHealth.connected) return;
    if (!q.trim()) {
      void loadMarket();
      return;
    }
    try {
      const res = await fetch(
        `/api/market/search?q=${encodeURIComponent(q.trim())}`
      );
      if (res.ok) {
        const data = await res.json();
        setStocks(data.items ?? []);
      }
    } catch {
      // ignore
    }
  }

  async function handlePulseFeed() {
    setSteppingFeed(true);
    try {
      await fetch("/api/market/tick", { method: "POST" });
      await loadMarket();
    } finally {
      setSteppingFeed(false);
    }
  }

  const selected =
    stocks.find((s) => s.stock_id === selectedId) ?? stocks[0] ?? null;

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">
            08 // EQUITY MARKETS &amp; ORDER TICKET
          </div>
          <h2 className="section-title-bold">MARKETS DASHBOARD</h2>
        </div>
        <div className="flex gap-3">
          {dbHealth.connected && (
            <button
              type="button"
              onClick={handlePulseFeed}
              disabled={steppingFeed}
              className="btn-obys"
              style={{ borderColor: "var(--acid-cyan)", color: "var(--acid-cyan)" }}
            >
              {steppingFeed ? "Stepping Feed..." : "Step Market Feed Tick"}
            </button>
          )}
          <Link href="/portfolio" className="btn-obys btn-obys-primary">
            My Portfolio →
          </Link>
        </div>
      </div>

      {!dbHealth.connected ? (
        <DbOfflineBanner screen="Markets Dashboard" />
      ) : loading ? (
        <LoadingState label="Loading listed equities & historical OHLCV..." />
      ) : error ? (
        <ErrorBanner message={error} />
      ) : (
        <>
          <div className="db-panel" style={{ padding: "14px 20px" }}>
            <div className="flex gap-3 items-center flex-wrap">
              <input
                value={searchQ}
                onChange={(e) => handleSearch(e.target.value)}
                className="db-input"
                style={{ maxWidth: 340 }}
                placeholder="Search ticker or company (FULLTEXT)..."
              />
              <span
                className="font-mono-num text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                {stocks.length} listed stocks
              </span>
            </div>
          </div>

          <div className="db-split-2">
            <div>
              <div className="db-panel">
                <div className="db-panel-head">
                  <span className="db-panel-title">
                    {selected
                      ? `${selected.ticker} — ${selected.company_name}`
                      : "Price Chart"}
                  </span>
                  <div className="flex gap-2">
                    {(["1D", "1M", "TICK"] as const).map((iv) => (
                      <button
                        key={iv}
                        type="button"
                        onClick={() => setIntervalType(iv)}
                        className={`btn-obys ${
                          interval === iv ? "btn-obys-acid" : ""
                        }`}
                        style={{ padding: "5px 12px", fontSize: 10 }}
                      >
                        {iv}
                      </button>
                    ))}
                  </div>
                </div>
                <CandlestickChart
                  candles={candles}
                  height={260}
                  emptyText="No historical candles yet for this interval."
                />
              </div>

              <div className="db-panel">
                <div className="db-panel-head">
                  <span className="db-panel-title">
                    Listed Equities (v_market_overview)
                  </span>
                </div>
                <div className="db-table-wrap">
                  <table className="db-table">
                    <thead>
                      <tr>
                        <th>TICKER</th>
                        <th>SECTOR</th>
                        <th>PRICE</th>
                        <th>CHG %</th>
                        <th>VOLUME</th>
                        <th>SOURCE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stocks.map((s) => {
                        const chg = Number(s.day_change_pct ?? 0);
                        const active = selected?.stock_id === s.stock_id;
                        return (
                          <tr
                            key={s.stock_id}
                            onClick={() => setSelectedId(s.stock_id)}
                            style={{
                              cursor: "pointer",
                              background: active
                                ? "rgba(37,242,132,0.06)"
                                : undefined,
                            }}
                          >
                            <td>
                              <b>{s.ticker}</b>
                              <br />
                              <span
                                style={{
                                  fontSize: 10,
                                  color: "var(--text-muted)",
                                }}
                              >
                                {s.company_name}
                              </span>
                            </td>
                            <td>
                              <span className="db-pill">{s.sector_name}</span>
                            </td>
                            <td>
                              <b>{formatINR(s.current_price)}</b>
                            </td>
                            <td>
                              <span
                                className={`db-pill ${
                                  chg >= 0 ? "green" : "red"
                                }`}
                              >
                                {formatPct(chg)}
                              </span>
                            </td>
                            <td>
                              {Number(s.day_volume ?? 0).toLocaleString("en-IN")}
                            </td>
                            <td>
                              <span
                                className={`db-pill ${
                                  s.price_source === "ENGINE" ? "cyan" : ""
                                }`}
                              >
                                {s.price_source}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div>
              <div className="db-panel">
                <div className="db-panel-head">
                  <span className="db-panel-title">Trade Ticket</span>
                  <span className="db-pill cyan">
                    {selected?.ticker ?? "—"}
                  </span>
                </div>
                <TradeTicket
                  stock={selected}
                  onOrderComplete={() => void loadMarket()}
                />
              </div>

              <div className="db-panel">
                <div className="db-panel-head">
                  <span className="db-panel-title">Top Gainers</span>
                </div>
                {gainers.map((g) => (
                  <div
                    key={g.stock_id}
                    className="flex justify-between py-1.5 border-b border-white/5 font-mono-num text-xs"
                  >
                    <span>
                      <b>{g.ticker}</b> · {formatINR(g.current_price)}
                    </span>
                    <span style={{ color: "var(--acid-green)" }}>
                      {formatPct(g.day_change_pct)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="db-panel">
                <div className="db-panel-head">
                  <span className="db-panel-title">Top Losers</span>
                </div>
                {losers.map((l) => (
                  <div
                    key={l.stock_id}
                    className="flex justify-between py-1.5 border-b border-white/5 font-mono-num text-xs"
                  >
                    <span>
                      <b>{l.ticker}</b> · {formatINR(l.current_price)}
                    </span>
                    <span style={{ color: "var(--acid-red)" }}>
                      {formatPct(l.day_change_pct)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="db-panel">
                <div className="db-panel-head">
                  <span className="db-panel-title">Sector Performance</span>
                </div>
                {sectors.map((sec) => (
                  <div
                    key={sec.sector_id}
                    className="flex justify-between py-1.5 border-b border-white/5 font-mono-num text-xs"
                  >
                    <span>
                      {sec.sector_name} ({sec.stock_count})
                    </span>
                    <span
                      style={{
                        color:
                          Number(sec.avg_change_pct) >= 0
                            ? "var(--acid-green)"
                            : "var(--acid-red)",
                      }}
                    >
                      {formatPct(sec.avg_change_pct)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
