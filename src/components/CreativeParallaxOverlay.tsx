"use client";

import React, { useEffect, useRef } from "react";

export function CreativeParallaxOverlay({
  orbEnabled,
}: {
  orbEnabled: boolean;
}) {
  const ballRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let scrollY = window.scrollY || 0;
    let targetScrollY = scrollY;
    let mouseX = window.innerWidth / 2;
    let mouseY = window.innerHeight / 2;
    let ballX = mouseX;
    let ballY = mouseY;
    let ballAngle = 0;
    let ballScale = 1;
    let targetScale = 1;
    let rafId = 0;

    const onScroll = () => {
      targetScrollY = window.scrollY || window.pageYOffset;
    };
    const onMouseMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;

      const card = (e.target as HTMLElement | null)?.closest?.(
        ".obys-card, .agent-box, .shock-card, .parallax-float-card"
      ) as HTMLElement | null;

      if (card) {
        const rect = card.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        const rx = ((y - cy) / cy) * -6;
        const ry = ((x - cx) / cx) * 6;
        card.style.transform = `perspective(1000px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-3px)`;
        card.style.setProperty("--sheen-x", `${(x / rect.width) * 100}%`);
        card.style.setProperty("--sheen-y", `${(y / rect.height) * 100}%`);

        if (orbEnabled) {
          targetScale = 1.35;
          const orbText = card.getAttribute("data-orb-text") || "EXPLORE";
          if (labelRef.current) {
            labelRef.current.textContent = orbText;
            labelRef.current.classList.add("visible");
          }
          ballRef.current?.classList.add("magnet-hover");
        }
      } else {
        targetScale = 1.0;
        labelRef.current?.classList.remove("visible");
        ballRef.current?.classList.remove("magnet-hover");
      }
    };

    const onMouseOut = (e: MouseEvent) => {
      const card = (e.target as HTMLElement | null)?.closest?.(
        ".obys-card, .agent-box, .shock-card, .parallax-float-card"
      ) as HTMLElement | null;
      if (card && !card.contains(e.relatedTarget as Node | null)) {
        card.style.transform =
          "perspective(1000px) rotateX(0deg) rotateY(0deg) translateY(0)";
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    document.addEventListener("mouseout", onMouseOut, { passive: true });

    const tick = () => {
      scrollY += (targetScrollY - scrollY) * 0.12;
      const scrollDelta = targetScrollY - scrollY;

      if (orbEnabled && ballRef.current) {
        const scrollDispX = Math.sin(scrollY * 0.003) * 160;
        const scrollDispY = Math.cos(scrollY * 0.002) * 80;
        const targetBallX = mouseX + scrollDispX * 0.35;
        const targetBallY = mouseY + scrollDispY * 0.35;

        ballX += (targetBallX - ballX) * 0.12;
        ballY += (targetBallY - ballY) * 0.12;
        ballScale += (targetScale - ballScale) * 0.15;
        ballAngle += scrollDelta * 0.25 + 0.5;

        ballRef.current.style.transform = `translate3d(${ballX}px, ${ballY}px, 0) scale(${ballScale}) rotate(${ballAngle}deg)`;
      }

      const vh = window.innerHeight;
      document.querySelectorAll<HTMLElement>("[data-parallax-speed]").forEach((el) => {
        const speed = parseFloat(el.getAttribute("data-parallax-speed") || "0.2");
        const rect = el.getBoundingClientRect();
        if (rect.top < vh + 300 && rect.bottom > -300) {
          const dist = rect.top + rect.height / 2 - vh / 2;
          const ty = dist * speed * -1;
          const rot = el.hasAttribute("data-parallax-rotate")
            ? dist * 0.015 * speed
            : 0;
          el.style.transform =
            rot !== 0
              ? `translate3d(0, ${ty}px, 0) rotate(${rot}deg)`
              : `translate3d(0, ${ty}px, 0)`;
        }
      });

      const scrollOffset = scrollY * 0.4;
      document.querySelectorAll<HTMLElement>(".kinetic-slide-left").forEach((row) => {
        row.style.transform = `translateX(${-scrollOffset % 1200}px)`;
      });
      document.querySelectorAll<HTMLElement>(".kinetic-slide-right").forEach((row) => {
        row.style.transform = `translateX(${(scrollOffset % 1200) - 600}px)`;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseout", onMouseOut);
    };
  }, [orbEnabled]);

  if (!orbEnabled) return null;

  return (
    <div ref={ballRef} className="creative-floating-ball" aria-hidden="true">
      <div className="ball-inner-sphere">
        <div className="ball-specular" />
        <div className="ball-core-glow" />
        <div className="ball-ring-orbit" />
      </div>
      <div ref={labelRef} className="ball-cursor-label">
        EXPLORE
      </div>
    </div>
  );
}
