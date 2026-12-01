// Graded historical eval of the resolver against XBRL answer keys and two
// baselines. Writes eval/results/resolution-eval.json.
//
//   pnpm eval                      # all cases
//   pnpm eval -- --only NVDA-FY2027Q2,ORCL-FY2027Q1
//   pnpm eval -- --limit 2         # pilot
//   pnpm eval -- --no-llm          # deterministic methods only, no spend

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { secGetText, setMutableCacheTtl } from "../src/edgar/http.js";
import { resolveExhibit, type Resolution } from "../src/extract/resolve.js";
import {
  BudgetExceededError,
  DEFAULT_MODEL,
  ledgerSpend,
  modelPricing,
  setBudget,
  spentThisProcess,
  veniceBalanceUsd,
} from "../src/llm/venice.js";
import type { MetricKey } from "../src/types.js";
import { naiveLlm, regexBaseline, NAIVE_MAX_CHARS } from "./baselines.js";
import type { EvalCase } from "./select.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(HERE, "results", "resolution-eval.json");

export const SYSTEMS = ["sandbag", "table_only", "llm_only", "naive_llm", "naive_llm_unit_repaired", "regex"] as const;
export type System = (typeof SYSTEMS)[number];
export const KEYED_METRICS = ["REVENUE", "EPS_GAAP_DILUTED"] as const;
type KeyedMetric = (typeof KEYED_METRICS)[number];
export type Outcome = "correct" | "wrong" | "abstain";

/** $0.5M on revenue (releases round to millions), half a cent on EPS. */
const TOLERANCE: Record<string, number> = {
  REVENUE: 500_000,
  EPS_GAAP_DILUTED: 0.005,
  EPS_NONGAAP_DILUTED: 0.005,
  GUIDE_NEXTQ_REV_LOW: 500_000,
  GUIDE_NEXTQ_REV_HIGH: 500_000,
};

/** Metric each trap is graded on. */
export const TRAP_METRICS: Record<string, KeyedMetric[]> = {
  gaap_vs_nongaap_eps: ["EPS_GAAP_DILUTED"],
  recast_column: ["REVENUE", "EPS_GAAP_DILUTED"],
  net_sales_label: ["REVENUE"],
  thousands: ["REVENUE"],
  q4_from_annual: ["REVENUE"],
  statements_in_ex99_2: ["REVENUE", "EPS_GAAP_DILUTED"],
  flat_text_statements: ["REVENUE", "EPS_GAAP_DILUTED"],
  gaap_vs_nongaap_side_by_side: ["EPS_GAAP_DILUTED"],
};

export interface ManualCheck {
  caseId: string;
  metric: "EPS_NONGAAP_DILUTED" | "GUIDE_NEXTQ_REV_LOW" | "GUIDE_NEXTQ_REV_HIGH";
  /** Decimal USD, or null when the release does not state the figure in dollars. */
  value: string | null;
  quote: string;
  manually_verified: true;
}

function grade(pred: string | null | undefined, key: number | null | undefined, metric: string): Outcome | null {
  if (key === null || key === undefined) return null;
  if (pred === null || pred === undefined || pred === "") return "abstain";
  return Math.abs(Number(pred) - key) <= TOLERANCE[metric]! ? "correct" : "wrong";
}

function gradeManual(pred: string | null | undefined, truth: string | null, metric: string): Outcome {
  if (pred === null || pred === undefined || pred === "") return truth === null ? "correct" : "abstain";
  if (truth === null) return "wrong";
  return Math.abs(Number(pred) - Number(truth)) <= TOLERANCE[metric]! ? "correct" : "wrong";
}

interface Tally {
  n: number;
  correct: number;
  wrong: number;
  abstain: number;
  accuracy: number;
  wrongRate: number;
  abstainRate: number;
  precision: number | null; // correct / asserted
}

