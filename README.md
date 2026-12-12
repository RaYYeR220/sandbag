# Sandbag

**Earnings markets for tokenized stocks on Base.** Pick a line on a company's revenue ladder for $1. Trading closes
before the report. An agent reads the SEC 8-K and settles every line, and anyone can take its answer to UMA.

Companies sandbag: they guide low, then beat. Of 10 companies (one recent reported quarter each), **8 printed above
the top of their own revenue guidance** and 9 beat its midpoint ([data](web/lib/data/)). The guidance is not the
number. Sandbag prices the real one.

- **Demo video (2:29):** https://youtu.be/-ozJRH9Cj1I · submission post: https://x.com/BazydloMis57623/status/2131683986925551687
- **Live on Base mainnet:** https://sandbag-markets.vercel.app. Six reports have settled from their 8-Ks with nobody
  touching them (Lululemon, GameStop, Chewy, Adobe, Broadcom, Planet Labs; every transaction is in [PROOF.md](PROOF.md)).
  Open now: Oracle (Dec 14) and Micron (Dec 17).
- **Testnet demo:** https://sandbag-testnet.vercel.app ("Replay a print" opens a market on an already-filed release,
  and the resolver settles it from the real 8-K in about 7 minutes; watching needs no wallet)

**Judges:** start with [JUDGES.md](JUDGES.md) (5 minutes). Every claim is linked in [PROOF.md](PROOF.md) and tiered in [CLAIMS.md](CLAIMS.md); [MOCKS.md](MOCKS.md) lists what is simulated; [CHALLENGE_CHECKLIST.md](CHALLENGE_CHECKLIST.md) maps the brief to evidence.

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

## Contracts

| Contract | Base mainnet (verified on Sourcify) | Base Sepolia |
|---|---|---|
| EventRegistry | [`0x1E02b29bFeBb93727e8CA1E6AE922746ed6DEC65`](https://basescan.org/address/0x1E02b29bFeBb93727e8CA1E6AE922746ed6DEC65) | `0x5510eDE0d0047987D608D0192343c46FeFB88498` |
| SandbagHub | [`0x7d474B7c7f3b5a9850dc8AF2D8abB8ec7463cCF0`](https://basescan.org/address/0x7d474B7c7f3b5a9850dc8AF2D8abB8ec7463cCF0) | `0xEA4201251AdA882f05447667ebE5AAe025a0A334` |
| ResolutionCourt | [`0xb40A7d352b043c001Bdc00EDaa9D30162bb99105`](https://basescan.org/address/0xb40A7d352b043c001Bdc00EDaa9D30162bb99105) | `0xd59644c7C5D57D58eE54bEbF00769E852C3D6Db2` |
| Collateral | USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | TestUSD `0xb25503E5D8708D3612C8880c6C1B7246c58AC909` |

Mainnet court: 1 USDC bond, 1 h challenge window, 2 h to escalate, 2 h UMA liveness. Testnet court: no bond and
minute-scale windows, so a dispute can be tried end to end.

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
