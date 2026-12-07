import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { eventSpec, type EventSpec, type MarketSpec } from "@sandbag/sdk";
import { getCompanyFacts, lookupCik, type CompanyFacts, type XbrlFact } from "../edgar/client.ts";
import { resolveEarnings } from "../resolver.ts";

/**
 * Draft an event spec for an upcoming earnings release. Every strike is tied to a primary source:
 *  - the company's own next-quarter revenue guidance from its previous earnings release, when it gives one in
 *    dollars (lower end, midpoint, upper end, upper end + 2%);
 *  - otherwise the year-ago quarter's revenue from its own 10-Q/10-K, grown by the last reported year-on-year rate
 *    and ±4/8 points around it.
 * Opening prices are only a starting point; trading moves them. Last reported quarter, 8 of 10 companies we
 * checked printed above the top of their own guidance range, which is where the defaults come from.
 * The draft is written to disk for review before anything goes onchain.
 */

const REVENUE_CONCEPTS = [
  "RevenuesNetOfInterestExpense",
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet",
];
const DAY = 86_400_000;

function quarterlyRevenue(facts: CompanyFacts): { end: string; value: number; accn: string; concept: string }[] {
  const out = new Map<string, { end: string; value: number; accn: string; concept: string }>();
  for (const concept of REVENUE_CONCEPTS) {
    const units = facts.facts["us-gaap"]?.[concept]?.units?.USD as XbrlFact[] | undefined;
    if (!units) continue;
    for (const f of units) {
      if (!f.start) continue;
      const days = (Date.parse(f.end) - Date.parse(f.start)) / DAY;
      if (days < 80 || days > 125) continue;
      if (!out.has(f.end)) out.set(f.end, { end: f.end, value: Number(f.val), accn: f.accn, concept });
    }
  }
  return [...out.values()].sort((a, b) => a.end.localeCompare(b.end));
}

function near(series: { end: string; value: number; accn: string }[], target: number, tolDays = 14) {
  return series.find((s) => Math.abs(Date.parse(s.end) - target) <= tolDays * DAY);
}

function baseStep(v: number): number {
  return v >= 1e10 ? 5e7 : v >= 1e9 ? 1e7 : 1e6;
}

/** Round a ladder to clean figures, refining the step until no two strikes collide. */
function roundLadder(values: number[]): number[] {
  let step = baseStep(Math.min(...values));
  for (;;) {
    const r = values.map((v) => Math.round(v / step) * step);
    if (new Set(r).size === r.length || step <= 1e5) return r;
    step /= 10;
  }
}

const fmt = (v: number) =>
  v >= 1e9
    ? `$${(v / 1e9).toFixed(v >= 1e10 ? 2 : 3).replace(/0+$/, "").replace(/\.$/, "")}B`
    : `$${(v / 1e6).toFixed(1).replace(/\.0$/, "")}M`;

function nextPeriod(label: string): string {
  const m = /^FY(\d{4})Q([1-4])$/.exec(label);
  if (!m) throw new Error(`bad fiscal period ${label}`);
  const fy = Number(m[1]);
  const q = Number(m[2]);
  return q === 4 ? `FY${fy + 1}Q1` : `FY${fy}Q${q + 1}`;
}

async function b20Address(ticker: string): Promise<{ address: string; symbol: string }> {
  const res = await fetch("https://api.coinbase.com/v1/tokenized-stocks?page_size=500");
  const json = (await res.json()) as { tokens: { symbol: string; contract_address: string }[] };
  const t = json.tokens.find((x) => x.symbol === `${ticker}c`);
  if (!t) throw new Error(`${ticker}c is not a Coinbase tokenized stock`);
  return { address: t.contract_address, symbol: t.symbol };
}

export interface DraftInput {
  ticker: string;
  /** report date (UTC calendar date) */
  reportDate: string;
  session: "AMC" | "BMO";
}

