"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { impliedDistribution, fromScaled, type EventSpec } from "@sandbag/sdk";
import type { EventDetail } from "@/lib/api";
import { INDEXER_URL, addressUrl, addresses, txUrl } from "@/lib/config";
import { cents, countdown, figure, metricInfo, prob, shortAddr, strikeLabel, usd, utc } from "@/lib/format";
import { execute } from "@/lib/tx";
import { disputeCalls, finalizeCalls } from "@/lib/trade";
import { TradePanel } from "./TradePanel";

export function EventView({
  initial,
  spec,
  specOk,
  challengeWindow,
}: {
  initial: EventDetail;
  spec: EventSpec | null;
  specOk: boolean;
  challengeWindow: number;
}) {
  const id = initial.event.id;
  const { data } = useQuery({
    queryKey: ["event", id],
    queryFn: async () => (await (await fetch(`${INDEXER_URL}/events/${id}`)).json()) as EventDetail,
    initialData: initial,
    refetchInterval: 8_000,
  });
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const [selected, setSelected] = useState<string | undefined>(undefined);

  const { event, markets, values, assertions, trades } = data;
  const tradingOpen = event.status === "SCHEDULED" && now < event.closeTime;
  const revenue = markets.filter((m) => metricInfo(m.metric).name === "REVENUE");
  const dist = useMemo(
    () =>
      impliedDistribution(
        revenue.map((m) => ({ strike: Number(fromScaled(BigInt(m.threshold))), pAbove: prob(m.price) })),
      ),
    [revenue],
  );
  const volume = markets.reduce((s, m) => s + BigInt(m.volume), 0n);

  return (
    <div className="mx-auto max-w-[1280px] px-5 py-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-6">
        <div>
          <div className="num mb-2 text-xs text-ink-3">
            {event.ticker} · {event.fiscalPeriod} ·{" "}
            <a href={addressUrl(event.stock)} target="_blank" rel="noreferrer" className="underline">
              {spec?.event.stock.symbol ?? "stock"}
            </a>
          </div>
          <h1 className="font-display text-4xl font-medium tracking-[-0.03em] sm:text-5xl">
            {spec?.event.company ?? event.ticker} · {event.fiscalPeriod.replace("FY", "FY ").replace("Q", " Q")}
          </h1>
        </div>
        <div className="grid grid-cols-3 gap-6 text-sm">
          <Stat label={tradingOpen ? "Trading closes in" : "Trading closed"} value={tradingOpen ? countdown(event.closeTime, now) : utc(event.closeTime)} />
          <Stat label="Report expected" value={utc(event.expectedReportTime)} />
          <Stat label="Volume" value={usd(volume)} />
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
        <div className="space-y-8">
          <section>
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="text-sm uppercase tracking-[0.08em] text-ink-3">The ladder</h2>
              {dist.median !== null && (
                <span className="text-sm text-ink-2">
                  Crowd's implied revenue <span className="num text-ink">{figure(revenue[0]!.metric, BigInt(Math.round(dist.median * 1e6)))}</span>
                </span>
              )}
            </div>
            <div className="divide-y divide-[var(--hair)] rounded-[var(--radius)] border hair">
              {markets.map((m) => {
                const p = prob(m.price);
                const value = values.find((v) => v.metric === m.metric);
                return (
                  <button
                    key={m.id}
                    onClick={() => setSelected(m.id)}
                    className={`grid w-full grid-cols-[1fr_120px_64px] items-center gap-4 px-4 py-3 text-left hover:bg-black/[0.03] ${
                      selected === m.id ? "bg-black/[0.04]" : ""
                    }`}
                  >
                    <span className="text-sm">{strikeLabel(m.metric, m.threshold)}</span>
                    <span className="relative h-1.5 rounded-full bg-black/[0.07]">
                      <span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${p * 100}%` }} />
                    </span>
                    <span className="num text-right text-sm">
                      {m.resolution === "UNRESOLVED"
                        ? cents(m.price)
                        : m.resolution === "YES_WINS"
                          ? "YES"
                          : m.resolution === "NO_WINS"
                            ? "NO"
                            : "void"}
                    </span>
                    {value && <span className="col-span-3 -mt-1 text-xs text-ink-3">Reported: {figure(m.metric, value.value)}</span>}
                  </button>
                );
              })}
            </div>
          </section>

          <Resolution data={data} now={now} challengeWindow={challengeWindow} />

          {spec && <SpecPanel spec={spec} ok={specOk} hash={event.specHash} />}

          <section>
            <h2 className="mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">Recent trades</h2>
            <div className="divide-y divide-[var(--hair)] text-sm">
              {trades.length === 0 && <p className="py-3 text-ink-3">No trades yet.</p>}
              {[...trades]
                .reverse()
                .slice(0, 30)
                .map((t) => {
                  const m = markets.find((x) => x.id === t.marketId);
                  return (
                    <div key={t.id} className="grid grid-cols-[1fr_auto_auto] gap-4 py-2">
                      <span className="text-ink-2">
                        <a href={addressUrl(t.trader)} className="num" target="_blank" rel="noreferrer">
                          {shortAddr(t.trader)}
                        </a>{" "}
                        {t.isBuy ? "bought" : "sold"} {t.outcome === 1 ? "YES" : "NO"} · {m ? strikeLabel(m.metric, m.threshold) : ""}
                      </span>
                      <span className="num">{usd(t.collateral)}</span>
                      <a href={txUrl(t.txHash)} target="_blank" rel="noreferrer" className="num text-ink-3 underline">
                        tx
                      </a>
                    </div>
                  );
                })}
            </div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <TradePanel markets={markets} tradingOpen={tradingOpen} ticker={event.ticker} initialMarketId={selected} />
          <p className="mt-3 text-xs leading-relaxed text-ink-3">
            Positions are fully collateralised and redeemable for $1 each if they win. Terms below were stored onchain before
            trading opened and cannot change.
          </p>
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-ink-3">{label}</div>
      <div className="num mt-1">{value}</div>
    </div>
  );
}

function Resolution({ data, now, challengeWindow }: { data: EventDetail; now: number; challengeWindow: number }) {
  const { address } = useAccount();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { event, assertions, values, markets } = data;
  const last = assertions[assertions.length - 1];

  async function act(kind: "dispute" | "finalize", assertionId: string) {
    if (!address) return setMsg("Sign in first.");
    setBusy(true);
    setMsg(null);
    try {
      const calls = kind === "dispute" ? await disputeCalls(address, BigInt(assertionId)) : finalizeCalls(BigInt(assertionId));
      await execute(address, calls);
      setMsg(kind === "dispute" ? "Disputed. The asserter's figure is on hold." : "Settled.");
    } catch (e) {
      setMsg((e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 160));
    } finally {
      setBusy(false);
    }
  }

  const steps: { title: string; detail?: React.ReactNode; state: "done" | "live" | "todo" }[] = [
    {
      title: "Terms frozen onchain",
      detail: (
        <a href={txUrl(event.createdTx)} target="_blank" rel="noreferrer" className="underline">
          {utc(event.createdAt)}
        </a>
      ),
      state: "done",
    },
    {
      title: event.closedEarlyAt ? `Trading closed early: ${event.closedEarlyReason}` : "Trading closes before the report",
      detail: utc(event.closeTime),
      state: now >= event.closeTime || event.status !== "SCHEDULED" ? "done" : "live",
    },
    {
      title: "Figures asserted from the SEC filing",
      detail: last ? (
        <span>
          {last.metrics.map((m, i) => `${metricInfo(m).label} ${figure(m, last.values[i]!)}`).join(" · ")} ·{" "}
          <a href={last.evidenceURI} target="_blank" rel="noreferrer" className="underline">
            evidence
          </a>{" "}
          ·{" "}
          <a href={txUrl(last.assertedTx)} target="_blank" rel="noreferrer" className="underline">
            tx
          </a>
        </span>
      ) : event.deadlineReason ? (
        `Report delayed: ${event.deadlineReason} (deadline ${utc(event.deadline)})`
      ) : (
        `Deadline ${utc(event.deadline)}`
      ),
      state: last ? "done" : now >= event.closeTime ? "live" : "todo",
    },
    {
      title:
        last?.state === "DISPUTED"
          ? "Disputed — waiting for escalation to UMA"
          : last?.state === "ESCALATED"
            ? "Escalated to UMA's Optimistic Oracle"
            : last?.state === "OVERTURNED"
              ? "Overturned by UMA — the disputer's figures settled"
              : "Challenge window",
      detail:
        last && last.state === "PENDING"
          ? now < last.assertedAt + challengeWindow
            ? `Anyone can dispute for ${countdown(last.assertedAt + challengeWindow, now)}`
            : "Window closed — ready to settle"
          : undefined,
      state: !last ? "todo" : last.state === "PENDING" || last.state === "DISPUTED" || last.state === "ESCALATED" ? "live" : "done",
    },
    {
      title: event.status === "INVALID" ? "Voided — every position redeems at 50¢" : "Settled — winners redeem $1 per share",
      detail:
        event.status === "SETTLED"
          ? values.map((v) => `${metricInfo(v.metric).label} ${figure(v.metric, v.value)}`).join(" · ")
          : undefined,
      state: event.status === "SCHEDULED" ? "todo" : "done",
    },
  ];

  return (
    <section>
      <h2 className="mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">How this settles</h2>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[14px_1fr] gap-3">
            <span
              className={`mt-1.5 h-2 w-2 rounded-full ${s.state === "done" ? "bg-ink" : s.state === "live" ? "bg-accent" : "border hair"}`}
            />
            <div>
              <div className="text-sm">{s.title}</div>
              {s.detail && <div className="num mt-0.5 text-xs text-ink-3">{s.detail}</div>}
            </div>
          </li>
        ))}
      </ol>
      {last?.state === "PENDING" && (
        <div className="mt-4 flex gap-2">
          {now < last.assertedAt + challengeWindow ? (
            <button disabled={busy} onClick={() => act("dispute", last.id)} className="rounded-full border border-ink px-4 py-1.5 text-sm">
              Dispute this figure
            </button>
          ) : (
            <button disabled={busy} onClick={() => act("finalize", last.id)} className="rounded-full bg-ink px-4 py-1.5 text-sm text-ground">
              Settle now
            </button>
          )}
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-ink-3">{msg}</p>}
      {markets.length > 0 && (
        <p className="mt-3 text-xs text-ink-3">
          Court{" "}
          <a href={addressUrl(addresses.court)} target="_blank" rel="noreferrer" className="num underline">
            {shortAddr(addresses.court)}
          </a>{" "}
          · escalations go to UMA{" "}
          <a href={addressUrl(addresses.umaOptimisticOracleV3)} target="_blank" rel="noreferrer" className="num underline">
            OOv3
          </a>
        </p>
      )}
    </section>
  );
}

function SpecPanel({ spec, ok, hash }: { spec: EventSpec; ok: boolean; hash: string }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm uppercase tracking-[0.08em] text-ink-3">The terms</h2>
        <span className={`num text-xs ${ok ? "text-ink-2" : "text-red-700"}`}>
          {ok ? "spec hash matches onchain" : "SPEC HASH MISMATCH"} · {hash.slice(0, 10)}…
        </span>
      </div>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[180px_1fr]">
        <dt className="text-ink-3">Source</dt>
        <dd>{spec.source.primary}</dd>
        <dt className="text-ink-3">Which filing counts</dt>
        <dd>{spec.source.rule}</dd>
        {spec.metrics.map((m) => (
          <div key={m.id} className="contents">
            <dt className="text-ink-3">{m.id}</dt>
            <dd>{m.definition}</dd>
          </div>
        ))}
        <dt className="text-ink-3">If the report is late</dt>
        <dd>{spec.rules.delay}</dd>
        <dt className="text-ink-3">If a figure is missing</dt>
        <dd>{spec.rules.missingMetric}</dd>
        <dt className="text-ink-3">Disputes</dt>
        <dd>{spec.rules.dispute}</dd>
        <dt className="text-ink-3">Strike basis</dt>
        <dd>
          {spec.markets.map((m) => (
            <div key={m.label}>
              {m.label}: {m.basis}
            </div>
          ))}
        </dd>
      </dl>
    </section>
  );
}
