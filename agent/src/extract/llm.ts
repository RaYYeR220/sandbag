// Method B: language-model reading of the release. The model sees only the
// relevant tables and outlook prose, must answer in a strict JSON schema, and
// must quote the source row verbatim; a quote that is not in the excerpt
// voids the figure.

import { chat, parseJsonReply, type ChatResult } from "../llm/venice.js";
import { applyScale, parsePrinted, scaleFromWord, type Scale } from "./decimal.js";
import { renderTable, type DocModel } from "./html.js";

const CHUNK_BUDGET_CHARS = 18_000;

export function selectChunks(doc: DocModel): string {
  const scored = doc.tables.map((t) => {
    const text = renderTable(t);
    const lower = (t.before.slice(-200) + " " + text).toLowerCase();
    let s = 0;
    if (/total (net )?revenues?|net sales|\brevenues?\b/.test(lower)) s += 2;
    if (/per (common )?share|\beps\b|diluted/.test(lower)) s += 2;
    if (/statements? of (consolidated )?(operations|income|earnings)|income statement/.test(lower)) s += 3;
    if (/non-gaap|adjusted/.test(lower)) s += 1;
    if (/outlook|guidance|expects?/.test(lower)) s += 2;
    if (/total assets|cash flows? from|balance sheets?|total liabilities/.test(lower)) s -= 4;
    return { t, text, s };
  });
  const chosen = new Set<number>();
  let used = 0;
  for (const c of [...scored].sort((a, b) => b.s - a.s || a.t.index - b.t.index)) {
    if (c.s <= 0) break;
    const size = c.text.length + 220;
    if (used + size > CHUNK_BUDGET_CHARS) continue;
    chosen.add(c.t.index);
    used += size;
  }

  const parts: string[] = [];
  const intro = doc.paragraphs.slice(0, 16).join("\n").slice(0, 2500);
  parts.push(`[Release opening]\n${intro}`);

  // Outlook passages: sentences that state an expectation about revenue, and
  // the bullets that follow a short "Guidance"/"Outlook" heading (bullets such
  // as "Total revenue in the range of $X to $Y" carry no outlook verb).
  const keep = new Set<number>();
  doc.paragraphs.forEach((p, i) => {
    if (/outlook|guidance|expects? |expected to|anticipates?|forecast/i.test(p) && /revenue|sales/i.test(p)) {
      keep.add(i - 1);
      keep.add(i);
    }
    if (p.length < 160 && /\b(outlook|guidance|targets)\b/i.test(p)) {
      for (let j = i; j <= i + 6 && j < doc.paragraphs.length; j++) keep.add(j);
    }
  });
  const outlook: string[] = [];
  let outlookChars = 0;
  for (const i of [...keep].filter((i) => i >= 16).sort((a, b) => a - b)) {
    const p = doc.paragraphs[i]!;
    if (outlookChars + p.length > 4000) break;
    outlook.push(p);
    outlookChars += p.length;
  }
  if (outlook.length) parts.push(`[Outlook passages]\n${outlook.join("\n")}`);

  for (const c of scored) {
    if (!chosen.has(c.t.index)) continue;
    const caption = c.t.before.slice(-200).trim();
    parts.push(`[Table ${c.t.index}] preceding text: ${caption}\n${c.text}`);
  }

  // Releases without HTML tables (slide decks, PDF conversions) carry their
  // statements as long runs of figures inside paragraphs.
  if (used < 4000) {
    const flat = doc.paragraphs
      .map((p, i) => ({ p, i, figures: (p.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).length }))
      .filter((x) => x.figures >= 15 && /revenue|per share|diluted/i.test(x.p))
      .sort((a, b) => b.figures - a.figures);
    const picked: { p: string; i: number }[] = [];
    for (const x of flat) {
      const text = x.p.replace(/\s?\.{3,}\s?/g, " ").slice(0, 6000);
      if (used + text.length > CHUNK_BUDGET_CHARS) continue;
      picked.push({ p: text, i: x.i });
      used += text.length;
    }
    for (const x of picked.sort((a, b) => a.i - b.i)) parts.push(`[Statement text]\n${x.p}`);
  }
  return parts.join("\n\n");
}

const SCALES = ["units", "thousands", "millions", "billions"];

const figure = {
  type: "object",
  additionalProperties: false,
  properties: {
    printed: { type: "string", description: "The number exactly as printed in the cell, e.g. \"16,058\" or \"(0.12)\"" },
    scale: { type: "string", enum: SCALES },
    row_label: { type: "string" },
    quote: { type: "string", description: "The whole source row copied verbatim from the excerpt" },
  },
  required: ["printed", "scale", "row_label", "quote"],
};

