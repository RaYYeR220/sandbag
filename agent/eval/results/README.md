# Resolution eval

Sandbag resolves earnings markets from the company's own SEC filing: the 8-K Item 2.02 press release (Exhibit 99.1). A figure is asserted only when two independent readers return exactly the same value: a deterministic table reader and a language-model reader that must quote its source row verbatim. Anything else is an abstention that goes to human review. This page grades that rule against the XBRL values the same companies later filed in their 10-Q/10-K.

Generated 2026-12-01T14:17:43.448Z from `resolution-eval.json` by `eval/render.ts`.

## Setup

- Cases: **78** earnings releases (48 development, 30 holdout), the last two reported quarters with a filed 10-Q/10-K for each company. All companies have Coinbase tokenized stocks on Base.
- Graded metrics: total revenue (78 cases with an XBRL key) and GAAP diluted EPS (70 cases; fiscal-Q4 annual reports carry no quarterly EPS fact).
- Tolerance: revenue within $0.5M (releases round to millions), EPS within $0.005.
- Model: `mistral-small-3-2-24b-instruct` via Venice for both the Sandbag LLM reader and baseline A (baseline A gets the whole release, first 120,000 characters).
- Spend: $0.0000 this run, $0.1753 across all eval runs (budget $2.00); every call is cached, so reruns cost nothing. Uncached price of every call in this run: $0.1009.
- Latency (median per call, measured when the call was made): Sandbag LLM reader 8.3s on ~5,461 prompt tokens; naive baseline 2.5s on ~9,075 tokens.

**Wrong-assertion rate** is the share of cases where a system asserted a value and the value was wrong. For a resolver that settles money onchain it is the number that matters; an abstention costs a human review, a wrong assertion pays the wrong side.

## All cases: revenue + GAAP diluted EPS

| System | n | correct | wrong | abstain | accuracy | wrong-assertion rate | abstain rate | precision when asserting |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Sandbag** (table ∧ LLM must agree) | 148 | 143 | 0 | 5 | 96.6% | **0.0%** | 3.4% | 100.0% |
| Table reader alone (ablation) | 148 | 148 | 0 | 0 | 100.0% | **0.0%** | 0.0% | 100.0% |
| LLM reader alone (ablation) | 148 | 143 | 4 | 1 | 96.6% | **2.7%** | 0.7% | 97.3% |
| Baseline A: naive single-pass LLM | 148 | 127 | 21 | 0 | 85.8% | **14.2%** | 0.0% | 85.8% |
| Baseline A with oracle unit repair (upper bound) | 148 | 140 | 8 | 0 | 94.6% | **5.4%** | 0.0% | 94.6% |
| Baseline B: regex first match | 148 | 79 | 39 | 30 | 53.4% | **26.4%** | 20.3% | 67.0% |

## Development panel: revenue + GAAP diluted EPS

| System | n | correct | wrong | abstain | accuracy | wrong-assertion rate | abstain rate | precision when asserting |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Sandbag** (table ∧ LLM must agree) | 90 | 90 | 0 | 0 | 100.0% | **0.0%** | 0.0% | 100.0% |
| Table reader alone (ablation) | 90 | 90 | 0 | 0 | 100.0% | **0.0%** | 0.0% | 100.0% |
| LLM reader alone (ablation) | 90 | 90 | 0 | 0 | 100.0% | **0.0%** | 0.0% | 100.0% |
| Baseline A: naive single-pass LLM | 90 | 78 | 12 | 0 | 86.7% | **13.3%** | 0.0% | 86.7% |
| Baseline A with oracle unit repair (upper bound) | 90 | 87 | 3 | 0 | 96.7% | **3.3%** | 0.0% | 96.7% |
| Baseline B: regex first match | 90 | 48 | 26 | 16 | 53.3% | **28.9%** | 17.8% | 64.9% |

## Holdout panel (companies not inspected while the table reader was built): revenue + GAAP diluted EPS

| System | n | correct | wrong | abstain | accuracy | wrong-assertion rate | abstain rate | precision when asserting |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Sandbag** (table ∧ LLM must agree) | 58 | 53 | 0 | 5 | 91.4% | **0.0%** | 8.6% | 100.0% |
| Table reader alone (ablation) | 58 | 58 | 0 | 0 | 100.0% | **0.0%** | 0.0% | 100.0% |
| LLM reader alone (ablation) | 58 | 53 | 4 | 1 | 91.4% | **6.9%** | 1.7% | 93.0% |
| Baseline A: naive single-pass LLM | 58 | 49 | 9 | 0 | 84.5% | **15.5%** | 0.0% | 84.5% |
| Baseline A with oracle unit repair (upper bound) | 58 | 53 | 5 | 0 | 91.4% | **8.6%** | 0.0% | 91.4% |
| Baseline B: regex first match | 58 | 31 | 13 | 14 | 53.4% | **22.4%** | 24.1% | 70.5% |

