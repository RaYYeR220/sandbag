import Link from "next/link";
import { api, type EventListItem } from "@/lib/api";
import { cents, prob, strikeLabel, usd, utc } from "@/lib/format";
import { IS_TESTNET } from "@/lib/config";
import { ReplayButton, TestnetDemoCard } from "@/components/ReplayButton";
import { PageHead, PixelBar, Result } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function MarketsPage() {
  let events: EventListItem[] = [];
  try {
    events = await api.events();
  } catch {
    events = [];
  }
  const now = Math.floor(Date.now() / 1000);
  const upcoming = events.filter((e) => e.status === "SCHEDULED" && e.closeTime > now);
  const awaiting = events.filter((e) => e.status === "SCHEDULED" && e.closeTime <= now);
  const settled = events.filter((e) => e.status !== "SCHEDULED");

  return (
    <main className="wrap page">
      <PageHead
        eyebrow="Markets"
        title="Every print, as a ladder."
        lead="One event per earnings release. Each line pays $1 if the reported figure clears it. Trading closes before the report."
      />
      {IS_TESTNET ? <ReplayButton /> : <TestnetDemoCard />}
      <Group title="Open for trading" events={upcoming} now={now} />
      <Group title="Waiting for the filing" events={awaiting} now={now} />
      <Group title="Settled" events={settled} now={now} />
      {events.length === 0 && <p className="mt-10 text-ink-2">No events yet.</p>}
    </main>
  );
}

function Group({ title, events, now }: { title: string; events: EventListItem[]; now: number }) {
  if (events.length === 0) return null;
  return (
    <section className="mt-12">
      <h2 className="sec-label">
        {title} <span className="text-ink-3">· {events.length}</span>
      </h2>
      <div className="grid gap-4 md:grid-cols-2">
        {events.map((e) => {
          const vol = e.markets.reduce((s, m) => s + BigInt(m.volume), 0n);
          return (
            <Link key={e.id} href={`/e/${e.id}`} className="card mcard">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="chip">{e.ticker}</span>
                  <span className="num text-[13px] text-ink-2">{e.fiscalPeriod.replace("Q", " Q")}</span>
                </div>
                <span className="num text-[12px] text-ink-3">#{e.id}</span>
              </div>
              <div className="num mt-3 text-[12px] text-ink-2">
                {e.closeTime > now ? `closes ${utc(e.closeTime)}` : `reported ~${utc(e.expectedReportTime)}`} · {usd(vol)} traded
              </div>
              <ul className="mt-4 grid gap-2">
                {e.markets.slice(0, 5).map((m) => (
                  <li key={m.id} className="grid grid-cols-[minmax(0,1fr)_96px_44px] items-center gap-3 text-[14px]">
                    <span className="truncate text-ink">{strikeLabel(m.metric, m.threshold)}</span>
                    {m.resolution === "UNRESOLVED" ? <PixelBar p={prob(m.price)} tone="ink" /> : <span />}
                    <span className="num text-right">
                      {m.resolution === "UNRESOLVED" ? cents(m.price) : <Result r={m.resolution} />}
                    </span>
                  </li>
                ))}
              </ul>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