const guidance = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["usd", "growth_pct"] },
    low_printed: { type: ["string", "null"] },
    high_printed: { type: ["string", "null"] },
    point_printed: { type: ["string", "null"] },
    plus_minus_pct: { type: ["string", "null"] },
    scale: { type: "string", enum: SCALES },
    quote: { type: "string" },
  },
  required: ["kind", "low_printed", "high_printed", "point_printed", "plus_minus_pct", "scale", "quote"],
};

const nullable = (s: object) => ({ anyOf: [s, { type: "null" }] });

export const EXTRACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    period_end: { type: ["string", "null"], description: "End date of the quarter just reported, YYYY-MM-DD" },
    revenue: nullable(figure),
    eps_gaap_diluted: nullable(figure),
    eps_nongaap_diluted: nullable(figure),
    guidance_next_quarter_revenue: nullable(guidance),
  },
  required: ["period_end", "revenue", "eps_gaap_diluted", "eps_nongaap_diluted", "guidance_next_quarter_revenue"],
};

const SYSTEM =
  "You extract figures from SEC earnings press releases for a settlement system. " +
  "Answer with JSON only. Copy numbers exactly as printed. If a figure is not printed in the excerpt, return null for it. Never estimate.";

const INSTRUCTIONS = `From the excerpts below, extract figures for the CURRENT QUARTER: the most recent three-month fiscal period the release reports (not year-to-date, not full year, not a prior-year column).

Fields:
- period_end: end date of the current quarter (YYYY-MM-DD).
- revenue: the company's total revenue for the current quarter (the "Total revenue(s)", "Total net revenue", "Total net sales" or single "Revenue(s)" line of the income statement), GAAP, as reported.
- eps_gaap_diluted: GAAP diluted earnings (net income/loss) per share for the current quarter.
- eps_nongaap_diluted: non-GAAP or adjusted diluted EPS for the current quarter; null if the release does not report one.
- guidance_next_quarter_revenue: the company's revenue outlook for the NEXT fiscal quarter only (never full-year); null if none.

Read revenue and EPS from the consolidated statement of operations/income table when the excerpt has one, with every printed digit; never use a rounded headline figure such as "$112.7 billion" when the statement prints 112,694.
For each figure: "printed" is the cell value exactly as shown (keep parentheses for negatives, drop the $ sign), "scale" is the unit the table states for that number ("in millions" -> "millions"; per-share amounts are always "units"), "row_label" is the row caption, "quote" is the entire row copied verbatim from the excerpt.
For guidance: "scale" is the unit word printed with the figure ("$73-76 billion" -> "billions", "$3.530 billion to $3.550 billion" -> "billions"); kind "usd" with low_printed/high_printed for a range, or point_printed plus plus_minus_pct (e.g. "2") for "X, plus or minus N%", or point_printed alone; kind "growth_pct" when only a growth percentage is given (put the percentages in low_printed/high_printed). "quote" is the sentence or row verbatim.`;

export interface LlmFigure {
  micro: bigint | null;
  printed: string;
  scale: Scale | null;
  quote: string;
  verified: boolean;
  reason?: string;
}

export interface LlmGuidance {
  kind: "usd" | "growth_pct";
  low: bigint | null;
  high: bigint | null;
  quote: string;
  verified: boolean;
  raw: string;
}

export interface LlmExtraction {
  periodEnd: string | null;
  REVENUE: LlmFigure | null;
  EPS_GAAP_DILUTED: LlmFigure | null;
  EPS_NONGAAP_DILUTED: LlmFigure | null;
  guidance: LlmGuidance | null;
  call: Omit<ChatResult, "content">;
  rawReply: string;
}

interface RawFigure {
  printed: string;
  scale: string;
  row_label: string;
  quote: string;
}

interface RawGuidance {
  kind: "usd" | "growth_pct";
  low_printed: string | null;
  high_printed: string | null;
  point_printed: string | null;
  plus_minus_pct: string | null;
  scale: string;
  quote: string;
}

interface RawReply {
  period_end: string | null;
  revenue: RawFigure | null;
  eps_gaap_diluted: RawFigure | null;
  eps_nongaap_diluted: RawFigure | null;
  guidance_next_quarter_revenue: RawGuidance | null;
}

const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/[—–−]/g, "-")
    .replace(/[\s|$ ]/g, "")
    .replace(/[‘’]/g, "'");

/** True if the quoted row/sentence is really in the excerpt and contains the figure. */
export function quoteSupports(excerpt: string, quote: string, printed: string, label?: string): boolean {
  const ex = squash(excerpt);
  const num = squash(printed).replace(/[()]/g, "");
  if (!num) return false;
  const q = squash(quote);
  if (q.length >= 6 && ex.includes(q) && q.replace(/[()]/g, "").includes(num)) return true;
  // Fallback: some line carries both the label and the figure.
  if (label) {
    const l = squash(label).replace(/[():]/g, "");
    return excerpt.split("\n").some((line) => {
      const s = squash(line).replace(/[():]/g, "");
      return l.length >= 3 && s.includes(l) && s.includes(num);
    });
  }
  return false;
}

