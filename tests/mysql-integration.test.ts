import "dotenv/config";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDbConfig } from "@/db/config";
import { applyMigrations } from "@/db/migrate";
import { disposePool } from "@/db/pool";
import {
  getUserByLogin,
  getWalletSummary,
  listWalletTransactions,
  registerUser,
  walletDeposit,
  walletWithdraw,
} from "@/db/repos/auth-wallet";
import {
  declareDividend,
  getAgentLeaderboard,
  getStockAnalytics,
  getUserLeaderboard,
  payDividend,
  runEndOfDay,
} from "@/db/repos/analytics-admin";
import {
  getMarketOverview,
  searchCompaniesAndStocks,
} from "@/db/repos/market";
import {
  cancelOrder,
  getPortfolioAllocation,
  getPortfolioHoldings,
  getPortfolioSummary,
  listUserTransactions,
  placeOrder,
} from "@/db/repos/trading";
import { seedAll } from "@/db/seed";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createAccessToken, verifyAccessToken } from "@/lib/auth/session";
import {
  createOrLoadRun,
  submitHumanOrderToActiveEngine,
} from "@/lib/engine/runtime-store";

const testDbName = process.env.TEST_MYSQL_DATABASE || "bearbull_test";
if (!testDbName.endsWith("_test")) {
  throw new Error(`Refusing to run destructive test against non-test DB: ${testDbName}`);
}

let mysqlAvailable = false;

