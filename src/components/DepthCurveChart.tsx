"use client";

import React, { useEffect, useRef } from "react";
import type { DepthLevel } from "@/lib/engine/matching-engine";

export function DepthCurveChart({
  bids,
  asks,
  height = 220,
}: {
  bids: DepthLevel[];
  asks: DepthLevel[];
  height?: number;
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

    if (bids.length === 0 || asks.length === 0) {
      ctx.fillStyle = "#9ca3af";
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText("Insufficient book depth for curve.", 16, 40);
      return;
    }

    let cumBid = 0;
    const bidPts = bids
      .map((b) => {
        cumBid += b.quantity;
        return { price: b.price, cum: cumBid };
      })
      .reverse();

    let cumAsk = 0;
    const askPts = asks.map((a) => {
      cumAsk += a.quantity;
      return { price: a.price, cum: cumAsk };
    });

    const maxCum = Math.max(cumBid, cumAsk, 10);
    const minP = bidPts[0].price;
    const maxP = askPts[askPts.length - 1].price;
    const span = Math.max(0.01, maxP - minP);

    // Bids (Green)
    ctx.fillStyle = "rgba(37, 242, 132, 0.18)";
    ctx.strokeStyle = "#25f284";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, h);
    bidPts.forEach((pt) => {
      const x = ((pt.price - minP) / span) * w;
      const y = h - (pt.cum / maxCum) * (h * 0.85);
      ctx.lineTo(x, y);
    });
    const lastBidX = ((bidPts[bidPts.length - 1].price - minP) / span) * w;
    ctx.lineTo(lastBidX, h);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Asks (Red)
    ctx.fillStyle = "rgba(255, 56, 92, 0.18)";
    ctx.strokeStyle = "#ff385c";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const firstAskX = ((askPts[0].price - minP) / span) * w;
    ctx.moveTo(firstAskX, h);
    askPts.forEach((pt) => {
      const x = ((pt.price - minP) / span) * w;
      const y = h - (pt.cum / maxCum) * (h * 0.85);
      ctx.lineTo(x, y);
    });
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }, [bids, asks, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className="w-full block"
    />
  );
}
