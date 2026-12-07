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
import { PageHead, Result } from "@/components/ui";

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
      <main className="wrap page">
        <PageHead eyebrow="Portfolio" title="Your positions" lead="Sign in to see your positions." />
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
    <main className="wrap page">
      <PageHead eyebrow="Portfolio" title="Your positions" lead="Every open line, valued at the market's current price. Settled lines redeem for $1 a winning share.">
        {redeemable.length > 0 && (
          <button disabled={busy} onClick={redeemAll} className="btn primary">
            {busy ? "Redeeming…" : `Redeem ${redeemable.length} settled`}
          </button>
        )}
      </PageHead>
      {msg && <p className="num mb-4 break-all text-xs text-ink-2">{msg}</p>}
      <div className="card rowlist overflow-hidden">
        {rows.length === 0 && (
          <p className="px-5 py-5 text-ink-2">
            No positions yet.{" "}
            <Link href="/markets" className="link text-ink">
              Find a market
            </Link>
            .
          </p>
        )}
        {rows.map(({ p, m, e }) => {
          const yes = BigInt(p.yes);
          const no = BigInt(p.no);
          const value = (Number(yes) * prob(m!.price) + Number(no) * (1 - prob(m!.price))) / 1e6;
          return (
            <Link key={p.marketId} href={`/e/${m!.eventId}`} className="hoverrow grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-3 text-[15px]">
                  {e?.ticker && <span className="chip" style={{ height: 22, fontSize: 14 }}>{e.ticker}</span>}
                  <span className="truncate">{strikeLabel(m!.metric, m!.threshold)}</span>
                  <Result r={m!.resolution} />
                </div>
                <div className="num mt-1.5 text-xs text-ink-2">
                  {yes > 0n && `${(Number(yes) / 1e6).toFixed(2)} YES `}
                  {no > 0n && `${(Number(no) / 1e6).toFixed(2)} NO `}· YES {cents(m!.price)} · {m!.resolution === "UNRESOLVED" ? "open" : m!.resolution}
                </div>
              </div>
              <div className="num text-right text-[15px]">${value.toFixed(2)}</div>
            </Link>
          );
        })}
      </div>
      {data?.account && (
        <p className="num mt-6 text-xs text-ink-2">
          {data.account.trades} trades · {usd(data.account.volume)} traded · {usd(data.account.redeemed)} redeemed
        </p>
      )}
    </main>
  );
}
