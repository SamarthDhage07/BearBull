/**
 * BearBull Matching Engine (TypeScript)
 *
 * Implements:
 *   - Price-Time Priority (FIFO) Limit Order Book
 *   - Price-Size Priority (larger resting orders execute first)
 *   - Pluggable IMatchingPolicy abstraction
 *   - Order cancel, L2 depth snapshot, and fill attribution
 */

export type Side = "buy" | "sell";
export type OrderType = "limit" | "market";
export type MatchingPolicyName = "price_time" | "price_size";

export interface Order {
  orderId: number;
  agentId: string;
  side: Side;
  orderType: OrderType;
  price: number | null;
  quantity: number;
  remaining: number;
  timestamp: number;
}

export interface Trade {
  tradeId: number;
  buyOrderId: number;
  sellOrderId: number;
  price: number;
  quantity: number;
  timestamp: number;
  aggressorSide: Side;
}

export interface DepthLevel {
  price: number;
  quantity: number;
  orders: number;
}

export interface BookSnapshot {
  symbol: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
  bestBid: number | null;
  bestAsk: number | null;
  mid: number | null;
  spread: number | null;
}

export interface IMatchingPolicy {
  readonly name: MatchingPolicyName;
  match(incoming: Order, book: OrderBook): Trade[];
}

export class PriceTimePolicy implements IMatchingPolicy {
  readonly name: MatchingPolicyName = "price_time";

  match(incoming: Order, book: OrderBook): Trade[] {
    const trades: Trade[] = [];
    const opposite = incoming.side === "buy" ? book.asks : book.bids;

    while (incoming.remaining > 1e-12 && opposite.size > 0) {
      const bestPrice =
        incoming.side === "buy"
          ? book.minKey(opposite)
          : book.maxKey(opposite);
      if (bestPrice === null) break;

      if (incoming.orderType === "limit" && incoming.price !== null) {
        if (incoming.side === "buy" && incoming.price < bestPrice) break;
        if (incoming.side === "sell" && incoming.price > bestPrice) break;
      }

      const queue = opposite.get(bestPrice);
      if (!queue) break;

      while (queue.length > 0 && incoming.remaining > 1e-12) {
        const resting = queue[0];
        const fillQty = Math.min(incoming.remaining, resting.remaining);

        const trade = book.engine.makeTrade(
          incoming.side === "buy" ? incoming : resting,
          incoming.side === "buy" ? resting : incoming,
          bestPrice,
          fillQty,
          incoming.side
        );
        trades.push(trade);

        incoming.remaining -= fillQty;
        resting.remaining -= fillQty;

        if (resting.remaining <= 1e-12) {
          queue.shift();
          book.orderIndex.delete(resting.orderId);
        }
      }

      if (queue.length === 0) {
        opposite.delete(bestPrice);
      }
    }

    return trades;
  }
}

export class PriceSizePolicy implements IMatchingPolicy {
  readonly name: MatchingPolicyName = "price_size";

  match(incoming: Order, book: OrderBook): Trade[] {
    const trades: Trade[] = [];
    const opposite = incoming.side === "buy" ? book.asks : book.bids;

    while (incoming.remaining > 1e-12 && opposite.size > 0) {
      const bestPrice =
        incoming.side === "buy"
          ? book.minKey(opposite)
          : book.maxKey(opposite);
      if (bestPrice === null) break;

      if (incoming.orderType === "limit" && incoming.price !== null) {
        if (incoming.side === "buy" && incoming.price < bestPrice) break;
        if (incoming.side === "sell" && incoming.price > bestPrice) break;
      }

      const queue = opposite.get(bestPrice);
      if (!queue) break;

      // Sort descending by remaining quantity (largest resting order fills first)
      const sortedOrders = [...queue].sort((a, b) => b.remaining - a.remaining);
      for (const resting of sortedOrders) {
        if (incoming.remaining <= 1e-12) break;
        const fillQty = Math.min(incoming.remaining, resting.remaining);

        const trade = book.engine.makeTrade(
          incoming.side === "buy" ? incoming : resting,
          incoming.side === "buy" ? resting : incoming,
          bestPrice,
          fillQty,
          incoming.side
        );
        trades.push(trade);

        incoming.remaining -= fillQty;
        resting.remaining -= fillQty;

        if (resting.remaining <= 1e-12) {
          const idx = queue.indexOf(resting);
          if (idx >= 0) queue.splice(idx, 1);
          book.orderIndex.delete(resting.orderId);
        }
      }

      if (queue.length === 0) {
        opposite.delete(bestPrice);
      }
    }

    return trades;
  }
}

export class OrderBook {
  readonly symbol: string;
  readonly engine: MatchingEngine;
  readonly bids = new Map<number, Order[]>();
  readonly asks = new Map<number, Order[]>();
  readonly orderIndex = new Map<number, Order>();

  constructor(symbol: string, engine: MatchingEngine) {
    this.symbol = symbol;
    this.engine = engine;
  }