function tally(outcomes: (Outcome | null)[]): Tally {
  const o = outcomes.filter((x): x is Outcome => x !== null);
  const n = o.length;
  const correct = o.filter((x) => x === "correct").length;
  const wrong = o.filter((x) => x === "wrong").length;
  const abstain = o.filter((x) => x === "abstain").length;
  const r = (x: number) => (n ? Math.round((x / n) * 10000) / 10000 : 0);
  return {
    n,
    correct,
    wrong,
    abstain,
    accuracy: r(correct),
    wrongRate: r(wrong),
    abstainRate: r(abstain),
    precision: correct + wrong ? Math.round((correct / (correct + wrong)) * 10000) / 10000 : null,
  };
}

function args() {
  const a = process.argv.slice(2);
  const val = (k: string) => {
    const i = a.indexOf(k);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return {
    noLlm: a.includes("--no-llm"),
    only: val("--only")?.split(",").map((s) => s.trim()),
    limit: val("--limit") ? Number(val("--limit")) : undefined,
    budget: Number(val("--budget") ?? "2"),
    concurrency: Number(val("--concurrency") ?? "4"),
  };
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

async function main() {
  const opt = args();
  setMutableCacheTtl(Number.POSITIVE_INFINITY);
  const { cases: allCases } = JSON.parse(await readFile(join(HERE, "cases.json"), "utf8")) as { cases: EvalCase[] };
  const manual = JSON.parse(await readFile(join(HERE, "manual-verification.json"), "utf8").catch(() => "[]")) as ManualCheck[];
  let cases = allCases;
  if (opt.only) cases = cases.filter((c) => opt.only!.includes(c.id));
  if (opt.limit) cases = cases.slice(0, opt.limit);

  // Hard cap across every eval run, not just this process.
  const priorEvalSpend = await ledgerSpend("eval:");
  const remaining = Math.max(0, opt.budget - priorEvalSpend);
  setBudget(remaining);
  const balanceBefore = opt.noLlm ? null : await veniceBalanceUsd();
  const pricing = opt.noLlm ? null : await modelPricing(DEFAULT_MODEL);
  console.log(`cases=${cases.length} model=${DEFAULT_MODEL} priorEvalSpend=$${priorEvalSpend.toFixed(4)} remaining=$${remaining.toFixed(4)}`);

  const started = Date.now();
  const rows = await pool(cases, opt.noLlm ? 8 : opt.concurrency, async (c) => {
    const html = await secGetText(c.exhibitUrl);
    let res: Resolution;
    let naive: Awaited<ReturnType<typeof naiveLlm>> | null = null;
    let naiveError: string | undefined;
    res = await resolveExhibit(
      {
        ticker: c.ticker,
        cik: c.cik,
        fiscalPeriod: c.fiscalPeriod,
        accession: c.accession,
        acceptanceDateTime: c.acceptanceDateTime,
        exhibitUrl: c.exhibitUrl,
        exhibitSha256: c.exhibitSha256,
        html,
      },
      { llm: opt.noLlm ? false : { purpose: `eval:sandbag:${c.id}` } },
    );
    if (!opt.noLlm) {
      try {
        naive = await naiveLlm(res.doc, { purpose: `eval:naive:${c.id}` });
      } catch (err) {
        naiveError = err instanceof Error ? err.message : String(err);
        if (err instanceof BudgetExceededError) console.warn(naiveError);
      }
    }
    const regex = regexBaseline(res.doc);
    const v = res.record.values;
    const tableVal = (k: MetricKey) => v[k]?.methods.table ?? null;
    const llmVal = (k: MetricKey) => v[k]?.methods.llm ?? null;
    type Prediction = Record<string, string | null> & { REVENUE: string | null; EPS_GAAP_DILUTED: string | null };
    const predictions: Record<System, Prediction> = {
      sandbag: Object.fromEntries(Object.entries(v).map(([k, m]) => [k, m.agree ? m.value : null])) as never,
      table_only: Object.fromEntries(Object.keys(v).map((k) => [k, tableVal(k as MetricKey)])) as never,
      llm_only: Object.fromEntries(Object.keys(v).map((k) => [k, llmVal(k as MetricKey)])) as never,
      naive_llm: { ...(naive?.prediction ?? { REVENUE: null, EPS_GAAP_DILUTED: null }) },
      naive_llm_unit_repaired: { REVENUE: null, EPS_GAAP_DILUTED: null },
      regex: { ...regex },
    };
    for (const s of SYSTEMS) {
      predictions[s].REVENUE ??= null;
      predictions[s].EPS_GAAP_DILUTED ??= null;
    }
    const key = { REVENUE: c.key.REVENUE?.value ?? null, EPS_GAAP_DILUTED: c.key.EPS_GAAP_DILUTED?.value ?? null };
    // Upper bound for baseline A: forgive a missing thousands/millions/billions
    // multiplier whenever some multiplier would make the answer match the key.
    for (const m of KEYED_METRICS) {
      const raw = predictions.naive_llm[m];
      const k = key[m];
      if (raw === null || k === null) continue;
      const fixed = [1, 1e3, 1e6, 1e9].map((f) => Number(raw) * f).find((v) => Math.abs(v - k) <= TOLERANCE[m]!);
      predictions.naive_llm_unit_repaired[m] = fixed !== undefined ? String(fixed) : raw;
    }
    const outcomes = Object.fromEntries(
      SYSTEMS.map((s) => [s, Object.fromEntries(KEYED_METRICS.map((m) => [m, grade(predictions[s][m], key[m], m)]))]),
    ) as Record<System, Record<KeyedMetric, Outcome | null>>;

    const manualOutcomes = manual
      .filter((mc) => mc.caseId === c.id)
      .map((mc) => ({
        metric: mc.metric,
        truth: mc.value,
        outcomes: Object.fromEntries(
          (["sandbag", "table_only", "llm_only"] as const).map((s) => [s, gradeManual(predictions[s][mc.metric] ?? null, mc.value, mc.metric)]),
        ),
      }));

    const line = SYSTEMS.map((s) => `${s}:${KEYED_METRICS.map((m) => (outcomes[s][m] ?? "-")[0]).join("")}`).join(" ");
    console.log(`${c.id.padEnd(16)} ${res.record.status.padEnd(8)} ${line}`);
    return {
      id: c.id,
      set: c.set,
      ticker: c.ticker,
      fiscalPeriod: c.fiscalPeriod,
      periodEnd: c.periodEnd,
      accession: c.accession,
      exhibitUrl: c.exhibitUrl,
      periodicAccession: c.periodicAccession,
      periodicForm: c.periodicForm,
      traps: c.traps,
      key: c.key,
      record: res.record,
      predictions,
      outcomes,
      manual: manualOutcomes,
      detectedPeriodKey: res.diagnostics.table.periodKey,
      llmPeriodEnd: res.diagnostics.llm.periodEnd,
      diagnostics: res.diagnostics,
      naive: naive ? { call: naive.call, raw: naive.raw } : naiveError ? { error: naiveError } : null,
    };
  });

  const sets = {
    all: rows,
    dev: rows.filter((r) => r.set === "dev"),
    holdout: rows.filter((r) => r.set === "holdout"),
  };
  const summary = Object.fromEntries(
    Object.entries(sets).map(([name, rs]) => [
      name,
      Object.fromEntries(
        SYSTEMS.map((s) => [s, Object.fromEntries(KEYED_METRICS.map((m) => [m, tally(rs.map((r) => r.outcomes[s][m]))]))]),
      ),
    ]),
  );
  const combined = Object.fromEntries(
    Object.entries(sets).map(([name, rs]) => [
      name,
      Object.fromEntries(SYSTEMS.map((s) => [s, tally(rs.flatMap((r) => KEYED_METRICS.map((m) => r.outcomes[s][m])))])),
    ]),
  );

  const trapNames = [...new Set(rows.flatMap((r) => r.traps))].sort();
  const traps = Object.fromEntries(
    trapNames.map((t) => {
      const metrics = TRAP_METRICS[t] ?? KEYED_METRICS;
      const inTrap = rows.filter((r) => r.traps.includes(t));
      return [
        t,
        {
          metrics,
          cases: inTrap.map((r) => r.id),
          systems: Object.fromEntries(
            SYSTEMS.map((s) => [s, tally(inTrap.flatMap((r) => metrics.map((m) => r.outcomes[s][m as KeyedMetric])))]),
          ),
        },
      ];
    }),
  );

  const manualMetrics = ["EPS_NONGAAP_DILUTED", "GUIDE_NEXTQ_REV_LOW", "GUIDE_NEXTQ_REV_HIGH"] as const;
  const manualSummary = Object.fromEntries(
    manualMetrics.map((m) => {
      const checks = rows.flatMap((r) => r.manual.filter((x) => x.metric === m));
      return [
        m,
        {
          checked: checks.length,
          systems: Object.fromEntries(
            (["sandbag", "table_only", "llm_only"] as const).map((s) => [s, tally(checks.map((x) => x.outcomes[s] as Outcome))]),
          ),
        },
      ];
    }),
  );

  const calls = rows.flatMap((r) => [
    r.diagnostics.llm.costUsd !== undefined ? { kind: "sandbag", cost: r.diagnostics.llm.costUsd, cached: r.diagnostics.llm.cached, latency: r.diagnostics.llm.latencyMs ?? 0, tokens: r.diagnostics.llm.promptTokens ?? 0 } : null,
    r.naive?.call ? { kind: "naive", cost: r.naive.call.costUsd, cached: r.naive.call.cached, latency: r.naive.call.latencyMs, tokens: r.naive.call.promptTokens } : null,
  ]).filter((x): x is NonNullable<typeof x> => x !== null);
  const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]! : 0);
  const balanceAfter = opt.noLlm ? null : await veniceBalanceUsd();

  const out = {
    generatedAt: new Date().toISOString(),
    model: opt.noLlm ? null : DEFAULT_MODEL,
    pricingUsdPerMTokens: pricing ? { input: pricing.inUsdPerM, output: pricing.outUsdPerM } : null,
    tolerance: TOLERANCE,
    naiveBaselineMaxChars: NAIVE_MAX_CHARS,
    caseCount: rows.length,
    setCounts: { dev: sets.dev.length, holdout: sets.holdout.length },
    keyedCounts: Object.fromEntries(KEYED_METRICS.map((m) => [m, rows.filter((r) => r.key[m] !== null).length])),
    spend: {
      budgetUsd: opt.budget,
      thisRunUsd: Math.round(spentThisProcess() * 1e6) / 1e6,
      allEvalRunsUsd: Math.round((await ledgerSpend("eval:")) * 1e6) / 1e6,
      priceOfAllCallsIfUncachedUsd: Math.round(calls.reduce((s, c) => s + c.cost, 0) * 1e6) / 1e6,
      veniceBalanceBeforeUsd: balanceBefore,
      veniceBalanceAfterUsd: balanceAfter,
    },
    latency: {
      sandbagLlmMedianMs: median(calls.filter((c) => c.kind === "sandbag").map((c) => c.latency)),
      naiveLlmMedianMs: median(calls.filter((c) => c.kind === "naive").map((c) => c.latency)),
      sandbagPromptTokensMedian: median(calls.filter((c) => c.kind === "sandbag").map((c) => c.tokens)),
      naivePromptTokensMedian: median(calls.filter((c) => c.kind === "naive").map((c) => c.tokens)),
      wallClockMs: Date.now() - started,
    },
    holdoutFirstRun: JSON.parse(await readFile(join(HERE, "results", "holdout-first-run.json"), "utf8").catch(() => "null")),
    statusCounts: rows.reduce<Record<string, number>>((acc, r) => ((acc[r.record.status] = (acc[r.record.status] ?? 0) + 1), acc), {}),
    summary,
    combined,
    traps,
    manual: manualSummary,
    cases: rows,
  };
  await mkdir(dirname(RESULTS), { recursive: true });
  await writeFile(RESULTS, JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  console.log(JSON.stringify({ combined: combined.all, spend: out.spend, latency: out.latency }, null, 2));
}

await main();

