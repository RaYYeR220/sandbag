"use client";

import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { impliedDistribution, fromScaled, type EventSpec } from "@sandbag/sdk";
import type { AssertionRow, EventDetail } from "@/lib/api";
import { INDEXER_URL, addressUrl, addresses, txUrl } from "@/lib/config";
import { cents, countdown, duration, figure, metricInfo, prob, shortAddr, strikeLabel, usd, utc } from "@/lib/format";
import { companyName } from "@/lib/companies";
import { execute } from "@/lib/tx";
import { disputeCalls, finalizeCalls } from "@/lib/trade";
import { useCourtTerms, type CourtTerms } from "@/lib/court";
import { friendlyError } from "@/lib/errors";
import { useWalletAddress } from "@/lib/hydrated";
import { TradePanel } from "./TradePanel";
import { Evidence } from "./Evidence";
import { EscalatePanel, tokenAmount } from "./Escalate";
import { ConnectButton } from "./ConnectButton";
import { EmptyState, IconExternal, Note, PixelBar, Result, Spinner, TxReceipt } from "./ui";

const ONE = 10n ** 18n;

export function EventView({
  initial,
  spec,
  specOk,
  challengeWindow,
  serverNow,
}: {
  initial: EventDetail;
  spec: EventSpec | null;
  specOk: boolean;
  challengeWindow: number;
  /** the server's clock at render time: the first client render uses it too, so countdowns hydrate cleanly */
  serverNow: number;
}) {
  const id = initial.event.id;
  const { data } = useQuery({
    queryKey: ["event", id],
    // a failed refresh throws, so the last good data stays on screen instead of an error body replacing it
    queryFn: async () => {
      const res = await fetch(`${INDEXER_URL}/events/${id}`);
      if (!res.ok) throw new Error(`indexer ${res.status}`);
      return (await res.json()) as EventDetail;
    },
    initialData: initial,
    refetchInterval: 8_000,
  });
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  const { event, markets, trades } = data;
  const [selected, setSelected] = useState<string>(() => (markets.find((m) => m.resolution === "UNRESOLVED") ?? markets[0])?.id ?? "");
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
        <div className="min-w-0">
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
            <span className="whitespace-nowrap">{event.fiscalPeriod.replace("FY", "FY ").replace("Q", " Q")}</span>
          </h1>
        </div>
        <div className="grid w-full grid-cols-2 gap-x-6 gap-y-5 sm:w-auto sm:grid-cols-3 sm:gap-x-10">
          <Stat
            label={tradingOpen ? "Trading closes in" : "Trading closed"}
            value={tradingOpen ? countdown(event.closeTime, now) : utc(event.closeTime)}
            live={tradingOpen}
          />
          <Stat label="Report expected" value={utc(event.expectedReportTime)} />
          <Stat label="Volume" value={usd(volume)} />
        </div>
      </div>

      <div className="ev-grid">
        <section className="ev-ladder" aria-labelledby="ladder-h">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="ladder-h" className="sec-label" style={{ marginBottom: 0 }}>
              The ladder
            </h2>
            {dist.median !== null && revenue[0] && (
              <span className="text-sm text-ink-2">
                {markets.some((m) => m.trades > 0) ? "Crowd's implied revenue" : "Opening ladder implies"}{" "}
                <span className="num font-medium text-blue">{figure(revenue[0].metric, BigInt(Math.round(dist.median * 1e6)))}</span>
              </span>
            )}
          </div>
          {markets.length === 0 ? (
            <div className="card">
              <EmptyState title="No lines listed">This event has no markets yet.</EmptyState>
            </div>
          ) : (
            <Ladder data={data} tradingOpen={tradingOpen} selected={selected} onSelect={setSelected} />
          )}
        </section>

        <aside className="ev-side" aria-label="Place a bet">
          {markets.length > 0 && (
            <TradePanel
              markets={markets}
              tradingOpen={tradingOpen}
              ticker={event.ticker}
              marketId={selected}
              onMarketChange={setSelected}
              settled={event.status !== "SCHEDULED"}
            />
          )}
          <p className="mt-3 px-1 text-xs leading-5 text-ink-2">
            Positions are fully collateralised and redeemable for $1 each if they win. Terms below were stored onchain before
            trading opened and cannot change.
          </p>
        </aside>

        <div className="ev-rest space-y-10">
          <Resolution data={data} now={now} challengeWindow={challengeWindow} />

          {spec && <SpecPanel spec={spec} ok={specOk} hash={event.specHash} />}

          <section aria-labelledby="trades-h">
            <h2 id="trades-h" className="sec-label">
              Recent trades
            </h2>
            <div className="card overflow-hidden text-sm">
              {trades.length === 0 ? (
                <EmptyState title="No trades yet">{tradingOpen ? "Pick a line and be the first to price it." : "Nobody traded this event."}</EmptyState>
              ) : (
                <div className="rowlist">
                  {[...trades]
                    .reverse()
                    .slice(0, 30)
                    .map((t) => {
                      const m = markets.find((x) => x.id === t.marketId);
                      return (
                        <div key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-4 gap-y-0.5 px-5 py-3">
                          <span className="truncate text-ink-2">
                            <a href={addressUrl(t.trader)} className="num link text-ink" target="_blank" rel="noreferrer">
                              {shortAddr(t.trader)}
                            </a>{" "}
                            {t.isBuy ? "bought" : "sold"}{" "}
                            <span className={t.outcome === 1 ? "text-blue" : "text-ink"}>{t.outcome === 1 ? "YES" : "NO"}</span>
                            {m ? ` · ${strikeLabel(m.metric, m.threshold)}` : ""}
                          </span>
                          <span className="num text-right">{usd(t.collateral)}</span>
                          <a href={txUrl(t.txHash)} target="_blank" rel="noreferrer" className="xlink num text-xs text-ink-2" aria-label="Transaction on Basescan">
                            tx
                            <IconExternal />
                          </a>
                          <span className="num col-span-3 text-xs text-ink-3">
                            {utc(t.timestamp)} · {t.outcome === 1 ? "YES" : "NO"} {cents(t.outcome === 1 ? t.priceAfter : (ONE - BigInt(t.priceAfter)).toString())} after
                          </span>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, live }: { label: string; value: string; live?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="label whitespace-nowrap">{label}</div>
      <div className={`num mt-1.5 flex items-center gap-2 text-[15px] ${live ? "text-blue" : "text-ink"}`}>
        {live && <span className="live-dot" aria-hidden="true" />}
        {value}
      </div>
    </div>
  );
}

/** The ladder doubles as the line picker while trading is open: a radio group synced with the bet panel. */
function Ladder({
  data,
  tradingOpen,
  selected,
  onSelect,
}: {
  data: EventDetail;
  tradingOpen: boolean;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const { markets, values } = data;
  const priced = markets.some((m) => m.resolution === "UNRESOLVED");
  const onKey = (e: KeyboardEvent<HTMLElement>, i: number) => {
    const next = e.key === "ArrowDown" || e.key === "ArrowRight" ? i + 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const m = markets[(next + markets.length) % markets.length]!;
    onSelect(m.id);
    (e.currentTarget.parentElement?.querySelector(`[data-mid="${m.id}"]`) as HTMLElement | null)?.focus();
  };

  return (
    <div className="card overflow-hidden">
      <div className="ladder-head" aria-hidden="true">
        <span />
        <span>Line</span>
        <span className="bar">Crowd</span>
        <span>{priced ? "Yes" : "Result"}</span>
        <span>{priced ? "No" : ""}</span>
      </div>
      <div className="rowlist border-t hair" role={tradingOpen ? "radiogroup" : undefined} aria-label={tradingOpen ? "Pick a line" : undefined}>
        {markets.map((m, i) => {
          const p = prob(m.price);
          const value = values.find((v) => v.metric === m.metric);
          const isSel = tradingOpen && selected === m.id;
          const cells: ReactNode = (
            <>
              <span className="pick" aria-hidden="true" style={tradingOpen ? undefined : { visibility: "hidden" }} />
              <span className="t1 min-w-0 truncate text-[15px]">{strikeLabel(m.metric, m.threshold)}</span>
              <span className="bar">{m.resolution === "UNRESOLVED" ? <PixelBar p={p} tone={isSel ? "blue" : "ink"} /> : null}</span>
              {m.resolution === "UNRESOLVED" ? (
                <>
                  <span className="px y">{cents(m.price)}</span>
                  <span className="px n">{cents((ONE - BigInt(m.price)).toString())}</span>
                </>
              ) : (
                <>
                  <span className="px">
                    <Result r={m.resolution} />
                  </span>
                  <span />
                </>
              )}
              {value && <span className="sub">Reported {figure(m.metric, value.value)}</span>}
            </>
          );
          return tradingOpen ? (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={isSel}
              tabIndex={isSel ? 0 : -1}
              data-mid={m.id}
              onClick={() => onSelect(m.id)}
              onKeyDown={(e) => onKey(e, i)}
              className="ladder-row"
            >
              {cells}
            </button>
          ) : (
            <div key={m.id} className="ladder-row">
              {cells}
            </div>
          );
        })}
      </div>
    </div>
  );
}

type StepState = "done" | "live" | "todo" | "alert";

function Resolution({ data, now, challengeWindow }: { data: EventDetail; now: number; challengeWindow: number }) {
  const address = useWalletAddress();
  const terms = useCourtTerms();
  const [busy, setBusy] = useState<"dispute" | "finalize" | null>(null);
  const [done, setDone] = useState<{ title: string; body: string; hashes: string[]; sponsored: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { event, assertions, values, markets } = data;
  const last: AssertionRow | undefined = assertions[assertions.length - 1];

  async function act(kind: "dispute" | "finalize", assertionId: string) {
    if (!address) return;
    setBusy(kind);
    setError(null);
    setDone(null);
    try {
      const calls = kind === "dispute" ? await disputeCalls(address, BigInt(assertionId)) : finalizeCalls(BigInt(assertionId));
      const res = await execute(address, calls);
      setDone(
        kind === "dispute"
          ? { title: "Disputed", body: "The asserted figures are on hold. Anyone can now escalate to UMA.", hashes: res.hashes, sponsored: res.sponsored }
          : { title: "Settled", body: "The markets settle as asserted. Winners redeem from their portfolio.", hashes: res.hashes, sponsored: res.sponsored },
      );
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  const escalateBy = last?.state === "DISPUTED" && last.disputedAt !== null && terms ? last.disputedAt + terms.escalationWindow : null;
  const assertedFigures = (a: AssertionRow) => a.metrics.map((m, i) => `${metricInfo(m).label} ${figure(m, a.values[i]!)}`).join(" · ");

  const steps: { title: string; detail?: ReactNode; state: StepState }[] = [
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
      detail:
        last && last.state !== "REJECTED" ? (
          <span>
            {assertedFigures(last)} ·{" "}
            <a href={txUrl(last.assertedTx)} target="_blank" rel="noreferrer" className="link">
              tx
            </a>
          </span>
        ) : last?.state === "REJECTED" ? (
          `Waiting for a corrected assertion · deadline ${utc(event.deadline)}`
        ) : event.deadlineReason ? (
          `Report delayed: ${event.deadlineReason} (deadline ${utc(event.deadline)})`
        ) : (
          `Deadline ${utc(event.deadline)}`
        ),
      state: last && last.state !== "REJECTED" ? "done" : now >= event.closeTime ? "live" : "todo",
    },
    challengeStep(last, now, challengeWindow, terms, escalateBy),
    {
      title: event.status === "INVALID" ? "Voided — every position redeems at 50¢" : "Settled — winners redeem $1 per share",
      detail:
        event.status === "SETTLED"
          ? values.map((v) => `${metricInfo(v.metric).label} ${figure(v.metric, v.value)}`).join(" · ")
          : undefined,
      state: event.status === "SCHEDULED" ? "todo" : "done",
    },
  ];

  const pendingOpen = last?.state === "PENDING" && now < last.assertedAt + challengeWindow;
  const canFinalize =
    (last?.state === "PENDING" && !pendingOpen) || (last?.state === "DISPUTED" && escalateBy !== null && now >= escalateBy);

  return (
    <section aria-labelledby="settle-h">
      <h2 id="settle-h" className="sec-label">
        How this settles
      </h2>
      <div className="card p-5">
        <ol className="tl">
          {steps.map((s, i) => (
            <li key={i} className={s.state}>
              <span className="mark" aria-hidden="true" />
              <div className="min-w-0">
                <div className="ttl">
                  {s.title}
                  {s.state === "live" && <span className="sr-only"> (in progress)</span>}
                </div>
                {s.detail && <div className="det">{s.detail}</div>}
              </div>
            </li>
          ))}
        </ol>

        {(pendingOpen || canFinalize) && !done && (
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            {!address ? (
              <ConnectButton label={pendingOpen ? "Connect a wallet to dispute" : "Connect a wallet to settle"} />
            ) : pendingOpen ? (
              <button disabled={!!busy} onClick={() => act("dispute", last!.id)} className={`btn line sm${busy ? " is-busy" : ""}`}>
                {busy === "dispute" && <Spinner />}
                {busy === "dispute" ? "Confirm in your wallet…" : "Dispute this figure"}
              </button>
            ) : (
              <button disabled={!!busy} onClick={() => act("finalize", last!.id)} className={`btn primary sm${busy ? " is-busy" : ""}`}>
                {busy === "finalize" && <Spinner />}
                {busy === "finalize" ? "Confirm in your wallet…" : "Settle now"}
              </button>
            )}
            {pendingOpen && terms && (
              <span className="text-[13px] leading-5 text-ink-2">
                Posts a <span className="num text-ink">{tokenAmount(terms.disputeBond, terms.decimals, terms.symbol)}</span> bond. Unless someone
                then escalates to UMA within {duration(terms.escalationWindow)}, the figure settles anyway and the asserter keeps it.
              </span>
            )}
          </div>
        )}
        {last?.state === "DISPUTED" && escalateBy !== null && now < escalateBy && terms && (
          <EscalatePanel assertionId={last.id} deadline={escalateBy} now={now} terms={terms} />
        )}
        {done && (
          <div className="mt-5">
            <TxReceipt title={done.title} hashes={done.hashes} sponsored={done.sponsored} onClose={() => setDone(null)}>
              {done.body}
            </TxReceipt>
          </div>
        )}
        {error && (
          <Note tone="err" className="mt-3">
            {error}
          </Note>
        )}

        {last?.state === "REJECTED" && <p className="mt-5 -mb-2 text-xs text-ink-2">Evidence posted with the rejected assertion:</p>}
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

/** Step 4 of the timeline: the challenge window and everything a dispute can turn into. */
function challengeStep(
  last: AssertionRow | undefined,
  now: number,
  challengeWindow: number,
  terms: CourtTerms | undefined,
  escalateBy: number | null,
): { title: string; detail?: ReactNode; state: StepState } {
  const prose = "mt-1 block font-sans text-[13px] leading-5 text-ink-2";
  const reason = (a: AssertionRow) => (a.counterEvidenceURI ? <span className={prose}>Escalator&apos;s reason: “{a.counterEvidenceURI}”</span> : null);
  const who = (label: string, a: `0x${string}` | null) =>
    a ? (
      <>
        {label}{" "}
        <a href={addressUrl(a)} target="_blank" rel="noreferrer" className="link">
          {shortAddr(a)}
        </a>
      </>
    ) : null;

  if (!last) {
    return { title: "Challenge window", detail: `Anyone can dispute for ${duration(challengeWindow)} after the figures are posted`, state: "todo" };
  }
  switch (last.state) {
    case "PENDING":
      return {
        title: "Challenge window",
        detail:
          now < last.assertedAt + challengeWindow
            ? `Anyone can dispute for ${countdown(last.assertedAt + challengeWindow, now)}`
            : "Window closed — ready to settle",
        state: "live",
      };
    case "DISPUTED":
      return {
        title: "Disputed — anyone can escalate to UMA",
        detail: (
          <>
            {who("Disputed by", last.disputer)}
            {escalateBy !== null &&
              (now < escalateBy
                ? ` · escalation window closes in ${countdown(escalateBy, now)}`
                : " · nobody escalated in time, so the figures settle as asserted")}
          </>
        ),
        state: "live",
      };
    case "ESCALATED":
      return {
        title: "Escalated to UMA's Optimistic Oracle",
        detail: (
          <>
            {who("Escalated by", last.escalator)}
            {terms && ` · UMA liveness ${duration(terms.umaLiveness)}`}
            <span className={prose}>If UMA agrees the figures are wrong, they are rejected and the resolver posts again; if not, they settle.</span>
            {reason(last)}
          </>
        ),
        state: "live",
      };
    case "REJECTED":
      return {
        title: "Rejected by UMA — the resolver must post the figures again",
        detail: (
          <>
            <span className="font-sans text-[13px] leading-5">UMA agreed the asserted figures are not what the filing reports. Nothing settled.</span>
            {reason(last)}
          </>
        ),
        state: "alert",
      };
    default:
      return {
        title: "Challenge window",
        detail: last.disputer ? "Disputed, nobody escalated: settled as asserted" : "Closed with no dispute",
        state: "done",
      };
  }
}

function SpecPanel({ spec, ok, hash }: { spec: EventSpec; ok: boolean; hash: string }) {
  const rows: [string, ReactNode][] = [
    ["Source", spec.source.primary],
    ["Which filing counts", spec.source.rule],
    ...spec.metrics.map((m) => [m.id, m.definition] as [string, ReactNode]),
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
    <section aria-labelledby="terms-h">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="terms-h" className="sec-label" style={{ marginBottom: 0 }}>
          The terms
        </h2>
        <span className={`num inline-flex items-center gap-1.5 text-xs ${ok ? "text-ink-2" : "font-medium text-[var(--sb-err)]"}`}>
          {ok ? (
            <>
              <span className="dot" style={{ background: "var(--sb-blue)" }} />
              spec hash matches onchain
            </>
          ) : (
            "Spec hash does not match onchain"
          )}{" "}
          · <span title={hash}>{hash.slice(0, 10)}…</span>
        </span>
      </div>
      <dl className="card rowlist overflow-hidden text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-x-6 gap-y-1 px-5 py-3.5 sm:grid-cols-[180px_minmax(0,1fr)]">
            <dt className="label pt-0.5">{k}</dt>
            <dd className="leading-6 [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