export async function draftSpec(input: DraftInput): Promise<{ spec: EventSpec; review: string[] }> {
  const review: string[] = [];
  const company = await lookupCik(input.ticker);
  const last = await resolveEarnings({ ticker: input.ticker });
  if (!last.inferredFiscalPeriod || !last.periodEnd) throw new Error("could not establish the last reported period");
  const period = nextPeriod(last.inferredFiscalPeriod);
  const estEnd = Date.parse(last.periodEnd) + 91 * DAY;
  const stock = await b20Address(input.ticker);
  const facts = await getCompanyFacts(company.cik);
  const series = quarterlyRevenue(facts);

  const markets: MarketSpec[] = [];
  const lo = last.record.values.GUIDE_NEXTQ_REV_LOW;
  const hi = last.record.values.GUIDE_NEXTQ_REV_HIGH;
  const lastRev = Number(last.record.values.REVENUE?.value ?? NaN);
  const src = `${input.ticker} earnings release, 8-K ${last.filing.accession} (${last.filing.filingDate})`;
  const raw: { v: number; p: number; basis: string }[] = [];
  const add = (v: number, p: number, why: string, quote?: string) =>
    raw.push({ v, p, basis: quote ? `${why}; source: ${src}: "${quote.slice(0, 220)}"` : why });
  const prior = near(series, estEnd - 364 * DAY);

  // 1) dollar range, or a single "approximately $X" figure
  let L: number | null = null;
  let H: number | null = null;
  const productOnly = [lo?.quote, hi?.quote].some((q) => q && /product revenue/i.test(q));
  if (productOnly) review.push("guidance is for product revenue, not total revenue: using the year-on-year ladder instead");
  if (lo?.agree && lo.value && !productOnly) {
    L = Number(lo.value);
    H = hi?.agree && hi.value ? Number(hi.value) : null;
    if (H === null && (!hi?.methods.llm || hi.methods.table === lo.value)) H = L; // point guidance
  }
  // 2) a growth range stated in percent ("expected to grow between 30% and 34%"), applied to the year-ago quarter
  const pctQuote = productOnly ? undefined : [lo?.quote, hi?.quote].find((q) => q && /grow/i.test(q) && /%/.test(q));
  const pct = pctQuote ? /(\d+(?:\.\d+)?)\s*%\s*(?:and|to|-|–)\s*(\d+(?:\.\d+)?)\s*%/.exec(pctQuote) : null;

  if (L !== null && H !== null) {
    const mid = (L + H) / 2;
    if (Number.isFinite(lastRev) && (mid < lastRev * 0.85 || mid > lastRev * 1.35)) {
      review.push(`guidance midpoint ${fmt(mid)} is far from last quarter's revenue ${fmt(lastRev)}: check it is total revenue for one quarter`);
    }
    const quote = lo!.quote || hi!.quote;
    if (L === H) {
      add(L * 0.98, 0.95, `2% below the company's guidance of approximately ${fmt(L)}`, quote);
      add(L, 0.85, `the company's own guidance (approximately ${fmt(L)})`, quote);
      add(L * 1.02, 0.6, `2% above the company's guidance`, quote);
      add(L * 1.04, 0.3, `4% above the company's guidance`, quote);
    } else {
      add(L, 0.95, `low end of the company's own guidance range`, quote);
      add(mid, 0.88, `midpoint of the company's own guidance range`, quote);
      add(H, 0.75, `top of the company's own guidance range`, quote);
      add(H * 1.02, 0.4, `2% above the top of the company's own range`, quote);
    }
  } else if (pct && prior) {
    const gLo = Number(pct[1]) / 100;
    const gHi = Number(pct[2]) / 100;
    const base = prior.value;
    review.push(`growth guidance ${pct[1]}%–${pct[2]}% applied to year-ago revenue ${fmt(base)} (accession ${prior.accn})`);
    const why = (g: number, what: string) =>
      `${what}: year-ago quarter revenue ${fmt(base)} (as filed, accession ${prior.accn}) grown ${(g * 100).toFixed(1)}%`;
    add(base * (1 + gLo), 0.95, why(gLo, "low end of the company's own growth guidance"), pctQuote);
    add(base * (1 + (gLo + gHi) / 2), 0.88, why((gLo + gHi) / 2, "midpoint of the company's own growth guidance"), pctQuote);
    add(base * (1 + gHi), 0.75, why(gHi, "top of the company's own growth guidance"), pctQuote);
    add(base * (1 + gHi + 0.02), 0.4, why(gHi + 0.02, "2 points above the top of the company's own growth guidance"), pctQuote);
  } else {
    const lastQ = near(series, Date.parse(last.periodEnd), 5);
    const lastPrior = lastQ ? near(series, Date.parse(lastQ.end) - 364 * DAY) : undefined;
    if (!prior || !lastQ || !lastPrior) throw new Error("no dollar guidance and no year-ago revenue to anchor strikes");
    const g = lastQ.value / lastPrior.value - 1;
    review.push(`no guidance; anchored on year-ago ${fmt(prior.value)} (accession ${prior.accn}) and last YoY growth ${(g * 100).toFixed(1)}%`);
    for (const [gr, p] of [
      [g - 0.04, 0.8],
      [g, 0.55],
      [g + 0.04, 0.3],
      [g + 0.08, 0.12],
    ] as const) {
      add(prior.value * (1 + gr), p, `year-ago quarter revenue ${fmt(prior.value)} (as filed, accession ${prior.accn}) grown ${(gr * 100).toFixed(1)}%`);
    }
  }

  const strikes = roundLadder(raw.map((r) => r.v));
  raw.forEach((r, i) =>
    markets.push({
      metric: "REVENUE",
      comparator: ">=",
      threshold: String(strikes[i]),
      label: `Revenue ≥ ${fmt(strikes[i]!)}`,
      basis: r.basis,
      openingProbability: r.p,
    }),
  );

  const [y, mo, d] = input.reportDate.split("-").map(Number) as [number, number, number];
  const at = (h: number, m = 0) => new Date(Date.UTC(y, mo - 1, d, h, m)).toISOString();
  const expected = input.session === "AMC" ? at(21, 5) : at(11, 30);
  const close = input.session === "AMC" ? at(20, 0) : at(10, 45);
  const deadline = new Date(Date.parse(expected) + 3 * DAY).toISOString();
  const maxDeadline = new Date(Date.parse(expected) + 14 * DAY).toISOString();

  const spec: EventSpec = eventSpec.parse({
    version: 1,
    event: {
      ticker: company.ticker,
      company: facts.entityName || company.title,
      cik: String(company.cik).padStart(10, "0"),
      fiscalPeriod: period,
      periodEnd: new Date(estEnd).toISOString().slice(0, 10),
      stock: { chainId: 8453, address: stock.address, symbol: stock.symbol },
    },
    schedule: { closeTime: close, expectedReportTime: expected, deadline, maxDeadline },
    source: {
      primary: `SEC EDGAR, Form 8-K Item 2.02 (Results of Operations and Financial Condition), Exhibit 99.1 earnings release filed by CIK ${company.cik}`,
      rule: `The first Item 2.02 8-K accepted by EDGAR after this event was created that reports the fiscal quarter ${period}; figures are taken from its condensed consolidated statement of operations for the three months ended in that quarter.`,
      fallback: `If the release omits a statement of operations, the Form 10-Q (or 10-K) for ${period}.`,
    },
    metrics: [
      {
        id: "REVENUE",
        definition: `Total revenue (or total net revenue / net sales, as labelled by the company) for the three months of fiscal ${period}, GAAP, in US dollars, as presented in the statement of operations.`,
        unit: "USD",
      },
    ],
    markets,
    rules: {
      missingMetric: "A market whose figure does not appear in the qualifying release resolves INVALID: every YES and NO position redeems at $0.50.",
      delay:
        "If no qualifying release is filed by the deadline, the curator may push the deadline back, with a public reason, but never past maxDeadline. If none is filed by then, anyone can void the event and every position redeems at $0.50.",
      dispute:
        "The Sandbag resolver asserts every listed figure to the court with an evidence bundle and a bond. Anyone can dispute within the challenge window by matching the bond, and anyone can then escalate to UMA's Optimistic Oracle V3 claiming the figures are not what the release reports; if UMA agrees, the assertion is rejected and nothing settles until a correct one is posted. An event not settled by its deadline is voided and every position redeems at 0.50.",
      invalid: "Trading closes before the scheduled release. If the company files early, trading is closed at once.",
    },
    notes: [`Strikes and opening prices drafted from ${src}.`],
  });
  return { spec, review };
}

export function writeSpec(spec: EventSpec, path: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(spec, null, 2) + "\n");
}
