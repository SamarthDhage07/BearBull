import type { BookSnapshot, OrderType, Side } from "./matching-engine";
import { SeededRandom } from "./prng";

export type ArchetypeKey =
  | "noise"
  | "market_maker"
  | "momentum"
  | "mean_reversion"
  | "trend"
  | "fundamental"
  | "liquidity"
  | "arbitrageur"
  | "latency_sensitive"
  | "institutional"
  | "adversarial";

export interface OrderIntent {
  side: Side;
  orderType: OrderType;
  quantity: number;
  price: number | null;
  timeInForce?: "GTC" | "DAY" | "IOC";
  tag?: string;
}

export interface AgentSnapshotDTO {
  agent_id: string;
  archetype: ArchetypeKey;
  inventory: number;
  cash: number;
  unrealized_pnl: number;
  realized_pnl: number;
  trades_count: number;
  fill_rate: number;
  latency_us: number;
  active: boolean;
}

export interface LatencyProfile {
  ingress_us: number;
  decision_us: number;
  egress_us: number;
  jitter_us: number;
}

export interface AgentOptions {
  agentId: string;
  rng?: SeededRandom;
  initialCash?: number;
  maxPosition?: number;
  [key: string]: unknown;
}

export abstract class BaseAgent {
  readonly agentId: string;
  readonly archetype: ArchetypeKey;
  readonly rng: SeededRandom;
  cash: number;
  inventory = 0.0;
  realizedPnl = 0.0;
  unrealizedPnl = 0.0;
  readonly maxPosition: number;
  tradesCount = 0;
  submittedOrders = 0;
  filledOrders = 0;
  latencyProfile: LatencyProfile = {
    ingress_us: 15,
    decision_us: 10,
    egress_us: 15,
    jitter_us: 5,
  };
  active = true;

  constructor(
    agentId: string,
    archetype: ArchetypeKey,
    rng?: SeededRandom,
    initialCash = 100000.0,
    maxPosition = 500.0
  ) {
    this.agentId = agentId;
    this.archetype = archetype;
    this.rng = rng ?? new SeededRandom(agentId);
    this.cash = initialCash;
    this.maxPosition = maxPosition;
  }

  abstract decide(
    snapshot: BookSnapshot,
    priceHistory: number[],
    fundamental?: number | null
  ): OrderIntent | null;

  onFill(side: Side, price: number, quantity: number): void {
    this.tradesCount += 1;
    this.filledOrders += 1;
    const fillVal = price * quantity;
    if (side === "buy") {
      this.inventory += quantity;
      this.cash -= fillVal;
    } else {
      this.inventory -= quantity;
      this.cash += fillVal;
    }
  }

  updatePnl(currentMid: number): void {
    const positionValue = this.inventory * currentMid;
    const totalWealth = this.cash + positionValue;
    this.unrealizedPnl = totalWealth - 100000.0;
  }

  getFillRate(): number {
    if (this.submittedOrders === 0) return 0.0;
    return this.filledOrders / this.submittedOrders;
  }

