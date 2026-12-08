import type { BookSnapshot } from "./matching-engine";
import { SeededRandom } from "./prng";

export interface MarketHealthDiagnosis {
  health_score: number;
  state: string;
  spread: number;
  total_depth: number;
  imbalance: number;
  reasons: string[];
}

export interface StylizedFactsResult {
  heavy_tails: boolean;
  excess_kurtosis: number;
  volatility_clustering: boolean;
  sq_return_autocorr: number;
}

export class MicrostructureAnalytics {
  static weightedMidPrice(
    bestBid: number | null,
    bestAsk: number | null,
    bidQty: number,
    askQty: number
  ): number | null {
    const totQty = bidQty + askQty;
    if (totQty <= 0) {
      return bestBid !== null && bestAsk !== null
        ? (bestBid + bestAsk) / 2.0
        : null;
    }
    if (bestBid === null || bestAsk === null) return null;
    return (bestBid * askQty + bestAsk * bidQty) / totQty;
  }

  /**
   * Order-Flow Imbalance (OFI) per Cont, Kukanov & Stoikov (2014).
   */
  static computeOFI(
    prevBook: {
      bestBid: number | null;
      bestAsk: number | null;
      bidQty: number;
      askQty: number;
    } | null,
    currBook: {
      bestBid: number | null;
      bestAsk: number | null;
      bidQty: number;
      askQty: number;
    }
  ): number {
    if (!prevBook) return 0.0;

    const pbPrev = prevBook.bestBid ?? 0;
    const qbPrev = prevBook.bidQty ?? 0;
    const pb = currBook.bestBid ?? 0;
    const qb = currBook.bidQty ?? 0;

    const paPrev = prevBook.bestAsk ?? 0;
    const qaPrev = prevBook.askQty ?? 0;
    const pa = currBook.bestAsk ?? 0;
    const qa = currBook.askQty ?? 0;

    let deltaBid: number;
    if (pb > pbPrev) deltaBid = qb;
    else if (pb === pbPrev) deltaBid = qb - qbPrev;
    else deltaBid = -qbPrev;

    let deltaAsk: number;
    if (pa < paPrev) deltaAsk = qa;
    else if (pa === paPrev) deltaAsk = qa - qaPrev;
    else deltaAsk = -qaPrev;

    return Math.round((deltaBid - deltaAsk) * 10000) / 10000;
  }

  /**
   * Stoikov (2017) Micro-Price estimator.
   */
  static computeStoikovMicroprice(snapshot: BookSnapshot): number {
    const bb = snapshot.bestBid;
    const ba = snapshot.bestAsk;
    if (bb === null || ba === null) {
      return snapshot.mid ?? 100.0;
    }
    const qb = snapshot.bids[0]?.quantity ?? 1.0;
    const qa = snapshot.asks[0]?.quantity ?? 1.0;
    const imbalance = (qb - qa) / Math.max(1e-6, qb + qa);
    const spread = ba - bb;
    const mid = (bb + ba) / 2.0;
    return Math.round((mid + imbalance * spread * 0.45) * 10000) / 10000;
  }

  static calculateRealizedVolatility(
    priceSeries: number[],
    window = 30
  ): number {
    if (priceSeries.length < 3) return 0.0;
    const slice = priceSeries.slice(-window).filter((p) => p > 0);
    if (slice.length < 3) return 0.0;

    const returns: number[] = [];
    for (let i = 1; i < slice.length; i++) {
      returns.push(Math.log(slice[i] / slice[i - 1]));
    }
    if (returns.length === 0) return 0.0;

    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance =
      returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / returns.length;
    return Math.sqrt(variance) * Math.sqrt(252 * 390 * 60);
  }

  static stylizedFactsCheck(priceSeries: number[]): StylizedFactsResult {
    const pos = priceSeries.filter((p) => p > 0);
    if (pos.length < 20) {
      return {
        heavy_tails: false,
        excess_kurtosis: 0.0,
        volatility_clustering: false,
        sq_return_autocorr: 0.0,
      };
    }

    const returns: number[] = [];
    for (let i = 1; i < pos.length; i++) {
      returns.push(Math.log(pos[i] / pos[i - 1]));
    }
    if (returns.length < 10) {
      return {
        heavy_tails: false,
        excess_kurtosis: 0.0,
        volatility_clustering: false,
        sq_return_autocorr: 0.0,
      };
    }

    const meanR = returns.reduce((a, b) => a + b, 0) / returns.length;
    const varR =
      returns.reduce((sum, r) => sum + (r - meanR) ** 2, 0) / returns.length;
    const stdR = Math.sqrt(varR) || 1e-6;
    const kurt =
      returns.reduce((sum, r) => sum + ((r - meanR) / stdR) ** 4, 0) /
        returns.length -
      3.0;

    const sqReturns = returns.map((r) => r * r);
    let autocorr1 = 0.0;
    if (sqReturns.length > 5) {
      const a = sqReturns.slice(0, -1);
      const b = sqReturns.slice(1);
      const meanA = a.reduce((x, y) => x + y, 0) / a.length;
      const meanB = b.reduce((x, y) => x + y, 0) / b.length;
      let cov = 0;
      let varA = 0;
      let varB = 0;
      for (let i = 0; i < a.length; i++) {
        const da = a[i] - meanA;
        const db = b[i] - meanB;
        cov += da * db;
        varA += da * da;
        varB += db * db;
      }
      const denom = Math.sqrt(varA * varB);
      if (denom > 1e-12) {
        autocorr1 = cov / denom;
      }
    }

    return {
      heavy_tails: kurt > 0.5,
      excess_kurtosis: Math.round(kurt * 1000) / 1000,
      volatility_clustering: autocorr1 > 0.1,
      sq_return_autocorr: Math.round(autocorr1 * 1000) / 1000,
    };
  }
}

