# Sandbag

**Earnings markets for tokenized stocks on Base.** Pick a line on a company's revenue ladder for $1. Trading closes
before the report. An agent reads the SEC 8-K and settles every line, and anyone can take its answer to UMA.

Companies sandbag: they guide low, then beat. Of 10 companies (one recent reported quarter each), **8 printed above
the top of their own revenue guidance** and 9 beat its midpoint ([data](web/lib/data/)). The guidance is not the
number. Sandbag prices the real one.

- Testnet demo, no wallet funds needed: https://sandbag-testnet.vercel.app (Base Sepolia; "Replay a print" settles a
  past release in about 7 minutes)
- Base mainnet: https://sandbag-markets.vercel.app (in progress)

## How it works

1. **A spec, frozen onchain before trading.** Each report becomes an event whose full terms (source, metric
   definition, strikes, close time, deadline, dispute policy) are stored onchain as a data URI plus its hash. The
   event's metric list is registered once and every answer must state all of it.
2. **A ladder of strikes, priced by a pm-AMM.** "Revenue ≥ $X" markets, one per strike, binary YES/NO positions
   (ERC-6909) fully backed by USDC, priced by Paradigm's dynamic pm-AMM so liquidity thins as the report approaches.
3. **Settled from the filing.** After close, the resolver agent fetches the 8-K (Item 2.02, Exhibit 99.1) from SEC
   EDGAR and reads the figure twice, with a statement-table parser and with a language model that must quote the
   row it read. It asserts only if both agree, posting an evidence bundle (accession number, exhibit hash, quoted
   rows) onchain with a bond.
4. **Anyone can challenge.** During the challenge window anyone can dispute by matching the bond, and anyone can
   escalate to UMA's Optimistic Oracle V3, claiming the figures are not what the filing reports. If UMA agrees, the
   assertion is rejected and nothing settles until a correct one is posted. An event nobody settles by its
   deadline is voided and every position redeems at 0.50.
5. **Gasless and attributed.** Trades go through EIP-5792 batched calls from a Base Account (passkey smart wallet),
   with a paymaster where configured, and every transaction carries an ERC-8021 Builder Code suffix.

## The resolver, measured

78 earnings releases from 39 companies with Coinbase-tokenized stocks, 148 graded values (revenue and GAAP diluted
EPS, answer key from the later 10-Q/10-K XBRL):

| Reader | Wrong answers asserted |
|---|---|
| Sandbag (two readers must agree, otherwise abstain) | **0 of 148** (143 correct, 5 handed to a human) |
| Single language-model pass | 14.2% |
| Regex over the press release | 26.4% |

Details, traps and the holdout caveat: [agent/eval/results/README.md](agent/eval/results/README.md).

## Contracts (Base Sepolia, v2)

| Contract | Address |
|---|---|
| EventRegistry | `0x010F4c84002d54ECd4aFe99634E902A43384A96D` |
| SandbagHub | `0x14BFb679c7199B1f3acd8E9940589333DB1586E0` |
| ResolutionCourt | `0x2BD5cAca611a180408b15DE79796147779388E44` |
| TestUSD (testnet collateral) | `0xdd4EBBAB56622fDBA539d4437F34Fc823cEF5B32` |

Escalations go to UMA OOv3 (`0x0F7fC5E6482f096380db6158f978167b57388deE` on Sepolia, identifier `ASSERT_TRUTH`;
`0x2aBf1Bd76655de80eDB3086114315Eec75AF500c` on Base, identifier `ASSERT_TRUTH2`, 500 USDC minimum bond).

## Repository

| Path | What |
|---|---|
| `contracts/` | Foundry: GaussianMath, PmAmmMath, EventRegistry, SandbagHub, ResolutionCourt, deploy script. 52 unit, fuzz, invariant and regression tests, plus fork tests against UMA on Base Sepolia and Base mainnet (`RUN_FORK=true`) |
| `agent/` | EDGAR client, two-reader extraction, resolver loop, spec drafter and curator CLI, eval |
| `indexer/` | Ponder indexer and read API (`/stats`, `/events`, `/events/:id`, `/accounts/:address`) |
| `web/` | Next.js app: markets, event ladder and trade panel, evidence viewer, portfolio, stats |
| `packages/sdk/` | ABIs, deployments, spec schema and hashing, pricing helpers |
| `ops/` | VM provisioning and systemd units (one indexer and resolver per network) |

```sh
pnpm install
cd contracts && forge test            # contracts
pnpm --filter @sandbag/agent eval     # resolver eval (needs SEC_USER_AGENT and VENICE_API_KEY)
pnpm --filter web dev                 # app (NEXT_PUBLIC_CHAIN_ID, NEXT_PUBLIC_INDEXER_URL)
```

## Security and honest limits

- A self-audit before mainnet found that the first court design let an asserter dispute its own answer, choose
  which metrics existed, or pad the list past Base's gas cap, and that UMA on Base rejects the default identifier.
  The current court (only the resolver asserts, anyone escalates, UMA can only reject, fixed metric lists, pull
  bonds) has a regression test for each finding.
- The resolver is a single operator key. It cannot push a wrong figure past a UMA escalation, but it can delay an
  event until it is voided.
- On Base mainnet, escalating costs UMA's 500 USDC bond (returned with a reward if right). The court bond is
  1 USDC.
- The owner can close trading early and extend deadlines within each event's maximum; it cannot move user funds or
  change a market after creation.
- Testnet markets use TestUSD, a faucet token, as collateral.

Sandbag is an independent project built on Base. It is not affiliated with or endorsed by Base or Coinbase. Not
available to US persons. Not investment advice.

## License

MIT