  toDict(): AgentSnapshotDTO {
    return {
      agent_id: this.agentId,
      archetype: this.archetype,
      inventory: Math.round(this.inventory * 100) / 100,
      cash: Math.round(this.cash * 100) / 100,
      unrealized_pnl: Math.round(this.unrealizedPnl * 100) / 100,
      realized_pnl: Math.round(this.realizedPnl * 100) / 100,
      trades_count: this.tradesCount,
      fill_rate: Math.round(this.getFillRate() * 1000) / 1000,
      latency_us: this.latencyProfile.ingress_us,
      active: this.active,
    };
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export class NoiseTrader extends BaseAgent {
  activity: number;
  orderSize: number;
  priceNoiseSigma: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "noise", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.activity = Number(opts.activity ?? 0.35);
    this.orderSize = Number(opts.orderSize ?? 1.0);
    this.priceNoiseSigma = Number(opts.priceNoiseSigma ?? 0.25);
  }

  decide(snapshot: BookSnapshot): OrderIntent | null {
    if (!this.active || this.rng.next() > this.activity) return null;
    this.submittedOrders += 1;
    const side: Side = this.rng.next() < 0.5 ? "buy" : "sell";
    const mid = snapshot.mid ?? 100.0;
    const price = round2(mid + this.rng.gauss(0, this.priceNoiseSigma));
    const qty = round2(Math.max(0.1, this.rng.uniform(0.5, 1.5) * this.orderSize));
    return { side, orderType: "limit", quantity: qty, price, tag: "noise_flow" };
  }
}

export class MarketMaker extends BaseAgent {
  halfSpread: number;
  quoteSize: number;
  inventorySkew: number;
  maxInventory: number;
  private toggle = 0;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "market_maker", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.halfSpread = Number(opts.halfSpread ?? 0.08);
    this.quoteSize = Number(opts.quoteSize ?? 2.0);
    this.inventorySkew = Number(opts.inventorySkew ?? 0.015);
    this.maxInventory = Number(opts.maxInventory ?? 50.0);
    this.latencyProfile.ingress_us = 20;
  }

  decide(snapshot: BookSnapshot): OrderIntent | null {
    if (!this.active) return null;
    const mid = snapshot.mid ?? 100.0;
    const skew = -this.inventory * this.inventorySkew;

    this.toggle = 1 - this.toggle;
    if (this.toggle === 0 && this.inventory < this.maxInventory) {
      this.submittedOrders += 1;
      return {
        side: "buy",
        orderType: "limit",
        quantity: this.quoteSize,
        price: round2(mid - this.halfSpread + skew),
        tag: "mm_bid",
      };
    } else if (this.inventory > -this.maxInventory) {
      this.submittedOrders += 1;
      return {
        side: "sell",
        orderType: "limit",
        quantity: this.quoteSize,
        price: round2(mid + this.halfSpread + skew),
        tag: "mm_ask",
      };
    }
    return null;
  }
}

export class MomentumTrader extends BaseAgent {
  lookback: number;
  threshold: number;
  orderSize: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "momentum", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.lookback = Number(opts.lookback ?? 12);
    this.threshold = Number(opts.threshold ?? 0.003);
    this.orderSize = Number(opts.orderSize ?? 2.0);
  }

  decide(snapshot: BookSnapshot, priceHistory: number[]): OrderIntent | null {
    if (!this.active || priceHistory.length < this.lookback + 1) return null;
    const window = priceHistory.slice(-this.lookback);
    const pctChange = (window[window.length - 1] - window[0]) / (window[0] || 1.0);
    const mid = snapshot.mid;
    if (mid === null) return null;

    if (pctChange > this.threshold && this.inventory < this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "buy", orderType: "limit", quantity: this.orderSize, price: round2(mid + 0.04), tag: "momentum_buy" };
    } else if (pctChange < -this.threshold && this.inventory > -this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "sell", orderType: "limit", quantity: this.orderSize, price: round2(mid - 0.04), tag: "momentum_sell" };
    }
    return null;
  }
}

export class MeanReversionTrader extends BaseAgent {
  lookback: number;
  threshold: number;
  orderSize: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "mean_reversion", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.lookback = Number(opts.lookback ?? 24);
    this.threshold = Number(opts.threshold ?? 0.005);
    this.orderSize = Number(opts.orderSize ?? 1.5);
  }

  decide(snapshot: BookSnapshot, priceHistory: number[]): OrderIntent | null {
    if (!this.active || priceHistory.length < this.lookback) return null;
    const window = priceHistory.slice(-this.lookback);
    const ma = window.reduce((a, b) => a + b, 0) / window.length;
    const mid = snapshot.mid;
    if (mid === null || ma === 0) return null;

    const dev = (mid - ma) / ma;
    if (dev > this.threshold && this.inventory > -this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "sell", orderType: "limit", quantity: this.orderSize, price: round2(mid - 0.02), tag: "mean_rev_sell" };
    } else if (dev < -this.threshold && this.inventory < this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "buy", orderType: "limit", quantity: this.orderSize, price: round2(mid + 0.02), tag: "mean_rev_buy" };
    }
    return null;
  }
}

