"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { useBearBull } from "@/components/BearBullProvider";
import { ARCHETYPE_CATALOG, type ArchetypeKey } from "@/lib/engine/agents";
import {
  DEFAULT_AGENT_COUNTS,
  EXPERIMENT_TEMPLATES,
  type StrategyRule,
} from "@/lib/engine/simulation";

export default function AgentsPage() {
  const { sim, resetSim, startSim } = useBearBull();
  const [counts, setCounts] = useState<Partial<Record<ArchetypeKey, number>>>({
    ...DEFAULT_AGENT_COUNTS,
  });
  const [rules, setRules] = useState<StrategyRule[]>([
    {
      id: "rule-1",
      metric: "ofi",
      op: ">",
      threshold: 2.0,
      action: "buy_passive",
      quantity: 2,
      enabled: true,
    },
    {
      id: "rule-2",
      metric: "spread",
      op: ">",
      threshold: 0.12,
      action: "sell_passive",
      quantity: 2,
      enabled: true,
    },
  ]);

  const leaderboard = sim.getAgentLeaderboard().slice(0, 25);

  function applyTemplate(tplId: string) {
    const tpl = EXPERIMENT_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setCounts(tpl.agent_counts);
    resetSim({
      agentCounts: tpl.agent_counts,
      strategyRules: rules,
      shock: tpl.initial_shock,
    });
    startSim();
  }

  function deployCustomPopulation() {
    resetSim({ agentCounts: counts, strategyRules: rules });
    startSim();
  }

  function addRule() {
    setRules((prev) => [
      ...prev,
      {
        id: `rule-${Date.now()}`,
        metric: "ofi",
        op: "<",
        threshold: -2.0,
        action: "sell_passive",
        quantity: 2,
        enabled: true,
      },
    ]);
  }

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">03 // AUTONOMOUS AGENT HUB</div>
          <h2 className="section-title-bold">11 TRADER ARCHETYPES</h2>
        </div>
        <Link href="/terminal" className="btn-obys btn-obys-primary">
          Deploy in Market →
        </Link>
      </div>

      {/* Live Agent Leaderboard Table */}
      <div
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border-line)",
          marginBottom: 40,
          borderRadius: 4,
          overflow: "hidden",
        }}
      >
        <div className="overflow-x-auto">
          <table className="obys-table">
            <thead>
              <tr>
                <th>AGENT ID</th>
                <th>ARCHETYPE</th>
                <th>INVENTORY</th>
                <th>UNREALIZED PNL</th>
                <th>FILL RATE</th>
                <th>LATENCY</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((a, idx) => (
                <tr key={a.agent_id}>
                  <td>
                    #{idx + 1} <b>{a.agent_id}</b>
                  </td>
                  <td>
                    <span className="db-pill cyan">{a.archetype}</span>
                  </td>
                  <td>{a.inventory}</td>
                  <td
                    style={{
                      color:
                        a.unrealized_pnl >= 0
                          ? "var(--acid-green)"
                          : "var(--acid-red)",
                    }}
                  >
                    ₹{a.unrealized_pnl.toFixed(2)}
                  </td>
                  <td>{(a.fill_rate * 100).toFixed(0)}%</td>
                  <td>{a.latency_us}μs</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Experiment Templates */}
      <div className="db-panel">
        <div className="db-panel-head">
          <span className="db-panel-title">PRD Experiment Templates</span>
        </div>
        <div className="grid md:grid-cols-3 lg:grid-cols-5 gap-3">
          {EXPERIMENT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => applyTemplate(tpl.id)}
              className="text-left p-4 rounded border border-white/10 bg-[#222222] hover:border-[#25f284] transition"
            >
              <div className="font-mono-num text-[10px] text-[#00e5ff] font-bold">
                {tpl.id}
              </div>
              <div className="font-display text-sm font-bold mt-1">
                {tpl.name}
              </div>
              <p className="text-xs text-[#a0a0a0] mt-1">{tpl.description}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Population & Strategy DSL */}
      <div className="db-split-2 mb-8">
        <div className="db-panel">
          <div className="db-panel-head">
            <span className="db-panel-title">Population Composer</span>
            <button
              type="button"
              onClick={deployCustomPopulation}
              className="btn-obys btn-obys-acid"
              style={{ padding: "7px 14px", fontSize: 10.5 }}
            >
              Deploy Population
            </button>
          </div>
          <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-2.5 font-mono-num text-xs">
            {ARCHETYPE_CATALOG.map((arch) => (
              <div
                key={arch.key}
                className="p-2.5 rounded bg-[#18181b] border border-white/10 flex items-center justify-between gap-2"
              >
                <span className="truncate">{arch.title}</span>
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={counts[arch.key] ?? 0}
                  onChange={(e) =>
                    setCounts((prev) => ({
                      ...prev,
                      [arch.key]: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="db-input"
                  style={{ width: 64, padding: "4px 8px", textAlign: "right" }}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="db-panel">
          <div className="db-panel-head">
            <span className="db-panel-title">Strategy Rule DSL (IF/THEN)</span>
            <button
              type="button"
              onClick={addRule}
              className="btn-obys"
              style={{ padding: "6px 12px", fontSize: 10.5 }}
            >
              <Plus className="w-3 h-3" /> Add Rule
            </button>
          </div>
          <div className="space-y-2.5 font-mono-num text-xs">
            {rules.map((r) => (
              <div
                key={r.id}
                className="p-2.5 rounded bg-[#18181b] border border-white/10 flex flex-wrap items-center gap-2"
              >
                <span style={{ color: "var(--acid-cyan)", fontWeight: 700 }}>
                  IF
                </span>
                <select
                  value={r.metric}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((x) =>
                        x.id === r.id
                          ? { ...x, metric: e.target.value as StrategyRule["metric"] }
                          : x
                      )
                    )
                  }
                  className="db-select"
                  style={{ width: "auto", padding: "4px 8px" }}
                >
                  <option value="ofi">OFI</option>
                  <option value="spread">Spread</option>
                  <option value="mid_delta">Mid Δ</option>
                </select>
                <select
                  value={r.op}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((x) =>
                        x.id === r.id
                          ? { ...x, op: e.target.value as ">" | "<" }
                          : x
                      )
                    )
                  }
                  className="db-select"
                  style={{ width: "auto", padding: "4px 8px" }}
                >
                  <option value=">">&gt;</option>
                  <option value="<">&lt;</option>
                </select>
                <input
                  type="number"
                  step="0.05"
                  value={r.threshold}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((x) =>
                        x.id === r.id
                          ? { ...x, threshold: Number(e.target.value) }
                          : x
                      )
                    )
                  }
                  className="db-input"
                  style={{ width: 68, padding: "4px 8px" }}
                />
                <span style={{ color: "var(--acid-green)", fontWeight: 700 }}>
                  THEN
                </span>
                <select
                  value={r.action}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((x) =>
                        x.id === r.id
                          ? { ...x, action: e.target.value as StrategyRule["action"] }
                          : x
                      )
                    )
                  }
                  className="db-select"
                  style={{ width: "auto", padding: "4px 8px" }}
                >
                  <option value="buy_passive">BUY Passive</option>
                  <option value="sell_passive">SELL Passive</option>
                  <option value="buy_market">BUY Market</option>
                  <option value="sell_market">SELL Market</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setRules((prev) => prev.filter((x) => x.id !== r.id))
                  }
                  className="ml-auto p-1 text-neutral-400 hover:text-[#ff385c]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Archetype Formula Boxes */}
      <div className="agent-grid-spacious">
        {ARCHETYPE_CATALOG.map((arch, idx) => (
          <div key={arch.key} className="agent-box" data-orb-text="AGENT">
            <div className="agent-box-title">
              {idx + 1}. {arch.title}
            </div>
            <p className="card-text-muted">{arch.description}</p>
            <div className="agent-box-formula">{arch.formula}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
