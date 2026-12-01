import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyScale, microToDecimal, parsePrinted } from "../src/extract/decimal.js";
import { extractGuidance, parseGuidanceClause } from "../src/extract/guidance.js";
import { parseDocument } from "../src/extract/html.js";
import { quoteSupports } from "../src/extract/llm.js";
import { captionScale, extractFromTables, findScale, tokenizeRow } from "../src/extract/table.js";

const fixture = (name: string) => parseDocument(readFileSync(join(import.meta.dirname, "fixtures", name), "utf8"));
const usd = (micro: bigint | undefined) => (micro === undefined ? undefined : microToDecimal(micro));

describe("parsePrinted", () => {
  it("reads plain, comma-grouped and currency figures", () => {
    expect(parsePrinted("16,058")?.micro).toBe(16_058_000_000n);
    expect(parsePrinted("$ 1.23")?.micro).toBe(1_230_000n);
    expect(parsePrinted("+86")?.micro).toBe(86_000_000n);
  });

  it("treats parentheses and a unicode minus as negative", () => {
    expect(parsePrinted("(0.45)")?.micro).toBe(-450_000n);
    expect(parsePrinted("(1,234")?.micro).toBe(-1_234_000_000n);
    expect(parsePrinted("−12.5")?.micro).toBe(-12_500_000n);
  });

  it("drops footnote markers but keeps a bare parenthesised number negative", () => {
    expect(parsePrinted("1,234 (2)")?.micro).toBe(1_234_000_000n);
    expect(parsePrinted("1.23*")?.micro).toBe(1_230_000n);
    expect(parsePrinted("(12)")?.micro).toBe(-12_000_000n);
  });

  it("returns null for dashes and text", () => {
    expect(parsePrinted("—")).toBeNull();
    expect(parsePrinted("n/a")).toBeNull();
  });

  it("scales exactly without floating point", () => {
    const p = parsePrinted("109,417")!;
    expect(microToDecimal(applyScale(p.micro, "millions"))).toBe("109417000000");
    expect(microToDecimal(applyScale(parsePrinted("243,108")!.micro, "thousands"))).toBe("243108000");
  });
});

describe("unit captions", () => {
  it("reads the first unit word of a caption, not the share-count aside", () => {
    expect(captionScale("(In millions, except number of shares, which are reflected in thousands, and per-share amounts)")).toBe("millions");
  });

  it("recognises the common caption styles", () => {
    expect(findScale("($ millions, except per share data)")).toBe("millions");
    expect(findScale("(in thousands, except per share amounts)")).toBe("thousands");
    expect(findScale("In millions of USD or shares as applicable")).toBe("millions");
    expect(findScale("($000s)")).toBe("thousands");
  });
});

describe("row tokenizer", () => {
  it("merges split currency, parenthesis and percent cells", () => {
    const { label, tokens } = tokenizeRow({
      cells: [
        { text: "Other income (expense), net", col: 0, span: 1 },
        { text: "$", col: 1, span: 1 },
        { text: "(321", col: 2, span: 1 },
        { text: ")", col: 3, span: 1 },
        { text: "12", col: 4, span: 1 },
        { text: "%", col: 5, span: 1 },
      ],
    });
    expect(label).toBe("Other income (expense), net");
    expect(tokens.map((t) => [t.micro, t.percent])).toEqual([
      [-321_000_000n, false],
      [12_000_000n, true],
    ]);
  });

  it("does not attach a percent sign across an unparsed cell", () => {
    const { tokens } = tokenizeRow({
      cells: [
        { text: "EPS", col: 0, span: 1 },
        { text: "0.85", col: 1, span: 1 },
        { text: "n.m.", col: 2, span: 1 },
        { text: "%", col: 3, span: 1 },
      ],
    });
    expect(tokens[0]?.percent).toBe(false);
  });
});

describe("income statement reader", () => {
  it("picks the current quarter, applies millions, skips share counts and full-year columns", () => {
    const t = extractFromTables(fixture("statement-millions.html"));
    expect(usd(t.REVENUE?.micro)).toBe("109417000000");
    expect(t.REVENUE?.column.kind).toBe("Q");
    expect(usd(t.EPS_GAAP_DILUTED?.micro)).toBe("2.02");
    expect(t.periodKey).toBe(20260926);
  });

  it("finds the current column when the prior year is printed first, in thousands", () => {
    const t = extractFromTables(fixture("thousands-prior-first.html"));
    expect(usd(t.REVENUE?.micro)).toBe("243108000");
    expect(t.REVENUE?.scale).toBe("thousands");
    expect(usd(t.EPS_GAAP_DILUTED?.micro)).toBe("0.08");
  });

  it("separates GAAP and non-GAAP columns in a side-by-side table", () => {
    const t = extractFromTables(fixture("gaap-nongaap-side-by-side.html"));
    expect(usd(t.REVENUE?.micro)).toBe("29591000000");
    expect(usd(t.EPS_GAAP_DILUTED?.micro)).toBe("2.68");
    expect(usd(t.EPS_NONGAAP_DILUTED?.micro)).toBe("3.32");
  });

  it("resolves year cells that sit one column left of their figures", () => {
    const t = extractFromTables(fixture("bank-misaligned.html"));
    expect(usd(t.REVENUE?.micro)).toBe("18679000000");
    expect(usd(t.EPS_GAAP_DILUTED?.micro)).toBe("17.01");
    expect(t.periodKey).toBe(20260930);
  });

  it("reads statements flattened into prose by a slide layout", () => {
    const t = extractFromTables(fixture("slides-flat-text.html"));
    expect(usd(t.REVENUE?.micro)).toBe("28046000000");
    expect(usd(t.EPS_GAAP_DILUTED?.micro)).toBe("0.22");
    expect(usd(t.EPS_NONGAAP_DILUTED?.micro)).toBe("0.48");
  });
});

describe("guidance reader", () => {
  it("expands 'X, plus or minus N%' exactly", () => {
    const g = parseGuidanceClause("Revenue is expected to be $130.0 billion, plus or minus 3%.");
    expect(usd(g?.low ?? undefined)).toBe("126100000000");
    expect(usd(g?.high ?? undefined)).toBe("133900000000");
  });

  it("reads a dollar range and a growth range", () => {
    const g = parseGuidanceClause("revenue to be in the range of $73-76 billion");
    expect([usd(g?.low ?? undefined), usd(g?.high ?? undefined)]).toEqual(["73000000000", "76000000000"]);
    expect(parseGuidanceClause("Total revenues are expected to grow between 30% and 34% year over year")?.kind).toBe("growth_pct");
  });

  it("takes the outlook bullet, not the reported-quarter headline", () => {
    const g = extractGuidance(fixture("outlook-plus-minus.html"));
    expect(usd(g?.low ?? undefined)).toBe("126100000000");
    const flat = extractGuidance(fixture("slides-flat-text.html"));
    expect(usd(flat?.high ?? undefined)).toBe("30500000000");
  });

  it("reads adjusted EPS stated only in prose", () => {
    const t = extractFromTables(fixture("outlook-plus-minus.html"));
    expect(usd(t.EPS_NONGAAP_DILUTED?.micro)).toBe("4.69");
  });
});

describe("quote check for the language-model reader", () => {
  const excerpt = "Total revenues | $16,058 | $13,307\nDiluted | $1.47 | $1.03";
  it("accepts a verbatim row and rejects a fabricated one", () => {
    expect(quoteSupports(excerpt, "Total revenues | $16,058 | $13,307", "16,058")).toBe(true);
    expect(quoteSupports(excerpt, "Total revenues | $16,500 | $13,307", "16,500")).toBe(false);
  });
});