export class TrendTrader extends BaseAgent {
  fastWindow: number;
  slowWindow: number;
  orderSize: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "trend", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.fastWindow = Number(opts.fastWindow ?? 10);
    this.slowWindow = Number(opts.slowWindow ?? 40);
    this.orderSize = Number(opts.orderSize ?? 3.0);
  }

  decide(snapshot: BookSnapshot, priceHistory: number[]): OrderIntent | null {
    if (!this.active || priceHistory.length < this.slowWindow) return null;
    const fastSlice = priceHistory.slice(-this.fastWindow);
    const slowSlice = priceHistory.slice(-this.slowWindow);
    const fastMa = fastSlice.reduce((a, b) => a + b, 0) / this.fastWindow;
    const slowMa = slowSlice.reduce((a, b) => a + b, 0) / this.slowWindow;
    const mid = snapshot.mid;
    if (mid === null) return null;

    if (fastMa > slowMa * 1.002 && this.inventory < this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "buy", orderType: "limit", quantity: this.orderSize, price: round2(mid + 0.03), tag: "trend_buy" };
    } else if (fastMa < slowMa * 0.998 && this.inventory > -this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "sell", orderType: "limit", quantity: this.orderSize, price: round2(mid - 0.03), tag: "trend_sell" };
    }
    return null;
  }
}

export class FundamentalTrader extends BaseAgent {
  sensitivity: number;
  orderSize: number;
  noiseSigma: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "fundamental", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.sensitivity = Number(opts.sensitivity ?? 0.02);
    this.orderSize = Number(opts.orderSize ?? 2.0);
    this.noiseSigma = Number(opts.noiseSigma ?? 0.05);
  }

  decide(
    snapshot: BookSnapshot,
    _priceHistory: number[],
    fundamental?: number | null
  ): OrderIntent | null {
    if (!this.active || fundamental === null || fundamental === undefined) return null;
    const mid = snapshot.mid ?? 100.0;
    const perceived = fundamental + this.rng.gauss(0, this.noiseSigma);
    const gap = perceived - mid;

    if (gap > this.sensitivity && this.inventory < this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "buy", orderType: "limit", quantity: this.orderSize, price: round2(mid + 0.02), tag: "fund_buy" };
    } else if (gap < -this.sensitivity && this.inventory > -this.maxPosition) {
      this.submittedOrders += 1;
      return { side: "sell", orderType: "limit", quantity: this.orderSize, price: round2(mid - 0.02), tag: "fund_sell" };
    }
    return null;
  }
}

export class LiquidityTrader extends BaseAgent {
  targetQuantity: number;
  targetSide: Side;
  horizonTicks: number;
  executedQty = 0.0;
  sliceQty: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "liquidity", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.targetQuantity = Number(opts.targetQuantity ?? 50.0);
    this.targetSide = (opts.side as Side) ?? "buy";
    this.horizonTicks = Number(opts.horizonTicks ?? 100);
    this.sliceQty = this.targetQuantity / Math.max(1, Math.floor(this.horizonTicks / 5));
  }

  decide(snapshot: BookSnapshot): OrderIntent | null {
    if (!this.active || this.executedQty >= this.targetQuantity) return null;
    if (this.rng.next() < 0.2) {
      const rem = this.targetQuantity - this.executedQty;
      const qty = round2(Math.min(this.sliceQty, rem));
      const mid = snapshot.mid ?? 100.0;
      const price = round2(this.targetSide === "buy" ? mid + 0.05 : mid - 0.05);
      this.submittedOrders += 1;
      this.executedQty += qty;
      return { side: this.targetSide, orderType: "limit", quantity: qty, price, tag: "twap_slice" };
    }
    return null;
  }
}

