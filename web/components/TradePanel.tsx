"use client";

import { useEffect, useMemo, useState } from "react";
import { parseUnits, erc20Abi } from "viem";
import { useAccount, useReadContract } from "wagmi";
import { sandbagHubAbi } from "@sandbag/sdk";
import { addresses, COLLATERAL_SYMBOL, IS_TESTNET, txUrl } from "@/lib/config";
import { cents, strikeLabel, usd } from "@/lib/format";
import { execute } from "@/lib/tx";
import { buyCalls, faucetCalls } from "@/lib/trade";
import type { MarketRow } from "@/lib/api";
import { ConnectButton } from "./ConnectButton";

const PRESETS = ["1", "5", "20"];

export function TradePanel({
  markets,
  tradingOpen,
  ticker,
  initialMarketId,
}: {
  markets: MarketRow[];
  tradingOpen: boolean;
  ticker: string;
  initialMarketId?: string;
}) {
  const { address } = useAccount();
  const [marketId, setMarketId] = useState(initialMarketId ?? markets[0]?.id ?? "1");
  const [outcome, setOutcome] = useState<0 | 1>(1);
  const [amount, setAmount] = useState("1");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ hashes: string[]; sponsored: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialMarketId) setMarketId(initialMarketId);
  }, [initialMarketId]);

  const market = markets.find((m) => m.id === marketId) ?? markets[0];
  const amountUnits = useMemo(() => {
    try {
      return parseUnits(amount || "0", 6);
    } catch {
      return 0n;
    }
  }, [amount]);

  const quote = useReadContract({
    address: addresses.hub,
    abi: sandbagHubAbi,
    functionName: "quoteBuy",
    args: [BigInt(market?.id ?? 0), BigInt(outcome), amountUnits],
    query: { enabled: !!market && amountUnits >= 10_000n && tradingOpen, refetchInterval: 6_000 },
  });
  const balance = useReadContract({
    address: addresses.collateral,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address, refetchInterval: 10_000 },
  });

  if (!market) return null;
  const [tokensOut, priceAfter] = (quote.data ?? [0n, 0n]) as readonly [bigint, bigint];
  const label = strikeLabel(market.metric, market.threshold);
  const short = (balance.data ?? 0n) < amountUnits;

  async function run(kind: "buy" | "faucet") {
    if (!address) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const calls =
        kind === "faucet"
          ? faucetCalls(address)
          : await buyCalls(address, BigInt(market!.id), outcome, amountUnits, (tokensOut * 98n) / 100n);
      const res = await execute(address, calls);
      setDone({ hashes: res.hashes, sponsored: res.sponsored });
      balance.refetch();
      quote.refetch();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg.split("\n")[0]!.slice(0, 180));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-[var(--radius)] border hair bg-white/40 p-5">
      <div className="mb-3 text-xs uppercase tracking-[0.08em] text-ink-3">Place a bet</div>
      <label className="mb-1 block text-sm text-ink-2">Line</label>
      <select
        value={market.id}
        onChange={(e) => setMarketId(e.target.value)}
        className="mb-4 w-full rounded-md border hair bg-transparent px-3 py-2 text-sm"
      >
        {markets.map((m) => (
          <option key={m.id} value={m.id}>
            {strikeLabel(m.metric, m.threshold)} · YES {cents(m.price)}
          </option>
        ))}
      </select>

      <div className="mb-4 grid grid-cols-2 gap-2">
        {([1, 0] as const).map((o) => (
          <button
            key={o}
            onClick={() => setOutcome(o)}
            className={`rounded-md border px-3 py-2 text-sm ${
              outcome === o ? (o === 1 ? "border-accent bg-accent text-white" : "border-ink bg-ink text-ground") : "hair"
            }`}
          >
            {o === 1 ? "Yes" : "No"}{" "}
            <span className="num opacity-80">{cents(o === 1 ? market.price : (10n ** 18n - BigInt(market.price)).toString())}</span>
          </button>
        ))}
      </div>

      <label className="mb-1 block text-sm text-ink-2">Amount ({COLLATERAL_SYMBOL})</label>
      <div className="mb-4 flex gap-2">
        {PRESETS.map((p) => (
          <button
            key={p}
            onClick={() => setAmount(p)}
            className={`num rounded-md border px-3 py-2 text-sm ${amount === p ? "border-ink" : "hair"}`}
          >
            ${p}
          </button>
        ))}
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          className="num w-full rounded-md border hair bg-transparent px-3 py-2 text-sm"
          inputMode="decimal"
        />
      </div>

      {tradingOpen && amountUnits >= 10_000n && (
        <p className="mb-4 text-sm leading-relaxed text-ink-2">
          You get <span className="num text-ink">{(Number(tokensOut) / 1e6).toFixed(2)}</span> {outcome === 1 ? "YES" : "NO"}. Each pays{" "}
          <span className="num">$1</span> if {ticker} {outcome === 1 ? "reports" : "does not report"} {label.toLowerCase()}.
          Max loss <span className="num">{usd(amountUnits)}</span>. Price after{" "}
          <span className="num">{cents(outcome === 1 ? priceAfter : 10n ** 18n - priceAfter)}</span>.
        </p>
      )}

      {!tradingOpen ? (
        <p className="text-sm text-ink-3">Trading is closed for this event. It settles from the filing.</p>
      ) : !address ? (
        <ConnectButton />
      ) : IS_TESTNET && short ? (
        <button
          disabled={busy}
          onClick={() => run("faucet")}
          className="w-full rounded-full border border-ink px-4 py-2.5 text-sm font-medium disabled:opacity-60"
        >
          {busy ? "Sending…" : "Get 100 test dollars"}
        </button>
      ) : (
        <button
          disabled={busy || amountUnits < 10_000n || short}
          onClick={() => run("buy")}
          className="w-full rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-ground disabled:opacity-50"
        >
          {busy ? "Confirm in your wallet…" : short ? `Not enough ${COLLATERAL_SYMBOL}` : `Bet ${usd(amountUnits, 0)} on ${outcome === 1 ? "Yes" : "No"}`}
        </button>
      )}

      {done && (
        <p className="mt-3 text-xs text-ink-3">
          Done{done.sponsored ? ", gas covered" : ""}.{" "}
          {done.hashes.map((h) => (
            <a key={h} href={txUrl(h)} target="_blank" rel="noreferrer" className="num underline">
              {h.slice(0, 10)}…
            </a>
          ))}
        </p>
      )}
      {error && <p className="mt-3 text-xs text-red-700">{error}</p>}
    </div>
  );
}
