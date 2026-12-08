"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useBearBull } from "@/components/BearBullProvider";
import { CausalWaterfallCard } from "@/components/CausalWaterfallCard";
import type { CausalDagRecord, ShockType } from "@/lib/engine/simulation";

export default function ShocksPage() {
  const router = useRouter();
  const { sim, injectShock } = useBearBull();
  const [selectedTrade, setSelectedTrade] = useState<CausalDagRecord | null>(
    null
  );

  const dagRecords = [...sim.causalDag].reverse().slice(0, 35);

  const cards: Array<{
    type: ShockType;
    title: string;
    color: string;
    desc: string;
    btnClass: string;
  }> = [
    {
      type: "flash_crash",
      title: "⚡ Flash Crash",
      color: "var(--acid-red)",
      desc: "Instant depth drainage triggering sudden liquidity collapse.",
      btnClass: "btn-obys btn-obys-primary",
    },
    {
      type: "liquidity_crisis",
      title: "💧 Liquidity Crisis",
      color: "var(--acid-amber)",
      desc: "Market makers withdraw quote depth, expanding bid-ask spreads.",
      btnClass: "btn-obys btn-obys-primary",
    },
    {
      type: "positive_news",
      title: "📈 Earnings Leap",
      color: "var(--acid-green)",
      desc: "Positive fundamental news shock shifting valuation upward.",
      btnClass: "btn-obys btn-obys-acid",
    },
  ];

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">06 // MARKET SHOCK ENGINE</div>
          <h2 className="section-title-bold">INJECT REGIME TRANSITIONS</h2>
        </div>
      </div>

      <div className="shock-grid-obys mb-10">
        {cards.map((c) => (
          <div key={c.type} className="shock-card" data-orb-text="SHOCK">
            <div>
              <h3 style={{ color: c.color }}>{c.title}</h3>
              <p className="card-text-muted">{c.desc}</p>
            </div>
            <button
              type="button"
              className={c.btnClass}
              onClick={() => {
                injectShock(c.type, 1.5, 50);
                router.push("/terminal");
              }}
            >
              Inject Shock
            </button>
          </div>
        ))}
      </div>

      <div className="db-split-2">
        <div className="db-panel">
          <div className="db-panel-head">
            <span className="db-panel-title">Causal Event DAG Log</span>
            <span className="db-pill cyan">Regime: {sim.regime}</span>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-white/5 font-mono-num text-xs">
            {dagRecords.map((rec) => (
              <button
                key={rec.trade_id}
                type="button"
                onClick={() => setSelectedTrade(rec)}
                className="w-full py-2.5 px-2 flex justify-between hover:bg-white/5 text-left"
              >
                <span>
                  <b>#{rec.trade_id}</b> · {rec.aggressor_id} → {rec.maker_id}
                </span>
                <span style={{ color: "var(--acid-cyan)" }}>
                  ₹{rec.price.toFixed(2)} ({rec.latency_waterfall.total_us}μs)
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="db-panel">
          <div className="db-panel-head">
            <span className="db-panel-title">Latency Waterfall Trace</span>
          </div>
          <CausalWaterfallCard
            record={selectedTrade ?? dagRecords[0] ?? null}
          />
        </div>
      </div>
    </div>
  );
}
