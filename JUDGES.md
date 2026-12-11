# Review Sandbag in 5 minutes

Sandbag runs earnings markets for tokenized stocks on Base. Each report gets a ladder of revenue strikes, and you
bet $1 on a line. Trading closes before the report. An agent then reads the SEC 8-K and settles every line, and
anyone can take its answer to UMA.

Demo video (2:29): https://youtu.be/-ozJRH9Cj1I

Track: **Programmable Stock Markets**, idea "Earnings prediction markets".

## 1. Watch a market settle from a real filing (2 min, no wallet)

1. Open https://sandbag-testnet.vercel.app/markets and press **Replay a print**.
   - This opens a short market on an earnings release that has already been filed (Base Sepolia, test dollars).
2. Trading closes after three minutes. The resolver then fetches the real 8-K from SEC EDGAR, reads the revenue
   twice and posts it onchain with the evidence. After a two-minute challenge window the market settles.
3. On the event page, open the evidence block:
   - the accession number, linked to sec.gov
   - the exhibit hash
   - the quoted row
   - both readers' figures
   - a check that the bundle matches the hash stored onchain

Signing in with a passkey (Base Account) lets you bet with free test dollars. Gas is sponsored on testnet.

## 2. See it work on mainnet (1 min)

- Live: https://sandbag-markets.vercel.app (USDC markets on Base mainnet).
- **Lululemon:** the 8-K was accepted at 21:08:38 UTC on Dec 8. The resolver posted $2.343B two minutes later
  and the market settled an hour later. [assert](https://basescan.org/tx/0xa9904357f0afd523504f1f4443ed3686db31d45524be49626d057bfe9dbd49e0) ·
  [settle](https://basescan.org/tx/0x2a1f1645428ea1f7cae5b3777677cda60542b6b79fb7be628c20a83a2c44afc5)
- **GameStop:** accepted at 21:52:57 UTC. The resolver asserted $746.0M 83 seconds later.
  [assert](https://basescan.org/tx/0x55d526ee3aeedfc2a78a373f7cfd9aa1a8999b5d1a4131ec6e28900def48f0ec) ·
  [settle](https://basescan.org/tx/0x12c0fd6b9b4be79b86d48ff3b17ccb930b5f3c31c884ee8fc0b65ae4b1decb40)
- Every transaction id is in [PROOF.md](PROOF.md).

## 3. Check the claims (2 min)

- **Resolver accuracy:** 148 graded figures from 78 releases. 0 were asserted wrong, 5 were handed to a human. A
  single language-model pass got 21 wrong. See [agent/eval/results](agent/eval/results/README.md).
- **Contracts:** verified on Sourcify (mainnet addresses in the [README](README.md#contracts)).
  - `cd contracts && forge test` runs 53 tests, including invariants.
  - `RUN_FORK=true forge test --match-path "test/fork/*"` runs the court against UMA's live oracle on Base Sepolia
    (through the DVM) and on Base mainnet (real identifier whitelist and 500 USDC bond).
- **Disputes:** the court accepts answers only from the resolver. Anyone can dispute and escalate to UMA, and UMA
  can only reject an answer. Tests for each finding of our self-audit are in `contracts/test/audit/`.
- **What is real and what is not:** [CLAIMS.md](CLAIMS.md) and [MOCKS.md](MOCKS.md).
- **Rubric line by line:** [CHALLENGE_CHECKLIST.md](CHALLENGE_CHECKLIST.md).
