# What is simulated, and where

| Thing | Real or simulated | Where |
|---|---|---|
| Mainnet collateral | Real USDC on Base | `SandbagHub` at `0x7d474B7c7f3b5a9850dc8AF2D8abB8ec7463cCF0` |
| Testnet collateral | **TestUSD**, an open-faucet token (100 per hour per address) | `contracts/src/testnet/TestUSD.sol`, Sepolia only |
| Mainnet settlement source | Real SEC EDGAR 8-K filings, read live by the resolver | `agent/src/ops/loop.ts` |
| Testnet replays | Real, already-filed 8-Ks; the market is opened after the filing. Allowed only off mainnet (`ALLOW_PAST_FILINGS`, ignored on chain 8453). | `web/app/api/demo/replay/route.ts` |
| Mainnet court windows | 1 USDC bond, 1 h challenge window, 2 h to escalate, 2 h UMA liveness | `contracts/deployments/8453.json`, `Deploy.s.sol` |
| Testnet court windows | No bond, minutes-long windows, so the full dispute path can be tried quickly | `contracts/deployments/84532.json` |
| UMA in unit tests | `MockOptimisticOracleV3` | `contracts/test/utils/` |
| UMA in fork tests | The live OOv3 on Base Sepolia (with its DVM stand-in) and on Base mainnet | `contracts/test/fork/UmaEscalation.fork.t.sol` |
| Landing hero and evidence card | A real settled event from the mainnet indexer. Falls back to the latest testnet replay, labelled "Testnet replay". Shows built-in DEMO content, labelled DEMO, only if neither indexer has one. | `web/lib/landing.ts` |
| Opening prices of each ladder | Set by the curator from the company's own guidance (or the year-ago quarter), cited per strike in the onchain spec | `agent/specs/base/*.json` |
| Claim in stock | Real swap through the KyberSwap aggregator. Offered only for stocks with a Base pool of at least $50k (today AVGOc and ORCLc). | `web/app/api/swap/route.ts` |
| Gas sponsorship | Real CDP paymaster on testnet. Mainnet is not sponsored yet. | `web/app/api/paymaster/route.ts` |
