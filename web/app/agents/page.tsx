import { addresses, CHAIN_ID, INDEXER_URL } from "@/lib/config";
import { PageHead } from "@/components/ui";

export default function AgentsPage() {
  const rows: [string, string][] = [
    ["GET /events", "Every earnings event with its ladder, prices, volume and reported figures."],
    ["GET /events/:id", "One event: markets, reported values, court assertions, trades."],
    ["GET /accounts/:address", "Positions, LP shares and trade history for a wallet."],
    ["GET /stats", "Totals and daily series computed from contract events."],
    ["POST /graphql", "The same data through GraphQL."],
  ];
  return (
    <main className="wrap page">
      <PageHead
        eyebrow="For agents"
        title="Built for agents, too."
        lead={
          <>
            Everything the app does is a plain contract call, so an agent can read the ladder, price a view and trade without us.
            Quotes come from the hub itself (<code className="num text-ink">quoteBuy</code>,{" "}
            <code className="num text-ink">quoteSell</code>); every position is an ERC-6909 token with id{" "}
            <code className="num text-ink">marketId &lt;&lt; 1 | outcome</code>.
          </>
        }
      />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section>
          <h2 className="sec-label">Read API</h2>
          <p className="num mb-3 text-xs break-all text-ink-2">{INDEXER_URL}</p>
          <div className="card rowlist overflow-hidden text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="grid gap-2 px-5 py-3.5 sm:grid-cols-[210px_minmax(0,1fr)] sm:gap-4">
                <code className="num">
                  <span className="text-blue">{k.split(" ")[0]}</span> {k.split(" ")[1]}
                </code>
                <span className="text-ink-2">{v}</span>
              </div>
            ))}
          </div>
          <h2 className="sec-label mt-10">Trading in three calls</h2>
          <pre className="num overflow-x-auto rounded-[12px] border hair bg-raise p-6 text-[13px] leading-6">
            <span className="text-ink-3">{"// 1. price it"}</span>
            {"\n"}
            hub.<span className="text-blue">quoteBuy</span>(marketId, 1 /* YES */, 5_000_000 /* $5 */)  -&gt; (tokensOut, priceAfter)
            {"\n"}
            <span className="text-ink-3">{"// 2. approve and buy"}</span>
            {"\n"}usdc.approve(hub, 5_000_000){"\n"}
            hub.<span className="text-blue">buy</span>(marketId, 1, 5_000_000, minOut, you){"\n"}
            <span className="text-ink-3">{"// 3. after settlement"}</span>
            {"\n"}
            hub.<span className="text-blue">redeem</span>(marketId, you)
          </pre>
        </section>
        <section>
          <h2 className="sec-label">Contracts (chain {CHAIN_ID})</h2>
          <dl className="card rowlist overflow-hidden text-xs">
            {(
              [
                ["SandbagHub", addresses.hub],
                ["EventRegistry", addresses.registry],
                ["ResolutionCourt", addresses.court],
                ["Collateral", addresses.collateral],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="px-5 py-3">
                <dt className="label">{k}</dt>
                <dd className="num mt-1 break-all text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </main>
  );
}
