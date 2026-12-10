# Proof: every claim is a link

All times UTC. Mainnet explorer: basescan.org. Testnet explorer: sepolia.basescan.org.

## Contracts on Base mainnet (verified, exact match on Sourcify)

| Contract | Address |
|---|---|
| EventRegistry | [0x1E02b29bFeBb93727e8CA1E6AE922746ed6DEC65](https://basescan.org/address/0x1E02b29bFeBb93727e8CA1E6AE922746ed6DEC65) |
| SandbagHub | [0x7d474B7c7f3b5a9850dc8AF2D8abB8ec7463cCF0](https://basescan.org/address/0x7d474B7c7f3b5a9850dc8AF2D8abB8ec7463cCF0) |
| ResolutionCourt | [0xb40A7d352b043c001Bdc00EDaa9D30162bb99105](https://basescan.org/address/0xb40A7d352b043c001Bdc00EDaa9D30162bb99105) |

Resolver (registry guardian, the only asserter): `0x84C30a4118B779B643C72F2FF59321E48e653769`.
Curator (owner): `0x33E7aa6638393fD73528816d17C50eDce4469a35`.

## Mainnet settlements from real 8-K filings

| Event | 8-K accepted by EDGAR | Asserted | Settled | Result |
|---|---|---|---|---|
| Lululemon FY2026 Q3 revenue | [0001397187-26-000149](https://www.sec.gov/Archives/edgar/data/1397187/000139718726000149/) at 21:08:38 | [21:10:39, $2.343B](https://basescan.org/tx/0xa9904357f0afd523504f1f4443ed3686db31d45524be49626d057bfe9dbd49e0) | [22:11:05](https://basescan.org/tx/0x2a1f1645428ea1f7cae5b3777677cda60542b6b79fb7be628c20a83a2c44afc5) | ≥ $2.31B YES · ≥ $2.32B YES · ≥ $2.37B NO |
| GameStop FY2026 Q3 revenue | [0001326380-26-000074](https://www.sec.gov/Archives/edgar/data/1326380/000132638026000074/) at 21:52:57 | [21:54:20, $746.0M](https://basescan.org/tx/0x55d526ee3aeedfc2a78a373f7cfd9aa1a8999b5d1a4131ec6e28900def48f0ec) | [22:55](https://basescan.org/tx/0x12c0fd6b9b4be79b86d48ff3b17ccb930b5f3c31c884ee8fc0b65ae4b1decb40) | ≥ $634M · ≥ $667M · ≥ $700M all YES |
| Chewy FY2026 Q3 revenue (Dec 9) | [0001628280-26-078019](https://www.sec.gov/Archives/edgar/data/1766502/000162828026078019/) at 12:05:17 | [12:06:41, $3.3751B](https://basescan.org/tx/0xa56d104234368650836fc3702e5b696a5ad8a96ee1196372d11b051777427788) | [13:06:48](https://basescan.org/tx/0x7debf009ad66582ee072e7c62ba022674abf98f96d913975d9fb5e2bfd5a6538) | ≥ $3.22B YES · ≥ $3.34B YES · ≥ $3.47B NO |
| Adobe FY2026 Q4 revenue (Dec 9) | [0000796343-26-000177](https://www.sec.gov/Archives/edgar/data/796343/000079634326000177/) at 21:05:50 | [21:07:23, $6.866B](https://basescan.org/tx/0x65b0b0c333e834dcdecf122fb4513b45a1f247f6d5706957f5b2364cc6465ef0) | [settled](https://basescan.org/tx/0x6ab0cf155f3336a4db867d1a0efa9238ae50303174121b8a8c61ace452a4fc3d) | ≥ $6.83B YES · ≥ $6.85B YES · ≥ $6.99B NO |
| Broadcom FY2026 Q4 revenue (Dec 9) | [0001730168-26-000089](https://www.sec.gov/Archives/edgar/data/1730168/000173016826000089/) at 21:17:56 | [21:19:49, $35.442B](https://basescan.org/tx/0xb656bfd408766f82922be478ac570f2e707fc4e37241eeddd8b65fdd15130eb4) | [settled](https://basescan.org/tx/0xf50f31e3567f70ffb0e9f7437bdd556e985d770c407feea82578ffa0bf31282b) | ≥ $34.8B YES · ≥ $35.5B NO · ≥ $36.2B NO |
| Planet Labs FY2027 Q3 revenue (Dec 10) | [0001193125-26-493171](https://www.sec.gov/Archives/edgar/data/1836833/000119312526493171/) at 21:05:17 | [21:06:22, $107.07M](https://basescan.org/tx/0xccd4589ca710740f8397692492e763890092f7edb97c7c0004551f93bd168967) | [settled](https://basescan.org/tx/0x60b5e670776ef17531e41a80e634fdbee91b2505af86813a7d798081b6f0d9cd) | ≥ $103M · ≥ $105M · ≥ $107M all YES |


Both readers (statement table and language model) agreed on every figure. Each assertion stores the evidence
bundle onchain as a data URI (accession, exhibit SHA-256, quoted row) together with its hash. Nobody disputed
either one within the one-hour window.

## Testnet: the full loop on demand

- AMD FY2026 Q3 replay (Base Sepolia, event #8), settled from 8-K 0000002488-26-000188 at $13.377B:
  - [asserted](https://sepolia.basescan.org/tx/0x4f484d87b74a86f3274d2fc08c5906515bac9d7871c02b49f3f8c637bdcf2e7f)
  - [settled](https://sepolia.basescan.org/tx/0x13ce2314d30bcd61c5537a9442ff2bbc8e0b89965a1fae8d3dbb9b73091879bf)
- Anyone can start another replay from https://sandbag-testnet.vercel.app/markets.

### A disputed data point, escalated to UMA's live oracle (Base Sepolia, Dec 9)
We disputed a correct assertion on purpose and escalated it to UMA's Optimistic Oracle V3, to show the whole path on a
live network. The data point is the AMD FY2026 Q3 replay, event #11.

| Step | Time (UTC) | Transaction |
|---|---|---|
| Resolver asserts $13.377B from 8-K 0000002488-26-000188 | 11:51 | [assert](https://sepolia.basescan.org/tx/0x0237159ade2232b2eb81a10990d19815fc9ed86893129ac84459c4a0632c3b06) |
| Someone disputes it in the challenge window | 11:51 | [dispute](https://sepolia.basescan.org/tx/0x4a4ab0c928be97b836b804c81348cabfc464328bf08c01cc668628c306c7ea4f) |
| Someone escalates it to UMA, claiming the figure is not what the 8-K reports | 11:51 | [escalate](https://sepolia.basescan.org/tx/0xf1c9d661e0b0d2c416b9027f415aafb91c2c1339532cb007e44a3ac1c6506ba9) (UMA assertion `0xb07ef1c7…`) |
| The resolver flags it for a human ("contest on UMA if the figures are right") | 11:56 | log |
| Nobody contests on UMA within its liveness. The resolver settles UMA's assertion, and UMA's callback makes the court reject the figure. Nothing is settled. | 11:56 | [settleAssertion](https://sepolia.basescan.org/tx/0x2a6aea0ad8ccc0ad8882e747e26c466cbb7d2798432cc7993e70055e55dd71f2) |
| The resolver refuses to post the same rejected figure again and asks for a human | 11:57 | log |

This shows the design and its honest limit:
- An escalation can only stop a figure from settling. It can never install a different one.
- An uncontested escalation of a correct figure delays the event. If no human re-asserts, the event is voided at its
  deadline and every position redeems at 0.50.
- On mainnet that escalation costs the escalator UMA's 500 USDC bond.

## Self-audit before mainnet

The pre-mainnet review found four critical issues in the first court design, and all four are fixed:
- an asserter could dispute its own answer;
- an asserter could choose which metrics existed;
- an asserter could pad the list past Base's gas cap;
- UMA on Base rejects the default identifier.

It also found an LP fee-accounting bug, which is fixed too.

Each finding has a regression test in `contracts/test/audit/`. The court change is commit `3733f28`.
