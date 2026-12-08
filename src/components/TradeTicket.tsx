"use client";

import React, { useEffect, useState } from "react";
import { useBearBull } from "./BearBullProvider";
import { formatINR } from "@/lib/format";

export interface StockSummary {
  stock_id: number;
  ticker: string;
  company_name?: string;
  current_price: number;
  tick_size?: number;
  price_source?: string;
}

export function TradeTicket({
  stock,
  defaultOrderType = "LIMIT",
  prefillPrice,
  onOrderComplete,
}: {
  stock: StockSummary | null;
  defaultOrderType?: "MARKET" | "LIMIT";
  prefillPrice?: number | null;
  onOrderComplete?: () => void;
}) {
  const { dbHealth, user, wallet, openAuthModal, refreshSession } =
    useBearBull();

  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT">(
    defaultOrderType
  );
  const [qty, setQty] = useState("5");
  const [tif, setTif] = useState<"DAY" | "GTC" | "IOC">("DAY");
  const [limitPrice, setLimitPrice] = useState(
    stock ? Number(stock.current_price).toFixed(2) : "100.00"
  );
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (prefillPrice != null && Number.isFinite(prefillPrice)) {
      setOrderType("LIMIT");
      setLimitPrice(prefillPrice.toFixed(2));
    }
  }, [prefillPrice]);

  useEffect(() => {
    if (stock && !prefillPrice) {
      setLimitPrice(Number(stock.current_price).toFixed(2));
    }
  }, [stock?.stock_id]);

  const numericQty = Math.max(0, Number(qty) || 0);
  const effectivePrice =
    orderType === "LIMIT"
      ? Number(limitPrice) || 0
      : Number(stock?.current_price ?? 100);
  const estNotional = numericQty * effectivePrice;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);

    if (!dbHealth.connected) {
      setMsg({
        text: "Connect Railway/local MySQL to submit persisted orders.",
        ok: false,
      });
      return;
    }
    if (!user) {
      openAuthModal("login");
      return;
    }
    if (!stock) {
      setMsg({ text: "Select a stock first.", ok: false });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stock_id: stock.stock_id,
          side,
          order_type: orderType,
          time_in_force: tif,
          quantity: numericQty,
          limit_price: orderType === "LIMIT" ? Number(limitPrice) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ text: data.detail || "Order failed", ok: false });
        return;
      }

      await refreshSession();
      onOrderComplete?.();

      if (data.status === "REJECTED") {
        setMsg({
          text: `Order #${data.order_id} REJECTED: ${data.reject_reason || "Risk check failed"}`,
          ok: false,
        });
      } else {
        setMsg({
          text: `Order #${data.order_id} ${data.status} (filled ${data.filled_quantity}/${data.quantity})`,
          ok: true,
        });
      }
    } catch {
      setMsg({ text: "Network error submitting order", ok: false });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="db-form-row">
        <label>Side</label>
        <div className="db-seg-group">
          <button
            type="button"
            className={`db-seg-btn ${side === "BUY" ? "active-buy" : ""}`}
            onClick={() => setSide("BUY")}
          >
            BUY
          </button>
          <button
            type="button"
            className={`db-seg-btn ${side === "SELL" ? "active-sell" : ""}`}
            onClick={() => setSide("SELL")}
          >
            SELL
          </button>
        </div>
      </div>

      <div className="db-form-row">
        <label>Order Type</label>
        <div className="db-seg-group">
          <button
            type="button"
            className={`db-seg-btn ${orderType === "MARKET" ? "active-cyan" : ""}`}
            onClick={() => setOrderType("MARKET")}
          >
            MARKET
          </button>
          <button
            type="button"
            className={`db-seg-btn ${orderType === "LIMIT" ? "active-cyan" : ""}`}
            onClick={() => setOrderType("LIMIT")}
          >
            LIMIT
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="db-form-row">
          <label>Quantity</label>
          <input
            type="number"
            min="1"
            step="1"
            required
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className="db-input"
          />
        </div>
        <div className="db-form-row">
          <label>TIF</label>
          <select
            value={tif}
            onChange={(e) => setTif(e.target.value as "DAY" | "GTC" | "IOC")}
            className="db-select"
          >
            <option value="DAY">DAY</option>
            <option value="GTC">GTC</option>
            <option value="IOC">IOC</option>
          </select>
        </div>
      </div>

      {orderType === "LIMIT" && (
        <div className="db-form-row">
          <label>Limit Price (₹)</label>
          <input
            type="number"
            min="0.01"
            step={stock?.tick_size ?? 0.01}
            required
            value={limitPrice}
            onChange={(e) => setLimitPrice(e.target.value)}
            className="db-input"
          />
        </div>
      )}

      <div
        className="font-mono-num flex justify-between mb-3"
        style={{ fontSize: 11.5, color: "var(--text-muted)" }}
      >
        <span>
          Est. Notional:{" "}
          <b style={{ color: "var(--text-pure)" }}>{formatINR(estNotional)}</b>
        </span>
        <span>
          Avail Cash:{" "}
          <b style={{ color: "var(--acid-green)" }}>
            {wallet ? formatINR(wallet.available_balance) : "Sign in"}
          </b>
        </span>
      </div>

      <button
        type="submit"
        disabled={submitting}
        className={`btn-obys ${
          side === "BUY" ? "btn-obys-acid" : "btn-obys-primary"
        }`}
        style={{ width: "100%" }}
      >
        {submitting ? "Executing..." : `Submit ${side} Order →`}
      </button>

      {msg && (
        <div className={`db-msg-box ${msg.ok ? "ok" : "err"}`}>{msg.text}</div>
      )}
    </form>
  );
}
