"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Testnet: open (or join) a three-minute replay of a real, already-filed release and watch it settle. */
export function ReplayButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/demo/replay", { method: "POST" });
      const j = (await res.json()) as { eventId?: string; error?: string };
      if (!res.ok || !j.eventId) throw new Error(j.error ?? "could not open a replay");
      router.push(`/e/${j.eventId}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }
  return (
    <div className="rounded-[var(--radius)] border hair p-5">
      <div className="text-sm font-medium">Watch a market settle in five minutes</div>
      <p className="mt-1 max-w-[620px] text-sm text-ink-2">
        Opens a short market on a release that has already been filed, priced from the company&apos;s guidance before it.
        Trading closes after three minutes; the resolver then reads the real 8-K and settles it onchain. Test dollars, no gas.
      </p>
      <button
        disabled={busy}
        onClick={go}
        className="mt-4 rounded-full bg-ink px-4 py-2 text-sm font-medium text-ground disabled:opacity-60"
      >
        {busy ? "Opening…" : "Replay a print"}
      </button>
      {msg && <p className="mt-2 text-xs text-ink-3">{msg}</p>}
    </div>
  );
}
