// Fiscal calendar helpers: turn a period-end date into the company's own
// fiscal label ("FY2027Q2"), including companies that name a fiscal year by
// the calendar year in which it starts (many retailers).

import type { CompanyFacts } from "./client.js";

const DAY = 86_400_000;

function utc(date: string): number {
  return Date.parse(date + "T00:00:00Z");
}

function fyeDate(year: number, mmdd: string): number {
  const m = Number(mmdd.slice(0, 2));
  const d = Number(mmdd.slice(2, 4));
  return Date.UTC(year, m - 1, d);
}

/** Calendar year in which the fiscal year containing `periodEnd` ends, and the quarter index. */
export function fiscalQuarterOf(periodEnd: string, fiscalYearEnd: string): { fyEndYear: number; quarter: number } {
  const pe = utc(periodEnd);
  const y = new Date(pe).getUTCFullYear();
  // 52/53-week years drift a few days around the nominal year end.
  const ends = [y - 1, y, y + 1].map((yy) => ({ yy, t: fyeDate(yy, fiscalYearEnd) }));
  const end = ends.find((e) => e.t >= pe - 14 * DAY) ?? ends[2]!;
  const prev = fyeDate(end.yy - 1, fiscalYearEnd);
  const quarter = Math.min(4, Math.max(1, Math.round((pe - prev) / DAY / 91.31)));
  return { fyEndYear: end.yy, quarter };
}

/**
 * Offset between the company's fiscal-year number and the calendar year its
 * fiscal year ends in. Apple, Oracle, Walmart: 0. Retailers whose "fiscal
 * 2025" ends in early 2026: -1. XBRL fy tags are occasionally off by one in a
 * single filing, so the offset is the majority vote over recent reports.
 */
export function fiscalYearOffset(facts: CompanyFacts, fiscalYearEnd: string): number {
  const gaap = facts.facts["us-gaap"] ?? {};
  for (const concept of ["EarningsPerShareDiluted", "NetIncomeLoss", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "Assets"]) {
    const units = gaap[concept]?.units;
    if (!units) continue;
    const rows = Object.values(units)
      .flat()
      .filter((f) => (f.form === "10-K" || f.form === "10-Q") && f.fy);
    if (rows.length === 0) continue;
    // The as-filed current period of each report is the latest `end` within that accession.
    const byAccn = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const cur = byAccn.get(r.accn);
      if (!cur || r.end > cur.end) byAccn.set(r.accn, r);
    }
    const recent = [...byAccn.values()].sort((a, b) => b.end.localeCompare(a.end)).slice(0, 8);
    const votes = new Map<number, number>();
    for (const r of recent) {
      const off = r.fy! - fiscalQuarterOf(r.end, fiscalYearEnd).fyEndYear;
      votes.set(off, (votes.get(off) ?? 0) + 1);
    }
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) return best[0];
  }
  return 0;
}

export function fiscalPeriodLabel(periodEnd: string, fiscalYearEnd: string, offset: number): string {
  const { fyEndYear, quarter } = fiscalQuarterOf(periodEnd, fiscalYearEnd);
  return `FY${fyEndYear + offset}Q${quarter}`;
}

/** yyyymmdd period key from the table reader → ISO date, when it carries a day. */
export function periodKeyToDate(key: number | null): string | null {
  if (!key) return null;
  const y = Math.floor(key / 10000);
  const m = Math.floor((key % 10000) / 100);
  const d = key % 100;
  if (!y || !m || !d || m > 12 || d > 31) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
