# BearBull Deployment Guide (Vercel + Railway MySQL)

BearBull is a pure Next.js (App Router) + TypeScript + Tailwind CSS + Railway MySQL application. No Python runtime, Render service, or Docker container is required in production.

---

## 1. Provision Railway MySQL

1. Create a new project in [Railway](https://railway.app/) and add a **MySQL** database service.
2. Open the MySQL service's **Variables** / **Connect** tab and copy the **public** connection values (for Vercel serverless functions, use the public TCP proxy host and port):
   - `MYSQL_HOST` (e.g. `monorail.proxy.rlwy.net`)
   - `MYSQL_PORT` (e.g. `12345`)
   - `MYSQL_USER` (e.g. `root`)
   - `MYSQL_PASSWORD`
   - `MYSQL_DATABASE` (e.g. `railway` or `bearbull`)

> **Important for MySQL 8.0 stored functions & triggers:**
> If binary logging is enabled on your MySQL server and you connect with a non-`SUPER` user, run once as a privileged DBA:
> ```sql
> SET PERSIST log_bin_trust_function_creators = 1;
> ```
> Railway's default `root` user already has permissions to create functions, views, triggers, and stored procedures.

---

## 2. Run Database Migrations & Seed from Local Machine

With your `.env` (or environment variables) pointing to Railway MySQL:

```bash
npm install
npm run db:migrate
npm run db:seed
```

This applies `db/sql/001_schema.sql` through `db/sql/007_seed.sql` idempotently (tracked in `schema_migrations`) and seeds:
- 11 trading agent archetypes (`agent_types`)
- 6 sectors, 10 companies, 10 stocks (`BBX` on `ENGINE`, 9 `FEED` equities)
- 252 trading days of deterministic daily (`1D`) OHLCV history
- Demo accounts:
  - `admin` / `Admin@12345` (`ADMIN`)
  - `trader1`, `trader2`, `trader3` / `Trader@12345` (`TRADER`)

> **Existing databases:** `applyMigrations` checks `schema_migrations` and never drops or recreates existing tables.

---

## 3. Deploy to Vercel

1. Push your repository to GitHub (`SamarthDhage07/BearBull`).
2. Import the repository into [Vercel](https://vercel.com/new) (Framework Preset: **Next.js**).
3. Configure **Environment Variables** in Vercel Project Settings:

| Variable | Example / Notes |
|---|---|
| `MYSQL_HOST` | Railway MySQL public proxy host |
| `MYSQL_PORT` | Railway MySQL public proxy port |
| `MYSQL_USER` | Railway MySQL username |
| `MYSQL_PASSWORD` | Railway MySQL password |
| `MYSQL_DATABASE` | Railway MySQL database name |
| `BEARBULL_DB_ENABLED` | `true` |
| `MYSQL_SSL` | `false` (or `true` if TLS is enabled on your MySQL proxy) |
| `JWT_SECRET` | Strong random 32+ character secret |
| `JWT_EXPIRE_MINUTES` | `120` |
| `SIGNUP_BONUS` | `100000.0000` |

4. Build settings (Vercel auto-detects):
   - **Build Command**: `npm run build`
   - **Output Directory**: `.next`
   - **Install Command**: `npm install`

5. Click **Deploy**. Verify `/api/health` and `/api/db/health` return `status: "online"` and `connected: true`.

---

## 4. Local Development

1. Copy `.env.example` to `.env` and fill in your local MySQL 8.0+ credentials:
   ```bash
   cp .env.example .env
   ```
2. (Optional) Start MySQL with Docker if you don't have local MySQL installed:
   ```bash
   docker compose up -d mysql
   ```
3. Run migrations, seed, and start Next.js dev server:
   ```bash
   npm run db:migrate
   npm run db:seed
   npm run dev
   ```
4. Open [http://localhost:3000](http://localhost:3000).
