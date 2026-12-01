// Renders eval/results/README.md from eval/results/resolution-eval.json.
// Every number in the README comes from the JSON.
//
//   pnpm eval:render

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(HERE, "results", "resolution-eval.json");
const README = join(HERE, "results", "README.md");

interface Tally {
  n: number;
  correct: number;
  wrong: number;
  abstain: number;
  accuracy: number;
  wrongRate: number;
  abstainRate: number;
  precision: number | null;
}

const SYSTEM_LABEL: Record<string, string> = {
  sandbag: "**Sandbag** (table ∧ LLM must agree)",
  table_only: "Table reader alone (ablation)",
  llm_only: "LLM reader alone (ablation)",
  naive_llm: "Baseline A: naive single-pass LLM",
  naive_llm_unit_repaired: "Baseline A with oracle unit repair (upper bound)",
  regex: "Baseline B: regex first match",
};

const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
const usd = (x: number | null | undefined, digits = 4) => (x === null || x === undefined ? "n/a" : `$${x.toFixed(digits)}`);

function tallyRow(name: string, t: Tally): string {
  return `| ${name} | ${t.n} | ${t.correct} | ${t.wrong} | ${t.abstain} | ${pct(t.accuracy)} | **${pct(t.wrongRate)}** | ${pct(t.abstainRate)} | ${pct(t.precision)} |`;
}

const TALLY_HEAD =
  "| System | n | correct | wrong | abstain | accuracy | wrong-assertion rate | abstain rate | precision when asserting |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|";

