import Link from "next/link";
import { api, type EventListItem } from "@/lib/api";
import { cents, figure, prob, strikeLabel, usd, utc } from "@/lib/format";
import { IS_TESTNET } from "@/lib/config";
import { ReplayButton, TestnetDemoCard } from "@/components/ReplayButton";
import { TimeLeft } from "@/components/controls";
import { EmptyState, PageHead, PixelBar, Result } from "@/components/ui";

export const dynamic = "force-dynamic";

const SHOWN = 5;

export default async function MarketsPage() {
  let events: EventListItem[] = [];
  let down = false;
  try {
    events = await api.events();
  } catch {
    down = true;
  }
  const now = Math.floor(Date.now() / 1000);
  const upcoming = events.filter((e) => e.status === "SCHEDULED" && e.closeTime > now);
  const closed = events.filter((e) => e.status === "SCHEDULED" && e.closeTime <= now);
  const live = (e: EventListItem) => ["PENDING", "DISPUTED", "ESCALATED"].includes(e.latestAssertion?.state ?? "");
  const posted = closed.filter(live);
  const awaiting = closed.filter((e) => !live(e));
  const settled = events.filter((e) => e.status !== "SCHEDULED");

  return (
    <main className="wrap page">
      <PageHead
        eyebrow="Markets"
        title="Every print, as a ladder."
        lead="One event per earnings release. Each line pays $1 if the reported figure clears it. Trading closes before the report."
      />
      {IS_TESTNET ? <ReplayButton /> : <TestnetDemoCard />}
      <Group title="Open for trading" events={upcoming} now={now} kind="open" />
      <Group title="Figures posted · challenge window" events={posted} now={now} kind="posted" />
      <Group title="Waiting for the filing" events={awaiting} now={now} kind="waiting" />
      <Group title="Settled" events={settled} now={now} kind="settled" />
      {events.length === 0 && (
        <div className="card mt-12">
          {down ? (
            <EmptyState title="Markets are not reachable right now">The indexer did not answer. Reload in a minute.</EmptyState>
          ) : (
            <EmptyState title="No events yet">New ladders open a few days before each company reports.</EmptyState>
          )}
        </div>
      )}
    </main>
  );
}

function Group({ title, events, now, kind }: { title: string; events: EventListItem[]; now: number; kind: "open" | "posted" | "waiting" | "settled" }) {
  if (events.length === 0) return null;
  return (
    <section className="mt-12">
      <h2 className="sec-label">
        {title} <span className="text-ink-3">· {events.length}</span>
      </h2>
      <div className="grid gap-4 md:grid-cols-2">
        {events.map((e) => {
          const vol = e.markets.reduce((s, m) => s + BigInt(m.volume), 0n);
          const reported = e.values.find((v) => e.markets.some((m) => m.metric === v.metric)) ?? e.values[0];
          return (
            <Link key={e.id} href={`/e/${e.id}`} className="card mcard group flex flex-col">
              <div className="flex items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="chip">{e.ticker}</span>
                  <span className="num truncate text-[13px] text-ink-2">{e.fiscalPeriod.replace("Q", " Q")}</span>
                </div>
                <span className="num flex items-center gap-2 text-[12px] text-ink-3">
                  #{e.id}
                  <span className="mcard-go" aria-hidden="true">
                    →
                  </span>
                </span>
              </div>
              <div className="num mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-2">
                {kind === "open" ? (
                  <span className="inline-flex items-center gap-1.5 text-blue">
                    <span className="live-dot" aria-hidden="true" />
                    closes in <TimeLeft to={e.closeTime} serverNow={now} ended="a moment" />
                  </span>
                ) : kind === "posted" ? (
                  <span>
                    {e.latestAssertion?.state === "ESCALATED"
                      ? "escalated to UMA"
                      : e.latestAssertion?.state === "DISPUTED"
                        ? "figures disputed"
                        : `figures posted ${e.latestAssertion ? utc(e.latestAssertion.assertedAt) : ""}`}
                  </span>
                ) : kind === "waiting" ? (
                  <span>
                    {e.latestAssertion?.state === "REJECTED"
                      ? "figures rejected by UMA · awaiting a corrected figure"
                      : `report expected ~${utc(e.expectedReportTime)}`}
                  </span>
                ) : (
                  <span>{e.status === "INVALID" ? "voided" : "settled"}{e.settledAt ? ` ${utc(e.settledAt)}` : ""}</span>
                )}
                <span aria-hidden="true">·</span>
                <span>{usd(vol)} traded</span>
              </div>
              {e.markets.length === 0 ? (
                <p className="mt-4 rounded-[8px] bg-raise px-3 py-2.5 text-[13px] leading-5 text-ink-2">
                  No lines listed for this event.
                </p>
              ) : (
                <ul className="mt-4 grid gap-2">
                  {e.markets.slice(0, SHOWN).map((m) => (
                    <li key={m.id} className="grid grid-cols-[minmax(0,1fr)_minmax(56px,96px)_44px] items-center gap-3 text-[14px]">
                      <span className="truncate text-ink">{strikeLabel(m.metric, m.threshold)}</span>
                      {m.resolution === "UNRESOLVED" ? <PixelBar p={prob(m.price)} tone="ink" /> : <span />}
                      <span className="num text-right">{m.resolution === "UNRESOLVED" ? cents(m.price) : <Result r={m.resolution} />}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(e.markets.length > SHOWN || (kind === "settled" && reported)) && (
                <div className="num mt-auto flex items-center justify-between gap-3 pt-4 text-[12px] text-ink-2">
                  {kind === "settled" && reported ? (
                    <span>
                      Reported <span className="font-medium text-blue">{figure(reported.metric, reported.value)}</span>
                    </span>
                  ) : (
                    <span />
                  )}
                  {e.markets.length > SHOWN && <span>+{e.markets.length - SHOWN} more lines</span>}
                </div>
              )}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
