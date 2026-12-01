import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  cdf,
  fromScaled,
  impliedDistribution,
  inverseCdf,
  metricId,
  metricName,
  specFromDataUri,
  specHash,
  specToDataUri,
  toScaled,
  verifySpec,
  type EventSpec,
} from "../src/index.js";

const spec: EventSpec = {
  version: 1,
  event: {
    ticker: "ORCL",
    company: "Oracle Corporation",
    cik: "0001341439",
    fiscalPeriod: "FY2027Q2",
    periodEnd: "2026-11-30",
    stock: { chainId: 8453, address: "0xb200000000000000000000347AFbA223D7B6b63C", symbol: "ORCLc" },
  },
  schedule: {
    closeTime: "2026-12-14T20:55:00Z",
    expectedReportTime: "2026-12-14T21:05:00Z",
    deadline: "2026-12-16T21:00:00Z",
    maxDeadline: "2026-12-28T21:00:00Z",
  },
  source: { primary: "8-K Item 2.02 Ex.99.1", rule: "first qualifying filing", fallback: "10-Q" },
  metrics: [{ id: "REVENUE", definition: "Total revenues for the quarter, GAAP", unit: "USD" }],
  markets: [
    { metric: "REVENUE", comparator: ">=", threshold: "17100000000", label: "Revenue ≥ $17.1B", basis: "guidance midpoint", openingProbability: 0.6 },
  ],
  rules: { missingMetric: "INVALID", delay: "extend once", dispute: "court + UMA", invalid: "0.5 each" },
  notes: [],
};

describe("spec", () => {
  it("canonical JSON ignores key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } })).toBe('{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}');
  });

  it("hash is stable and survives the data-URI round trip", () => {
    const uri = specToDataUri(spec);
    expect(uri.startsWith("data:application/json;base64,")).toBe(true);
    expect(specHash(specFromDataUri(uri))).toBe(specHash(spec));
    expect(verifySpec(uri, specHash(spec)).ok).toBe(true);
  });

  it("any edit changes the hash", () => {
    const edited = structuredClone(spec);
    edited.markets[0]!.threshold = "17100000001";
    expect(specHash(edited)).not.toBe(specHash(spec));
    expect(verifySpec(specToDataUri(edited), specHash(spec)).ok).toBe(false);
  });

  it("rejects malformed specs", () => {
    const bad = structuredClone(spec) as unknown as { event: { cik: string } };
    bad.event.cik = "1341439";
    expect(() => specHash(bad as unknown as EventSpec)).toThrow();
  });
});

describe("metrics", () => {
  it("scales exactly", () => {
    expect(toScaled("17100000000")).toBe(17_100_000_000_000_000n);
    expect(toScaled("1.47")).toBe(1_470_000n);
    expect(toScaled("-0.03")).toBe(-30_000n);
    expect(fromScaled(17_100_000_000_000_000n)).toBe("17100000000");
    expect(fromScaled(1_470_000n)).toBe("1.47");
    expect(() => toScaled("1.0000001")).toThrow();
  });

  it("bytes32 ids match Solidity string literals", () => {
    expect(metricId("REVENUE")).toBe("0x524556454e554500000000000000000000000000000000000000000000000000");
    expect(metricName(metricId("EPS_NONGAAP_DILUTED"))).toBe("EPS_NONGAAP_DILUTED");
  });
});

describe("math", () => {
  it("inverse cdf round-trips", () => {
    for (const p of [0.001, 0.05, 0.3, 0.5, 0.62, 0.97, 0.999]) {
      expect(cdf(inverseCdf(p))).toBeCloseTo(p, 9);
    }
  });

  it("ladder -> monotone survival curve and median", () => {
    const d = impliedDistribution([
      { strike: 17.0, pAbove: 0.8 },
      { strike: 17.1, pAbove: 0.62 },
      { strike: 17.2, pAbove: 0.66 }, // out of order: smoothed
      { strike: 17.4, pAbove: 0.2 },
    ]);
    for (let i = 1; i < d.points.length; i++) expect(d.points[i]!.pAbove).toBeLessThanOrEqual(d.points[i - 1]!.pAbove);
    expect(d.median).not.toBeNull();
    expect(d.median!).toBeGreaterThan(17.2);
    expect(d.median!).toBeLessThan(17.4);
    expect(d.buckets.reduce((s, b) => s + b.p, 0)).toBeCloseTo(1, 12);
  });
});
