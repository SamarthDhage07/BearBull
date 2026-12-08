"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_AGENT_COUNTS,
  ExperimentGenome,
  Simulation,
  type ShockType,
  type StrategyRule,
  type TickRecord,
} from "@/lib/engine/simulation";
import type { ArchetypeKey } from "@/lib/engine/agents";
import type { MatchingPolicyName } from "@/lib/engine/matching-engine";

export interface AuthUser {
  user_id: number;
  username: string;
  email: string;
  role: "TRADER" | "ADMIN" | "AGENT";
  is_active: boolean;
}

export interface WalletData {
  wallet_id: number;
  user_id: number;
  balance: number;
  reserved_balance: number;
  available_balance: number;
  currency: string;
}

export interface DbHealthData {
  enabled: boolean;
  connected: boolean;
  status: string;
  mysql_version?: string;
  database?: string;
  latency_ms?: number;
  message?: string;
}

interface BearBullContextValue {
  dbHealth: DbHealthData;
  user: AuthUser | null;
  wallet: WalletData | null;
  authLoading: boolean;
  authModalOpen: boolean;
  openAuthModal: (mode?: "login" | "register") => void;
  closeAuthModal: () => void;
  authMode: "login" | "register";
  setAuthMode: (mode: "login" | "register") => void;
  refreshSession: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  logout: () => Promise<void>;
  // Shared live simulation state
  sim: Simulation;
  simRunning: boolean;
  simTick: number;
  latestRecord: TickRecord | null;
  priceCandles: Array<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    tick: number;
  }>;
  startSim: () => void;
  pauseSim: () => void;
  stepSim: (n?: number) => void;
  resetSim: (opts?: {
    seed?: number;
    policy?: MatchingPolicyName;
    agentCounts?: Partial<Record<ArchetypeKey, number>>;
    strategyRules?: StrategyRule[];
    shock?: { type: ShockType; magnitude: number; duration: number };
  }) => void;
  injectShock: (type: ShockType, magnitude?: number, duration?: number) => void;
  activeServerRunId: string | null;
  syncRunToServer: () => Promise<string | null>;
}

const BearBullContext = createContext<BearBullContextValue | null>(null);

