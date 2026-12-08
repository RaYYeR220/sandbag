"use client";

import { useEffect, useState } from "react";
import { countdown } from "@/lib/format";
import { IconCheck, IconCopy } from "./ui";

/** Copy a value; the icon turns into a check for a moment. */
export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className={`icon-btn${done ? " done" : ""}`}
      aria-label={done ? "Copied" : label}
      title={done ? "Copied" : label}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(
          () => setDone(true),
          () => undefined,
        );
      }}
    >
      {done ? <IconCheck /> : <IconCopy />}
    </button>
  );
}

/**
 * A ticking "time left" label. The first render uses the server's clock (`serverNow`), so the server HTML and the
 * hydrating client agree; it switches to the browser clock right after mount.
 */
export function TimeLeft({ to, serverNow, ended = "now" }: { to: number; serverNow: number; ended?: string }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="tnum">{to > now ? countdown(to, now) : ended}</span>;
}