### Holdout, first run

The holdout panel was first run on 2026-12-01T14:05:26.920Z, before any change it prompted. Afterwards one table-reader gap it exposed was fixed (the "Net operating revenues" caption) and the language-model reader's excerpt selection and prompt were revised and re-run on every case, holdout included, so the table above is no longer a clean out-of-sample number. The first run:

| System | n | correct | wrong | abstain | accuracy | wrong-assertion rate | abstain rate | precision when asserting |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Sandbag** (table ∧ LLM must agree) | 58 | 50 | 0 | 8 | 86.2% | **0.0%** | 13.8% | 100.0% |
| Table reader alone (ablation) | 58 | 56 | 0 | 2 | 96.5% | **0.0%** | 3.5% | 100.0% |
| LLM reader alone (ablation) | 58 | 53 | 4 | 1 | 91.4% | **6.9%** | 1.7% | 93.0% |
| Baseline A: naive single-pass LLM | 58 | 49 | 9 | 0 | 84.5% | **15.5%** | 0.0% | 84.5% |
| Baseline B: regex first match | 58 | 31 | 13 | 14 | 53.4% | **22.4%** | 24.1% | 70.5% |

Baseline A is asked for revenue "in US dollars"; most of its misses are figures copied from a table in millions without the multiplier. The unit-repaired row forgives that by trying ×1e3/×1e6/×1e9 against the answer key, which no live resolver could do, so it is an upper bound for the naive approach.

## By metric (all cases)

### REVENUE

| System | n | correct | wrong | abstain | accuracy | wrong-assertion rate | abstain rate | precision when asserting |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Sandbag** (table ∧ LLM must agree) | 78 | 76 | 0 | 2 | 97.4% | **0.0%** | 2.6% | 100.0% |
| Table reader alone (ablation) | 78 | 78 | 0 | 0 | 100.0% | **0.0%** | 0.0% | 100.0% |
| LLM reader alone (ablation) | 78 | 76 | 2 | 0 | 97.4% | **2.6%** | 0.0% | 97.4% |
| Baseline A: naive single-pass LLM | 78 | 58 | 20 | 0 | 74.4% | **25.6%** | 0.0% | 74.4% |
| Baseline A with oracle unit repair (upper bound) | 78 | 71 | 7 | 0 | 91.0% | **9.0%** | 0.0% | 91.0% |
| Baseline B: regex first match | 78 | 22 | 26 | 30 | 28.2% | **33.3%** | 38.5% | 45.8% |

### EPS_GAAP_DILUTED

| System | n | correct | wrong | abstain | accuracy | wrong-assertion rate | abstain rate | precision when asserting |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Sandbag** (table ∧ LLM must agree) | 70 | 67 | 0 | 3 | 95.7% | **0.0%** | 4.3% | 100.0% |
| Table reader alone (ablation) | 70 | 70 | 0 | 0 | 100.0% | **0.0%** | 0.0% | 100.0% |
| LLM reader alone (ablation) | 70 | 67 | 2 | 1 | 95.7% | **2.9%** | 1.4% | 97.1% |
| Baseline A: naive single-pass LLM | 70 | 69 | 1 | 0 | 98.6% | **1.4%** | 0.0% | 98.6% |
| Baseline A with oracle unit repair (upper bound) | 70 | 69 | 1 | 0 | 98.6% | **1.4%** | 0.0% | 98.6% |
| Baseline B: regex first match | 70 | 57 | 13 | 0 | 81.4% | **18.6%** | 0.0% | 81.4% |

## Traps

