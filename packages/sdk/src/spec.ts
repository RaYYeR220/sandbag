import { keccak256, stringToHex, type Hex } from "viem";
import { z } from "zod";

/**
 * The event spec is the full, human-readable contract of an earnings event: which company and period,
 * which figures decide which markets, where those figures come from, what happens if the report is late
 * or a figure is missing, and how a disputed number is settled. It is written once, hashed, and stored
 * onchain (as a data URI) in the registry before any market on the event can trade.
 */

export const METRIC_IDS = [
  "REVENUE",
  "EPS_GAAP_DILUTED",
  "EPS_NONGAAP_DILUTED",
  "GUIDE_NEXTQ_REV_LOW",
  "GUIDE_NEXTQ_REV_HIGH",
] as const;
export type MetricId = (typeof METRIC_IDS)[number];

const iso = z.string().datetime({ offset: true });
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/, "decimal string");

export const marketSpec = z.object({
  metric: z.enum(METRIC_IDS),
  comparator: z.literal(">="),
  /** Threshold in the metric's natural unit (USD, or USD per share), as a decimal string. */
  threshold: decimal,
  label: z.string().min(3),
  /** Where the strike comes from, e.g. the company's own guidance range from its prior 8-K. */
  basis: z.string().min(3),
  /** Opening YES probability, 0 < p < 1. */
  openingProbability: z.number().gt(0).lt(1),
});

export const eventSpec = z.object({
  version: z.literal(1),
  event: z.object({
    ticker: z.string(),
    company: z.string(),
    cik: z.string().regex(/^\d{10}$/),
    fiscalPeriod: z.string().regex(/^FY\d{4}Q[1-4]$/),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    stock: z.object({ chainId: z.number(), address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), symbol: z.string() }),
  }),
  schedule: z.object({
    closeTime: iso,
    expectedReportTime: iso,
    deadline: iso,
    maxDeadline: iso,
  }),
  source: z.object({
    primary: z.string(),
    rule: z.string(),
    fallback: z.string(),
  }),
  metrics: z
    .array(z.object({ id: z.enum(METRIC_IDS), definition: z.string().min(10), unit: z.enum(["USD", "USD/share"]) }))
    .min(1),
  markets: z.array(marketSpec).min(1),
  rules: z.object({
    missingMetric: z.string(),
    delay: z.string(),
    dispute: z.string(),
    invalid: z.string(),
  }),
  notes: z.array(z.string()).default([]),
});
export type EventSpec = z.infer<typeof eventSpec>;
export type MarketSpec = z.infer<typeof marketSpec>;

/** Deterministic JSON: object keys sorted at every level, no insignificant whitespace. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function specHash(spec: EventSpec): Hex {
  return keccak256(stringToHex(canonicalJson(eventSpec.parse(spec))));
}

const b64 = (s: string): string =>
  typeof Buffer !== "undefined" ? Buffer.from(s, "utf8").toString("base64") : btoa(unescape(encodeURIComponent(s)));
const unb64 = (s: string): string =>
  typeof Buffer !== "undefined" ? Buffer.from(s, "base64").toString("utf8") : decodeURIComponent(escape(atob(s)));

const PREFIX = "data:application/json;base64,";

/** The spec as stored onchain: the canonical JSON in a data URI, so the registry alone is enough to read it. */
export function specToDataUri(spec: EventSpec): string {
  return PREFIX + b64(canonicalJson(eventSpec.parse(spec)));
}

export function specFromDataUri(uri: string): EventSpec {
  if (!uri.startsWith(PREFIX)) throw new Error("not a Sandbag spec data URI");
  return eventSpec.parse(JSON.parse(unb64(uri.slice(PREFIX.length))));
}

/** Check that an onchain URI and hash describe the same spec. */
export function verifySpec(uri: string, onchainHash: Hex): { ok: boolean; spec: EventSpec; hash: Hex } {
  const spec = specFromDataUri(uri);
  const hash = specHash(spec);
  return { ok: hash.toLowerCase() === onchainHash.toLowerCase(), spec, hash };
}
