"use client";

import React, { useEffect, useState } from "react";
import type { BenchmarkReport } from "@/lib/engine/benchmark";

export default function BenchmarksPage() {
  const [orders, setOrders] = useState(10000);
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [running, setRunning] = useState(false);

  async function runBenchmark(nOrders = orders) {
    setRunning(true);
    try {
      const res = await fetch(`/api/v1/benchmarks/run?orders=${nOrders}`, {
        method: "POST",
      });
      if (res.ok) {
        setReport(await res.json());
      }
    } finally {
      setRunning(false);
    }
  }

  useEffect(() => {
    void runBenchmark(10000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const candidates = report ? Object.entries(report.candidates) : [];

  return (
    <div className="obys-section">
      <div className="section-head-bar">
        <div>
          <div className="section-index-num">05 // SYSTEMS PROFILING</div>
          <h2 className="section-title-bold">LOB DATA STRUCTURE BENCHMARK</h2>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={orders}
            onChange={(e) => setOrders(Number(e.target.value))}
            className="db-select"
            style={{ width: 150 }}
          >
            <option value={2000}>2,000 Ops</option>
            <option value={5000}>5,000 Ops</option>
            <option value={10000}>10,000 Ops</option>
          </select>
          <button
            type="button"
            disabled={running}
            onClick={() => runBenchmark(orders)}
            className="btn-obys btn-obys-primary"
          >
            {running ? "Profiling..." : `Run ${orders.toLocaleString()} Ops`}
          </button>
        </div>
      </div>

      {report && (
        <>
          <div
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-line)",
              borderRadius: 4,
              overflow: "hidden",
              marginBottom: 24,
            }}
          >
            <div className="overflow-x-auto">
              <table className="obys-table">
                <thead>
                  <tr>
                    <th>DATA STRUCTURE</th>
                    <th>THROUGHPUT</th>
                    <th>p50 LATENCY</th>
                    <th>p99 LATENCY</th>
                    <th>p99.9 TAIL</th>
                    <th>RESULT</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map(([key, c]) => {
                    const isWinner = key === report.winner;
                    return (
                      <tr
                        key={key}
                        className={isWinner ? "highlight-row" : ""}
                      >
                        <td>
                          <b>{c.name}</b>
                        </td>
                        <td>
                          <b>{c.throughput_ops_sec.toLocaleString()} ops/s</b>
                        </td>
                        <td>{c.p50_ns} ns</td>
                        <td>{c.p99_ns} ns</td>
                        <td>{c.p999_ns} ns</td>
                        <td>
                          <span
                            style={{
                              color: isWinner
                                ? "var(--acid-green)"
                                : "var(--text-muted)",
                              fontWeight: 800,
                            }}
                          >
                            {isWinner ? "WINNER" : "BASELINE"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="db-panel">
            <div className="db-panel-head">
              <span className="db-panel-title">Architectural Verdict</span>
            </div>
            <p className="text-sm text-[#c4c4c4]">{report.why_won}</p>
          </div>
        </>
      )}
    </div>
  );
}