function toFigure(raw: RawFigure | null, excerpt: string, perShare: boolean): LlmFigure | null {
  if (!raw || !raw.printed) return null;
  const p = parsePrinted(raw.printed);
  const scale: Scale | null = perShare ? "units" : scaleFromWord(raw.scale);
  const verified = quoteSupports(excerpt, raw.quote ?? "", raw.printed, raw.row_label);
  if (!p || !scale) {
    return { micro: null, printed: raw.printed, scale, quote: raw.quote ?? "", verified, reason: "unparseable" };
  }
  return {
    micro: verified ? applyScale(p.micro, scale) : null,
    printed: raw.printed,
    scale,
    quote: raw.quote ?? "",
    verified,
    ...(verified ? {} : { reason: "quote not found in source" }),
  };
}

function toGuidance(raw: RawGuidance | null, excerpt: string): LlmGuidance | null {
  if (!raw) return null;
  const anyPrinted = raw.low_printed ?? raw.point_printed ?? raw.high_printed ?? "";
  // Prose guidance states its unit next to the figure ("$73-76 billion").
  // When the quoted sentence does, that word decides the scale, not the
  // model's separate `scale` field.
  const lastFigure = (raw.high_printed ?? raw.point_printed ?? raw.low_printed ?? "").replace(/[$\s]/g, "");
  const escaped = lastFigure.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const unitWord = lastFigure
    ? (raw.quote ?? "")
        .replace(/\$\s?/g, "")
        .match(new RegExp(`(?<![\\d.,])${escaped}(?![\\d])\\s*(billion|million|thousand|bn|mm)\\b`, "i"))?.[1]
    : undefined;
  const scale = unitWord ? scaleFromWord(unitWord.toLowerCase().startsWith("b") ? "billions" : unitWord.toLowerCase().startsWith("t") ? "thousands" : "millions") : scaleFromWord(raw.scale);
  const verified = quoteSupports(excerpt, raw.quote ?? "", anyPrinted);
  const rawText = [raw.low_printed, raw.high_printed, raw.point_printed, raw.plus_minus_pct].filter(Boolean).join(" / ");
  if (raw.kind !== "usd" || !scale || !verified) {
    return { kind: raw.kind, low: null, high: null, quote: raw.quote ?? "", verified, raw: rawText };
  }
  const v = (s: string | null) => {
    const p = s ? parsePrinted(s) : null;
    return p ? applyScale(p.micro, scale) : null;
  };
  let low = v(raw.low_printed);
  let high = v(raw.high_printed);
  const point = v(raw.point_printed);
  const pct = raw.plus_minus_pct ? parsePrinted(raw.plus_minus_pct.replace(/%/g, "")) : null;
  // With "X, plus or minus N%" the model may put X in low, high or point.
  const single = low !== null && (high === null || high === low) ? low : high !== null && low === null ? high : null;
  const mid = point ?? single;
  if (mid !== null && pct && pct.micro > 0n) {
    // "X, plus or minus N%": the range is computed here, not by the model.
    const delta = (mid * pct.micro) / 100_000_000n;
    low = mid - delta;
    high = mid + delta;
  } else if (point !== null) {
    // A point estimate ("approximately $34.8 billion") is both ends of the range.
    low ??= point;
    high ??= point;
  }
  return { kind: "usd", low, high, quote: raw.quote ?? "", verified, raw: rawText };
}

export async function extractWithLlm(doc: DocModel, opts: { model?: string; purpose: string }): Promise<LlmExtraction> {
  const excerpt = selectChunks(doc);
  const res = await chat({
    model: opts.model,
    purpose: opts.purpose,
    maxTokens: 900,
    schema: { name: "earnings_figures", schema: EXTRACTION_SCHEMA },
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `${INSTRUCTIONS}\n\n=== EXCERPTS ===\n${excerpt}` },
    ],
  });
  const reply = parseJsonReply<RawReply>(res.content);
  const { content, ...call } = res;
  if (!reply) {
    return { periodEnd: null, REVENUE: null, EPS_GAAP_DILUTED: null, EPS_NONGAAP_DILUTED: null, guidance: null, call, rawReply: content };
  }
  return {
    periodEnd: reply.period_end ?? null,
    REVENUE: toFigure(reply.revenue, excerpt, false),
    EPS_GAAP_DILUTED: toFigure(reply.eps_gaap_diluted, excerpt, true),
    EPS_NONGAAP_DILUTED: toFigure(reply.eps_nongaap_diluted, excerpt, true),
    guidance: toGuidance(reply.guidance_next_quarter_revenue, excerpt),
    call,
    rawReply: content,
  };
}