export class ExecutionAnalytics {
  /**
   * Perold (1988) Implementation Shortfall in basis points (bps).
   */
  static implementationShortfall(
    avgExecPrice: number,
    arrivalMid: number,
    sideSign: number
  ): number {
    if (arrivalMid <= 0) return 0.0;
    return (10000.0 * sideSign * (avgExecPrice - arrivalMid)) / arrivalMid;
  }

  static marketHealthDiagnosis(snapshot: BookSnapshot): MarketHealthDiagnosis {
    const spread = snapshot.spread ?? 0.05;
    const depthBids = snapshot.bids.reduce((s, l) => s + l.quantity, 0);
    const depthAsks = snapshot.asks.reduce((s, l) => s + l.quantity, 0);
    const totalDepth = depthBids + depthAsks;

    const imbalance =
      totalDepth > 0 ? (depthBids - depthAsks) / totalDepth : 0.0;

    let score = 85.0;
    const reasons: string[] = [];

    if (spread > 0.15) {
      score -= 30;
      reasons.push(
        `Spread widened to ₹${spread.toFixed(2)} (elevated market maker risk premium)`
      );
    } else if (spread > 0.08) {
      score -= 10;
      reasons.push("Spread slightly above baseline");
    }

    if (totalDepth < 10.0) {
      score -= 25;
      reasons.push(
        `Order book depth critically thin (${totalDepth.toFixed(1)} total units)`
      );
    } else if (totalDepth < 25.0) {
      score -= 10;
      reasons.push("Moderate depth reduction on both books");
    }

    if (Math.abs(imbalance) > 0.6) {
      score -= 15;
      const sideStr = imbalance > 0 ? "buying" : "selling";
      reasons.push(
        `Severe order book imbalance: strong ${sideStr} pressure (${(imbalance * 100).toFixed(0)}%)`
      );
    }

    score = Math.max(5.0, Math.min(100.0, score));

    let stateStr = "Healthy & Liquid";
    if (score < 40) stateStr = "Stressed / Illiquid";
    else if (score < 70) stateStr = "Moderate Strain";

    return {
      health_score: Math.round(score * 10) / 10,
      state: stateStr,
      spread: Math.round(spread * 1000) / 1000,
      total_depth: Math.round(totalDepth * 10) / 10,
      imbalance: Math.round(imbalance * 1000) / 1000,
      reasons:
        reasons.length > 0
          ? reasons
          : [
              "Normal liquidity and order arrival rates",
              "Tight bid-ask spread maintained",
            ],
    };
  }
}

export class SensitivityAnalytics {
  static calculateElasticity(
    m0Trials: number[],
    m1Trials: number[],
    theta0: number,
    theta1: number,
    seed = 42
  ) {
    const mean = (arr: number[]) =>
      arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 1.0;

    const m0Mean = mean(m0Trials);
    const m1Mean = mean(m1Trials);

    const pctParam = (theta1 - theta0) / (theta0 || 1.0);
    const pctMetric = (m1Mean - m0Mean) / (m0Mean || 1e-6);
    const pointElasticity = pctMetric / (pctParam || 1e-6);

    const n = Math.min(m0Trials.length, m1Trials.length);
    let ciLow = pointElasticity * 0.8;
    let ciHigh = pointElasticity * 1.2;

    if (n >= 5) {
      const rng = new SeededRandom(seed);
      const bootEtas: number[] = [];
      for (let b = 0; b < 500; b++) {
        let sum0 = 0;
        let sum1 = 0;
        for (let i = 0; i < n; i++) {
          sum0 += m0Trials[Math.floor(rng.next() * m0Trials.length)];
          sum1 += m1Trials[Math.floor(rng.next() * m1Trials.length)];
        }
        const m0B = sum0 / n;
        const m1B = sum1 / n;
        bootEtas.push(((m1B - m0B) / (m0B || 1e-6)) / (pctParam || 1e-6));
      }
      bootEtas.sort((a, b) => a - b);
      ciLow = bootEtas[Math.floor(0.025 * bootEtas.length)] ?? ciLow;
      ciHigh = bootEtas[Math.floor(0.975 * bootEtas.length)] ?? ciHigh;
    }

    return {
      elasticity: Math.round(pointElasticity * 10000) / 10000,
      ci_95: [
        Math.round(ciLow * 10000) / 10000,
        Math.round(ciHigh * 10000) / 10000,
      ],
      m0_mean: Math.round(m0Mean * 10000) / 10000,
      m1_mean: Math.round(m1Mean * 10000) / 10000,
      n_trials: n,
    };
  }

  static computeCompositeMSSI(
    elasticities: Record<string, number>,
    weights?: Record<string, number>
  ): number {
    const keys = Object.keys(elasticities);
    if (keys.length === 0) return 0.0;
    const effectiveWeights =
      weights ??
      Object.fromEntries(keys.map((k) => [k, 1.0 / keys.length]));

    const sqSum = keys.reduce(
      (sum, k) => sum + (effectiveWeights[k] ?? 0) * elasticities[k] ** 2,
      0
    );
    return Math.round(Math.sqrt(sqSum) * 10000) / 10000;
  }
}
