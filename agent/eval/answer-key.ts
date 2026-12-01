// Answer key from XBRL companyfacts: the value the company itself tagged in
// the 10-Q / 10-K for the same fiscal period, matched by period end date and
// by the accession of that periodic report.

import type { CompanyFacts, XbrlFact } from "../src/edgar/client.js";

export const REVENUE_CONCEPTS = [
  "RevenuesNetOfInterestExpense",
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet",
  "SalesRevenueGoodsNet",
  "SalesRevenueServicesNet",
] as const;

export const EPS_CONCEPTS = ["EarningsPerShareDiluted", "IncomeLossFromContinuingOperationsPerDilutedShare"] as const;

export interface KeyValue {
  value: number;
  concept: string;
  accn: string;
  derived?: string;
  /** Other revenue concepts tagged for the same period, for transparency. */
  alternatives?: { concept: string; value: number }[];
}

export interface AnswerKey {
  fiscalPeriod: string | null; // from the filing's own fy/fp
  REVENUE: KeyValue | null;
  EPS_GAAP_DILUTED: KeyValue | null;
}

const DAY = 86_400_000;
const days = (f: XbrlFact) => (f.start ? (Date.parse(f.end) - Date.parse(f.start)) / DAY : 0);
const isQuarter = (f: XbrlFact) => days(f) >= 80 && days(f) <= 125; // 12–17 week quarters included
const isYear = (f: XbrlFact) => days(f) >= 350 && days(f) <= 380;
const isNineMonths = (f: XbrlFact) => days(f) >= 250 && days(f) <= 290;

function factsFor(facts: CompanyFacts, concept: string, unit: string): XbrlFact[] {
  return facts.facts["us-gaap"]?.[concept]?.units?.[unit] ?? [];
}

function quarterFact(rows: XbrlFact[], accn: string, end: string): XbrlFact | null {
  const own = rows.filter((f) => f.end === end && isQuarter(f));
  return own.find((f) => f.accn === accn) ?? own.sort((a, b) => a.filed.localeCompare(b.filed))[0] ?? null;
}

/** Q4 = fiscal year − nine-month year-to-date, both as originally filed. */
function derivedQ4(rows: XbrlFact[], accn: string, end: string): { value: number; accn: string } | null {
  const fy = rows.find((f) => f.accn === accn && f.end === end && isYear(f));
  if (!fy?.start) return null;
  const ytd = rows
    .filter((f) => f.start === fy.start && isNineMonths(f) && f.form.startsWith("10-Q"))
    .sort((a, b) => a.filed.localeCompare(b.filed))[0];
  if (!ytd) return null;
  return { value: fy.val - ytd.val, accn };
}

export function answerKey(facts: CompanyFacts, accn: string, periodEnd: string): AnswerKey {
  let fiscalPeriod: string | null = null;
  const setPeriod = (f: XbrlFact | undefined) => {
    if (!fiscalPeriod && f && f.fy && f.fp) fiscalPeriod = `FY${f.fy}${f.fp === "FY" ? "Q4" : f.fp}`;
  };

  let revenue: KeyValue | null = null;
  const alternatives: { concept: string; value: number }[] = [];
  for (const concept of REVENUE_CONCEPTS) {
    const rows = factsFor(facts, concept, "USD");
    const q = quarterFact(rows, accn, periodEnd);
    if (q) {
      alternatives.push({ concept, value: q.val });
      setPeriod(rows.find((f) => f.accn === accn));
      if (!revenue) revenue = { value: q.val, concept, accn: q.accn };
      continue;
    }
    const d = derivedQ4(rows, accn, periodEnd);
    if (d) {
      alternatives.push({ concept, value: d.value });
      setPeriod(rows.find((f) => f.accn === accn));
      if (!revenue) revenue = { value: d.value, concept, accn: d.accn, derived: "fiscal year minus nine-month YTD" };
    }
  }
  if (revenue && alternatives.length > 1) revenue.alternatives = alternatives;

  let eps: KeyValue | null = null;
  for (const concept of EPS_CONCEPTS) {
    const rows = factsFor(facts, concept, "USD/shares");
    const q = quarterFact(rows, accn, periodEnd);
    if (q) {
      setPeriod(rows.find((f) => f.accn === accn));
      eps = { value: q.val, concept, accn: q.accn };
      break;
    }
  }
  if (!fiscalPeriod) {
    for (const unit of Object.values(facts.facts["us-gaap"] ?? {})) {
      const f = Object.values(unit.units).flat().find((x) => x.accn === accn && x.end === periodEnd && x.fy && x.fp);
      if (f) {
        setPeriod(f);
        break;
      }
    }
  }
  return { fiscalPeriod, REVENUE: revenue, EPS_GAAP_DILUTED: eps };
}
