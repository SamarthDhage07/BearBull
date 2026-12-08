import "dotenv/config";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET as getHealth } from "@/app/api/health/route";
import { GET as getDbHealth } from "@/app/api/db/health/route";
import { POST as postBenchmark } from "@/app/api/v1/benchmarks/run/route";
import { POST as postExperiments } from "@/app/api/v1/experiments/route";
import { POST as postMonteCarlo } from "@/app/api/v1/experiments/monte_carlo/route";

describe("Next.js API Route Handlers", () => {
  it("responds to /api/health, /api/v1/benchmarks/run, and /api/v1/experiments", async () => {
    const hRes = await getHealth();
    expect(hRes.status).toBe(200);
    const hBody = await hRes.json();
    expect(hBody.status).toBe("online");

    const bReq = new NextRequest("http://localhost:3000/api/v1/benchmarks/run?orders=1000", {
      method: "POST",
    });
    const bRes = await postBenchmark(bReq);
    expect(bRes.status).toBe(200);
    const bBody = await bRes.json();
    expect(bBody.winner).toBe("array_bitmap");

    const prevDb = process.env.BEARBULL_DB_ENABLED;
    process.env.BEARBULL_DB_ENABLED = "false";

    const dbRes = await getDbHealth();
    expect(dbRes.status).toBe(200);
    const dbBody = await dbRes.json();
    expect(dbBody.enabled).toBe(false);

    const expReq = new Request("http://localhost:3000/api/v1/experiments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "route_test", seed: 42, ticks: 50, initial_steps: 10 }),
    });
    const expRes = await postExperiments(expReq);
    expect(expRes.status).toBe(200);
    const expBody = await expRes.json();
    expect(expBody.run_id).toBeTruthy();
    expect(expBody.tick).toBe(10);

    const mcReq = new NextRequest("http://localhost:3000/api/v1/experiments/monte_carlo?n_trials=5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seed: 42, ticks: 30 }),
    });
    const mcRes = await postMonteCarlo(mcReq);
    expect(mcRes.status).toBe(200);
    const mcBody = await mcRes.json();
    expect(mcBody.n_trials).toBe(5);

    if (prevDb !== undefined) process.env.BEARBULL_DB_ENABLED = prevDb;
  });
});
