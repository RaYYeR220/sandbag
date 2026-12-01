"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import type { AccountDetail } from "@/lib/api";
import { INDEXER_URL, txUrl } from "@/lib/config";
import { cents, prob, strikeLabel, usd } from "@/lib/format";
import { execute } from "@/lib/tx";
import { redeemCalls } from "@/lib/trade";
import { ConnectButton } from "@/components/ConnectButton";

export default function PortfolioPage() {
  const { address } = useAccount();
  const { data, refetch } = useQuery({
    queryKey: ["account", address],
    enabled: !!address,
    queryFn: async () => (await (await fetch(`${INDEXER_URL}/accounts/${address}`)).json()) as AccountDetail,
    refetchInterval: 8_000,
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (!address) {
    return (
      <main className="mx-auto max-w-[960px] px-5 py-16">
        <h1 className="font-display text-4xl font-medium tracking-[-0.03em]">Portfolio</h1>
        <p className="mt-3 mb-6 text-ink-2">Sign in to see your positions.</p>
        <ConnectButton />
      </main>
    );
  }

  const rows = (data?.positions ?? [])
    .map((p) => {
      const m = data!.markets.find((x) => x.id === p.marketId);
      const e = m ? data!.events.find((x) => x.id === m.eventId) : undefined;
      return { p, m, e };
    })
    .filter((r) => r.m && (BigInt(r.p.yes) > 0n || BigInt(r.p.no) > 0n));
  const redeemable = rows.filter((r) => r.m!.resolution !== "UNRESOLVED" || r.e?.status !== "SCHEDULED");

  async function redeemAll() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await execute(
        address!,
        redeemCalls(
          address!,
          redeemable.map((r) => BigInt(r.m!.id)),
        ),
      );
      setMsg(`Redeemed. ${res.hashes.map((h) => txUrl(h)).join(" ")}`);
      refetch();
    } catch (e) {
      setMsg((e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 160));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-[960px] px-5 py-10">
      <div className="flex items-end justify-between">
        <h1 className="font-display text-4xl font-medium tracking-[-0.03em]">Portfolio</h1>
        {redeemable.length > 0 && (
          <button disabled={busy} onClick={redeemAll} className="rounded-full bg-ink px-4 py-2 text-sm text-ground disabled:opacity-60">
            {busy ? "Redeeming…" : `Redeem ${redeemable.length} settled`}
          </button>
        )}
      </div>
      {msg && <p className="mt-3 break-all text-xs text-ink-3">{msg}</p>}
      <div className="mt-8 divide-y divide-[var(--hair)] rounded-[var(--radius)] border hair">
        {rows.length === 0 && <p className="p-5 text-ink-3">No positions yet. <Link href="/markets" className="underline">Find a market</Link>.</p>}
        {rows.map(({ p, m, e }) => {
          const yes = BigInt(p.yes);
          const no = BigInt(p.no);
          const value = (Number(yes) * prob(m!.price) + Number(no) * (1 - prob(m!.price))) / 1e6;
          return (
            <Link key={p.marketId} href={`/e/${m!.eventId}`} className="grid grid-cols-[1fr_auto] gap-4 p-4 hover:bg-black/[0.02]">
              <div>
                <div className="text-sm">
                  {e?.ticker} · {strikeLabel(m!.metric, m!.threshold)}
                </div>
                <div className="num mt-1 text-xs text-ink-3">
                  {yes > 0n && `${(Number(yes) / 1e6).toFixed(2)} YES `}
                  {no > 0n && `${(Number(no) / 1e6).toFixed(2)} NO `}· YES {cents(m!.price)} · {m!.resolution === "UNRESOLVED" ? "open" : m!.resolution}
                </div>
              </div>
              <div className="num text-right text-sm">${value.toFixed(2)}</div>
            </Link>
          );
        })}
      </div>
      {data?.account && (
        <p className="num mt-6 text-xs text-ink-3">
          {data.account.trades} trades · {usd(data.account.volume)} traded · {usd(data.account.redeemed)} redeemed
        </p>
      )}
    </main>
  );
}