| Trap | Cases | Graded on | sandbag | table only | llm only | naive llm | naive llm unit repaired | regex |
|---|---:|---|---|---|---|---|---|---|
| Statements flattened into prose (slide deck or PDF conversion, no HTML tables) | 4 | REVENUE, EPS_GAAP_DILUTED | 8✓ 0✗ 0– | 8✓ 0✗ 0– | 8✓ 0✗ 0– | 5✓ 3✗ 0– | 7✓ 1✗ 0– | 2✓ 6✗ 0– |
| GAAP and non-GAAP diluted EPS differ by 10% or more (hand-verified); graded on GAAP EPS | 10 | EPS_GAAP_DILUTED | 10✓ 0✗ 0– | 10✓ 0✗ 0– | 10✓ 0✗ 0– | 10✓ 0✗ 0– | 10✓ 0✗ 0– | 8✓ 2✗ 0– |
| GAAP, adjustment and non-GAAP columns side by side in one table; graded on GAAP EPS | 1 | EPS_GAAP_DILUTED | 1✓ 0✗ 0– | 1✓ 0✗ 0– | 1✓ 0✗ 0– | 1✓ 0✗ 0– | 1✓ 0✗ 0– | 1✓ 0✗ 0– |
| Revenue captioned "Net sales", "Net revenue", "Total net revenues" or "Net revenue - reported/managed" | 18 | REVENUE | 18✓ 0✗ 0– | 18✓ 0✗ 0– | 18✓ 0✗ 0– | 14✓ 4✗ 0– | 17✓ 1✗ 0– | 6✓ 2✗ 10– |
| Fiscal Q4: the answer key is derived as annual minus nine-month YTD | 8 | REVENUE | 8✓ 0✗ 0– | 8✓ 0✗ 0– | 8✓ 0✗ 0– | 6✓ 2✗ 0– | 7✓ 1✗ 0– | 2✓ 3✗ 3– |
| Release carries restated or recast prior-period figures | 4 | REVENUE, EPS_GAAP_DILUTED | 8✓ 0✗ 0– | 8✓ 0✗ 0– | 8✓ 0✗ 0– | 6✓ 2✗ 0– | 7✓ 1✗ 0– | 5✓ 3✗ 0– |
| Exhibit 99.1 is a one-page announcement; statements are in Exhibit 99.2 | 2 | REVENUE, EPS_GAAP_DILUTED | 4✓ 0✗ 0– | 4✓ 0✗ 0– | 4✓ 0✗ 0– | 4✓ 0✗ 0– | 4✓ 0✗ 0– | 0✓ 4✗ 0– |
| Statements in thousands | 10 | REVENUE | 10✓ 0✗ 0– | 10✓ 0✗ 0– | 10✓ 0✗ 0– | 9✓ 1✗ 0– | 9✓ 1✗ 0– | 1✓ 3✗ 6– |

✓ correct, ✗ wrong assertion, – abstained. Case lists per trap are in the JSON.

## Hand-verified metrics (no XBRL key)

Non-GAAP EPS and next-quarter revenue guidance have no XBRL fact. A sample was checked by hand against the release text and recorded in `eval/manual-verification.json` with `manually_verified: true` (a null value means the release states no such figure; abstaining there counts as correct).

| Metric | Checked | Sandbag | Table reader alone | LLM reader alone |
|---|---:|---|---|---|
| EPS_NONGAAP_DILUTED | 15 | 14✓ 0✗ 1– | 15✓ 0✗ 0– | 14✓ 0✗ 1– |
| GUIDE_NEXTQ_REV_LOW | 11 | 11✓ 0✗ 0– | 11✓ 0✗ 0– | 10✓ 1✗ 0– |
| GUIDE_NEXTQ_REV_HIGH | 9 | 8✓ 0✗ 1– | 9✓ 0✗ 0– | 8✓ 0✗ 1– |

## Where Sandbag abstained or erred

Record status counts: AGREED 52, DISAGREE 26 (status covers every metric found, including non-GAAP EPS and guidance).

| Case | Metric | Outcome | Table reader | LLM reader | XBRL key |
|---|---|---|---|---|---|
| SNOW-FY2027Q1 | EPS_GAAP_DILUTED | abstain | -0.86 | none | -0.86 |
| BAC-FY2026Q3 | REVENUE | abstain | 29958000000 | 91788000000 | 29958000000 |
| BAC-FY2026Q3 | EPS_GAAP_DILUTED | abstain | 0.91 | 3.23 | 0.91 |
| BAC-FY2026Q2 | REVENUE | abstain | 31558000000 | 61830000000 | 31558000000 |
| BAC-FY2026Q2 | EPS_GAAP_DILUTED | abstain | 1.21 | 2.31 | 1.21 |

## Answer key

XBRL `companyfacts` value from the 10-Q/10-K that covers the same period, matched on period end date and on that filing's accession, quarter-length duration only. Revenue concept preference: `RevenuesNetOfInterestExpense` (banks), `Revenues`, `RevenueFromContractWithCustomerExcludingAssessedTax`, then older concepts; the concept used is recorded per case. EPS uses `EarningsPerShareDiluted`. Fiscal Q4 revenue is derived as the annual value minus the nine-month year-to-date value from the Q3 10-Q.
