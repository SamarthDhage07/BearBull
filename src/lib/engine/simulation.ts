import {
  ARCHETYPE_REGISTRY,
  type AgentSnapshotDTO,
  type ArchetypeKey,
  type BaseAgent,
} from "./agents";
import { ExecutionAnalytics, MicrostructureAnalytics } from "./analytics";
import {
  MatchingEngine,
  type BookSnapshot,
  type MatchingPolicyName,
  type Trade,
} from "./matching-engine";
import { fnvShaLikeHex, SeededRandom } from "./prng";
import { RiskEngine } from "./risk-engine";

export type ShockType =
  | "flash_crash"
  | "liquidity_crisis"
  | "volatility_spike"
  | "negative_news"
  | "positive_news";

export interface StrategyRule {
  id: string;
  metric: "ofi" | "spread" | "mid_delta";
  op: ">" | "<";
  threshold: number;
  action: "buy_passive" | "sell_passive" | "buy_market" | "sell_market";
  quantity: number;
  enabled: boolean;
}

export interface GenomeConfig {
  name: string;
  seed: number;
  symbol: string;
  ticks: number;
  initial_price: number;
  matching_policy: MatchingPolicyName;
  agent_counts: Partial<Record<ArchetypeKey, number>>;
  agent_params: Record<string, Record<string, unknown>>;
  latency_config: Record<string, Partial<{ ingress_us: number; decision_us: number; egress_us: number; jitter_us: number }>>;
  strategy_rules?: StrategyRule[];
  parent_genome_hash?: string | null;
  changed_field?: string | null;
}

export const DEFAULT_AGENT_COUNTS: Record<ArchetypeKey, number> = {
  noise: 40,
  market_maker: 4,
  momentum: 8,
  mean_reversion: 8,
  trend: 4,
  fundamental: 4,
  latency_sensitive: 2,
  institutional: 1,
  arbitrageur: 2,
  adversarial: 1,
  liquidity: 0,
};

export interface ExperimentTemplate {
  id: string;
  name: string;
  description: string;
  agent_counts: Partial<Record<ArchetypeKey, number>>;
  initial_shock?: { type: ShockType; magnitude: number; duration: number };
}

export const EXPERIMENT_TEMPLATES: ExperimentTemplate[] = [
  {
    id: "EXP-001",
    name: "Price-Time Priority Baseline",
    description: "Balanced 64-agent market with 4 Avellaneda-Stoikov market makers.",
    agent_counts: { noise: 50, market_maker: 4, momentum: 5, mean_reversion: 5 },
  },
  {
    id: "EXP-002",
    name: "Latency Advantage Study",
    description: "Tests 4 ultra-low-latency (10μs) market makers competing against slower participants.",
    agent_counts: { noise: 40, latency_sensitive: 4, market_maker: 4, momentum: 10 },
  },
  {
    id: "EXP-003",
    name: "MM Population Sensitivity",
    description: "Dense quoting competition with 16 market makers compressing inside spreads.",
    agent_counts: { noise: 30, market_maker: 16, momentum: 5, mean_reversion: 5 },
  },
  {
    id: "EXP-004",
    name: "Liquidity Crisis Stress Test",
    description: "Thin market-maker coverage under aggressive momentum + liquidity withdrawal shock.",
    agent_counts: { noise: 20, market_maker: 1, momentum: 25, mean_reversion: 5 },
    initial_shock: { type: "liquidity_crisis", magnitude: 2.0, duration: 100 },
  },
  {
    id: "EXP-005",
    name: "Institutional POV Impact",
    description: "4 large institutional POV slicers executing into baseline liquidity.",
    agent_counts: { noise: 40, market_maker: 4, institutional: 4 },
  },
];

export class ExperimentGenome {
  name: string;
  seed: number;
  symbol: string;
  ticks: number;
  initial_price: number;
  matching_policy: MatchingPolicyName;
  agent_counts: Partial<Record<ArchetypeKey, number>>;
  agent_params: Record<string, Record<string, unknown>>;
  latency_config: Record<string, Partial<{ ingress_us: number; decision_us: number; egress_us: number; jitter_us: number }>>;
  strategy_rules: StrategyRule[];
  parent_genome_hash: string | null;
  changed_field: string | null;