async function main() {
  const r = JSON.parse(await readFile(RESULTS, "utf8"));
  const systems = Object.keys(SYSTEM_LABEL);
  const out: string[] = [];

  out.push("# Resolution eval");
  out.push("");
  out.push(
    "Sandbag resolves earnings markets from the company's own SEC filing: the 8-K Item 2.02 press release (Exhibit 99.1). " +
      "A figure is asserted only when two independent readers return exactly the same value: a deterministic table reader and a language-model reader that must quote its source row verbatim. " +
      "Anything else is an abstention that goes to human review. This page grades that rule against the XBRL values the same companies later filed in their 10-Q/10-K.",
  );
  out.push("");
  out.push(`Generated ${r.generatedAt} from \`resolution-eval.json\` by \`eval/render.ts\`.`);
  out.push("");
  out.push("## Setup");
  out.push("");
  out.push(`- Cases: **${r.caseCount}** earnings releases (${r.setCounts.dev} development, ${r.setCounts.holdout} holdout), the last two reported quarters with a filed 10-Q/10-K for each company. All companies have Coinbase tokenized stocks on Base.`);
  out.push(`- Graded metrics: total revenue (${r.keyedCounts.REVENUE} cases with an XBRL key) and GAAP diluted EPS (${r.keyedCounts.EPS_GAAP_DILUTED} cases; fiscal-Q4 annual reports carry no quarterly EPS fact).`);
  out.push(`- Tolerance: revenue within $${(r.tolerance.REVENUE / 1e6).toFixed(1)}M (releases round to millions), EPS within $${r.tolerance.EPS_GAAP_DILUTED}.`);
  out.push(`- Model: \`${r.model}\` via Venice for both the Sandbag LLM reader and baseline A (baseline A gets the whole release, first ${r.naiveBaselineMaxChars.toLocaleString("en-US")} characters).`);
  out.push(
    `- Spend: ${usd(r.spend.thisRunUsd)} this run, ${usd(r.spend.allEvalRunsUsd)} across all eval runs (budget ${usd(r.spend.budgetUsd, 2)}); every call is cached, so reruns cost nothing. ` +
      `Uncached price of every call in this run: ${usd(r.spend.priceOfAllCallsIfUncachedUsd)}.`,
  );
  out.push(
    `- Latency (median per call, measured when the call was made): Sandbag LLM reader ${(r.latency.sandbagLlmMedianMs / 1000).toFixed(1)}s on ~${r.latency.sandbagPromptTokensMedian.toLocaleString("en-US")} prompt tokens; ` +
      `naive baseline ${(r.latency.naiveLlmMedianMs / 1000).toFixed(1)}s on ~${r.latency.naivePromptTokensMedian.toLocaleString("en-US")} tokens.`,
  );
  out.push("");
  out.push(
    "**Wrong-assertion rate** is the share of cases where a system asserted a value and the value was wrong. For a resolver that settles money onchain it is the number that matters; an abstention costs a human review, a wrong assertion pays the wrong side.",
  );
  out.push("");

  for (const [set, title] of [
    ["all", "All cases"],
    ["dev", "Development panel"],
    ["holdout", "Holdout panel (companies not inspected while the table reader was built)"],
  ] as const) {
    out.push(`## ${title}: revenue + GAAP diluted EPS`);
    out.push("");
    out.push(TALLY_HEAD);
    for (const s of systems) out.push(tallyRow(SYSTEM_LABEL[s]!, r.combined[set][s]));
    out.push("");
  }

  if (r.holdoutFirstRun) {
    const f = r.holdoutFirstRun;
    out.push("### Holdout, first run");
    out.push("");
    out.push(
      `The holdout panel was first run on ${f.generatedAt}, before any change it prompted. Afterwards one table-reader gap it exposed was fixed (the \"Net operating revenues\" caption) and the language-model reader's excerpt selection and prompt were revised and re-run on every case, holdout included, so the table above is no longer a clean out-of-sample number. The first run:`,
    );
    out.push("");
    out.push(TALLY_HEAD);
    for (const s of systems) if (f.combined[s]) out.push(tallyRow(SYSTEM_LABEL[s]!, f.combined[s]));
    out.push("");
  }

  out.push(
    "Baseline A is asked for revenue \"in US dollars\"; most of its misses are figures copied from a table in millions without the multiplier. The unit-repaired row forgives that by trying ×1e3/×1e6/×1e9 against the answer key, which no live resolver could do, so it is an upper bound for the naive approach.",
  );
  out.push("");

  out.push("## By metric (all cases)");
  out.push("");
  for (const m of ["REVENUE", "EPS_GAAP_DILUTED"]) {
    out.push(`### ${m}`);
    out.push("");
    out.push(TALLY_HEAD);
    for (const s of systems) out.push(tallyRow(SYSTEM_LABEL[s]!, r.summary.all[s][m]));
    out.push("");
  }

  out.push("## Traps");
  out.push("");
  const TRAP_TEXT: Record<string, string> = {
    gaap_vs_nongaap_eps: "GAAP and non-GAAP diluted EPS differ by 10% or more (hand-verified); graded on GAAP EPS",
    gaap_vs_nongaap_side_by_side: "GAAP, adjustment and non-GAAP columns side by side in one table; graded on GAAP EPS",
    net_sales_label: "Revenue captioned \"Net sales\", \"Net revenue\", \"Total net revenues\" or \"Net revenue - reported/managed\"",
    thousands: "Statements in thousands",
    recast_column: "Release carries restated or recast prior-period figures",
    q4_from_annual: "Fiscal Q4: the answer key is derived as annual minus nine-month YTD",
    statements_in_ex99_2: "Exhibit 99.1 is a one-page announcement; statements are in Exhibit 99.2",
    flat_text_statements: "Statements flattened into prose (slide deck or PDF conversion, no HTML tables)",
  };
  out.push("| Trap | Cases | Graded on | " + systems.map((s) => s.replace(/_/g, " ")).join(" | ") + " |");
  out.push("|---|---:|---|" + systems.map(() => "---").join("|") + "|");
  for (const [trap, t] of Object.entries(r.traps) as [string, { cases: string[]; metrics: string[]; systems: Record<string, Tally> }][]) {
    const cells = systems.map((s) => {
      const x = t.systems[s]!;
      return `${x.correct}✓ ${x.wrong}✗ ${x.abstain}–`;
    });
    out.push(`| ${TRAP_TEXT[trap] ?? trap} | ${t.cases.length} | ${t.metrics.join(", ")} | ${cells.join(" | ")} |`);
  }
  out.push("");
  out.push("✓ correct, ✗ wrong assertion, – abstained. Case lists per trap are in the JSON.");
  out.push("");

  out.push("## Hand-verified metrics (no XBRL key)");
  out.push("");
  out.push(
    "Non-GAAP EPS and next-quarter revenue guidance have no XBRL fact. A sample was checked by hand against the release text and recorded in `eval/manual-verification.json` with `manually_verified: true` (a null value means the release states no such figure; abstaining there counts as correct).",
  );
  out.push("");
  out.push("| Metric | Checked | Sandbag | Table reader alone | LLM reader alone |");
  out.push("|---|---:|---|---|---|");
  for (const [m, x] of Object.entries(r.manual) as [string, { checked: number; systems: Record<string, Tally> }][]) {
    const cell = (s: string) => {
      const t = x.systems[s]!;
      return `${t.correct}✓ ${t.wrong}✗ ${t.abstain}–`;
    };
    out.push(`| ${m} | ${x.checked} | ${cell("sandbag")} | ${cell("table_only")} | ${cell("llm_only")} |`);
  }
  out.push("");

  out.push("## Where Sandbag abstained or erred");
  out.push("");
  out.push(`Record status counts: ${Object.entries(r.statusCounts).map(([k, v]) => `${k} ${v}`).join(", ")} (status covers every metric found, including non-GAAP EPS and guidance).`);
  out.push("");
  out.push("| Case | Metric | Outcome | Table reader | LLM reader | XBRL key |");
  out.push("|---|---|---|---|---|---|");
  let any = false;
  for (const c of r.cases) {
    for (const m of ["REVENUE", "EPS_GAAP_DILUTED"]) {
      const o = c.outcomes.sandbag[m];
      if (o === null || o === "correct") continue;
      any = true;
      const v = c.record.values[m];
      out.push(`| ${c.id} | ${m} | ${o} | ${v?.methods?.table ?? "none"} | ${v?.methods?.llm ?? "none"} | ${c.key[m]?.value ?? "n/a"} |`);
    }
  }
  if (!any) out.push("| none | | | | | |");
  out.push("");

  out.push("## Answer key");
  out.push("");
  out.push(
    "XBRL `companyfacts` value from the 10-Q/10-K that covers the same period, matched on period end date and on that filing's accession, quarter-length duration only. " +
      "Revenue concept preference: `RevenuesNetOfInterestExpense` (banks), `Revenues`, `RevenueFromContractWithCustomerExcludingAssessedTax`, then older concepts; the concept used is recorded per case. " +
      "EPS uses `EarningsPerShareDiluted`. Fiscal Q4 revenue is derived as the annual value minus the nine-month year-to-date value from the Q3 10-Q.",
  );
  out.push("");
  await writeFile(README, out.join("\n"));
  console.log(`wrote ${README}`);
}

await main();
