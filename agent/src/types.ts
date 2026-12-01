// Resolution record consumed by the Sandbag market contracts. The shape is a
// contract interface: change it only together with the on-chain consumer.

export const METRICS = [
  "REVENUE",
  "EPS_GAAP_DILUTED",
  "EPS_NONGAAP_DILUTED",
  "GUIDE_NEXTQ_REV_LOW",
  "GUIDE_NEXTQ_REV_HIGH",
] as const;

export type MetricKey = (typeof METRICS)[number];

export interface MetricValue {
  /** Decimal string in USD (EPS in dollars per share). Empty when the methods disagree: nothing is asserted. */
  value: string;
  /** value × 1e6 as an integer string; empty when not asserted. */
  scaled: string;
  /** Verbatim source row or sentence the value was read from. */
  quote: string;
  /** What each independent method read, as decimal strings. */
  methods: { table?: string; llm?: string };
  /** True only when both methods produced the same value. */
  agree: boolean;
}

export type ResolutionStatus = "AGREED" | "DISAGREE" | "MISSING";

export interface ResolutionRecord {
  ticker: string;
  cik: number;
  fiscalPeriod: string; // e.g. "FY2027Q2"
  accession: string;
  acceptanceDateTime: string;
  exhibitUrl: string;
  exhibitSha256: string;
  values: Partial<Record<MetricKey, MetricValue>>;
  status: ResolutionStatus;
}