  constructor(partial?: Partial<GenomeConfig>) {
    this.name = partial?.name ?? "default_experiment";
    this.seed = partial?.seed ?? 42;
    this.symbol = partial?.symbol ?? "BBX";
    this.ticks = partial?.ticks ?? 500;
    this.initial_price = partial?.initial_price ?? 100.0;
    this.matching_policy = partial?.matching_policy ?? "price_time";
    this.agent_counts = partial?.agent_counts
      ? { ...partial.agent_counts }
      : { ...DEFAULT_AGENT_COUNTS };
    this.agent_params = partial?.agent_params ?? {};
    this.latency_config = partial?.latency_config ?? {};
    this.strategy_rules = partial?.strategy_rules ?? [];
    this.parent_genome_hash = partial?.parent_genome_hash ?? null;
    this.changed_field = partial?.changed_field ?? null;
  }

  genomeHash(): string {
    const canonical = {
      name: this.name,
      seed: this.seed,
      symbol: this.symbol,
      ticks: this.ticks,
      initial_price: this.initial_price,
      matching_policy: this.matching_policy,
      agent_counts: Object.fromEntries(
        Object.entries(this.agent_counts).sort(([a], [b]) => a.localeCompare(b))
      ),
      parent_genome_hash: this.parent_genome_hash,
      changed_field: this.changed_field,
    };
    return fnvShaLikeHex(JSON.stringify(canonical));
  }

  toJSON(): string {
    return JSON.stringify(
      {
        name: this.name,
        seed: this.seed,
        symbol: this.symbol,
        ticks: this.ticks,
        initial_price: this.initial_price,
        matching_policy: this.matching_policy,
        agent_counts: this.agent_counts,
        agent_params: this.agent_params,
        latency_config: this.latency_config,
        strategy_rules: this.strategy_rules,
        parent_genome_hash: this.parent_genome_hash,
        changed_field: this.changed_field,
        genome_hash: this.genomeHash(),
      },
      null,
      2
    );
  }
}

export interface CausalDagRecord {
  trade_id: number;
  tick: number;
  aggressor_id: string;
  maker_id: string;
  price: number;
  quantity: number;
  side: string;
  latency_waterfall: {
    network_ingress_us: number;
    validation_us: number;
    matching_us: number;
    queue_wait_us: number;
    network_egress_us: number;
    total_us: number;
  };
}

export interface TickRecord {
  tick: number;
  timestamp: number;
  mid: number | null;
  microprice: number;
  spread: number | null;
  best_bid: number | null;
  best_ask: number | null;
  ofi: number;
  regime: string;
  fundamental: number;
  trades: Array<{
    trade_id: number;
    price: number;
    quantity: number;
    side: string;
  }>;
  rejected_count: number;
  market_health: ReturnType<typeof ExecutionAnalytics.marketHealthDiagnosis>;
  snapshot: BookSnapshot;
}

export class Simulation {
  readonly genome: ExperimentGenome;
  readonly masterRng: SeededRandom;
  readonly engine: MatchingEngine;
  readonly riskEngine: RiskEngine;
  readonly agents: BaseAgent[] = [];
  readonly agentMap = new Map<string, BaseAgent>();
  readonly priceHistory: number[];
  fundamentalValue: number;
  regime = "Calm";
  tick = 0;
  readonly eventLog: TickRecord[] = [];
  readonly causalDag: CausalDagRecord[] = [];
  activeShocks: Array<{
    type: ShockType;
    magnitude: number;
    remaining_ticks: number;
    start_tick: number;
  }> = [];
  readonly shockHistory: Array<{
    type: ShockType;
    magnitude: number;
    duration_ticks: number;
    start_tick: number;
  }> = [];

  private strategyCash = 100000.0;
  private strategyInv = 0.0;

  constructor(genome: ExperimentGenome) {
    this.genome = genome;
    this.masterRng = new SeededRandom(genome.seed);
    this.engine = new MatchingEngine([genome.symbol]);
    this.engine.setPolicy(genome.matching_policy);
    this.riskEngine = new RiskEngine();
    this.priceHistory = [genome.initial_price];
    this.fundamentalValue = genome.initial_price;

    this.buildAgents();
    this.seedBook();
  }

