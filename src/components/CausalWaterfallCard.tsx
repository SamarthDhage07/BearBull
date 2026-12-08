"use client";

import React from "react";
import type { CausalDagRecord } from "@/lib/engine/simulation";

export function CausalWaterfallCard({
  record,
}: {
  record: CausalDagRecord | null;
}) {
  if (!record) {
    return (
      <div className="rounded-md border border-dashed border-white/15 bg-[#1b1b1e] p-6 text-center text-xs font-mono-num text-neutral-400">
        Click any trade in the Live Trade Tape or Causal Inspector to trace its
        aggressor/maker ancestry and microsecond latency waterfall.
      </div>
    );
  }

  const wf = record.latency_waterfall;
  const total = Math.max(1, wf.total_us);
  const pct = (v: number) => `${Math.max(4, Math.round((v / total) * 100))}%`;

  return (
    <div className="rounded-md border border-white/15 bg-[#1b1b1e] p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div className="font-display font-bold text-sm">
          Trade #{record.trade_id} Causal Ancestry (Tick {record.tick})
        </div>
        <span className="font-mono-num text-[10px] px-2 py-0.5 rounded bg-[#25f284]/15 text-[#25f284] font-bold">
          EXECUTED
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 font-mono-num text-xs">
        <div className="p-2.5 rounded bg-[#252529] border border-white/10">
          <div className="text-neutral-400 text-[10px] uppercase">
            Aggressor (Taker)
          </div>
          <div className="font-bold text-white mt-0.5">
            {record.aggressor_id}{" "}
            <span
              className={
                record.side === "buy" ? "text-[#25f284]" : "text-[#ff385c]"
              }
            >
              ({record.side.toUpperCase()})
            </span>
          </div>
        </div>
        <div className="p-2.5 rounded bg-[#252529] border border-white/10">
          <div className="text-neutral-400 text-[10px] uppercase">
            Resting Counterpart (Maker)
          </div>
          <div className="font-bold text-white mt-0.5">{record.maker_id}</div>
        </div>
        <div className="p-2.5 rounded bg-[#252529] border border-white/10">
          <div className="text-neutral-400 text-[10px] uppercase">
            Execution Price
          </div>
          <div className="font-bold text-[#00e5ff] mt-0.5">
            ₹{record.price.toFixed(2)}
          </div>
        </div>
        <div className="p-2.5 rounded bg-[#252529] border border-white/10">
          <div className="text-neutral-400 text-[10px] uppercase">
            Quantity Matched
          </div>
          <div className="font-bold text-white mt-0.5">
            {record.quantity} units
          </div>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between text-[11px] font-mono-num text-neutral-400 uppercase mb-1.5">
          <span>End-to-End Latency Waterfall</span>
          <span className="text-[#00e5ff] font-bold">{wf.total_us} μs</span>
        </div>

        <div className="h-6 rounded overflow-hidden flex text-[10px] font-mono-num font-bold text-black">
          <div
            style={{ width: pct(wf.network_ingress_us) }}
            className="bg-blue-400 flex items-center justify-center truncate px-1"
            title={`Ingress: ${wf.network_ingress_us}μs`}
          >
            {wf.network_ingress_us}μs
          </div>
          <div
            style={{ width: pct(wf.validation_us) }}
            className="bg-emerald-400 flex items-center justify-center truncate px-1"
            title={`Risk Check: ${wf.validation_us}μs`}
          >
            {wf.validation_us}
          </div>
          <div
            style={{ width: pct(wf.matching_us) }}
            className="bg-amber-400 flex items-center justify-center truncate px-1"
            title={`Match: ${wf.matching_us}μs`}
          >
            {wf.matching_us}
          </div>
          <div
            style={{ width: pct(wf.queue_wait_us) }}
            className="bg-rose-400 flex items-center justify-center truncate px-1"
            title={`Queue Wait: ${wf.queue_wait_us}μs`}
          >
            {wf.queue_wait_us}μs
          </div>
          <div
            style={{ width: pct(wf.network_egress_us) }}
            className="bg-purple-400 flex items-center justify-center truncate px-1"
            title={`Egress: ${wf.network_egress_us}μs`}
          >
            {wf.network_egress_us}μs
          </div>
        </div>

        <div className="flex flex-wrap gap-3 text-[10px] font-mono-num text-neutral-400 mt-2">
          <span>
            <span className="text-blue-400">■</span> Ingress
          </span>
          <span>
            <span className="text-emerald-400">■</span> Risk Validate
          </span>
          <span>
            <span className="text-amber-400">■</span> Book Match
          </span>
          <span>
            <span className="text-rose-400">■</span> Queue Wait
          </span>
          <span>
            <span className="text-purple-400">■</span> Ack Egress
          </span>
        </div>
      </div>
    </div>
  );
}