beforeAll(async () => {
  process.env.BEARBULL_DB_ENABLED = "true";
  process.env.MYSQL_DATABASE = testDbName;
  process.env.DATABASE_URL = "";
  process.env.JWT_SECRET = "vitest-secret-key-32-chars-minimum!";

  const cfg = getDbConfig();
  try {
    const adminConn = await mysql.createConnection({
      host: cfg.mysqlHost,
      port: cfg.mysqlPort,
      user: cfg.mysqlUser,
      password: cfg.mysqlPassword,
      allowPublicKeyRetrieval: !cfg.mysqlSsl,
    } as mysql.ConnectionOptions);
    await adminConn.query(`DROP DATABASE IF EXISTS \`${testDbName}\``);
    await adminConn.query(
      `CREATE DATABASE \`${testDbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await adminConn.end();

    await applyMigrations({ maxPrefix: "007" });
    await seedAll();
    mysqlAvailable = true;
  } catch (err) {
    console.warn("MySQL test setup failed:", err);
    mysqlAvailable = false;
  }
});

afterAll(async () => {
  await disposePool();
});

describe("Railway/MySQL 8.0+ Persistence, Auth, Orders & P&L", () => {
  it("connects to MySQL, runs 001-007 migrations, and seeds master data", async () => {
    expect(mysqlAvailable).toBe(true);
    const overview = await getMarketOverview();
    expect(overview.length).toBeGreaterThanOrEqual(10);

    const searchRes = await searchCompaniesAndStocks("BBX");
    expect(searchRes.some((s) => s.ticker === "BBX")).toBe(true);
  });

  it("hashes passwords with Argon2id, signs JWT, and reconciles wallet ledger", async () => {
    expect(mysqlAvailable).toBe(true);

    const pwHash = await hashPassword("Secret123!");
    expect(pwHash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword("Secret123!", pwHash)).toBe(true);
    expect(await verifyPassword("Wrong", pwHash)).toBe(false);

    const created = await registerUser("vitest_alice", "va@bearbull.in", pwHash);
    expect(created.balance).toBe(100000);

    const token = await createAccessToken(
      created.user_id,
      created.username,
      created.role
    );
    const decoded = await verifyAccessToken(token);
    expect(decoded.sub).toBe(String(created.user_id));

    const found = await getUserByLogin("vitest_alice");
    expect(found?.email).toBe("va@bearbull.in");

    // Duplicate registration fails with 409
    await expect(
      registerUser("vitest_alice", "va2@bearbull.in", pwHash)
    ).rejects.toMatchObject({ status: 409 });

    // Deposit & Withdraw
    const dep = await walletDeposit(created.user_id, 25000, "Test deposit");
    expect(dep.balance).toBe(125000);

    const wd = await walletWithdraw(created.user_id, 10000, "Test withdraw");
    expect(wd.balance).toBe(115000);

    // Over-withdrawal blocked atomically
    await expect(
      walletWithdraw(created.user_id, 999999, "Overdraft")
    ).rejects.toMatchObject({ status: 400 });

    const ledger = await listWalletTransactions(created.user_id);
    expect(ledger.total).toBe(3);
    expect(Number(ledger.items[0].running_ledger_balance)).toBe(115000);
  });

  it("executes atomic buy/sell orders, computes exact P&L, and releases cancel reservations", async () => {
    expect(mysqlAvailable).toBe(true);
    const pwHash = await hashPassword("Pass123!");
    const trader = await registerUser("pnl_trader", "pnlt@bearbull.in", pwHash);

    const overview = await getMarketOverview();
    const itc = overview.find((s) => s.ticker === "ITCDEV")!;
    const sid = Number(itc.stock_id);
    const price = Number(itc.current_price);

    // 1. Market BUY 10 shares
    const buyOrd = await placeOrder({
      userId: trader.user_id,
      stockId: sid,
      side: "BUY",
      orderType: "MARKET",
      timeInForce: "DAY",
      quantity: 10,
      limitPrice: null,
    });
    expect(buyOrd.status).toBe("FILLED");

    // 2. Market SELL 4 shares
    const sellOrd = await placeOrder({
      userId: trader.user_id,
      stockId: sid,
      side: "SELL",
      orderType: "MARKET",
      timeInForce: "DAY",
      quantity: 4,
      limitPrice: null,
    });
    expect(sellOrd.status).toBe("FILLED");

    const holdings = await getPortfolioHoldings(trader.user_id);
    expect(holdings.length).toBe(1);
    expect(Number(holdings[0].quantity)).toBe(6);

    const summary = await getPortfolioSummary(trader.user_id);
    expect(Number(summary.total_equity)).toBeCloseTo(100000, 1);

    const alloc = await getPortfolioAllocation(trader.user_id);
    expect(alloc.by_stock.length).toBe(1);

    const tx = await listUserTransactions({ userId: trader.user_id });
    expect(tx.total).toBe(2);

    // 3. Resting LIMIT BUY reserves cash and releases on cancel
    const lowLimit = Math.max(1, Math.round((price * 0.8) / 0.05) * 0.05);
    const restOrd = await placeOrder({
      userId: trader.user_id,
      stockId: sid,
      side: "BUY",
      orderType: "LIMIT",
      timeInForce: "DAY",
      quantity: 5,
      limitPrice: lowLimit,
    });
    expect(restOrd.status).toBe("PENDING");
    const wBefore = await getWalletSummary(trader.user_id);
    expect(wBefore.reserved_balance).toBeCloseTo(lowLimit * 5, 2);

    const cancelled = await cancelOrder(trader.user_id, Number(restOrd.order_id));
    expect(cancelled.status).toBe("CANCELLED");
    const wAfter = await getWalletSummary(trader.user_id);
    expect(wAfter.reserved_balance).toBe(0);

    // 4. Dividend & EOD settlement + Leaderboards + Stock Analytics
    const div = await declareDividend(sid, 2.0);
    const paid = await payDividend(Number(div.dividend_id));
    expect(Number(paid.holders_paid)).toBeGreaterThanOrEqual(1);

    const eod = await runEndOfDay();
    expect(Number(eod.snapshots_taken)).toBeGreaterThanOrEqual(1);

    const ulb = await getUserLeaderboard();
    expect(ulb.items.length).toBeGreaterThanOrEqual(1);

    const an = await getStockAnalytics(sid, "1D");
    expect(an.series.length).toBeGreaterThan(0);
  });

  it("persists simulation runs and routes Path A BBX orders through MatchingEngine", async () => {
    expect(mysqlAvailable).toBe(true);
    const pwHash = await hashPassword("Pass123!");
    const trader = await registerUser("path_a_user", "patha@bearbull.in", pwHash);

    const run = await createOrLoadRun(
      { name: "path_a_test", seed: 42, symbol: "BBX", ticks: 60 },
      { runInitialTicks: 20, experimentCode: "EXP-001" }
    );
    expect(run.dbRunId).not.toBeNull();

    const alb = await getAgentLeaderboard(run.dbRunId, 100);
    expect(alb.total).toBe(run.sim.agents.length);
    expect(alb.items.length).toBe(run.sim.agents.length);

    const overview = await getMarketOverview();
    const bbx = overview.find((s) => s.ticker === "BBX")!;

    // Risk rejection: qty > 100 fails RiskEngine and releases reservation
    const rejOrd = await placeOrder({
      userId: trader.user_id,
      stockId: Number(bbx.stock_id),
      side: "BUY",
      orderType: "LIMIT",
      timeInForce: "DAY",
      quantity: 150,
      limitPrice: 100.0,
      engineHook: submitHumanOrderToActiveEngine,
    });
    expect(rejOrd.status).toBe("REJECTED");
    expect((await getWalletSummary(trader.user_id)).reserved_balance).toBe(0);

    // Valid market order matches in BBX book
    const okOrd = await placeOrder({
      userId: trader.user_id,
      stockId: Number(bbx.stock_id),
      side: "BUY",
      orderType: "MARKET",
      timeInForce: "DAY",
      quantity: 2,
      limitPrice: null,
      engineHook: submitHumanOrderToActiveEngine,
    });
    expect(okOrd.status).toBe("FILLED");
    expect(okOrd.engine_order_id).not.toBeNull();
  });
});
