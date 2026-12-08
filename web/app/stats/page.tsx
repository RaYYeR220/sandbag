import { api, type Stats } from "@/lib/api";
import { addresses, addressUrl, NET_SHORT, txUrl } from "@/lib/config";
import { shortAddr, usd, utc } from "@/lib/format";
import { CopyButton } from "@/components/controls";
import { EmptyState, IconExternal, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

const DAY = 86400;
const isoDay = (d: number) => new Date(d * DAY * 1000).toISOString().slice(0, 10);

export default async function StatsPage() {
  let s: Stats | null = null;
  try {
    s = await api.stats();
  } catch {
    s = null;
  }
  const t = s?.totals;
  const tiles: { k: string; v: string; sub?: string; accent?: boolean }[] = t
    ? [
        { k: "Wallets", v: t.accounts.toLocaleString("en-US"), sub: `${t.traders.toLocaleString("en-US")} traded` },
        { k: "Trades", v: t.trades.toLocaleString("en-US") },
        { k: "Volume", v: usd(t.volume), sub: `fees ${usd(t.fees)}`, accent: true },
        {
          k: "Builder-code attributed",
          v: t.trades ? `${Math.round((t.attributedTrades / t.trades) * 100)}%` : "—",
          sub: t.trades ? `${t.attributedTrades} of ${t.trades} trades` : "no trades yet",
        },
        { k: "Events", v: t.events.toLocaleString("en-US"), sub: `${t.eventsSettled} settled` },
        { k: "Markets", v: t.markets.toLocaleString("en-US"), sub: `${t.assertions} assertions · ${t.disputes} disputes` },
        { k: "Liquidity provided", v: usd(t.liquidityProvided) },
        { k: "Paid out", v: usd(t.redeemed) },
      ]
    : [];

  return (
    <main className="wrap page">
      <PageHead
        eyebrow="Usage"
        title="Usage, from the chain"
        lead={`Every number on this page is computed from contract events on ${NET_SHORT}, not from a database we write to. Click any address to check it.`}
      />
      {!t ? (
        <div className="card">
          <EmptyState title="The indexer is not reachable right now">Reload in a minute. The contracts below can be read directly.</EmptyState>
        </div>
      ) : (
        <>
          <div className="card grid grid-cols-2 gap-px overflow-hidden sm:grid-cols-4" style={{ background: "var(--sb-line)" }}>
            {tiles.map(({ k, v, sub, accent }) => (
              <div key={k} className="min-w-0 bg-ground p-5 sm:p-6">
                <div className="label truncate">{k}</div>
                <div className={`num mt-3 truncate text-[24px] leading-none tracking-[-0.02em] sm:text-[28px] ${accent ? "text-blue" : "text-ink"}`}>{v}</div>
                {sub && <div className="num mt-2 truncate text-[12px] text-ink-2">{sub}</div>}
              </div>
            ))}
          </div>

          <section className="mt-12" aria-labelledby="daily-h">
            <h2 id="daily-h" className="sec-label">
              By day (UTC)
            </h2>
            {s!.daily.length === 0 ? (
              <div className="card">
                <EmptyState title="No trading days yet">Daily volume charts here once the first bet lands.</EmptyState>
              </div>
            ) : (
              <Daily daily={s!.daily} />
            )}
          </section>

          <section className="mt-12" aria-labelledby="recent-h">
            <h2 id="recent-h" className="sec-label">
              Latest trades
            </h2>
            <div className="card overflow-hidden text-sm">
              {s!.recent.length === 0 ? (
                <EmptyState title="No trades yet">Every bet shows up here with its transaction.</EmptyState>
              ) : (
                <>
                  <div className="thead grid grid-cols-[minmax(0,1fr)_96px_44px] gap-4 border-b hair px-5 py-2.5 sm:grid-cols-[minmax(0,1fr)_120px_180px_44px]">
                    <span>Trader</span>
                    <span className="text-right">Amount</span>
                    <span className="hidden text-right sm:block">Time</span>
                    <span className="text-right">Tx</span>
                  </div>
                  <div className="rowlist">
                    {s!.recent.map((r) => (
                      <div key={r.id} className="num grid grid-cols-[minmax(0,1fr)_96px_44px] items-baseline gap-4 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_120px_180px_44px]">
                        <span className="min-w-0">
                          <a href={addressUrl(r.trader)} target="_blank" rel="noreferrer" className="link">
                            {shortAddr(r.trader)}
                          </a>
                          <span className="block text-xs text-ink-3 sm:hidden">{utc(r.timestamp)}</span>
                        </span>
                        <span className="text-right">{usd(r.collateral)}</span>
                        <span className="hidden text-right text-ink-2 sm:block">{utc(r.timestamp)}</span>
                        <a href={txUrl(r.txHash)} target="_blank" rel="noreferrer" className="xlink justify-self-end text-ink-2" aria-label="Transaction on Basescan">
                          tx
                          <IconExternal />
                        </a>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>
        </>
      )}

      <section className="mt-12" aria-labelledby="contracts-h">
        <h2 id="contracts-h" className="sec-label">
          Contracts on {NET_SHORT}
        </h2>
        <dl className="card rowlist overflow-hidden">
          {(
            [
              ["SandbagHub", addresses.hub],
              ["EventRegistry", addresses.registry],
              ["ResolutionCourt", addresses.court],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="grid items-center gap-x-4 gap-y-1 py-2.5 pr-2 pl-5 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
              <dt className="text-[13px] text-ink-2">{k}</dt>
              <dd className="num min-w-0 text-[13px] [overflow-wrap:anywhere]">
                <a href={addressUrl(v)} target="_blank" rel="noreferrer" className="link">
                  {v}
                </a>
              </dd>
              <dd className="hidden sm:block">
                <CopyButton value={v} label={`Copy ${k} address`} />
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}

/** Daily volume as pixel columns (gaps filled with empty days), then the numbers. */
function Daily({ daily }: { daily: Stats["daily"] }) {
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const last = Math.max(...daily.map((d) => d.day));
  const first = Math.max(Math.min(...daily.map((d) => d.day)), last - 29);
  const days = Array.from({ length: last - first + 1 }, (_, i) => byDay.get(first + i) ?? { day: first + i, trades: 0, volume: "0", newAccounts: 0 });
  const max = Math.max(1, ...days.map((d) => Number(d.volume)));
  return (
    <div className="card overflow-hidden">
      <figure className="px-5 pt-5 pb-4">
        <div className="vchart" role="img" aria-label={`Daily volume, ${isoDay(first)} to ${isoDay(last)}`}>
          {days.map((d) => {
            const v = Number(d.volume);
            return (
              <span key={d.day} className="vcol" title={`${isoDay(d.day)} · ${usd(d.volume)} · ${d.trades} trades`}>
                <i style={{ height: v > 0 ? `max(6px, ${((v / max) * 100).toFixed(1)}%)` : 0 }} />
              </span>
            );
          })}
        </div>
        <figcaption className="num mt-2 flex justify-between text-[11px] text-ink-3">
          <span>{isoDay(first)}</span>
          <span>max {usd(String(max))}</span>
          <span>{isoDay(last)}</span>
        </figcaption>
      </figure>
      <div className="thead grid grid-cols-[minmax(0,1fr)_64px_96px_56px] gap-4 border-y hair px-5 py-2.5 sm:grid-cols-4">
        <span>Day</span>
        <span className="text-right sm:text-left">Trades</span>
        <span className="text-right sm:text-left">Volume</span>
        <span className="text-right sm:text-left">New</span>
      </div>
      <div className="rowlist text-sm">
        {[...daily]
          .sort((a, b) => b.day - a.day)
          .map((d) => (
            <div key={d.day} className="num grid grid-cols-[minmax(0,1fr)_64px_96px_56px] gap-4 px-5 py-3 sm:grid-cols-4">
              <span>{isoDay(d.day)}</span>
              <span className="text-right sm:text-left">{d.trades}</span>
              <span className="text-right sm:text-left">{usd(d.volume)}</span>
              <span className="text-right text-ink-2 sm:text-left">{d.newAccounts}</span>
            </div>
          ))}
      </div>
    </div>
  );
}
