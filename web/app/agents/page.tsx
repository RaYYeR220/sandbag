import { addresses, addressUrl, CHAIN_ID, INDEXER_URL, NET_SHORT } from "@/lib/config";
import { CopyButton } from "@/components/controls";
import { PageHead } from "@/components/ui";

const SNIPPET = `// 1. price it: returns (tokensOut, priceAfter)
hub.quoteBuy(marketId, 1 /* YES */, 5_000_000 /* $5 */)

// 2. approve and buy
usdc.approve(hub, 5_000_000)
hub.buy(marketId, 1, 5_000_000, minOut, you)

// 3. after settlement
hub.redeem(marketId, you)`;

/** Light syntax colouring for the snippet: comments muted, hub calls in blue. */
function Highlighted({ code }: { code: string }) {
  return (
    <>
      {code.split("\n").map((line, i) => {
        const at = line.indexOf("//");
        const body = at >= 0 ? line.slice(0, at) : line;
        const comment = at >= 0 ? line.slice(at) : "";
        const parts = body.split(/(\.(?:quoteBuy|buy|redeem|approve)(?=\())/);
        return (
          <span key={i} className="block min-h-6">
            {parts.map((p, j) =>
              /^\.(quoteBuy|buy|redeem)$/.test(p) ? (
                <span key={j}>
                  .<span className="text-blue">{p.slice(1)}</span>
                </span>
              ) : (
                <span key={j}>{p}</span>
              ),
            )}
            {comment && <span className="text-ink-3">{comment}</span>}
          </span>
        );
      })}
    </>
  );
}

export default function AgentsPage() {
  const rows: [string, string, string][] = [
    ["GET", "/events", "Every earnings event with its ladder, prices, volume and reported figures."],
    ["GET", "/events/:id", "One event: markets, reported values, court assertions, trades."],
    ["GET", "/accounts/:address", "Positions, LP shares and trade history for a wallet."],
    ["GET", "/stats", "Totals and daily series computed from contract events."],
    ["POST", "/graphql", "The same data through GraphQL."],
  ];
  return (
    <main className="wrap page">
      <PageHead
        eyebrow="For agents"
        title="Built for agents, too."
        lead={
          <>
            Everything the app does is a plain contract call, so an agent can read the ladder, price a view and trade without us.
            Quotes come from the hub itself (<code className="ic">quoteBuy</code>, <code className="ic">quoteSell</code>); every
            position is an ERC-6909 token with id <code className="ic">marketId &lt;&lt; 1 | outcome</code>.
          </>
        }
      />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section className="min-w-0" aria-labelledby="api-h">
          <h2 id="api-h" className="sec-label">
            Read API
          </h2>
          <div className="card overflow-hidden text-sm">
            <div className="flex items-center justify-between gap-3 border-b hair py-1.5 pr-1.5 pl-5">
              <span className="num min-w-0 truncate text-[13px] text-ink">{INDEXER_URL}</span>
              <CopyButton value={INDEXER_URL} label="Copy API base URL" />
            </div>
            <div className="rowlist">
              {rows.map(([verb, path, v]) => (
                <div key={path} className="grid gap-1.5 px-5 py-3.5 sm:grid-cols-[220px_minmax(0,1fr)] sm:gap-4">
                  <code className="num text-[13px] whitespace-nowrap">
                    <span className="inline-block w-[42px] text-blue">{verb}</span>
                    {path}
                  </code>
                  <span className="text-ink-2">{v}</span>
                </div>
              ))}
            </div>
          </div>

          <h2 className="sec-label mt-10">Trading in three calls</h2>
          <div className="code">
            <div className="code-h">
              <span>hub · {NET_SHORT}</span>
              <CopyButton value={SNIPPET} label="Copy code" />
            </div>
            <pre className="app-pre">
              <code>
                <Highlighted code={SNIPPET} />
              </code>
            </pre>
          </div>
        </section>
        <section className="min-w-0" aria-labelledby="contracts-h">
          <h2 id="contracts-h" className="sec-label">
            Contracts (chain {CHAIN_ID})
          </h2>
          <dl className="card rowlist overflow-hidden">
            {(
              [
                ["SandbagHub", addresses.hub],
                ["EventRegistry", addresses.registry],
                ["ResolutionCourt", addresses.court],
                ["Collateral", addresses.collateral],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-3 pr-2 pl-5">
                <dt className="col-start-1 row-start-1 text-[13px] text-ink-2">{k}</dt>
                <dd className="num col-start-1 row-start-2 mt-1 min-w-0 text-[12px] [overflow-wrap:anywhere]">
                  <a href={addressUrl(v)} target="_blank" rel="noreferrer" className="link">
                    {v}
                  </a>
                </dd>
                <dd className="col-start-2 row-span-2 row-start-1">
                  <CopyButton value={v} label={`Copy ${k} address`} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </main>
  );
}
