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

export default function OrdersPage() {
  const { dbHealth, user, authLoading, refreshSession } = useBearBull();
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [trades, setTrades] = useState<Array<Record<string, unknown>>>([]);
  const [tradesTotal, setTradesTotal] = useState(0);

  const [statusFilter, setStatusFilter] = useState("");
  const [sideFilter, setSideFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!dbHealth.connected || !user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const ordUrl = `/api/orders?limit=30${
        statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ""
      }`;
      const txUrl = `/api/transactions?limit=30${
        sideFilter ? `&side=${encodeURIComponent(sideFilter)}` : ""
      }`;
      const [oRes, tRes] = await Promise.all([fetch(ordUrl), fetch(txUrl)]);
      if (!oRes.ok) throw new Error("Failed to load orders");
      const oData = await oRes.json();
      const tData = await tRes.json();
      setOrders(oData.items ?? []);
      setOrdersTotal(Number(oData.total ?? 0));
      setTrades(tData.items ?? []);
      setTradesTotal(Number(tData.total ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load orders");
    } finally {
      setLoading(false);
    }
  }, [dbHealth.connected, user, statusFilter, sideFilter]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function handleCancel(orderId: number) {
    const res = await fetch(`/api/orders/${orderId}`, { method: "DELETE" });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.detail || "Cancel failed");
      return;
    }
    await Promise.all([loadOrders(), refreshSession()]);
  }

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">
            11 // ORDER MANAGEMENT &amp; EXECUTION TAPE
          </div>
          <h2 className="section-title-bold">ORDERS &amp; TRANSACTIONS</h2>
        </div>
      </div>

      {!dbHealth.connected ? (
        <DbOfflineBanner screen="Orders & Transactions" />
      ) : authLoading || loading ? (
        <LoadingState label="Loading orders & trade history..." />
      ) : !user ? (
        <AuthRequiredBanner screen="Orders & Transactions" />
      ) : (
        <>
          {error && <ErrorBanner message={error} />}

          <div className="db-panel">
            <div className="db-panel-head">
              <span className="db-panel-title">Orders ({ordersTotal})</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="db-select"
                style={{ width: 160 }}
              >
                <option value="">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="PARTIAL">PARTIAL</option>
                <option value="FILLED">FILLED</option>
                <option value="CANCELLED">CANCELLED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
            </div>
            <div className="db-table-wrap">
              <table className="db-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>STOCK</th>
                    <th>SIDE/TYPE</th>
                    <th>FILLS</th>
                    <th>LIMIT</th>
                    <th>AVG FILL</th>
                    <th>STATUS</th>
                    <th>ACTION / NOTE</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => {
                    const st = String(o.status);
                    const canCancel = st === "PENDING" || st === "PARTIAL";
                    const stCls =
                      st === "FILLED"
                        ? "green"
                        : st === "REJECTED" || st === "CANCELLED"
                        ? "red"
                        : "amber";
                    return (
                      <tr key={String(o.order_id)}>
                        <td>#{String(o.order_id)}</td>
                        <td>
                          <b>{String(o.ticker)}</b>
                        </td>
                        <td>
                          <span
                            className={`db-pill ${
                              o.side === "BUY" ? "green" : "red"
                            }`}
                          >
                            {String(o.side)}
                          </span>{" "}
                          {String(o.order_type)}
                        </td>
                        <td>
                          {String(o.filled_quantity)} / {String(o.quantity)}
                        </td>
                        <td>
                          {o.limit_price
                            ? formatINR(o.limit_price as number)
                            : "MKT"}
                        </td>
                        <td>
                          {o.avg_fill_price
                            ? formatINR(o.avg_fill_price as number)
                            : "—"}
                        </td>
                        <td>
                          <span className={`db-pill ${stCls}`}>{st}</span>
                        </td>
                        <td>
                          {canCancel ? (
                            <button
                              type="button"
                              className="btn-obys"
                              style={{ padding: "4px 10px", fontSize: 10 }}
                              onClick={() => handleCancel(Number(o.order_id))}
                            >
                              Cancel
                            </button>
                          ) : (
                            String(o.reject_reason || "—")
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {orders.length === 0 && (
                    <tr>
                      <td
                        colSpan={8}
                        style={{
                          textAlign: "center",
                          color: "var(--text-muted)",
                        }}
                      >
                        No orders found
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="db-panel">
            <div className="db-panel-head">
              <span className="db-panel-title">
                Trade Execution History (v_transaction_history — {tradesTotal})
              </span>
              <select
                value={sideFilter}
                onChange={(e) => setSideFilter(e.target.value)}
                className="db-select"
                style={{ width: 140 }}
              >
                <option value="">All Sides</option>
                <option value="BUY">BUY</option>
                <option value="SELL">SELL</option>
              </select>
            </div>
            <div className="db-table-wrap">
              <table className="db-table">
                <thead>
                  <tr>
                    <th>TRADE</th>
                    <th>STOCK</th>
                    <th>SIDE</th>
                    <th>PRICE</th>
                    <th>QTY</th>
                    <th>NOTIONAL</th>
                    <th>EXECUTED</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map((t) => (
                    <tr key={`${t.trade_id}-${t.side}`}>
                      <td>#{String(t.trade_id)}</td>
                      <td>
                        <b>{String(t.ticker)}</b>
                      </td>
                      <td>
                        <span
                          className={`db-pill ${
                            t.side === "BUY" ? "green" : "red"
                          }`}
                        >
                          {String(t.side)}
                        </span>
                      </td>
                      <td>{formatINR(t.price as number)}</td>
                      <td>{Number(t.quantity).toFixed(2)}</td>
                      <td>{formatINR(t.notional as number)}</td>
                      <td style={{ color: "var(--text-muted)" }}>
                        {formatDateTime(t.executed_at as string)}
                      </td>
                    </tr>
                  ))}
                  {trades.length === 0 && (
                    <tr>
                      <td
                        colSpan={7}
                        style={{
                          textAlign: "center",
                          color: "var(--text-muted)",
                        }}
                      >
                        No executed trades yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
