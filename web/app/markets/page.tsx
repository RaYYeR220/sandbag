import Link from "next/link";
import { api, type EventListItem } from "@/lib/api";
import { cents, strikeLabel, usd, utc } from "@/lib/format";
import { IS_TESTNET } from "@/lib/config";
import { ReplayButton } from "@/components/ReplayButton";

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
    <main className="mx-auto max-w-[1280px] px-5 py-10">
      <h1 className="font-display text-4xl font-medium tracking-[-0.03em]">Markets</h1>
      <p className="mt-2 max-w-[640px] text-ink-2">
        One event per earnings release. Each line pays $1 if the reported figure clears it. Trading closes before the report.
      </p>
      {IS_TESTNET && (
        <div className="mt-8">
          <ReplayButton />
        </div>
      )}
      <Group title="Open for trading" events={upcoming} now={now} />
      <Group title="Waiting for the filing" events={awaiting} now={now} />
      <Group title="Settled" events={settled} now={now} />
      {events.length === 0 && <p className="mt-10 text-ink-3">No events yet.</p>}
    </main>
  );
}

function Group({ title, events, now }: { title: string; events: EventListItem[]; now: number }) {
  if (events.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">{title}</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {events.map((e) => {
          const vol = e.markets.reduce((s, m) => s + BigInt(m.volume), 0n);
          return (
            <Link key={e.id} href={`/e/${e.id}`} className="rounded-[var(--radius)] border hair p-5 hover:bg-black/[0.02]">
              <div className="flex items-baseline justify-between">
                <span className="font-display text-xl font-medium">{e.ticker}</span>
                <span className="num text-xs text-ink-3">{e.fiscalPeriod}</span>
              </div>
              <div className="num mt-1 text-xs text-ink-3">
                {e.closeTime > now ? `closes ${utc(e.closeTime)}` : `reported ~${utc(e.expectedReportTime)}`} · {usd(vol)} traded
              </div>
              <ul className="mt-4 space-y-1.5 text-sm">
                {e.markets.slice(0, 5).map((m) => (
                  <li key={m.id} className="flex justify-between">
                    <span className="text-ink-2">{strikeLabel(m.metric, m.threshold)}</span>
                    <span className="num">{m.resolution === "UNRESOLVED" ? cents(m.price) : m.resolution.replace("_WINS", "")}</span>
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
