import { addresses, CHAIN_ID, INDEXER_URL } from "@/lib/config";

export default function AgentsPage() {
  const rows: [string, string][] = [
    ["GET /events", "Every earnings event with its ladder, prices, volume and reported figures."],
    ["GET /events/:id", "One event: markets, reported values, court assertions, trades."],
    ["GET /accounts/:address", "Positions, LP shares and trade history for a wallet."],
    ["GET /stats", "Totals and daily series computed from contract events."],
    ["POST /graphql", "The same data through GraphQL."],
  ];
  return (
    <main className="mx-auto max-w-[880px] px-5 py-10">
      <h1 className="font-display text-4xl font-medium tracking-[-0.03em]">For agents</h1>
      <p className="mt-3 text-ink-2">
        Everything the app does is a plain contract call, so an agent can read the ladder, price a view and trade without us.
        Quotes come from the hub itself (<code className="num">quoteBuy</code>, <code className="num">quoteSell</code>); every
        position is an ERC-6909 token with id <code className="num">marketId &lt;&lt; 1 | outcome</code>.
      </p>
      <h2 className="mt-10 mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">Read API</h2>
      <p className="num mb-3 text-xs text-ink-3">{INDEXER_URL}</p>
      <div className="divide-y divide-[var(--hair)] rounded-[var(--radius)] border hair text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[200px_1fr] gap-4 p-3">
            <code className="num">{k}</code>
            <span className="text-ink-2">{v}</span>
          </div>
        ))}
      </div>
      <h2 className="mt-10 mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">Contracts (chain {CHAIN_ID})</h2>
      <div className="num space-y-1 text-xs">
        <div>SandbagHub {addresses.hub}</div>
        <div>EventRegistry {addresses.registry}</div>
        <div>ResolutionCourt {addresses.court}</div>
        <div>Collateral {addresses.collateral}</div>
      </div>
      <h2 className="mt-10 mb-3 text-sm uppercase tracking-[0.08em] text-ink-3">Trading in three calls</h2>
      <pre className="num overflow-x-auto rounded-[var(--radius)] border hair p-4 text-xs leading-relaxed">{`// 1. price it
hub.quoteBuy(marketId, 1 /* YES */, 5_000_000 /* $5 */)  -> (tokensOut, priceAfter)
// 2. approve and buy
usdc.approve(hub, 5_000_000)
hub.buy(marketId, 1, 5_000_000, minOut, you)
// 3. after settlement
hub.redeem(marketId, you)`}</pre>
    </main>
  );
}
