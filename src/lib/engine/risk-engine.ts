import type { OrderType, Side } from "./matching-engine";

export interface RiskCheckResult {
  passed: boolean;
  rejectionCode?: string;
  reason?: string;
  limitVal?: number;
  currentVal?: number;
  requestedVal?: number;
}

export class RiskEngine {
  readonly maxPosition: number;
  readonly maxOrderQty: number;
  readonly maxNotional: number;
  readonly maxOrderRatePerSec: number;
  private agentOrderTimestamps = new Map<string, number[]>();
  readonly killedAgents = new Set<string>();

  constructor(options?: {
    maxPosition?: number;
    maxOrderQty?: number;
    maxNotional?: number;
    maxOrderRatePerSec?: number;
  }) {
    this.maxPosition = options?.maxPosition ?? 1000.0;
    this.maxOrderQty = options?.maxOrderQty ?? 100.0;
    this.maxNotional = options?.maxNotional ?? 25000.0;
    this.maxOrderRatePerSec = options?.maxOrderRatePerSec ?? 50;
  }

  killAgent(agentId: string): void {
    this.killedAgents.add(agentId);
  }

  reviveAgent(agentId: string): void {
    this.killedAgents.delete(agentId);
  }

  validateOrder(params: {
    agentId: string;
    side: Side;
    orderType: OrderType;
    qty: number;
    price: number | null;
    currentInventory: number;
    currentCash: number;
  }): RiskCheckResult {
    const { agentId, side, qty, price, currentInventory, currentCash } = params;

    // 1. Kill switch
    if (this.killedAgents.has(agentId)) {
      return {
        passed: false,
        rejectionCode: "AGENT_SUSPENDED",
        reason: `Agent ${agentId} has been suspended via risk kill switch.`,
        limitVal: 0,
        currentVal: 0,
        requestedVal: qty,
      };
    }

    // 2. Max order size
    if (qty > this.maxOrderQty) {
      return {
        passed: false,
        rejectionCode: "ORDER_SIZE_EXCEEDED",
        reason: `Order quantity (${qty.toFixed(2)}) exceeds maximum allowed single order size (${this.maxOrderQty.toFixed(2)}).`,
        limitVal: this.maxOrderQty,
        currentVal: 0,
        requestedVal: qty,
      };
    }

    // 3. Max notional value
    const effectivePrice = price ?? 100.0;
    const notional = qty * effectivePrice;
    if (notional > this.maxNotional) {
      return {
        passed: false,
        rejectionCode: "MAX_NOTIONAL_EXCEEDED",
        reason: `Order notional ₹${notional.toFixed(2)} exceeds threshold of ₹${this.maxNotional.toFixed(2)}.`,
        limitVal: this.maxNotional,
        currentVal: 0,
        requestedVal: notional,
      };
    }

    // 4. Position limit
    const potentialInventory = currentInventory + (side === "buy" ? qty : -qty);
    if (Math.abs(potentialInventory) > this.maxPosition) {
      return {
        passed: false,
        rejectionCode: "POSITION_LIMIT_EXCEEDED",
        reason: `Projected position (${potentialInventory.toFixed(1)}) exceeds max position limit (±${this.maxPosition.toFixed(1)}).`,
        limitVal: this.maxPosition,
        currentVal: currentInventory,
        requestedVal: qty,
      };
    }

    // 5. Cash constraint for buyers
    if (side === "buy" && currentCash < notional) {
      return {
        passed: false,
        rejectionCode: "INSUFFICIENT_CASH",
        reason: `Available cash (₹${currentCash.toFixed(2)}) is insufficient for buy order (₹${notional.toFixed(2)}).`,
        limitVal: currentCash,
        currentVal: currentCash,
        requestedVal: notional,
      };
    }

    // 6. Rate limit
    const now = Date.now() / 1000;
    const prev = this.agentOrderTimestamps.get(agentId) ?? [];
    const recent = prev.filter((t) => now - t < 1.0);
    if (recent.length >= this.maxOrderRatePerSec) {
      this.agentOrderTimestamps.set(agentId, recent);
      return {
        passed: false,
        rejectionCode: "RATE_LIMIT_EXCEEDED",
        reason: `Agent exceeded maximum allowed ${this.maxOrderRatePerSec} orders/sec rate limit.`,
        limitVal: this.maxOrderRatePerSec,
        currentVal: recent.length,
        requestedVal: 1,
      };
    }

    recent.push(now);
    this.agentOrderTimestamps.set(agentId, recent);
    return { passed: true };
  }
}
