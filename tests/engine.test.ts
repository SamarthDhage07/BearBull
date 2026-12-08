import { describe, expect, it } from "vitest";
import { ARCHETYPE_CATALOG, ARCHETYPE_REGISTRY } from "@/lib/engine/agents";
import {
  ExecutionAnalytics,
  MicrostructureAnalytics,
  SensitivityAnalytics,
} from "@/lib/engine/analytics";
import { DataStructureBenchmark } from "@/lib/engine/benchmark";
import { MatchingEngine } from "@/lib/engine/matching-engine";
import { RiskEngine } from "@/lib/engine/risk-engine";
import {
  ExperimentGenome,
  MonteCarloRunner,
  Simulation,
} from "@/lib/engine/simulation";

describe("BearBull TypeScript Trading & Simulation Engines", () => {
  it("runs deterministic simulations with identical results for same seed", () => {
    const g1 = new ExperimentGenome({ seed: 42, ticks: 120 });
    const sim1 = new Simulation(g1);
    sim1.run();

    const g2 = new ExperimentGenome({ seed: 42, ticks: 120 });
    const sim2 = new Simulation(g2);
    sim2.run();

    expect(sim1.genome.genomeHash()).toBe(sim2.genome.genomeHash());
    expect(sim1.eventLog.length).toBe(120);
    expect(sim1.engine.tradeLog.length).toBe(sim2.engine.tradeLog.length);
    expect(sim1.engine.tradeLog.length).toBeGreaterThan(20);
    expect(sim1.priceHistory).toEqual(sim2.priceHistory);
  });

  it("supports all 11 PRD agent archetypes", () => {
    expect(ARCHETYPE_CATALOG.length).toBe(11);
    expect(Object.keys(ARCHETYPE_REGISTRY).length).toBe(11);

    const g = new ExperimentGenome({
      seed: 7,
      ticks: 30,
      agent_counts: {
        noise: 5,
        market_maker: 2,
        momentum: 2,
        mean_reversion: 2,
        trend: 1,
        fundamental: 1,
        liquidity: 1,
        arbitrageur: 1,
        latency_sensitive: 1,
        institutional: 1,
        adversarial: 1,
      },
    });
    const sim = new Simulation(g);
    sim.run();
    expect(sim.agents.length).toBe(18);
    expect(sim.getAgentLeaderboard().length).toBe(18);
  });

  it("matches orders accurately under Price-Time FIFO and Price-Size policies", () => {
    const fifo = new MatchingEngine(["BBX"]);
    fifo.submitOrder("BBX", "a1", "sell", "limit", 5, 101.0);
    fifo.submitOrder("BBX", "a2", "sell", "limit", 10, 101.0);
    const res1 = fifo.submitOrder("BBX", "b1", "buy", "market", 6);
    expect(res1.trades.length).toBe(2);
    expect(res1.trades[0].quantity).toBe(5);
    expect(res1.trades[1].quantity).toBe(1);

    const psize = new MatchingEngine(["BBX"]);
    psize.setPolicy("price_size");
    psize.submitOrder("BBX", "a1", "sell", "limit", 5, 101.0);
    psize.submitOrder("BBX", "a2", "sell", "limit", 10, 101.0);
    const res2 = psize.submitOrder("BBX", "b1", "buy", "market", 6);
    expect(res2.trades.length).toBe(1);
    expect(res2.trades[0].quantity).toBe(6);

    // Cancel resting order
    const resting = psize.submitOrder("BBX", "b2", "buy", "limit", 4, 99.0);
    expect(psize.cancelOrder("BBX", resting.order.orderId)).toBe(true);
    expect(psize.cancelOrder("BBX", resting.order.orderId)).toBe(false);
  });

  it("enforces pre-trade risk controls and kill switches", () => {
    const risk = new RiskEngine({
      maxPosition: 50,
      maxOrderQty: 20,
      maxNotional: 5000,
    });

    expect(
      risk.validateOrder({
        agentId: "ag1",
        side: "buy",
        orderType: "limit",
        qty: 25,
        price: 100,
        currentInventory: 0,
        currentCash: 100000,
      }).rejectionCode
    ).toBe("ORDER_SIZE_EXCEEDED");

    expect(
      risk.validateOrder({
        agentId: "ag1",
        side: "buy",
        orderType: "limit",
        qty: 10,
        price: 600,
        currentInventory: 0,
        currentCash: 100000,
      }).rejectionCode
    ).toBe("MAX_NOTIONAL_EXCEEDED");

    expect(
      risk.validateOrder({
        agentId: "ag1",
        side: "buy",
        orderType: "limit",
        qty: 10,
        price: 100,
        currentInventory: 45,
        currentCash: 100000,
      }).rejectionCode
    ).toBe("POSITION_LIMIT_EXCEEDED");

    expect(
      risk.validateOrder({
        agentId: "ag1",
        side: "buy",
        orderType: "limit",
        qty: 10,
        price: 100,
        currentInventory: 0,
        currentCash: 500,
      }).rejectionCode
    ).toBe("INSUFFICIENT_CASH");

    risk.killAgent("ag1");
    expect(
      risk.validateOrder({
        agentId: "ag1",
        side: "buy",
        orderType: "limit",
        qty: 2,
        price: 100,
        currentInventory: 0,
        currentCash: 100000,
      }).rejectionCode
    ).toBe("AGENT_SUSPENDED");
  });

  it("computes microstructure, execution, Monte Carlo, and benchmark metrics", () => {
    const prices = Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i * 0.4) * 1.2);
    const vol = MicrostructureAnalytics.calculateRealizedVolatility(prices);
    expect(vol).toBeGreaterThan(0);

    const facts = MicrostructureAnalytics.stylizedFactsCheck(prices);
    expect(typeof facts.excess_kurtosis).toBe("number");

    const isBps = ExecutionAnalytics.implementationShortfall(100.5, 100.0, 1);
    expect(isBps).toBeCloseTo(50, 2);

    const elas = SensitivityAnalytics.calculateElasticity(
      [0.05, 0.06, 0.055, 0.052, 0.058],
      [0.03, 0.035, 0.032, 0.031, 0.034],
      4,
      16
    );
    expect(elas.n_trials).toBe(5);
    expect(elas.ci_95.length).toBe(2);

    const mc = MonteCarloRunner.runSuite(new ExperimentGenome({ ticks: 40 }), 5);
    expect(mc.n_trials).toBe(5);
    expect(mc.trades_stats.mean).toBeGreaterThan(0);

    const bench = DataStructureBenchmark.runBenchmark(1000, 42);
    expect(bench.winner).toBe("array_bitmap");
    expect(bench.candidates.array_bitmap.throughput_ops_sec).toBeGreaterThan(0);
  });
});