  private buildAgents(): void {
    for (const [arch, count] of Object.entries(this.genome.agent_counts)) {
      const archetype = arch as ArchetypeKey;
      const AgentClass = ARCHETYPE_REGISTRY[archetype];
      if (!AgentClass || !count || count <= 0) continue;

      const params = this.genome.agent_params[archetype] ?? {};
      for (let i = 0; i < count; i++) {
        const agentId = `${archetype}_${i + 1}`;
        const subRng = new SeededRandom(`${this.genome.seed}:${agentId}`);
        const agent = new AgentClass({ agentId, rng: subRng, ...params });
        const latCfg = this.genome.latency_config[agentId];
        if (latCfg) {
          agent.latencyProfile = { ...agent.latencyProfile, ...latCfg };
        }
        this.agents.push(agent);
        this.agentMap.set(agentId, agent);
      }
    }
  }

  private seedBook(): void {
    const p = this.genome.initial_price;
    for (let i = 0; i < 6; i++) {
      this.engine.submitOrder(
        this.genome.symbol,
        "seed_sys",
        "buy",
        "limit",
        3.0,
        Math.round((p - 0.04 * (i + 1)) * 100) / 100
      );
      this.engine.submitOrder(
        this.genome.symbol,
        "seed_sys",
        "sell",
        "limit",
        3.0,
        Math.round((p + 0.04 * (i + 1)) * 100) / 100
      );
    }
  }

  injectShock(
    shockType: ShockType,
    magnitude = 1.0,
    durationTicks = 40
  ): void {
    this.activeShocks.push({
      type: shockType,
      magnitude,
      remaining_ticks: durationTicks,
      start_tick: this.tick,
    });
    this.shockHistory.push({
      type: shockType,
      magnitude,
      duration_ticks: durationTicks,
      start_tick: this.tick,
    });

    if (shockType === "flash_crash") this.regime = "Flash Crash";
    else if (shockType === "liquidity_crisis") this.regime = "Liquidity Crisis";
    else if (shockType === "volatility_spike") this.regime = "High Volatility";
    else if (shockType === "positive_news") this.regime = "Bull Surge";
    else if (shockType === "negative_news") this.regime = "Bear Shock";
  }

  private updateRegimeAndFundamental(): void {
    const dt = 0.05;
    const theta = 0.15;
    const mu = this.genome.initial_price;
    let sigma = 0.08;

    let shockDrift = 0.0;
    const active: typeof this.activeShocks = [];
    for (const sh of this.activeShocks) {
      sh.remaining_ticks -= 1;
      if (sh.type === "negative_news") {
        shockDrift -= sh.magnitude * 0.1;
      } else if (sh.type === "positive_news") {
        shockDrift += sh.magnitude * 0.1;
      } else if (sh.type === "flash_crash") {
        shockDrift -= 0.8;
        sigma = 0.45;
      } else if (sh.type === "volatility_spike") {
        sigma = 0.35;
      }

      if (sh.remaining_ticks > 0) {
        active.push(sh);
      } else {
        this.regime = "Recovery";
      }
    }
    this.activeShocks = active;
    if (this.activeShocks.length === 0 && this.regime === "Recovery" && this.masterRng.next() < 0.08) {
      this.regime = "Calm";
    }

    const dW = this.masterRng.gauss(0, Math.sqrt(dt));
    this.fundamentalValue +=
      theta * (mu - this.fundamentalValue) * dt + sigma * dW + shockDrift;
  }

  private evaluateStrategyRules(
    snapshot: BookSnapshot,
    prevOfi: number
  ): void {
    if (!this.genome.strategy_rules || this.genome.strategy_rules.length === 0) {
      return;
    }
    const spread = snapshot.spread ?? 0.05;
    const mid = snapshot.mid ?? this.genome.initial_price;
    const prevMid =
      this.priceHistory.length > 1
        ? this.priceHistory[this.priceHistory.length - 2]
        : mid;
    const midDelta = mid - prevMid;

    for (const rule of this.genome.strategy_rules) {
      if (!rule.enabled) continue;
      const val =
        rule.metric === "ofi"
          ? prevOfi
          : rule.metric === "spread"
          ? spread
          : midDelta;
      const matched =
        rule.op === ">" ? val > rule.threshold : val < rule.threshold;
      if (!matched) continue;

      const isBuy =
        rule.action === "buy_passive" || rule.action === "buy_market";
      const isMarket =
        rule.action === "buy_market" || rule.action === "sell_market";
      const price = isMarket
        ? null
        : Math.round((isBuy ? mid - 0.02 : mid + 0.02) * 100) / 100;

      const riskRes = this.riskEngine.validateOrder({
        agentId: "strategy_dsl",
        side: isBuy ? "buy" : "sell",
        orderType: isMarket ? "market" : "limit",
        qty: rule.quantity,
        price: price ?? mid,
        currentInventory: this.strategyInv,
        currentCash: this.strategyCash,
      });
      if (!riskRes.passed) continue;

      const { trades } = this.engine.submitOrder(
        this.genome.symbol,
        "strategy_dsl",
        isBuy ? "buy" : "sell",
        isMarket ? "market" : "limit",
        rule.quantity,
        price
      );
      for (const t of trades) {
        if (isBuy) {
          this.strategyInv += t.quantity;
          this.strategyCash -= t.price * t.quantity;
        } else {
          this.strategyInv -= t.quantity;
          this.strategyCash += t.price * t.quantity;
        }
      }
    }
  }

