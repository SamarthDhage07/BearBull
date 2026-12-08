"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const CHART_POINTS = [
  { x: 0.0, y: 0.65, p: 100.0 },
  { x: 0.12, y: 0.58, p: 101.4 },
  { x: 0.2, y: 0.72, p: 99.2 },
  { x: 0.32, y: 0.48, p: 103.8 },
  { x: 0.44, y: 0.55, p: 102.1 },
  { x: 0.56, y: 0.35, p: 106.5 },
  { x: 0.68, y: 0.42, p: 104.9 },
  { x: 0.8, y: 0.22, p: 109.8 },
  { x: 0.92, y: 0.28, p: 108.4 },
  { x: 1.0, y: 0.15, p: 112.5 },
];

const INTRO_SEEN_KEY = "bearbull_intro_seen";

export function ParallaxIntro() {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);
  const [hudPrice, setHudPrice] = useState("₹100.00");
  const [hudGain, setHudGain] = useState("+0.00% ALPHA");
  const [hudStage, setHudStage] = useState(
    "STAGE 01 / 05 // INITIALIZING MARKET LIQUIDITY"
  );
  const [pctWidth, setPctWidth] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressRef = useRef(0);
  const targetProgressRef = useRef(0);
  const activeRef = useRef(false);

  useEffect(() => {
    if (pathname !== "/") {
      setVisible(false);
      activeRef.current = false;
      return;
    }
    try {
      if (window.sessionStorage.getItem(INTRO_SEEN_KEY) === "1") {
        return;
      }
    } catch {
      // ignore
    }
    setVisible(true);
    activeRef.current = true;
  }, [pathname]);

  const completeIntro = () => {
    if (!activeRef.current) return;
    activeRef.current = false;
    progressRef.current = 1.0;
    try {
      window.sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // ignore
    }
    setFading(true);
    setTimeout(() => {
      setVisible(false);
      setFading(false);
    }, 550);
  };

  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const onWheel = (e: WheelEvent) => {
      if (!activeRef.current) return;
      if (progressRef.current < 1.0) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? 0.1 : -0.08;
        targetProgressRef.current = Math.max(
          0,
          Math.min(1.0, targetProgressRef.current + delta)
        );
        if (targetProgressRef.current >= 0.98) {
          setTimeout(completeIntro, 180);
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeRef.current) {
        completeIntro();
      }
    };

    window.addEventListener("resize", resize);
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);

    const interp = (t: number) => {
      const n = CHART_POINTS.length - 1;
      const idxF = t * n;
      const i0 = Math.floor(idxF);
      const i1 = Math.min(n, i0 + 1);
      const f = idxF - i0;
      const p0 = CHART_POINTS[i0];
      const p1 = CHART_POINTS[i1];
      return {
        x: p0.x + (p1.x - p0.x) * f,
        y: p0.y + (p1.y - p0.y) * f,
        p: p0.p + (p1.p - p0.p) * f,
      };
    };

    let rafId = 0;
    const loop = () => {
      progressRef.current +=
        (targetProgressRef.current - progressRef.current) * 0.12;
      const prog = progressRef.current;

      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
      ctx.lineWidth = 1;
      const padX = 80;
      const padY = 120;
      const chartW = w - padX * 2;
      const chartH = h - padY * 2;

      for (let i = 0; i <= 4; i++) {
        const y = padY + (chartH / 4) * i;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(w - padX, y);
        ctx.stroke();
      }

      if (prog > 0.01) {
        const steps = Math.floor(prog * 120);
        ctx.beginPath();
        ctx.strokeStyle = "#25f284";
        ctx.lineWidth = 3;
        ctx.shadowColor = "#25f284";
        ctx.shadowBlur = 18;
        for (let s = 0; s <= steps; s++) {
          const pt = interp(s / 120);
          const cx = padX + pt.x * chartW;
          const cy = padY + pt.y * chartH;
          if (s === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;

        const currPt = interp(prog);
        const dotX = padX + currPt.x * chartW;
        const dotY = padY + currPt.y * chartH;
        const pulse = Math.sin(Date.now() * 0.008) * 4 + 10;

        ctx.fillStyle = "rgba(37, 242, 132, 0.25)";
        ctx.beginPath();
        ctx.arc(dotX, dotY, pulse + 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#25f284";
        ctx.shadowColor = "#25f284";
        ctx.shadowBlur = 20;
        ctx.beginPath();
        ctx.arc(dotX, dotY, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;

        setHudPrice(`₹${currPt.p.toFixed(2)}`);
        const gainPct = ((currPt.p - 100.0) / 100.0) * 100;
        setHudGain(`${gainPct >= 0 ? "+" : ""}${gainPct.toFixed(2)}% ALPHA`);
        const stageNum = Math.min(5, Math.floor(prog * 5) + 1);
        setHudStage(
          `STAGE 0${stageNum} / 05 // TRACING LOB MATCHING TRAJECTORY`
        );
        setPctWidth(Math.round(prog * 100));
      }

      if (activeRef.current) {
        rafId = requestAnimationFrame(loop);
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      className="scroll-intro-wrapper"
      style={{
        transition:
          "opacity 0.55s cubic-bezier(0.16, 1, 0.3, 1), transform 0.55s cubic-bezier(0.16, 1, 0.3, 1)",
        opacity: fading ? 0 : 1,
        transform: fading ? "translateY(-40px)" : "translateY(0)",
        pointerEvents: fading ? "none" : "auto",
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      />

      <div className="intro-hud-top">
        <div className="intro-brand-title">
          BEAR<span>BULL</span>
        </div>
        <button
          type="button"
          className="btn-obys"
          onClick={completeIntro}
          style={{ fontSize: 11, padding: "8px 18px" }}
        >
          SKIP INTRO [ESC] ↵
        </button>
      </div>

      <div className="intro-hud-center">
        <div
          className="font-mono-num"
          style={{
            fontSize: 12,
            color: "var(--text-muted)",
            letterSpacing: "0.2em",
            textTransform: "uppercase",
            marginBottom: 8,
          }}
        >
          {hudStage}
        </div>
        <div className="intro-price-huge">{hudPrice}</div>
        <div className="intro-gain-badge">{hudGain}</div>
      </div>

      <div className="intro-hud-bottom">
        <div className="intro-scroll-cue">
          <span>↓ SCROLL TO ADVANCE MARKET TRAJECTORY</span>
        </div>
        <div
          className="font-mono-num"
          style={{ fontSize: 11, color: "var(--text-muted)" }}
        >
          PRD V1.0 // DISCRETE-EVENT DES
        </div>
      </div>

      <div className="intro-progress-bar-wrap">
        <div
          className="intro-progress-bar-fill"
          style={{ width: `${pctWidth}%` }}
        />
      </div>
    </div>
  );
}
