import { api, type Stats } from "@/lib/api";
import { addresses, addressUrl, CHAIN_ID, txUrl } from "@/lib/config";
import { shortAddr, usd, utc } from "@/lib/format";
import { PageHead } from "@/components/ui";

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
    <main className="wrap page">
      <PageHead
        eyebrow="Usage"
        title="Usage, from the chain"
        lead={`Every number on this page is computed from contract events on ${CHAIN_ID === 8453 ? "Base" : "Base Sepolia"}, not from a database we write to. Click any address to check it.`}
      />
      {!t ? (
        <p className="text-ink-2">The indexer is not reachable right now.</p>
      ) : (
        <>
          <div className="card grid grid-cols-2 gap-px overflow-hidden sm:grid-cols-4" style={{ background: "var(--sb-line)" }}>
            {[
              ["Wallets", t.accounts.toString()],
              ["Trades", t.trades.toString()],
              ["Volume", usd(t.volume)],
              ["Builder-code attributed", t.trades ? `${Math.round((t.attributedTrades / t.trades) * 100)}%` : "—"],
              ["Events", `${t.events} (${t.eventsSettled} settled)`],
              ["Markets", t.markets.toString()],
              ["Liquidity provided", usd(t.liquidityProvided)],
              ["Paid out", usd(t.redeemed)],
            ].map(([k, v], i) => (
              <div key={k} className="bg-ground p-6">
                <div className="label">{k}</div>
                <div className={`num mt-3 text-[26px] leading-none tracking-[-0.02em] ${i === 2 ? "text-blue" : "text-ink"}`}>{v}</div>
              </div>
            ))}
          </div>
          <section className="mt-12">
            <h2 className="sec-label">By day (UTC)</h2>
            <div className="card rowlist overflow-hidden text-sm">
              {s!.daily.map((d) => (
                <div key={d.day} className="num grid grid-cols-4 gap-4 px-5 py-3">
                  <span>{new Date(d.day * 86400 * 1000).toISOString().slice(0, 10)}</span>
                  <span>{d.trades} trades</span>
                  <span>{usd(d.volume)}</span>
                  <span className="text-ink-2">{d.newAccounts} new wallets</span>
                </div>
              ))}
            </div>
          </section>
          <section className="mt-12">
            <h2 className="sec-label">Latest trades</h2>
            <div className="card rowlist overflow-hidden text-sm">
              {s!.recent.map((r) => (
                <div key={r.id} className="num grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-4 px-5 py-3">
                  <a href={addressUrl(r.trader)} target="_blank" rel="noreferrer" className="link truncate">
                    {shortAddr(r.trader)}
                  </a>
                  <span>{usd(r.collateral)}</span>
                  <span className="text-ink-2">{utc(r.timestamp)}</span>
                  <a href={txUrl(r.txHash)} target="_blank" rel="noreferrer" className="link text-ink-2">
                    tx
                  </a>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
      <p className="num mt-12 text-xs leading-6 break-all text-ink-2">
        Hub <a href={addressUrl(addresses.hub)} className="link">{addresses.hub}</a> · Registry{" "}
        <a href={addressUrl(addresses.registry)} className="link">{addresses.registry}</a> · Court{" "}
        <a href={addressUrl(addresses.court)} className="link">{addresses.court}</a>
      </p>
    </main>
  );
}