export class Arbitrageur extends BaseAgent {
  minProfitTicks: number;
  orderSize: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "arbitrageur", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.minProfitTicks = Number(opts.minProfitTicks ?? 0.04);
    this.orderSize = Number(opts.orderSize ?? 2.0);
  }

  decide(snapshot: BookSnapshot): OrderIntent | null {
    if (!this.active) return null;
    const bb = snapshot.bestBid;
    const ba = snapshot.bestAsk;
    if (bb === null || ba === null) return null;
    if (ba - bb <= 0.01) {
      this.submittedOrders += 1;
      const side: Side = this.rng.next() < 0.5 ? "buy" : "sell";
      const price = round2(side === "buy" ? bb : ba);
      return { side, orderType: "limit", quantity: this.orderSize, price, tag: "arb_take" };
    }
    return null;
  }
}

export class LatencySensitiveTrader extends BaseAgent {
  quoteSize: number;
  private toggle = 0;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "latency_sensitive", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.latencyProfile.ingress_us = Number(opts.latency_us ?? 10);
    this.quoteSize = Number(opts.quoteSize ?? 3.0);
  }

  decide(snapshot: BookSnapshot): OrderIntent | null {
    if (!this.active) return null;
    const mid = snapshot.mid ?? 100.0;
    const spreadFactor = 0.02 + (this.latencyProfile.ingress_us / 1000.0) * 0.05;
    const skew = -this.inventory * 0.02;

    this.toggle = 1 - this.toggle;
    if (this.toggle === 0 && this.inventory < this.maxPosition) {
      this.submittedOrders += 1;
      return {
        side: "buy",
        orderType: "limit",
        quantity: this.quoteSize,
        price: round2(mid - spreadFactor + skew),
        tag: "fast_bid",
      };
    } else if (this.inventory > -this.maxPosition) {
      this.submittedOrders += 1;
      return {
        side: "sell",
        orderType: "limit",
        quantity: this.quoteSize,
        price: round2(mid + spreadFactor + skew),
        tag: "fast_ask",
      };
    }
    return null;
  }
}

export class InstitutionalTrader extends BaseAgent {
  targetTotalQty: number;
  side: Side;
  povTarget: number;
  executed = 0.0;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "institutional", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.targetTotalQty = Number(opts.targetTotalQty ?? 120.0);
    this.side = (opts.side as Side) ?? "buy";
    this.povTarget = Number(opts.povTarget ?? 0.15);
  }

  decide(snapshot: BookSnapshot): OrderIntent | null {
    if (!this.active || this.executed >= this.targetTotalQty) return null;
    if (this.rng.next() < 0.35) {
      const mid = snapshot.mid ?? 100.0;
      const sliceSize = round2(Math.min(5.0, this.targetTotalQty - this.executed));
      this.submittedOrders += 1;
      this.executed += sliceSize;
      const price = round2(this.side === "buy" ? mid + 0.03 : mid - 0.03);
      return { side: this.side, orderType: "limit", quantity: sliceSize, price, tag: "institutional_pov" };
    }
    return null;
  }
}

export class AdversarialTrader extends BaseAgent {
  mode: "spoofing" | "quote_stuff";
  intensity: number;

  constructor(opts: AgentOptions) {
    super(opts.agentId, "adversarial", opts.rng, Number(opts.initialCash ?? 100000), Number(opts.maxPosition ?? 500));
    this.mode = (opts.mode as "spoofing" | "quote_stuff") ?? "spoofing";
    this.intensity = Number(opts.intensity ?? 0.8);
  }

  decide(snapshot: BookSnapshot): OrderIntent | null {
    if (!this.active || this.rng.next() > this.intensity) return null;
    const mid = snapshot.mid ?? 100.0;
    this.submittedOrders += 1;

    if (this.mode === "spoofing") {
      const side: Side = this.rng.next() < 0.5 ? "buy" : "sell";
      const fakePrice = round2(side === "buy" ? mid - 0.06 : mid + 0.06);
      return { side, orderType: "limit", quantity: 25.0, price: fakePrice, tag: "spoof_quote" };
    }

    const side: Side = this.rng.next() < 0.5 ? "buy" : "sell";
    return {
      side,
      orderType: "limit",
      quantity: 0.5,
      price: round2(mid + this.rng.uniform(-0.1, 0.1)),
      tag: "quote_stuff",
    };
  }
}

