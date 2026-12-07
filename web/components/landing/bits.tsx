"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SETTLE_EVENT } from "./Hero";
import type { HeroScenario } from "./scenario";
import { BAYER, hash, makePile } from "./pile";

/** "See a market settle": scrolls to the hero and jumps its replay to the close. */
export function SettleLink({ className, href, children }: { className: string; href: string; children: ReactNode }) {
  return (
    <a
      className={className}
      href={href}
      onClick={(e) => {
        e.preventDefault();
        window.dispatchEvent(new Event(SETTLE_EVENT));
      }}
    >
      {children}
    </a>
  );
}

/** Closing band: the same pile again, in white, static. */
export function Dune({ sc }: { sc: HeroScenario }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const dune = ref.current;
    if (!dune) return;
    const guide = sc.guide ? (sc.guide.lo + sc.guide.hi) / 2 : null;
    const pile = makePile(sc.strikes, guide === null ? [sc.print] : [sc.print, guide]);
    const D = pile.density(sc.pClose);
    const REF = Math.max(...D) || 1;
    function draw() {
      const w = dune!.clientWidth,
        h = dune!.clientHeight;
      if (!w) return;
      const r = Math.min(2, window.devicePixelRatio || 1);
      dune!.width = Math.round(w * r);
      dune!.height = Math.round(h * r);
      const g = dune!.getContext("2d")!;
      g.setTransform(r, 0, 0, r, 0, 0);
      g.clearRect(0, 0, w, h);
      const cell = w < 640 ? 3 : 4,
        gr = cell - 1,
        pw = Math.min(1280, w - 32),
        p0 = (w - pw) / 2,
        hm = h - 12;
      g.fillStyle = "#fff";
      for (let c = 0; c * cell < w; c++) {
        const x = c * cell,
          v = pile.LO + ((x - p0) / pw) * (pile.HI - pile.LO);
        const base = pile.densAt(D, v) / REF;
        const hh = base > 0 ? hm * base + (hash(c, 9) - 0.5) * 4 : 0;
        if (hh <= 0) {
          if (hash(c, 3) < 0.18) g.fillRect(x, h - cell, gr, gr);
          continue;
        }
        const rows = Math.ceil(hh / cell);
        for (let rr = 0; rr < rows; rr++) {
          const depth = hh / cell - rr - 1;
          const t = Math.max(0, Math.min(1, depth / 14));
          const dv = depth < 1 ? 1 : 0.14 + 0.5 * t * t * (3 - 2 * t);
          if (dv <= BAYER[(rr & 3) * 4 + (c & 3)]!) continue;
          g.globalAlpha = depth < 1 ? 0.9 : 0.55;
          g.fillRect(x, h - (rr + 1) * cell, gr, gr);
        }
      }
      g.globalAlpha = 1;
    }
    draw();
    let rz: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(rz);
      rz = setTimeout(draw, 80);
    };
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(rz);
      window.removeEventListener("resize", onResize);
    };
  }, [sc]);
  return <canvas ref={ref} aria-hidden="true" />;
}

/** How-it-works card 2: an illustrative close countdown (HH:MM:SS) with a 24-cell rail. */
export function Countdown() {
  const [sec, setSec] = useState(42 * 60 + 17);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setSec((s) => (s > 0 ? s - 1 : 59 * 60 + 59)), 1000);
    return () => clearInterval(t);
  }, []);
  const h = Math.floor(sec / 3600),
    m = Math.floor((sec % 3600) / 60),
    s = sec % 60;
  const left = Math.ceil((sec / 3600) * 24);
  return (
    <div className="cd" aria-hidden="true">
      <p className="label">Trading closes in</p>
      <p className="big">{[h, m, s].map((v) => String(v).padStart(2, "0")).join(":")}</p>
      <div className="rail">
        {Array.from({ length: 24 }, (_, i) => (
          <s key={i} className={i >= left ? "x" : undefined} />
        ))}
      </div>
      <p className="note">Locks before the company reports</p>
    </div>
  );
}

/**
 * Reveal-on-view for the data blocks. Default = final state (server HTML, no JS); with JS and motion allowed the
 * block starts in its "pre" state and animates when a quarter of it is visible. Failsafe after 6s.
 */
export function Reveal({ as = "div", className, children, label, id }: { as?: "div" | "article"; className: string; children: ReactNode; label?: string; id?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [pre, setPre] = useState(false);
  useEffect(() => {
    const n = ref.current;
    if (!n || matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const r = n.getBoundingClientRect();
    if (r.top < window.innerHeight * 0.9) return; // already on screen: no hide-then-show flash
    setPre(true);
    const io = new IntersectionObserver(
      (es) => {
        if (!es[0]!.isIntersecting) return;
        io.disconnect();
        requestAnimationFrame(() => setPre(false));
      },
      { threshold: 0.25 },
    );
    io.observe(n);
    const fs = setTimeout(() => setPre(false), 6000);
    return () => {
      io.disconnect();
      clearTimeout(fs);
    };
  }, []);
  const Tag = as;
  return (
    <Tag ref={ref as never} id={id} className={`${className}${pre ? " pre" : ""}`} aria-label={label}>
      {children}
    </Tag>
  );
}
