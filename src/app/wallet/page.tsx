"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useBearBull } from "@/components/BearBullProvider";
import {
  AuthRequiredBanner,
  DbOfflineBanner,
  ErrorBanner,
  LoadingState,
} from "@/components/StatusBanners";
import { formatDateTime, formatINR } from "@/lib/format";

export default function WalletPage() {
  const { dbHealth, user, authLoading, refreshSession } = useBearBull();
  const [wallet, setWallet] = useState<Record<string, unknown> | null>(null);
  const [txItems, setTxItems] = useState<Array<Record<string, unknown>>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const pageSize = 20;

  const [amount, setAmount] = useState("10000");
  const [description, setDescription] = useState("");
  const [actionMsg, setActionMsg] = useState<{ text: string; ok: boolean } | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadWallet = useCallback(async () => {
    if (!dbHealth.connected || !user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [wRes, txRes] = await Promise.all([
        fetch("/api/wallet"),
        fetch(
          `/api/wallet/transactions?limit=${pageSize}&offset=${page * pageSize}`
        ),
      ]);
      if (!wRes.ok) throw new Error("Failed to load wallet");
      setWallet(await wRes.json());
      const txData = await txRes.json();
      setTxItems(txData.items ?? []);
      setTotal(Number(txData.total ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load wallet");
    } finally {
      setLoading(false);
    }
  }, [dbHealth.connected, user, page]);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  async function handleAction(kind: "deposit" | "withdraw") {
    setActionMsg(null);
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setActionMsg({ text: "Enter a positive amount.", ok: false });
      return;
    }
    try {
      const res = await fetch(`/api/wallet/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: amt,
          description: description.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionMsg({ text: data.detail || "Transaction failed", ok: false });
        return;
      }
      setDescription("");
      await Promise.all([loadWallet(), refreshSession()]);
      setActionMsg({
        text: `${kind.toUpperCase()} of ${formatINR(amt)} completed.`,
        ok: true,
      });
    } catch {
      setActionMsg({ text: "Network error", ok: false });
    }
  }

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">
            09 // VIRTUAL INR WALLET &amp; LEDGER
          </div>
          <h2 className="section-title-bold">WALLET &amp; STATEMENT</h2>
        </div>
      </div>

      {!dbHealth.connected ? (
        <DbOfflineBanner screen="Wallet & Ledger" />
      ) : authLoading || loading ? (
        <LoadingState label="Loading wallet ledger..." />
      ) : !user ? (
        <AuthRequiredBanner screen="Wallet & Ledger" />
      ) : error ? (
        <ErrorBanner message={error} />
      ) : (
        <>
          <div className="db-kpi-grid">
            <div className="db-kpi-card">
              <div className="db-kpi-label">Total Balance</div>
              <div className="db-kpi-val">
                {formatINR(wallet?.balance as number)}
              </div>
            </div>
            <div className="db-kpi-card">
              <div className="db-kpi-label">Available Cash</div>
              <div
                className="db-kpi-val"
                style={{ color: "var(--acid-green)" }}
              >
                {formatINR(wallet?.available_balance as number)}
              </div>
            </div>
            <div className="db-kpi-card">
              <div className="db-kpi-label">Reserved in Orders</div>
              <div
                className="db-kpi-val"
                style={{ color: "var(--acid-amber)" }}
              >
                {formatINR(wallet?.reserved_balance as number)}
              </div>
            </div>
            <div className="db-kpi-card">
              <div className="db-kpi-label">Currency</div>
              <div className="db-kpi-val">
                {String(wallet?.currency ?? "INR")}
              </div>
            </div>
          </div>

          <div className="db-split-2">
            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">
                  Wallet Ledger (v_wallet_statement)
                </span>
                <span
                  className="font-mono-num text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Total: {total}
                </span>
              </div>
              <div className="db-table-wrap">
                <table className="db-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>TYPE</th>
                      <th>AMOUNT</th>
                      <th>BALANCE AFTER</th>
                      <th>DESCRIPTION</th>
                      <th>TIME</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txItems.map((r) => {
                      const amt = Number(r.amount);
                      const cls = amt > 0 ? "green" : amt < 0 ? "red" : "amber";
                      return (
                        <tr key={String(r.wtx_id)}>
                          <td>#{String(r.wtx_id)}</td>
                          <td>
                            <span className={`db-pill ${cls}`}>
                              {String(r.txn_type)}
                            </span>
                          </td>
                          <td
                            style={{
                              color:
                                amt >= 0
                                  ? "var(--acid-green)"
                                  : "var(--acid-red)",
                            }}
                          >
                            {amt >= 0 ? "+" : ""}
                            {formatINR(amt)}
                          </td>
                          <td>{formatINR(r.balance_after as number)}</td>
                          <td>{String(r.description ?? "—")}</td>
                          <td style={{ color: "var(--text-muted)" }}>
                            {formatDateTime(r.created_at as string)}
                          </td>
                        </tr>
                      );
                    })}
                    {txItems.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          style={{
                            textAlign: "center",
                            color: "var(--text-muted)",
                          }}
                        >
                          No transactions
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end items-center gap-3 mt-4 font-mono-num text-xs">
                <button
                  type="button"
                  className="btn-obys"
                  style={{ padding: "6px 12px" }}
                  disabled={page <= 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  ← Prev
                </button>
                <span>Page {page + 1}</span>
                <button
                  type="button"
                  className="btn-obys"
                  style={{ padding: "6px 12px" }}
                  disabled={(page + 1) * pageSize >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next →
                </button>
              </div>
            </div>

            <div className="db-panel">
              <div className="db-panel-head">
                <span className="db-panel-title">Deposit / Withdraw</span>
              </div>
              <div className="db-form-row">
                <label>Amount (₹)</label>
                <input
                  type="number"
                  min="1"
                  step="100"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="db-input"
                />
              </div>
              <div className="db-form-row">
                <label>Note</label>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="UPI / NEFT transfer"
                  className="db-input"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  className="btn-obys btn-obys-acid"
                  onClick={() => handleAction("deposit")}
                >
                  + Deposit
                </button>
                <button
                  type="button"
                  className="btn-obys"
                  onClick={() => handleAction("withdraw")}
                >
                  - Withdraw
                </button>
              </div>
              {actionMsg && (
                <div className={`db-msg-box ${actionMsg.ok ? "ok" : "err"}`}>
                  {actionMsg.text}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
