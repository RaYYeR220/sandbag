import facts from "./data/facts-guidance-vs-print.json";

/**
 * Guidance vs print, 10 companies, one recent reported quarter each.
 * Guidance = the range in each company's previous earnings release (8-K Ex. 99.1); print = revenue from the next
 * 10-Q/10-K (XBRL). Copied verbatim from design/facts-guidance-vs-print.json; every count is computed from it.
 */

interface Pair {
  ticker: string;
  forPeriod: string;
  low: string;
  high: string;
  lowQuote: string;
  actual: number;
  actualAccn: string;
  releaseAccn: string;
}

/** Display only: cleaned quotes and compact range/print strings, keyed by ticker. Numbers come from the JSON. */
const SHOW: Record<string, { gs: string; ps: string; q: string; range?: [number, number] }> = {
  NVDA: { gs: "$89.18–92.82B", ps: "$96.22B", q: "Revenue is expected to be $91.0 billion, plus or minus 2%." },
  META: { gs: "$61–64B", ps: "$64.60B", q: "We expect third quarter 2026 total revenue to be in the range of $61-64 billion." },
  AVGO: {
    gs: "≈ $29.4B",
    ps: "$29.59B",
    q: "Third quarter fiscal year 2026 revenue guidance of approximately $29.4 billion, an increase of 84 percent from the prior year period.",
  },
  ADBE: { gs: "$6.67–6.72B", ps: "$6.76B", q: "Total revenue: $6.67 billion to $6.72 billion." },
  CRM: {
    gs: "$11.27–11.35B",
    ps: "$11.345B",
    q: "Initiates second quarter FY27 revenue guidance of $11.27 billion to $11.35 billion, up 10% - 11% Y/Y …",
  },
  PANW: {
    gs: "$3.300–3.310B",
    ps: "$3.445B",
    q: "Total revenue in the range of $3.300 billion to $3.310 billion, representing year-over-year growth of 33% to 34%.",
  },
  LULU: {
    gs: "$2.450–2.475B",
    ps: "$2.416B",
    q: "For the second quarter of 2026, the Company expects net revenue to be in the range of $2.450 billion to $2.475 billion, representing a decline of 3% to 2%.",
  },
  // The JSON stores AMD's point ($13.0B); the quote's ±$300M range is what we draw. Counts are unchanged either way.
  AMD: {
    gs: "$13.0B ± 0.3B",
    ps: "$13.377B",
    q: "For the third quarter of 2026, AMD expects revenue to be approximately $13 billion, plus or minus $300 million.",
    range: [12.7e9, 13.3e9],
  },
  PLTR: { gs: "$2.160–2.164B", ps: "$2.313B", q: "Revenue of between $2.160 – $2.164 billion." },
  CRWD: { gs: "$1,523–1,529M", ps: "$1,583M", q: "Total revenue: $1,523.2 - $1,529.2 million." },
};

export interface ProofRow {
  ticker: string;
  period: string;
  lo: number;
  hi: number;
  mid: number;
  actual: number;
  /** surprise vs midpoint, % */
  sur: number;
  above: boolean;
  below: boolean;
  gs: string;
  ps: string;
  quote: string;
  releaseAccn: string;
  actualAccn: string;
}

const fp = (s: string) => s.replace(/^FY\d\d(\d\d)Q(\d)$/, "FY$1 Q$2");

export const proofRows: ProofRow[] = (facts.pairs as Pair[]).map((p) => {
  const show = SHOW[p.ticker];
  const lo = show?.range?.[0] ?? Number(p.low);
  const hi = show?.range?.[1] ?? Number(p.high);
  // midpoint of the stated guidance (the JSON's own low/high), so AMD's mid stays $13.0B
  const mid = (Number(p.low) + Number(p.high)) / 2;
  return {
    ticker: p.ticker,
    period: fp(p.forPeriod),
    lo,
    hi,
    mid,
    actual: p.actual,
    sur: ((p.actual - mid) / mid) * 100,
    above: p.actual > hi,
    below: p.actual < lo,
    gs: show?.gs ?? `${p.low}–${p.high}`,
    ps: show?.ps ?? String(p.actual),
    quote: show?.q ?? p.lowQuote,
    releaseAccn: p.releaseAccn,
    actualAccn: p.actualAccn,
  };
});

export const proofCounts = {
  n: proofRows.length,
  above: proofRows.filter((r) => r.above).length,
  beat: proofRows.filter((r) => r.actual > r.mid).length,
  missed: proofRows.filter((r) => r.actual <= r.mid).length,
};