export function BearBullProvider({ children }: { children: React.ReactNode }) {
  const [dbHealth, setDbHealth] = useState<DbHealthData>({
    enabled: false,
    connected: false,
    status: "checking",
  });
  const [user, setUser] = useState<AuthUser | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  // Simulation engine instance
  const simRef = useRef<Simulation | null>(null);
  if (!simRef.current) {
    const g = new ExperimentGenome({
      name: "live_terminal",
      seed: 42,
      symbol: "BBX",
      ticks: 5000,
      agent_counts: DEFAULT_AGENT_COUNTS,
    });
    const s = new Simulation(g);
    s.run(24);
    simRef.current = s;
  }

  const [simRunning, setSimRunning] = useState(true);
  const [simTick, setSimTick] = useState(simRef.current.tick);
  const [latestRecord, setLatestRecord] = useState<TickRecord | null>(
    simRef.current.eventLog[simRef.current.eventLog.length - 1] ?? null
  );
  const [priceCandles, setPriceCandles] = useState<
    Array<{
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      tick: number;
    }>
  >(() => {
    const hist = simRef.current!.eventLog;
    const out: Array<{
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      tick: number;
    }> = [];
    for (let i = 0; i < hist.length; i += 4) {
      const slice = hist.slice(i, i + 4);
      const mids = slice.map((r) => r.mid ?? 100);
      out.push({
        open: mids[0],
        high: Math.max(...mids) + 0.02,
        low: Math.min(...mids) - 0.02,
        close: mids[mids.length - 1],
        volume: slice.reduce(
          (sum, r) => sum + r.trades.reduce((ts, t) => ts + t.quantity, 0),
          0
        ),
        tick: slice[slice.length - 1].tick,
      });
    }
    return out;
  });
  const [activeServerRunId, setActiveServerRunId] = useState<string | null>(
    null
  );

  const pendingCandleRef = useRef<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    ticks: number;
  } | null>(null);

  const pushTickToCandles = useCallback((rec: TickRecord) => {
    const price = rec.mid ?? 100;
    const vol = rec.trades.reduce((s, t) => s + t.quantity, 0) || 0.5;
    const cur = pendingCandleRef.current;
    let next = cur;
    if (!next) {
      next = {
        open: price,
        high: price,
        low: price,
        close: price,
        volume: vol,
        ticks: 1,
      };
      pendingCandleRef.current = next;
    } else {
      next.high = Math.max(next.high, price);
      next.low = Math.min(next.low, price);
      next.close = price;
      next.volume += vol;
      next.ticks += 1;
    }

    if (next.ticks >= 5) {
      const finalized = {
        open: next.open,
        high: next.high,
        low: next.low,
        close: next.close,
        volume: Math.round(next.volume * 100) / 100,
        tick: rec.tick,
      };
      pendingCandleRef.current = null;
      setPriceCandles((prev) => [...prev.slice(-79), finalized]);
    }
  }, []);

  const stepSim = useCallback(
    (n = 1) => {
      const s = simRef.current;
      if (!s) return;
      let last: TickRecord | null = null;
      for (let i = 0; i < n; i++) {
        last = s.step();
        pushTickToCandles(last);
      }
      if (last) {
        setLatestRecord(last);
        setSimTick(s.tick);
      }
    },
    [pushTickToCandles]
  );

  useEffect(() => {
    if (!simRunning) return;
    const timer = setInterval(() => {
      stepSim(1);
    }, 350);
    return () => clearInterval(timer);
  }, [simRunning, stepSim]);

  const startSim = useCallback(() => setSimRunning(true), []);
  const pauseSim = useCallback(() => setSimRunning(false), []);

  const resetSim = useCallback(
    (opts?: {
      seed?: number;
      policy?: MatchingPolicyName;
      agentCounts?: Partial<Record<ArchetypeKey, number>>;
      strategyRules?: StrategyRule[];
      shock?: { type: ShockType; magnitude: number; duration: number };
    }) => {
      const g = new ExperimentGenome({
        name: "live_terminal",
        seed: opts?.seed ?? Math.floor(Math.random() * 10000) + 1,
        symbol: "BBX",
        ticks: 5000,
        matching_policy: opts?.policy ?? "price_time",
        agent_counts: opts?.agentCounts ?? DEFAULT_AGENT_COUNTS,
        strategy_rules: opts?.strategyRules ?? [],
      });
      const s = new Simulation(g);
      if (opts?.shock) {
        s.injectShock(
          opts.shock.type,
          opts.shock.magnitude,
          opts.shock.duration
        );
      }
      s.run(12);
      simRef.current = s;
      pendingCandleRef.current = null;
      setPriceCandles([
        {
          open: g.initial_price,
          high: (s.snapshot().mid ?? g.initial_price) + 0.03,
          low: (s.snapshot().mid ?? g.initial_price) - 0.03,
          close: s.snapshot().mid ?? g.initial_price,
          volume: 12,
          tick: s.tick,
        },
      ]);
      setLatestRecord(s.eventLog[s.eventLog.length - 1] ?? null);
      setSimTick(s.tick);
      setActiveServerRunId(null);
    },
    []
  );

  const injectShock = useCallback(
    (type: ShockType, magnitude = 1.5, duration = 45) => {
      const s = simRef.current;
      if (!s) return;
      s.injectShock(type, magnitude, duration);
      const rec = s.step();
      pushTickToCandles(rec);
      setLatestRecord(rec);
      setSimTick(s.tick);
      if (activeServerRunId) {
        void fetch(`/api/v1/experiments/${activeServerRunId}/shock`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shock_type: type,
            magnitude,
            duration_ticks: duration,
          }),
        }).catch(() => undefined);
      }
    },
    [activeServerRunId, pushTickToCandles]
  );

  const syncRunToServer = useCallback(async () => {
    const s = simRef.current;
    if (!s) return null;
    try {
      const res = await fetch("/api/v1/experiments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: s.genome.name,
          seed: s.genome.seed,
          symbol: s.genome.symbol,
          ticks: Math.min(600, Math.max(50, s.tick + 40)),
          initial_price: s.genome.initial_price,
          matching_policy: s.genome.matching_policy,
          agent_counts: s.genome.agent_counts,
          initial_steps: Math.min(100, Math.max(20, s.tick)),
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      setActiveServerRunId(data.run_id);
      return data.run_id as string;
    } catch {
      return null;
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/db/health");
      const data = await res.json();
      setDbHealth(data);
    } catch {
      setDbHealth({
        enabled: false,
        connected: false,
        status: "unreachable",
      });
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const meRes = await fetch("/api/auth/me");
      if (!meRes.ok) {
        setUser(null);
        setWallet(null);
        return;
      }
      const u = await meRes.json();
      setUser(u);
      const wRes = await fetch("/api/wallet");
      if (wRes.ok) {
        setWallet(await wRes.json());
      }
    } catch {
      setUser(null);
      setWallet(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setUser(null);
    setWallet(null);
  }, []);

  useEffect(() => {
    void refreshHealth();
    void refreshSession();
    const id = setInterval(() => {
      void refreshHealth();
    }, 20000);
    return () => clearInterval(id);
  }, [refreshHealth, refreshSession]);

  const openAuthModal = useCallback((mode: "login" | "register" = "login") => {
    setAuthMode(mode);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  return (
    <BearBullContext.Provider
      value={{
        dbHealth,
        user,
        wallet,
        authLoading,
        authModalOpen,
        openAuthModal,
        closeAuthModal,
        authMode,
        setAuthMode,
        refreshSession,
        refreshHealth,
        logout,
        sim: simRef.current,
        simRunning,
        simTick,
        latestRecord,
        priceCandles,
        startSim,
        pauseSim,
        stepSim,
        resetSim,
        injectShock,
        activeServerRunId,
        syncRunToServer,
      }}
    >
      {children}
    </BearBullContext.Provider>
  );
}

export function useBearBull() {
  const ctx = useContext(BearBullContext);
  if (!ctx) {
    throw new Error("useBearBull must be used inside BearBullProvider");
  }
  return ctx;
}
