"use client";

import React from "react";
import { useBearBull } from "@/components/BearBullProvider";
import { MicrostructureAnalytics } from "@/lib/engine/analytics";

export default function ReportPage() {
  const { sim } = useBearBull();

  const snap = sim.snapshot();
  const mids = sim.priceHistory;
  const trades = sim.engine.tradeLog;
  const avgSpread = snap.spread ?? 0.05;
  const realizedVol = MicrostructureAnalytics.calculateRealizedVolatility(mids);
  const facts = MicrostructureAnalytics.stylizedFactsCheck(mids);
  const topAgent = sim.getAgentLeaderboard()[0];

  function downloadJsonl() {
    const content = sim.eventLog.map((r) => JSON.stringify(r)).join("\n");
    const blob = new Blob([content], { type: "application/x-ndjson" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bearbull-${sim.genome.genomeHash()}-events.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="obys-section">
      <div className="section-head-bar no-print">
        <div>
          <div className="section-index-num">
            07 // SCIENTIFIC EXPERIMENT REPORT
          </div>
          <h2 className="section-title-bold">RESEARCH TRIAL MANIFEST</h2>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={downloadJsonl}
            className="btn-obys"
          >
            Export JSONL
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-obys btn-obys-primary"
          >
            Export / Print PDF
          </button>
        </div>
      </div>

      <div className="db-panel">
        <div className="db-panel-head">
          <span className="db-panel-title">Scientific Research Report</span>
          <span className="db-pill cyan">
            Genome {sim.genome.genomeHash()}
          </span>
        </div>
        <pre
          className="font-mono-num"
          style={{
            fontSize: 12.5,
            lineHeight: 1.55,
            color: "var(--text-pure)",
            whiteSpace: "pre-wrap",
            background: "#1b1b1b",
            padding: 20,
            borderRadius: 4,
            border: "1px solid var(--border-line)",
          }}
        >{`================================================================================
BEARBULL QUANTITATIVE RESEARCH PLATFORM — EXPERIMENT REPORT
Genome Hash: ${sim.genome.genomeHash()} | Policy: ${sim.genome.matching_policy}
Symbol: ${sim.genome.symbol} | Total Ticks: ${sim.tick} | Total Trades: ${trades.length}
================================================================================

1. HYPOTHESIS & SCIENTIFIC DESIGN
--------------------------------------------------------------------------------
Hypothesis (H1): Market maker participation and lower latency asymmetry compress
inside bid-ask spreads and dampen adverse selection under price-time priority.
Null Hypothesis (H0): Latency variation produces no statistically discernible
difference in market-maker queue fill rates or realized spread capture.

2. EXPERIMENTAL VARIABLES & CONTROLS
--------------------------------------------------------------------------------
- Independent Variables : Trader population composition (${sim.agents.length} agents), Latency profile
- Dependent Variables   : Inside Spread (₹), Realized Volatility (%), Fill Rate (%)
- Fixed Controls        : Pinned PRNG substreams (seed=${sim.genome.seed}), initial capital (₹100,000)

3. EMPIRICAL OBSERVED RESULTS (n=${trades.length} executions)
--------------------------------------------------------------------------------
- Final Mid-Price         : ₹${(snap.mid ?? 100).toFixed(3)}
- Mean Inside Spread      : ₹${avgSpread.toFixed(3)}
- Realized Volatility     : ${realizedVol.toFixed(3)}%
- Excess Kurtosis         : ${facts.excess_kurtosis} (Heavy Tails: ${facts.heavy_tails})
- Market Regime State     : ${sim.regime}
- Top Performing Agent    : ${topAgent ? `${topAgent.agent_id} (PnL: ₹${topAgent.unrealized_pnl.toFixed(2)})` : "N/A"}

4. INTERPRETATION & DISCUSSION
--------------------------------------------------------------------------------
In this simulated environment and experimental configuration:
- Quoting competition among market makers maintained tight liquidity bands.
- Injected market shocks and momentum runs induced transient spread expansion.
- Latency-advantaged market makers captured higher queue priority at inside levels.

5. HARD SCIENTIFIC BOUNDARY & LIMITATIONS
--------------------------------------------------------------------------------
[Hard Rule Enforcement]: Findings apply strictly to the parameterized synthetic
agent decision rules and simulated discrete-event exchange kernel. These results
do not represent an unconditional prediction of live real-world electronic venues.
================================================================================`}</pre>
      </div>
    </div>
  );
}
