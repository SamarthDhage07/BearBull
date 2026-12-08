# BearBull — Quantitative Trading Simulation & Electronic Exchange Platform

BearBull is a full-stack quantitative market-simulation and electronic trading terminal built with **Next.js (App Router)**, **React**, **TypeScript**, **Tailwind CSS**, and **Railway MySQL**, ready for zero-config **Vercel** deployment.

---

## Key Capabilities

- **Electronic Matching Core (`src/lib/engine/matching-engine.ts`)**:
  - Price-Time Priority (FIFO) and Price-Size Priority matching policies.
  - Level-2 depth snapshots, order cancellation, and fill attribution.
- **Pre-Trade Risk Engine (`src/lib/engine/risk-engine.ts`)**:
  - Max order size, max notional, max position limits, cash validation, order rate throttling, and agent kill switches.
- **11 Autonomous Agent Archetypes (`src/lib/engine/agents.ts`)**:
  - `NoiseTrader`, `MarketMaker` (Avellaneda-Stoikov), `MomentumTrader`, `MeanReversionTrader`, `TrendTrader`, `FundamentalTrader`, `LiquidityTrader` (TWAP), `Arbitrageur`, `LatencySensitiveTrader`, `InstitutionalTrader` (POV), and `AdversarialTrader`.
- **Quantitative Analytics & Benchmarking (`src/lib/engine/`)**:
  - Order-Flow Imbalance (OFI), Stoikov Microprice, Realized Volatility, Return Kurtosis & Volatility Clustering, Implementation Shortfall, Monte Carlo Multi-Seed Suites, Counterfactual Forks, and Data-Structure Latency Benchmarks (`Array + Bitmap` vs `Red-Black Tree` vs `Skip List` vs `Flat Hash Map`).
- **Persistent Railway MySQL DBMS Layer (`db/sql/001`–`007`, `src/db/`)**:
  - Atomic order placement, reservation locking, trade settlement, wallet ledger reconciliation, portfolio P&L tracking, SQL SMA/volatility analytics, dividends, and End-of-Day settlement via stored procedures, functions, views, and triggers.
  - Argon2id password hashing + HttpOnly JWT sessions + login rate limiting.

---

## Application Routes

| Route | Description |
|---|---|
| `/` | Platform overview & live order-book canopy |
| `/terminal` | Live BBX exchange terminal (candles, depth curve, L2 book, trade tape, shocks, causal waterfall, human ticket) |
| `/markets` | Listed equities dashboard, FULLTEXT search, movers, sectors, historical OHLCV, trade ticket |
| `/portfolio` | Holdings, realized/unrealized P&L, equity curve & sector allocation |
| `/wallet` | Virtual INR wallet, deposit/withdraw, paginated statement ledger |
| `/orders` | Order management, atomic cancellation & trade execution history |
| `/analytics` | Trader/agent leaderboards, SQL stock analytics, Monte Carlo & counterfactual forks |
| `/agents` | 11 agent archetypes, PRD presets (`EXP-001`–`EXP-005`), Strategy DSL builder |
| `/benchmarks` | Live TypeScript LOB data-structure latency profiler |
| `/shocks` | Exogenous shock simulator & causal event DAG inspector |
| `/report` | Automated scientific research report & JSONL / PDF export |
| `/admin` | Admin console (`ADMIN` role) for listings, dividends & EOD settlement |

---

## Quick Start (Local Development)

```bash
npm install
cp .env.example .env   # Configure MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE
npm run db:migrate     # Apply db/sql/001-007 migrations
npm run db:seed        # Seed demo users & 1 year of daily OHLCV candles
npm run dev            # Start Next.js at http://localhost:3000
```

### Seeded Demo Accounts
- **Admin**: `admin` / `Admin@12345`
- **Traders**: `trader1`, `trader2`, `trader3` / `Trader@12345`

---

## Testing & Verification

```bash
npm run typecheck      # TypeScript type-check (tsc --noEmit)
npm test               # Vitest unit, API route & MySQL integration suite
npm run build          # Next.js production build
```

---

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for complete **Railway MySQL** + **Vercel** setup instructions.
