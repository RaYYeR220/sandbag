"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWalletAddress } from "@/lib/hydrated";
import type { AccountDetail, EventRow, MarketRow, PositionRow } from "@/lib/api";
import { INDEXER_URL } from "@/lib/config";
import { cents, prob, strikeLabel, usd } from "@/lib/format";
import { execute } from "@/lib/tx";
import { redeemCalls } from "@/lib/trade";
import { friendlyError } from "@/lib/errors";
import { ConnectButton } from "@/components/ConnectButton";
import { EmptyState, Note, PageHead, Result, Spinner, TxReceipt } from "@/components/ui";

const LEAD = "Every open line, valued at the market's current price. Settled lines redeem for $1 a winning share.";

type Row = { p: PositionRow; m: MarketRow; e: EventRow | undefined };

/** What a position is worth now: the market price while open, the payout once resolved. */
function worth({ p, m }: Row) {
  const yes = Number(p.yes) / 1e6;
  const no = Number(p.no) / 1e6;
  switch (m.resolution) {
    case "YES_WINS":
      return yes;
    case "NO_WINS":
      return no;
    case "INVALID":
      return (yes + no) / 2;
    default:
      return yes * prob(m.price) + no * (1 - prob(m.price));
  }
}
const dollars = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PortfolioPage() {
  const address = useWalletAddress();
  const { data, refetch, isPending, isError } = useQuery({
    queryKey: ["account", address],
    enabled: !!address,
    queryFn: async () => {
      const res = await fetch(`${INDEXER_URL}/accounts/${address}`);
      if (!res.ok) throw new Error(`indexer ${res.status}`);
      return (await res.json()) as AccountDetail;
    },
    refetchInterval: 8_000,
  });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ hashes: string[]; sponsored: boolean; total: string; n: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!address) {
    return (
      <main className="wrap page">
        <PageHead eyebrow="Portfolio" title="Your positions" lead={LEAD} />
        <div className="card">
          <EmptyState title="Sign in to see your positions" action={<ConnectButton />}>
            Use a passkey (Base Account) or any browser wallet. Your positions are read from the chain, nothing is stored here.
          </EmptyState>
        </div>
      </main>
    );
  }

  const rows: Row[] = (data?.positions ?? [])
    .map((p) => {
      const m = data!.markets.find((x) => x.id === p.marketId);
      const e = m ? data!.events.find((x) => x.id === m.eventId) : undefined;
      return { p, m, e };
    })
    .filter((r): r is Row => !!r.m && (BigInt(r.p.yes) > 0n || BigInt(r.p.no) > 0n));
  const redeemable = rows.filter((r) => r.m.resolution !== "UNRESOLVED" || r.e?.status !== "SCHEDULED");
  const payout = redeemable.reduce((s, r) => s + worth(r), 0);
  const total = rows.reduce((s, r) => s + worth(r), 0);

  async function redeemAll() {
    setBusy(true);
    setError(null);
    setDone(null);
    const n = redeemable.length;
    const sum = dollars(payout);
    try {
      const res = await execute(
        address!,
        redeemCalls(
          address!,
          redeemable.map((r) => BigInt(r.m.id)),
        ),
      );
      setDone({ hashes: res.hashes, sponsored: res.sponsored, total: sum, n });
      refetch();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  const loading = isPending && !data;

  return (
    <main className="wrap page">
      <PageHead eyebrow="Portfolio" title="Your positions" lead={LEAD}>
        {redeemable.length > 0 && (
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <button disabled={busy} onClick={redeemAll} className={`btn primary${busy ? " is-busy" : ""}`}>
              {busy && <Spinner />}
              {busy ? "Confirm in your wallet…" : `Redeem ${dollars(payout)}`}
            </button>
            <span className="num text-[12px] text-ink-2">
              from {redeemable.length} settled line{redeemable.length === 1 ? "" : "s"}
            </span>
          </div>
        )}
      </PageHead>

      {(done || error) && (
        <div className="mb-6 max-w-[560px]">
          {done && (
            <TxReceipt title={`Redeemed ${done.total}`} hashes={done.hashes} sponsored={done.sponsored} onClose={() => setDone(null)}>
              {done.n} settled line{done.n === 1 ? "" : "s"} paid out to your wallet.
            </TxReceipt>
          )}
          {error && <Note tone="err">{error}</Note>}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="thead hidden grid-cols-[minmax(0,1fr)_160px_120px] gap-4 border-b hair px-5 py-2.5 sm:grid">
          <span>Line</span>
          <span className="text-right">Position</span>
          <span className="text-right">Value</span>
        </div>
        {loading ? (
          <div className="rowlist" aria-busy="true" aria-label="Loading positions">
            {[0, 1, 2].map((i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_160px_120px]">
                <div>
                  <span className="skel inline-block h-[22px] w-[220px] max-w-full" />
                  <span className="skel mt-2 block h-[14px] w-[140px]" />
                </div>
                <span className="skel hidden h-[16px] w-[110px] justify-self-end sm:inline-block" />
                <span className="skel inline-block h-[18px] w-[64px] justify-self-end" />
              </div>
            ))}
          </div>
        ) : isError && !data ? (
          <EmptyState title="Positions are not reachable right now">The indexer did not answer. This page retries every few seconds.</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState
            title="No positions yet"
            action={
              <Link href="/markets" className="btn primary sm">
                Find a market
              </Link>
            }
          >
            Pick a line on any open ladder. Bets start at $0.01.
          </EmptyState>
        ) : (
          <div className="rowlist">
            {rows.map((r) => {
              const { p, m, e } = r;
              const yes = BigInt(p.yes);
              const no = BigInt(p.no);
              return (
                <Link
                  key={p.marketId}
                  href={`/e/${m.eventId}`}
                  className="hoverrow grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_160px_120px]"
                >
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-3 text-[15px]">
                      {e?.ticker && (
                        <span className="chip flex-none" style={{ height: 22, fontSize: 14 }}>
                          {e.ticker}
                        </span>
                      )}
                      <span className="truncate">{strikeLabel(m.metric, m.threshold)}</span>
                      <Result r={m.resolution} />
                    </div>
                    <div className="num mt-1.5 truncate text-xs text-ink-2">
                      {e ? `${e.fiscalPeriod} · ` : ""}
                      {m.resolution === "UNRESOLVED" ? `YES ${cents(m.price)} now` : e?.status === "INVALID" ? "voided" : "settled"}
                      <span className="sm:hidden">
                        {" · "}
                        {yes > 0n && `${(Number(yes) / 1e6).toFixed(2)} YES`}
                        {yes > 0n && no > 0n && " + "}
                        {no > 0n && `${(Number(no) / 1e6).toFixed(2)} NO`}
                      </span>
                    </div>
                  </div>
                  <div className="num hidden text-right text-[13px] leading-5 sm:block">
                    {yes > 0n && (
                      <div>
                        {(Number(yes) / 1e6).toFixed(2)} <span className="text-blue">YES</span>
                      </div>
                    )}
                    {no > 0n && (
                      <div>
                        {(Number(no) / 1e6).toFixed(2)} <span className="text-ink-2">NO</span>
                      </div>
                    )}
                  </div>
                  <div className="num text-right text-[15px]">{dollars(worth(r))}</div>
                </Link>
              );
            })}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 px-5 py-3 text-[13px] sm:grid-cols-[minmax(0,1fr)_160px_120px]">
              <span className="text-ink-2">Total</span>
              <span className="hidden sm:block" />
              <span className="num text-right font-medium">{dollars(total)}</span>
            </div>
          </div>
        )}
      </div>
      {data?.account && (
        <p className="num mt-6 text-xs text-ink-2">
          {data.account.trades} trade{data.account.trades === 1 ? "" : "s"} · {usd(data.account.volume)} traded · {usd(data.account.redeemed)} redeemed
        </p>
      )}
    </main>
  );
}
