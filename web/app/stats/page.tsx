import { api, type Stats } from "@/lib/api";
import { addresses, addressUrl, CHAIN_ID, txUrl } from "@/lib/config";
import { shortAddr, usd, utc } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function StatsPage() {
  let s: Stats | null = null;
  try {
    s = await api.stats();
  } catch {
    s = null;
  }
  const t = s?.totals;
  return (
    <main className="mx-auto max-w-[1080px] px-5 py-10">
      <h1 className="font-display text-4xl font-medium tracking-[-0.03em]">Usage, from the chain</h1>
      <p className="mt-2 max-w-[680px] text-ink-2">
        Every number on this page is computed from contract events on {CHAIN_ID === 8453 ? "Base" : "Base Sepolia"}, not from a
        database we write to. Click any address to check it.
      </p>
      {!t ? (
        <p className="mt-8 text-ink-3">The indexer is not reachable right now.</p>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius)] border hair bg-[var(--hair)] sm:grid-cols-4">
            {[
              ["Wallets", t.accounts.toString()],
              ["Trades", t.trades.toString()],
              ["Volume", usd(t.volume)],
              ["Builder-code attributed", t.trades ? `${Math.round((t.attributedTrades / t.trades) * 100)}%` : "—"],
              ["Events", `${t.events} (${t.eventsSettled} settled)`],
              ["Markets", t.markets.toString()],
              ["Liquidity provided", usd(t.liquidityProvided)],
              ["Paid out", usd(t.redeemed)],
            ].map(([k, v]) => (
              <div key={k} className="bg-ground p-5">
                <div className="text-xs text-ink-3">{k}</div>
                <div className="num mt-2 text-2xl">{v}</div>
              </div>
            ))}
          </div>
          <section className="mt-10">
            <h2 className="mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">By day (UTC)</h2>
            <div className="divide-y divide-[var(--hair)] text-sm">
              {s!.daily.map((d) => (
                <div key={d.day} className="num grid grid-cols-4 py-2">
                  <span>{new Date(d.day * 86400 * 1000).toISOString().slice(0, 10)}</span>
                  <span>{d.trades} trades</span>
                  <span>{usd(d.volume)}</span>
                  <span>{d.newAccounts} new wallets</span>
                </div>
              ))}
            </div>
          </section>
          <section className="mt-10">
            <h2 className="mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">Latest trades</h2>
            <div className="divide-y divide-[var(--hair)] text-sm">
              {s!.recent.map((r) => (
                <div key={r.id} className="num grid grid-cols-[1fr_auto_auto_auto] gap-4 py-2">
                  <a href={addressUrl(r.trader)} target="_blank" rel="noreferrer">
                    {shortAddr(r.trader)}
                  </a>
                  <span>{usd(r.collateral)}</span>
                  <span className="text-ink-3">{utc(r.timestamp)}</span>
                  <a href={txUrl(r.txHash)} target="_blank" rel="noreferrer" className="underline">
                    tx
                  </a>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
      <p className="num mt-10 text-xs text-ink-3">
        Hub <a href={addressUrl(addresses.hub)} className="underline">{addresses.hub}</a> · Registry{" "}
        <a href={addressUrl(addresses.registry)} className="underline">{addresses.registry}</a> · Court{" "}
        <a href={addressUrl(addresses.court)} className="underline">{addresses.court}</a>
      </p>
    </main>
  );
}
