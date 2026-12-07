# BearBull Frontend Manual Test Checklist

## 1. Standalone Mode (`file://` double-click)
- [ ] Open `frontend/index.html` directly via `file:///.../frontend/index.html` with no backend running.
- [ ] Verify Parallax Intro scrolls or skips cleanly (`SKIP INTRO [ESC]`).
- [ ] Verify header badges show `STANDALONE` and `DB: OFF`.
- [ ] Open **Live Exchange**: confirm embedded `SimEngine` candlesticks, Level-2 order book, trade tape, and shock buttons run smoothly; Human Trade Ticket shows friendly "Connect backend + MySQL..." notice.
- [ ] Open **Markets**, **Portfolio**, **Wallet**, **Orders**, **Analytics**: confirm each renders the friendly `"Backend + MySQL Not Connected"` empty state without JS console errors.
- [ ] Verify existing views (**Agents**, **RL Studio**, **Benchmarks**, **Shocks**, **Report**) behave identically to baseline.

## 2. Connected Mode (FastAPI + MySQL)
- [ ] Start MySQL and run `BEARBULL_DB_ENABLED=true uvicorn api:app --port 8000` from `backend/`.
- [ ] Verify header badges turn green: `FASTAPI LIVE` and `DB: LIVE`.
- [ ] Press `Ctrl+K` (or click `⌘K`) and confirm all 6 new DBMS views + Sign In appear in the command palette; `ESC` closes modals.

## 3. Auth & Session Expiry
- [ ] Click **Sign In**, register a new user, and verify header chip updates to `<username> · ₹1,00,000.00`.
- [ ] Sign out and log in as `trader1` (`Trader@12345`).
- [ ] Sign in with an expired/cleared token and confirm graceful reset back to `Sign In` without broken state.

## 4. Trading, Wallet, Portfolio, Orders & WebSocket Reconnect
- [ ] In **Wallet**: deposit ₹10,000 and withdraw ₹5,000; verify ledger table updates immediately.
- [ ] In **Markets**: search `"Tata"`, switch chart intervals (`1D`, `1M`, `TICK`), submit a `MARKET` BUY and a resting `LIMIT` BUY.
- [ ] In **Orders**: cancel the resting `LIMIT` order and verify reserved cash returns in **Wallet**.
- [ ] In **Portfolio**: confirm holdings, unrealized/realized P&L, and sector allocation bars render.
- [ ] In **Analytics**: confirm Trader Leaderboard, Agent Leaderboard, and `sp_stock_analytics` SMA(5)/SMA(20) table render.
- [ ] Temporarily stop/restart backend and confirm `/ws/user` auto-reconnects when back online.

## 5. Admin Console (`ADMIN` role only)
- [ ] Confirm **Admin** nav link is hidden for `TRADER` users.
- [ ] Log in as `admin` (`Admin@12345`): confirm **Admin** link appears; create a company + stock, declare & pay a dividend, and run End-of-Day (`sp_end_of_day`).
