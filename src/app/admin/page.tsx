"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useBearBull } from "@/components/BearBullProvider";
import {
  DbOfflineBanner,
  ErrorBanner,
  LoadingState,
} from "@/components/StatusBanners";
import { formatINR } from "@/lib/format";

export default function AdminPage() {
  const { dbHealth, user, authLoading } = useBearBull();
  const [sectors, setSectors] = useState<Array<Record<string, unknown>>>([]);
  const [stocks, setStocks] = useState<Array<Record<string, unknown>>>([]);
  const [dividends, setDividends] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [coName, setCoName] = useState("");
  const [coSector, setCoSector] = useState("");
  const [ticker, setTicker] = useState("");
  const [initPrice, setInitPrice] = useState("750");
  const [createMsg, setCreateMsg] = useState<{ text: string; ok: boolean } | null>(
    null
  );

  const [divStockId, setDivStockId] = useState("");
  const [divAmt, setDivAmt] = useState("10");
  const [opsMsg, setOpsMsg] = useState<{ text: string; ok: boolean } | null>(
    null
  );

  const loadAdmin = useCallback(async () => {
    if (!dbHealth.connected || !user || user.role !== "ADMIN") {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [secRes, divRes, stRes] = await Promise.all([
        fetch("/api/admin/sectors"),
        fetch("/api/admin/dividends"),
        fetch("/api/market/stocks"),
      ]);
      if (!secRes.ok) throw new Error("Failed to load admin console");
      const secData = await secRes.json();
      const divData = await divRes.json();
      const stData = await stRes.json();
      const secList = secData.items ?? [];
      const stList = stData.items ?? [];
      setSectors(secList);
      setDividends(divData.items ?? []);
      setStocks(stList);
      if (secList[0] && !coSector) setCoSector(String(secList[0].sector_id));
      if (stList[0] && !divStockId) setDivStockId(String(stList[0].stock_id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Admin load failed");
    } finally {
      setLoading(false);
    }
  }, [dbHealth.connected, user, coSector, divStockId]);

  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);

  async function handleCreateListing(e: React.FormEvent) {
    e.preventDefault();
    setCreateMsg(null);
    try {
      const coRes = await fetch("/api/admin/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: coName.trim(),
          sector_id: Number(coSector),
        }),
      });
      const co = await coRes.json();
      if (!coRes.ok) throw new Error(co.detail || "Company create failed");

      const stRes = await fetch("/api/admin/stocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_id: co.company_id,
          ticker: ticker.trim().toUpperCase(),
          initial_price: Number(initPrice),
        }),
      });
      const st = await stRes.json();
      if (!stRes.ok) throw new Error(st.detail || "Stock create failed");

      setCoName("");
      setTicker("");
      await loadAdmin();
      setCreateMsg({ text: `Listed ${st.ticker} (${co.name})`, ok: true });
    } catch (err) {
      setCreateMsg({
        text: err instanceof Error ? err.message : "Failed",
        ok: false,
      });
    }
  }

  async function handleDeclareDividend() {
    setOpsMsg(null);
    const res = await fetch("/api/admin/dividends", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stock_id: Number(divStockId),
        amount_per_share: Number(divAmt),
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setOpsMsg({ text: d.detail || "Declare failed", ok: false });
      return;
    }
    await loadAdmin();
    setOpsMsg({
      text: `Declared dividend #${d.dividend_id} for ${d.ticker}`,
      ok: true,
    });
  }

  async function handlePayDividend(id: number) {
    setOpsMsg(null);
    const res = await fetch(`/api/admin/dividends/${id}/pay`, {
      method: "POST",
    });
    const d = await res.json();
    if (!res.ok) {
      setOpsMsg({ text: d.detail || "Payout failed", ok: false });
      return;
    }
    await loadAdmin();
    setOpsMsg({
      text: `Paid dividend #${id}: ${d.holders_paid ?? 0} holders credited ${formatINR(d.total_paid ?? 0)}`,
      ok: true,
    });
  }

  async function handleEod() {
    setOpsMsg(null);
    const res = await fetch("/api/admin/eod", { method: "POST" });
    const d = await res.json();
    if (!res.ok) {
      setOpsMsg({ text: d.detail || "EOD failed", ok: false });
      return;
    }
    setOpsMsg({
      text: `EOD complete (${d.eod_date}): expired ${d.expired_day_orders} DAY orders, saved ${d.snapshots_taken} snapshots.`,
      ok: true,
    });
  }

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">
            13 // EXCHANGE OPERATIONS &amp; DIVIDENDS
          </div>
          <h2 className="section-title-bold">ADMIN CONSOLE</h2>
        </div>
      </div>

      {!dbHealth.connected ? (
        <DbOfflineBanner screen="Admin Console" />
      ) : authLoading || loading ? (
        <LoadingState label="Loading Admin Console..." />
      ) : !user || user.role !== "ADMIN" ? (
        <div className="db-empty-banner">
          <h3>ADMIN Role Required</h3>
          <p>
            Sign in with an ADMIN account (e.g. demo <code>admin</code>) to
            manage listings, dividends, and end-of-day settlement.
          </p>
        </div>
      ) : (
        <>
          {error && <ErrorBanner message={error} />}

          <div className="db-split-2">
            <form onSubmit={handleCreateListing} className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">
                  Create Listed Company &amp; Stock
                </span>
              </div>
              <div className="db-form-row">
                <label>Company Name</label>
                <input
                  required
                  value={coName}
                  onChange={(e) => setCoName(e.target.value)}
                  className="db-input"
                  placeholder="Bharati Cloud Corp"
                />
              </div>
              <div className="db-form-row">
                <label>Sector</label>
                <select
                  value={coSector}
                  onChange={(e) => setCoSector(e.target.value)}
                  className="db-select"
                >
                  {sectors.map((s) => (
                    <option key={String(s.sector_id)} value={String(s.sector_id)}>
                      {String(s.name)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="db-form-row">
                  <label>Ticker</label>
                  <input
                    required
                    value={ticker}
                    onChange={(e) => setTicker(e.target.value)}
                    className="db-input"
                    placeholder="BCLOUD"
                  />
                </div>
                <div className="db-form-row">
                  <label>Initial Price (₹)</label>
                  <input
                    type="number"
                    min="1"
                    step="0.05"
                    required
                    value={initPrice}
                    onChange={(e) => setInitPrice(e.target.value)}
                    className="db-input"
                  />
                </div>
              </div>
              <button type="submit" className="btn-obys btn-obys-primary">
                Create Company + Stock →
              </button>
              {createMsg && (
                <div className={`db-msg-box ${createMsg.ok ? "ok" : "err"}`}>
                  {createMsg.text}
                </div>
              )}
            </form>

            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">
                  Dividends &amp; End-of-Day Settlement
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="db-form-row">
                  <label>Stock</label>
                  <select
                    value={divStockId}
                    onChange={(e) => setDivStockId(e.target.value)}
                    className="db-select"
                  >
                    {stocks.map((s) => (
                      <option key={String(s.stock_id)} value={String(s.stock_id)}>
                        {String(s.ticker)} ({formatINR(s.current_price as number)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="db-form-row">
                  <label>Amount / Share (₹)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={divAmt}
                    onChange={(e) => setDivAmt(e.target.value)}
                    className="db-input"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2.5 mb-3">
                <button
                  type="button"
                  className="btn-obys btn-obys-acid"
                  onClick={handleDeclareDividend}
                >
                  Declare Dividend
                </button>
                <button
                  type="button"
                  className="btn-obys"
                  style={{
                    borderColor: "var(--acid-amber)",
                    color: "var(--acid-amber)",
                  }}
                  onClick={handleEod}
                >
                  Run End-of-Day (Cursors)
                </button>
              </div>
              {opsMsg && (
                <div className={`db-msg-box ${opsMsg.ok ? "ok" : "err"}`}>
                  {opsMsg.text}
                </div>
              )}
            </div>
          </div>

          <div className="db-panel">
            <div className="db-panel-head">
              <span className="db-panel-title">
                Declared &amp; Paid Dividends
              </span>
            </div>
            <table className="db-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>TICKER</th>
                  <th>AMOUNT/SHARE</th>
                  <th>STATUS</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {dividends.map((d) => (
                  <tr key={String(d.dividend_id)}>
                    <td>#{String(d.dividend_id)}</td>
                    <td>
                      <b>{String(d.ticker)}</b>
                    </td>
                    <td>{formatINR(d.amount_per_share as number)}</td>
                    <td>
                      <span
                        className={`db-pill ${
                          d.status === "PAID" ? "green" : "amber"
                        }`}
                      >
                        {String(d.status)}
                      </span>
                    </td>
                    <td>
                      {d.status === "DECLARED" ? (
                        <button
                          type="button"
                          className="btn-obys btn-obys-acid"
                          style={{ padding: "4px 10px", fontSize: 10 }}
                          onClick={() =>
                            handlePayDividend(Number(d.dividend_id))
                          }
                        >
                          Pay (Cursor)
                        </button>
                      ) : (
                        String(d.paid_on ?? "—")
                      )}
                    </td>
                  </tr>
                ))}
                {dividends.length === 0 && (
                  <tr>
                    <td colSpan={5}>No dividends declared</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
