"use client";

import React from "react";
import { useBearBull } from "./BearBullProvider";

export function DbOfflineBanner({ screen }: { screen: string }) {
  return (
    <div className="db-empty-banner">
      <h3>MySQL Database Not Connected</h3>
      <p>
        Connect Railway MySQL or local MySQL 8.0+ to enable <b>{screen}</b>. You
        are currently viewing BearBull in simulation mode — the live terminal,
        11 agent archetypes, benchmarks, and shocks continue running locally.
      </p>
      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
        Configure <code>MYSQL_HOST</code>, <code>MYSQL_PORT</code>,{" "}
        <code>MYSQL_USER</code>, <code>MYSQL_PASSWORD</code>,{" "}
        <code>MYSQL_DATABASE</code> in <code>.env</code> or Vercel Environment
        Variables.
      </div>
    </div>
  );
}

export function AuthRequiredBanner({ screen }: { screen: string }) {
  const { openAuthModal } = useBearBull();
  return (
    <div
      className="db-empty-banner"
      style={{
        borderColor: "rgba(0,229,255,0.45)",
        background: "rgba(0,229,255,0.06)",
      }}
    >
      <h3 style={{ color: "var(--acid-cyan)" }}>Sign In Required</h3>
      <p>
        Sign in or register a BearBull trader account to access <b>{screen}</b>.
      </p>
      <button
        type="button"
        className="btn-obys btn-obys-acid"
        onClick={() => openAuthModal("login")}
      >
        Sign In / Register →
      </button>
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return <div className="db-msg-box err">{message}</div>;
}

export function LoadingState({
  label = "Loading terminal data...",
}: {
  label?: string;
}) {
  return (
    <div
      className="db-panel text-center font-mono-num text-xs animate-pulse"
      style={{ color: "var(--text-muted)", padding: 40 }}
    >
      {label}
    </div>
  );
}
