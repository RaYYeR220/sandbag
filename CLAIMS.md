# Claims ledger

Every public statement about Sandbag, the evidence behind it, and how to reproduce it.

Each statement carries one tier:
- **REPRODUCIBLE**: you can rerun it from this repo.
- **VERIFIED-LIVE**: a transaction or deployed contract you can open.
- **MODELED**: computed from a model, not observed.
- **NOT-CLAIMED**: what we do not claim.

| Claim | Tier | Evidence | Reproduce |
|---|---|---|---|
| The resolver asserted 0 of 148 graded figures wrong (143 correct, 5 handed to a human), across 78 releases from 39 companies | REPRODUCIBLE | [agent/eval/results](agent/eval/results/README.md) | `pnpm --filter @sandbag/agent eval` (needs `SEC_USER_AGENT`, `VENICE_API_KEY`) |
| A single language-model pass over the same releases got 21 of 148 wrong (14.2%); regex got 39 wrong | REPRODUCIBLE | same | same |
| Of 10 companies (one recent reported quarter each), 8 printed above the top of their own revenue guidance and 9 beat its midpoint | REPRODUCIBLE | [web/lib/data/facts-guidance-vs-print.json](web/lib/data/facts-guidance-vs-print.json) (guidance quote and accession numbers per company) | open each cited 8-K |
| Lululemon (Dec 8) settled on Base mainnet from its 8-K: $2.343B, asserted 2 minutes after EDGAR accepted the filing | VERIFIED-LIVE | [PROOF.md](PROOF.md) | Basescan + EDGAR accession 0001397187-26-000149 |
| GameStop (Dec 8) settled on Base mainnet from its 8-K: $746.0M, asserted 83 s after EDGAR accepted the filing | VERIFIED-LIVE | [PROOF.md](PROOF.md) | Basescan + EDGAR accession 0001326380-26-000074 |
| Contracts on Base mainnet are verified (exact match) | VERIFIED-LIVE | Sourcify / Basescan links in [README](README.md#contracts) | `forge verify-contract … --verifier sourcify` |
| The court escalates to UMA's real OOv3 on Base mainnet (identifier `ASSERT_TRUTH2`, 500 USDC bond) and on Base Sepolia (through the DVM stand-in) | REPRODUCIBLE | `contracts/test/fork/UmaEscalation.fork.t.sol` | `RUN_FORK=true forge test --match-path "test/fork/*"` |
| 53 unit, fuzz, invariant and regression tests pass; 5 hub invariants hold over 8,192 random calls | REPRODUCIBLE | `contracts/test/` | `cd contracts && forge test` |
| Each finding of our pre-mainnet self-audit has a regression test | REPRODUCIBLE | `contracts/test/audit/` | `forge test --match-path "test/audit/*"` |
| Trades carry the app's ERC-8021 Builder Code | VERIFIED-LIVE | `/stats` on the indexer counts attributed trades; calldata ends with the suffix | Basescan input data of any trade |
| Passkey wallets trade without gas on testnet (CDP paymaster) | VERIFIED-LIVE | `web/app/api/paymaster/route.ts` | bet on sandbag-testnet with a Base Account |
| "Crowd's implied revenue" on an event page | MODELED | derived from the ladder's YES prices (`packages/sdk/src/math.ts`) | n/a |

## NOT-CLAIMED
- **No third-party audit.** The contracts had a self-audit only (findings and fixes in the commit history).
- **Single resolver.** The court accepts assertions only from it. The resolver can delay an event until it is voided
  (every position redeems at 0.50). It cannot push a wrong figure past a UMA escalation.
- **Escalating costs money on mainnet.** It costs UMA's 500 USDC bond, returned with a reward if UMA agrees.
- **Liquidity is thin.** Each mainnet market opened with 1 USDC of curator liquidity, so a $1 bet moves the price
  a lot.
- **Traction is small and reported as is.** See `/stats`. We do not count our own test transactions as users.
- **Mainnet gas is not sponsored.** Users pay their own (cents) until the CDP account has billing.
- **Claim in stock** works only where the stock has a deep pool on Base (today AVGOc and ORCLc). Its price check
  uses the aggregator's pricing plus an independent pool-depth check, not an oracle.
- **No US users.** The app geo-blocks the United States.