  step(): TickRecord {
    this.updateRegimeAndFundamental();
    const symbol = this.genome.symbol;
    let snapshot = this.engine.getBookSnapshot(symbol);
    const tickTrades: Trade[] = [];
    const rejectedOrders: Array<{ agent_id: string; reason?: string; code?: string; tick: number }> = [];

    const prevLog = this.eventLog[this.eventLog.length - 1];
    this.evaluateStrategyRules(snapshot, prevLog?.ofi ?? 0);

    const orderAgents = this.masterRng.shuffle([...this.agents]);

    for (const agent of orderAgents) {
      const intent = agent.decide(
        snapshot,
        this.priceHistory,
        this.fundamentalValue
      );
      if (!intent) continue;

      const riskRes = this.riskEngine.validateOrder({
        agentId: agent.agentId,
        side: intent.side,
        orderType: intent.orderType,
        qty: intent.quantity,
        price: intent.price,
        currentInventory: agent.inventory,
        currentCash: agent.cash,
      });

      if (!riskRes.passed) {
        rejectedOrders.push({
          agent_id: agent.agentId,
          reason: riskRes.reason,
          code: riskRes.rejectionCode,
          tick: this.tick,
        });
        continue;
      }

      const { trades } = this.engine.submitOrder(
        symbol,
        agent.agentId,
        intent.side,
        intent.orderType,
        intent.quantity,
        intent.price
      );

      for (const t of trades) {
        tickTrades.push(t);
        agent.onFill(intent.side, t.price, t.quantity);

        let counterAgentId = "seed_sys";
        const book = this.engine.books.get(symbol);
        const restingId =
          intent.side === "buy" ? t.sellOrderId : t.buyOrderId;
        const restingOrder = book?.orderIndex.get(restingId);
        if (restingOrder) {
          const counterAgent = this.agentMap.get(restingOrder.agentId);
          if (counterAgent) {
            counterAgentId = counterAgent.agentId;
            counterAgent.onFill(
              intent.side === "buy" ? "sell" : "buy",
              t.price,
              t.quantity
            );
          }
        }

        const totLatency =
          agent.latencyProfile.ingress_us +
          agent.latencyProfile.decision_us +
          agent.latencyProfile.egress_us;

        const queueWait = Math.max(1, this.masterRng.randInt(2, 12));
        this.causalDag.push({
          trade_id: t.tradeId,
          tick: this.tick,
          aggressor_id: agent.agentId,
          maker_id: counterAgentId,
          price: t.price,
          quantity: t.quantity,
          side: t.aggressorSide,
          latency_waterfall: {
            network_ingress_us: agent.latencyProfile.ingress_us,
            validation_us: 2,
            matching_us: 3,
            queue_wait_us: queueWait,
            network_egress_us: agent.latencyProfile.egress_us,
            total_us: totLatency + 5 + queueWait,
          },
        });
      }

      snapshot = this.engine.getBookSnapshot(symbol);
    }

    const mid = snapshot.mid;
    if (mid !== null) {
      this.priceHistory.push(mid);
      for (const ag of this.agents) {
        ag.updatePnl(mid);
      }
    }

    const prevSnap = prevLog?.snapshot;
    const ofi = MicrostructureAnalytics.computeOFI(
      prevSnap
        ? {
            bestBid: prevSnap.bestBid,
            bestAsk: prevSnap.bestAsk,
            bidQty: prevSnap.bids[0]?.quantity ?? 0,
            askQty: prevSnap.asks[0]?.quantity ?? 0,
          }
        : null,
      {
        bestBid: snapshot.bestBid,
        bestAsk: snapshot.bestAsk,
        bidQty: snapshot.bids[0]?.quantity ?? 0,
        askQty: snapshot.asks[0]?.quantity ?? 0,
      }
    );

    const microprice = MicrostructureAnalytics.computeStoikovMicroprice(snapshot);
    const health = ExecutionAnalytics.marketHealthDiagnosis(snapshot);

    const record: TickRecord = {
      tick: this.tick,
      timestamp: Date.now(),
      mid,
      microprice,
      spread: snapshot.spread,
      best_bid: snapshot.bestBid,
      best_ask: snapshot.bestAsk,
      ofi,
      regime: this.regime,
      fundamental: Math.round(this.fundamentalValue * 100) / 100,
      trades: tickTrades.map((t) => ({
        trade_id: t.tradeId,
        price: t.price,
        quantity: t.quantity,
        side: t.aggressorSide,
      })),
      rejected_count: rejectedOrders.length,
      market_health: health,
      snapshot,
    };

    this.eventLog.push(record);
    this.tick += 1;
    return record;
  }

