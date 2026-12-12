# Challenge checklist

Base "Stocks Maxxing", **Programmable Stock Markets** track. The organiser's idea is "Earnings prediction markets".
Its "Show us" asks for "a delayed report or a disputed data point".

| What is asked or scored | Where to see it |
|---|---|
| Earnings prediction markets on tokenized stocks | Live on Base mainnet: https://sandbag-markets.vercel.app. Each market is tied to a Coinbase tokenized stock (GMEc, LULUc, CHWYc, AVGOc, ADBEc, PLc, ORCLc, MUc). |
| Uses Base's tokenized stocks | Every event names its B20 token in the onchain spec. Winners can take the payout in the stock itself where it trades on Base (AVGOc, ORCLc): `web/app/api/swap/route.ts`. |
| **A disputed data point** | A live run on Base Sepolia. Assert, dispute, escalate to UMA OOv3, UMA settles, court rejects: [PROOF.md](PROOF.md#a-disputed-data-point-escalated-to-umas-live-oracle-base-sepolia-dec-9). Fork tests run the same path against UMA on Base mainnet. Judges can dispute and escalate from any event page on testnet with no bond. |
| **A delayed report** | Each spec fixes the rule onchain before trading. The market waits for the first qualifying 8-K. The curator may extend the deadline (with a public reason) up to a maximum fixed in advance. Past that, the event is voided at 0.50 per position. GameStop filed 48 minutes after the expected time on Dec 8, and the market simply waited and settled 83 seconds after the filing ([PROOF.md](PROOF.md)). |
| Traction (real usage, verified onchain), 50% | Every trade carries the ERC-8021 Builder Code `bc_arvt09yk`. Live counts are at `https://base.34-178-35-192.sslip.io/stats` and `/stats` in the app. We report them as they are and never count our own test transactions. |
| Product (utility, creativity, execution), 25% | Settled from the filing in about 2 minutes. Two readers must agree (0 wrong in 148 graded figures). Terms are frozen onchain before trading. Gasless passkey bets. Claim in stock. Agents can trade too (`/agents`, read API). See [JUDGES.md](JUDGES.md). |
| Build in public, 25% | Public repo from day one: https://github.com/RaYYeR220/sandbag. Posts by @BazydloMis57623: [intro](https://x.com/BazydloMis57623/status/2127807470194069994) · [resolver eval + mainnet live](https://x.com/BazydloMis57623/status/2130216950450032862) · [five mainnet settlements](https://x.com/BazydloMis57623/status/2130962324018049071) · [submission with video](https://x.com/BazydloMis57623/status/2131683986925551687). |
| No US users | `web/proxy.ts` geo-blocks the United States. |
| Base Builder Code / attribution | `web/lib/config.ts` (dataSuffix capability for smart wallets, suffix appended for other wallets), counted by the indexer. |