export const ARCHETYPE_REGISTRY: Record<
  ArchetypeKey,
  new (opts: AgentOptions) => BaseAgent
> = {
  noise: NoiseTrader,
  market_maker: MarketMaker,
  momentum: MomentumTrader,
  mean_reversion: MeanReversionTrader,
  trend: TrendTrader,
  fundamental: FundamentalTrader,
  liquidity: LiquidityTrader,
  arbitrageur: Arbitrageur,
  latency_sensitive: LatencySensitiveTrader,
  institutional: InstitutionalTrader,
  adversarial: AdversarialTrader,
};

export interface ArchetypeMetadata {
  key: ArchetypeKey;
  title: string;
  category: "Liquidity" | "Directional" | "Execution" | "Microstructure";
  description: string;
  formula: string;
}

export const ARCHETYPE_CATALOG: ArchetypeMetadata[] = [
  {
    key: "market_maker",
    title: "Market Maker",
    category: "Liquidity",
    description: "Quotes both sides with inventory skew based on Avellaneda-Stoikov (2008).",
    formula: "r(s,q) = s - q · γ · σ² · (T - t)",
  },
  {
    key: "latency_sensitive",
    title: "Latency-Sensitive MM",
    category: "Microstructure",
    description: "Adjusts quoting distance dynamically based on measured round-trip latency advantage.",
    formula: "Spread = 0.02 + (Latency_μs / 1000) · 0.05",
  },
  {
    key: "momentum",
    title: "Momentum Trader",
    category: "Directional",
    description: "Buys into upward price runs and sells into downward drops over lookback window.",
    formula: "(P_t - P_{t-k}) / P_{t-k} > θ → BUY",
  },
  {
    key: "mean_reversion",
    title: "Mean-Reversion Trader",
    category: "Directional",
    description: "Fades price deviations from rolling moving average / Ornstein-Uhlenbeck anchor.",
    formula: "(P_t - MA_k) / MA_k > θ → SELL",
  },
  {
    key: "trend",
    title: "Trend Trader",
    category: "Directional",
    description: "Longer-horizon fast/slow moving average crossover strategy with position scaling.",
    formula: "MA(10) > 1.002 · MA(40) → BUY",
  },
  {
    key: "fundamental",
    title: "Fundamental Trader",
    category: "Directional",
    description: "Estimates hidden Ornstein-Uhlenbeck fundamental value and trades convergence.",
    formula: "(V_fundamental + ε - Mid) > δ → BUY",
  },
  {
    key: "noise",
    title: "Noise Trader",
    category: "Liquidity",
    description: "Poisson-like arrival flow with Gaussian pricing around inside mid.",
    formula: "P ~ N(Mid, σ²), Side ~ Bernoulli(0.5)",
  },
  {
    key: "liquidity",
    title: "Liquidity Trader (TWAP)",
    category: "Execution",
    description: "Slices target parent order volume across fixed horizon using TWAP schedule.",
    formula: "Slice = TargetQty / (Horizon / 5)",
  },
  {
    key: "institutional",
    title: "Institutional Trader (POV)",
    category: "Execution",
    description: "Percentage-of-Volume execution slicing minimizing market impact.",
    formula: "ChildQty = min(5.0, Target - Executed)",
  },
  {
    key: "arbitrageur",
    title: "Arbitrageur",
    category: "Microstructure",
    description: "Exploits tight or crossed inside spread imbalances in the limit order book.",
    formula: "(Ask - Bid) ≤ 0.01 → Cross Inside",
  },
  {
    key: "adversarial",
    title: "Adversarial Trader",
    category: "Microstructure",
    description: "Generates synthetic spoofing and quote-stuffing stress patterns for surveillance.",
    formula: "QuoteSize = 25 @ Mid ± 0.06 (Spoof)",
  },
];