  run(ticks?: number): TickRecord[] {
    const n = ticks ?? this.genome.ticks;
    for (let i = 0; i < n; i++) {
      this.step();
    }
    return this.eventLog;
  }

  snapshot(): BookSnapshot {
    return this.engine.getBookSnapshot(this.genome.symbol);
  }

  getAgentLeaderboard(): AgentSnapshotDTO[] {
    return this.agents
      .map((a) => a.toDict())
      .sort((a, b) => b.unrealized_pnl - a.unrealized_pnl);
  }
}

export class MonteCarloRunner {
  static runSuite(baseGenome: ExperimentGenome, nTrials = 30) {
    const spreads: number[] = [];
    const volatilities: number[] = [];
    const tradeCounts: number[] = [];
    const mmPnls: number[] = [];

    for (let trial = 0; trial < nTrials; trial++) {
      const g = new ExperimentGenome({
        ...baseGenome,
        seed: baseGenome.seed + trial * 101,
      });
      const sim = new Simulation(g);
      sim.run();

      const mids = sim.eventLog
        .map((r) => r.mid)
        .filter((m): m is number => m !== null);
      const sp = sim.eventLog
        .map((r) => r.spread)
        .filter((s): s is number => s !== null);

      spreads.push(
        sp.length > 0 ? sp.reduce((a, b) => a + b, 0) / sp.length : 0.05
      );
      volatilities.push(
        MicrostructureAnalytics.calculateRealizedVolatility(mids)
      );
      tradeCounts.push(sim.engine.tradeLog.length);

      const mms = sim.agents
        .filter((a) => a.archetype === "market_maker")
        .map((a) => a.unrealizedPnl);
      mmPnls.push(
        mms.length > 0 ? mms.reduce((a, b) => a + b, 0) / mms.length : 0.0
      );
    }

    const statPack = (arr: number[]) => {
      if (arr.length === 0) {
        return { mean: 0, median: 0, std: 0, ci_95: [0, 0], samples: [] };
      }
      const sorted = [...arr].sort((a, b) => a - b);
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const midIdx = Math.floor(sorted.length / 2);
      const median =
        sorted.length % 2 === 0
          ? (sorted[midIdx - 1] + sorted[midIdx]) / 2
          : sorted[midIdx];
      const variance =
        arr.reduce((sum, x) => sum + (x - mean) ** 2, 0) / arr.length;
      const std = Math.sqrt(variance);
      const ciLow = sorted[Math.floor(0.025 * sorted.length)] ?? sorted[0];
      const ciHigh =
        sorted[Math.min(sorted.length - 1, Math.floor(0.975 * sorted.length))] ??
        sorted[sorted.length - 1];

      return {
        mean: Math.round(mean * 10000) / 10000,
        median: Math.round(median * 10000) / 10000,
        std: Math.round(std * 10000) / 10000,
        ci_95: [
          Math.round(ciLow * 10000) / 10000,
          Math.round(ciHigh * 10000) / 10000,
        ],
        samples: arr.slice(0, 10).map((x) => Math.round(x * 1000) / 1000),
      };
    };

    return {
      n_trials: nTrials,
      genome_hash: baseGenome.genomeHash(),
      spread_stats: statPack(spreads),
      volatility_stats: statPack(volatilities),
      trades_stats: statPack(tradeCounts),
      market_maker_pnl_stats: statPack(mmPnls),
    };
  }
}
