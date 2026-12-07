"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { impliedDistribution, fromScaled, type EventSpec } from "@sandbag/sdk";
import type { EventDetail } from "@/lib/api";
import { INDEXER_URL, addressUrl, addresses, txUrl } from "@/lib/config";
import { cents, countdown, figure, metricInfo, prob, shortAddr, strikeLabel, usd, utc } from "@/lib/format";
import { companyName } from "@/lib/companies";
import { execute } from "@/lib/tx";
import { disputeCalls, finalizeCalls } from "@/lib/trade";
import { TradePanel } from "./TradePanel";
import { Evidence } from "./Evidence";
import { PixelBar, Result } from "./ui";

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
  const replay = !!spec && (/^replay/i.test(spec.source.rule) || spec.notes.some((n) => /^replay/i.test(n)));

  return (
    <div className="wrap page">
      <div className="page-head">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="chip">{event.ticker}</span>
            <span className="num text-[13px] text-ink-2">
              {event.fiscalPeriod} ·{" "}
              <a href={addressUrl(event.stock)} target="_blank" rel="noreferrer" className="link">
                {spec?.event.stock.symbol ?? "stock"}
              </a>
            </span>
            {replay && <span className="tag">Testnet replay</span>}
          </div>
          <h1 className="page-title">
            {spec ? companyName(event.ticker, spec.event.company) : event.ticker} ·{" "}
            {event.fiscalPeriod.replace("FY", "FY ").replace("Q", " Q")}
          </h1>
        </div>
        <div className="grid grid-cols-3 gap-8">
          <Stat
            label={tradingOpen ? "Trading closes in" : "Trading closed"}
            value={tradingOpen ? countdown(event.closeTime, now) : utc(event.closeTime)}
            accent={tradingOpen}
          />
          <Stat label="Report expected" value={utc(event.expectedReportTime)} />
          <Stat label="Volume" value={usd(volume)} />
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-10">
          <section>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="sec-label" style={{ marginBottom: 0 }}>
                The ladder
              </h2>
              {dist.median !== null && (
                <span className="text-sm text-ink-2">
                  Crowd&apos;s implied revenue{" "}
                  <span className="num font-medium text-blue">
                    {figure(revenue[0]!.metric, BigInt(Math.round(dist.median * 1e6)))}
                  </span>
                </span>
              )}
            </div>
            <div className="card rowlist overflow-hidden">
              {markets.map((m) => {
                const p = prob(m.price);
                const value = values.find((v) => v.metric === m.metric);
                const isSel = selected === m.id;
                return (
                  <button
                    key={m.id}
                    onClick={() => setSelected(m.id)}
                    className={`hoverrow grid w-full grid-cols-[minmax(0,1fr)_minmax(80px,160px)_64px] items-center gap-4 px-5 py-3.5 text-left ${
                      isSel ? "bg-blue-wash" : ""
                    }`}
                    style={isSel ? { boxShadow: "inset 2px 0 0 var(--sb-blue)" } : undefined}
                  >
                    <span className="text-[15px]">{strikeLabel(m.metric, m.threshold)}</span>
                    {m.resolution === "UNRESOLVED" ? <PixelBar p={p} tone={isSel ? "blue" : "ink"} /> : <span />}
                    <span className={`num text-right text-[15px] ${isSel ? "text-blue" : ""}`}>
                      {m.resolution === "UNRESOLVED" ? cents(m.price) : <Result r={m.resolution} />}
                    </span>
                    {value && (
                      <span className="num col-span-3 -mt-1 text-xs text-ink-2">Reported: {figure(m.metric, value.value)}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <Resolution data={data} now={now} challengeWindow={challengeWindow} />

          {spec && <SpecPanel spec={spec} ok={specOk} hash={event.specHash} />}

          <section>
            <h2 className="sec-label">Recent trades</h2>
            <div className="card rowlist overflow-hidden text-sm">
              {trades.length === 0 && <p className="px-5 py-4 text-ink-2">No trades yet.</p>}
              {[...trades]
                .reverse()
                .slice(0, 30)
                .map((t) => {
                  const m = markets.find((x) => x.id === t.marketId);
                  return (
                    <div key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-4 px-5 py-2.5">
                      <span className="truncate text-ink-2">
                        <a href={addressUrl(t.trader)} className="num link text-ink" target="_blank" rel="noreferrer">
                          {shortAddr(t.trader)}
                        </a>{" "}
                        {t.isBuy ? "bought" : "sold"}{" "}
                        <span className={t.outcome === 1 ? "text-blue" : "text-ink"}>{t.outcome === 1 ? "YES" : "NO"}</span> ·{" "}
                        {m ? strikeLabel(m.metric, m.threshold) : ""}
                      </span>
                      <span className="num">{usd(t.collateral)}</span>
                      <a href={txUrl(t.txHash)} target="_blank" rel="noreferrer" className="num link text-xs text-ink-2">
                        tx
                      </a>
                    </div>
                  );
                })}
            </div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <TradePanel markets={markets} tradingOpen={tradingOpen} ticker={event.ticker} initialMarketId={selected} />
          <p className="mt-3 px-1 text-xs leading-5 text-ink-2">
            Positions are fully collateralised and redeemable for $1 each if they win. Terms below were stored onchain before
            trading opened and cannot change.
          </p>
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div>
      <div className="label">{label}</div>
      {/* the countdown is rendered on the server and again on the client a moment later; a minute can tick in between */}
      <div className={`num mt-1.5 text-[15px] ${accent ? "text-blue" : "text-ink"}`} suppressHydrationWarning>
        {value}
      </div>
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
        <a href={txUrl(event.createdTx)} target="_blank" rel="noreferrer" className="link">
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
          <a href={txUrl(last.assertedTx)} target="_blank" rel="noreferrer" className="link">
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
            : last?.state === "REJECTED"
              ? "Rejected by UMA — the resolver must post the figures again"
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
      <h2 className="sec-label">How this settles</h2>
      <div className="card p-5">
        <ol className="relative">
          {steps.map((s, i) => (
            <li key={i} className="relative grid grid-cols-[18px_minmax(0,1fr)] gap-3 pb-4 last:pb-0">
              {i < steps.length - 1 && (
                <span className="absolute top-[14px] bottom-0 left-[3px] w-px" style={{ background: "var(--sb-line-2)" }} />
              )}
              <span
                className="relative mt-[6px] h-[7px] w-[7px]"
                style={
                  s.state === "done"
                    ? { background: "var(--sb-ink-2)" }
                    : s.state === "live"
                      ? { background: "var(--sb-blue)" }
                      : { background: "#fff", boxShadow: "inset 0 0 0 1px var(--sb-line-2)" }
                }
              />
              <div>
                <div className={`text-[15px] ${s.state === "todo" ? "text-ink-2" : "text-ink"}`}>{s.title}</div>
                {s.detail && <div className="num mt-0.5 text-xs text-ink-2">{s.detail}</div>}
              </div>
            </li>
          ))}
        </ol>
        {last?.state === "PENDING" && (
          <div className="mt-5 flex gap-2">
            {now < last.assertedAt + challengeWindow ? (
              <button disabled={busy} onClick={() => act("dispute", last.id)} className="btn line sm">
                Dispute this figure
              </button>
            ) : (
              <button disabled={busy} onClick={() => act("finalize", last.id)} className="btn primary sm">
                Settle now
              </button>
            )}
          </div>
        )}
        {msg && <p className="num mt-2 text-xs text-ink-2">{msg}</p>}
        {last && <Evidence uri={last.evidenceURI} hash={last.evidenceHash} />}
        {markets.length > 0 && (
          <p className="mt-4 text-xs text-ink-2">
            Court{" "}
            <a href={addressUrl(addresses.court)} target="_blank" rel="noreferrer" className="num link">
              {shortAddr(addresses.court)}
            </a>{" "}
            · escalations go to UMA{" "}
            <a href={addressUrl(addresses.umaOptimisticOracleV3)} target="_blank" rel="noreferrer" className="num link">
              OOv3
            </a>
          </p>
        )}
      </div>
    </section>
  );
}

function SpecPanel({ spec, ok, hash }: { spec: EventSpec; ok: boolean; hash: string }) {
  const rows: [string, React.ReactNode][] = [
    ["Source", spec.source.primary],
    ["Which filing counts", spec.source.rule],
    ...spec.metrics.map((m) => [m.id, m.definition] as [string, React.ReactNode]),
    ["If the report is late", spec.rules.delay],
    ["If a figure is missing", spec.rules.missingMetric],
    ["Disputes", spec.rules.dispute],
    [
      "Strike basis",
      spec.markets.map((m) => (
        <div key={m.label} className="mb-1 last:mb-0">
          <span className="text-ink">{m.label}</span>: <span className="text-ink-2">{m.basis}</span>
        </div>
      )),
    ],
  ];
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="sec-label" style={{ marginBottom: 0 }}>
          The terms
        </h2>
        <span className={`num text-xs ${ok ? "text-ink-2" : "font-medium text-ink"}`}>
          {ok ? (
            <>
              <span className="dot mr-1.5 align-middle" style={{ background: "var(--sb-blue)" }} />
              spec hash matches onchain
            </>
          ) : (
            "SPEC HASH MISMATCH"
          )}{" "}
          · {hash.slice(0, 10)}…
        </span>
      </div>
      <dl className="card rowlist overflow-hidden text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-x-6 gap-y-1 px-5 py-3.5 sm:grid-cols-[180px_minmax(0,1fr)]">
            <dt className="label pt-0.5">{k}</dt>
            <dd className="leading-6 break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
