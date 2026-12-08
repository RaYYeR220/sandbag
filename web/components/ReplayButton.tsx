"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DEMO_URL, GAS_SPONSORED } from "@/lib/config";
import { friendlyError } from "@/lib/errors";
import { IconExternal, Note, Spinner } from "./ui";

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
      setMsg(friendlyError(e));
      setBusy(false);
    }
  }
  return (
    <div className="card flex flex-wrap items-center justify-between gap-6 p-6">
      <div className="max-w-[640px]">
        <p className="label" style={{ color: "var(--sb-blue)" }}>
          Testnet replay
        </p>
        <h2 className="mt-2 font-display text-xl font-medium tracking-[-0.02em]">Watch a market settle in about seven minutes</h2>
        <p className="mt-2 text-[15px] leading-6 text-ink-2">
          Opens a short market on a release that has already been filed, priced from the company&apos;s guidance before it.
          Trading closes after three minutes; the resolver then reads the real 8-K and settles it onchain. Test dollars
          {GAS_SPONSORED ? ", no gas" : ""}.
        </p>
        {msg && (
          <Note tone="err" className="mt-3">
            Could not open a replay: {msg}
          </Note>
        )}
      </div>
      <button disabled={busy} onClick={go} className={`btn primary max-sm:w-full${busy ? " is-busy" : ""}`}>
        {busy && <Spinner />}
        {busy ? "Opening a market…" : "Replay a print"}
      </button>
    </div>
  );
}

/** Mainnet: replays only run on the testnet demo, so point there instead of offering the button. */
export function TestnetDemoCard() {
  return (
    <div className="card flex flex-wrap items-center justify-between gap-6 p-6">
      <div className="max-w-[640px]">
        <p className="label" style={{ color: "var(--sb-blue)" }}>
          Testnet replay
        </p>
        <h2 className="mt-2 font-display text-xl font-medium tracking-[-0.02em]">Try it free on testnet</h2>
        <p className="mt-2 text-[15px] leading-6 text-ink-2">
          Replay a real print and watch it settle in about seven minutes. The testnet demo opens a short market on a release
          that has already been filed; trading closes after three minutes, then the resolver reads the real 8-K and settles it
          onchain. Test dollars on Base Sepolia, nothing real at stake.
        </p>
      </div>
      <a className="btn primary max-sm:w-full" href={`${DEMO_URL}/markets`} target="_blank" rel="noreferrer">
        Replay a print on testnet
        <IconExternal />
      </a>
    </div>
  );
}