  minKey(levels: Map<number, Order[]>): number | null {
    if (levels.size === 0) return null;
    let min = Infinity;
    for (const k of levels.keys()) {
      if (k < min) min = k;
    }
    return min;
  }

  maxKey(levels: Map<number, Order[]>): number | null {
    if (levels.size === 0) return null;
    let max = -Infinity;
    for (const k of levels.keys()) {
      if (k > max) max = k;
    }
    return max;
  }

  bestBid(): number | null {
    return this.maxKey(this.bids);
  }

  bestAsk(): number | null {
    return this.minKey(this.asks);
  }

  midPrice(): number | null {
    const bb = this.bestBid();
    const ba = this.bestAsk();
    if (bb === null || ba === null) return null;
    return Math.round(((bb + ba) / 2.0) * 1000) / 1000;
  }

  spread(): number | null {
    const bb = this.bestBid();
    const ba = this.bestAsk();
    if (bb === null || ba === null) return null;
    return Math.round((ba - bb) * 1000) / 1000;
  }

  addResting(order: Order): void {
    if (order.price === null) return;
    const bookSide = order.side === "buy" ? this.bids : this.asks;
    let q = bookSide.get(order.price);
    if (!q) {
      q = [];
      bookSide.set(order.price, q);
    }
    q.push(order);
    this.orderIndex.set(order.orderId, order);
  }

  cancel(orderId: number): boolean {
    const order = this.orderIndex.get(orderId);
    if (!order || order.price === null) return false;
    const sideBook = order.side === "buy" ? this.bids : this.asks;
    const q = sideBook.get(order.price);
    if (q) {
      const idx = q.indexOf(order);
      if (idx >= 0) q.splice(idx, 1);
      if (q.length === 0) sideBook.delete(order.price);
    }
    this.orderIndex.delete(orderId);
    return true;
  }

  snapshot(depth = 10): BookSnapshot {
    const aggregate = (
      levels: Map<number, Order[]>,
      descending: boolean
    ): DepthLevel[] => {
      const prices = Array.from(levels.keys())
        .sort((a, b) => (descending ? b - a : a - b))
        .slice(0, depth);
      return prices.map((p) => {
        const orders = levels.get(p) ?? [];
        const qty = orders.reduce((sum, o) => sum + o.remaining, 0);
        return {
          price: Math.round(p * 100) / 100,
          quantity: Math.round(qty * 100) / 100,
          orders: orders.length,
        };
      });
    };

    return {
      symbol: this.symbol,
      bids: aggregate(this.bids, true),
      asks: aggregate(this.asks, false),
      bestBid: this.bestBid(),
      bestAsk: this.bestAsk(),
      mid: this.midPrice(),
      spread: this.spread(),
    };
  }
}

export class MatchingEngine {
  readonly books = new Map<string, OrderBook>();
  policy: IMatchingPolicy;
  private nextOrderId = 1;
  private nextTradeId = 1;
  readonly tradeLog: Trade[] = [];

  constructor(symbols: string[], policy?: IMatchingPolicy) {
    for (const sym of symbols) {
      this.books.set(sym, new OrderBook(sym, this));
    }
    this.policy = policy ?? new PriceTimePolicy();
  }

  setPolicy(policyName: MatchingPolicyName): void {
    this.policy =
      policyName === "price_size"
        ? new PriceSizePolicy()
        : new PriceTimePolicy();
  }

  makeTrade(
    buyOrder: Order,
    sellOrder: Order,
    price: number,
    quantity: number,
    aggressorSide: Side
  ): Trade {
    const trade: Trade = {
      tradeId: this.nextTradeId++,
      buyOrderId: buyOrder.orderId,
      sellOrderId: sellOrder.orderId,
      price: Math.round(price * 100) / 100,
      quantity: Math.round(quantity * 100) / 100,
      timestamp: Date.now(),
      aggressorSide,
    };
    this.tradeLog.push(trade);
    return trade;
  }

  submitOrder(
    symbol: string,
    agentId: string,
    side: Side,
    orderType: OrderType,
    quantity: number,
    price: number | null = null
  ): { order: Order; trades: Trade[] } {
    const book = this.books.get(symbol);
    if (!book) {
      throw new Error(`Unknown symbol: ${symbol}`);
    }
    const order: Order = {
      orderId: this.nextOrderId++,
      agentId,
      side,
      orderType,
      price,
      quantity,
      remaining: quantity,
      timestamp: Date.now(),
    };
    const trades = this.policy.match(order, book);
    if (order.orderType === "limit" && order.remaining > 1e-12) {
      book.addResting(order);
    }
    return { order, trades };
  }

  cancelOrder(symbol: string, orderId: number): boolean {
    const book = this.books.get(symbol);
    if (!book) return false;
    return book.cancel(orderId);
  }

  getBookSnapshot(symbol: string, depth = 10): BookSnapshot {
    const book = this.books.get(symbol);
    if (!book) {
      throw new Error(`Unknown symbol: ${symbol}`);
    }
    return book.snapshot(depth);
  }

  recentTrades(symbol?: string, n = 50): Trade[] {
    void symbol;
    return this.tradeLog.slice(-n);
  }
}
