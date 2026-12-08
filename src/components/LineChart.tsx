"use client";

import React, { useEffect, useRef } from "react";

export function LineChart({
  values,
  color = "#25f284",
  height = 220,
  emptyText = "No data points yet.",
}: {
  values: number[];
  color?: string;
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
    const w = canvas.clientWidth || 500;
    const h = height;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!values || values.length === 0) {
      ctx.fillStyle = "#9ca3af";
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText(emptyText, 16, 40);
      return;
    }

    let minV = Math.min(...values);
    let maxV = Math.max(...values);
    const pad = (maxV - minV) * 0.15 || 1;
    minV -= pad;
    maxV += pad;

    // Grid
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    values.forEach((v, idx) => {
      const x =
        values.length === 1 ? w / 2 : (idx / (values.length - 1)) * (w - 20) + 10;
      const y = h - ((v - minV) / (maxV - minV)) * (h - 28) - 14;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }, [values, color, height, emptyText]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className="w-full block"
    />
  );
}
