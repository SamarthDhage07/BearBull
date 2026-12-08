"use client";

import React from "react";
import type { BookSnapshot } from "@/lib/engine/matching-engine";

export function OrderBookLadder({
  snapshot,
  onSelectPrice,
}: {
  snapshot: BookSnapshot;
  onSelectPrice?: (price: number) => void;
}) {
  const bids = snapshot.bids.slice(0, 8);
  const asks = [...snapshot.asks.slice(0, 8)].reverse();
  const maxQty = Math.max(
    ...bids.map((b) => b.quantity),
    ...asks.map((a) => a.quantity),
    10
  );

  return (
    <div>
      <div>
        {asks.map((a) => {
          const pct = Math.min(100, (a.quantity / maxQty) * 100);
          return (
            <button
              key={`ask-${a.price}`}
              type="button"
              onClick={() => onSelectPrice?.(a.price)}
              className="orderbook-row ask"
            >
              <div className="depth-bar" style={{ width: `${pct}%` }} />
              <span>₹{a.price.toFixed(2)}</span>
              <span>{a.quantity.toFixed(1)}</span>
              <span style={{ color: "var(--text-muted)" }}>{a.orders}</span>
            </button>
          );
        })}
      </div>

      <div className="spread-banner-bold">
        <span className="mid-val">₹{(snapshot.mid ?? 100).toFixed(2)}</span>
        <span className="spread-val">
          SPREAD: ₹{(snapshot.spread ?? 0.05).toFixed(2)}
        </span>
      </div>

      <div>
        {bids.map((b) => {
          const pct = Math.min(100, (b.quantity / maxQty) * 100);
          return (
            <button
              key={`bid-${b.price}`}
              type="button"
              onClick={() => onSelectPrice?.(b.price)}
              className="orderbook-row bid"
            >
              <div className="depth-bar" style={{ width: `${pct}%` }} />
              <span>₹{b.price.toFixed(2)}</span>
              <span>{b.quantity.toFixed(1)}</span>
              <span style={{ color: "var(--text-muted)" }}>{b.orders}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
