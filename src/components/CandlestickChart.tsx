"use client";

import React, { useEffect, useRef } from "react";

export interface CandleBar {
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  label?: string;
}

export function CandlestickChart({
  candles,
  height = 360,
  emptyText = "Waiting for price ticks...",
}: {
  candles: CandleBar[];
  height?: number;
  emptyText?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 640;
    const h = height;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!candles || candles.length < 2) {
      ctx.fillStyle = "#9ca3af";
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText(emptyText, 16, 40);
      return;
    }

    let minP = Math.min(...candles.map((c) => Number(c.low)));
    let maxP = Math.max(...candles.map((c) => Number(c.high)));
    const pad = (maxP - minP) * 0.12 || 0.5;
    minP -= pad;
    maxP += pad;

    const chartH = h - 38;
    const padLeft = 10;
    const padRight = 68;
    const usableW = Math.max(100, w - padLeft - padRight);
    const gap = usableW / candles.length;
    const candleW = Math.max(3, gap * 0.68);
    const maxVol = Math.max(...candles.map((c) => Number(c.volume ?? 1)), 1);

    // Grid lines & right price axis
    ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const y = (chartH / 5) * i;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(w - padRight, y);
      ctx.stroke();

      const pVal = maxP - (i / 5) * (maxP - minP);
      ctx.fillStyle = "#9ca3af";
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText(`₹${pVal.toFixed(2)}`, w - padRight + 6, y + 3);
    }

    // Candles & Volume
    candles.forEach((c, idx) => {
      const o = Number(c.open);
      const cl = Number(c.close);
      const hi = Number(c.high);
      const lo = Number(c.low);
      const vol = Number(c.volume ?? 0);

      const x = padLeft + idx * gap + gap * 0.16;
      const isUp = cl >= o;
      const color = isUp ? "#25f284" : "#ff385c";

      const yOpen = chartH - ((o - minP) / (maxP - minP)) * (chartH - 12) - 6;
      const yClose = chartH - ((cl - minP) / (maxP - minP)) * (chartH - 12) - 6;
      const yHigh = chartH - ((hi - minP) / (maxP - minP)) * (chartH - 12) - 6;
      const yLow = chartH - ((lo - minP) / (maxP - minP)) * (chartH - 12) - 6;

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x + candleW / 2, yHigh);
      ctx.lineTo(x + candleW / 2, yLow);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.fillRect(
        x,
        Math.min(yOpen, yClose),
        candleW,
        Math.max(2, Math.abs(yClose - yOpen))
      );

      const volH = Math.max(2, (vol / maxVol) * 26);
      ctx.fillStyle = isUp
        ? "rgba(37, 242, 132, 0.25)"
        : "rgba(255, 56, 92, 0.25)";
      ctx.fillRect(x, h - volH, candleW, volH);
    });

    // MA(9) Overlay
    if (candles.length > 9) {
      ctx.strokeStyle = "#00e5ff";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 8; i < candles.length; i++) {
        const ma =
          candles
            .slice(i - 8, i + 1)
            .reduce((sum, d) => sum + Number(d.close), 0) / 9;
        const x = padLeft + i * gap + gap * 0.16 + candleW / 2;
        const y = chartH - ((ma - minP) / (maxP - minP)) * (chartH - 12) - 6;
        if (i === 8) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }, [candles, height, emptyText]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className="w-full block"
    />
  );
}
