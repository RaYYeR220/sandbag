// Method A for guidance: a deterministic reader for the next-quarter revenue
// outlook. Handles "$X to $Y billion", "$X billion, plus or minus N%", point
// estimates, outlook tables ("Q4 FY26 Guidance | $10.11 - $10.20 Billion")
// and records growth-rate guidance as raw text when no dollar figure is given.

import { applyScale, parsePrinted, type Scale } from "./decimal.js";
import { renderRow, type DocModel } from "./html.js";
import { columnInfo, logicalRows, normLabel } from "./table.js";

export interface GuidanceHit {
  kind: "usd" | "growth_pct";
  low: bigint | null; // USD × 1e6
  high: bigint | null;
  raw: string; // the matched clause, verbatim
  quote: string; // the surrounding sentence or table row
}

const UNIT = "(billion|million|thousand|bn|mm|b|m)";
const NUM = "(\\d[\\d,]*(?:\\.\\d+)?)";

const RE_PM = new RegExp(`\\$\\s?${NUM}\\s*${UNIT}\\b,?\\s*(?:\\(?\\s*)?(?:plus or minus|\\+/-|\\+/−|±)\\s*${NUM}\\s?%`, "i");
const RE_RANGE = new RegExp(
  `\\$\\s?${NUM}\\s*${UNIT}?\\s*(?:to|and|-|–|—|through)\\s*\\$?\\s?${NUM}\\s*${UNIT}\\b`,
  "i",
);
const RE_POINT = new RegExp(`(?:approximately|about|of|to be|be|at)\\s+\\$\\s?${NUM}\\s*${UNIT}\\b`, "i");
const RE_PCT = /(\d+(?:\.\d+)?)\s?%\s*(?:to|and|-|–|—)\s*(\d+(?:\.\d+)?)\s?%/i;

function unitScale(u: string | undefined): Scale | null {
  if (!u) return null;
  const w = u.toLowerCase();
  if (w.startsWith("b")) return "billions";
  if (w.startsWith("m")) return "millions";
  if (w.startsWith("t")) return "thousands";
  return null;
}

function usd(num: string, scale: Scale): bigint | null {
  const p = parsePrinted(num);
  return p ? applyScale(p.micro, scale) : null;
}

/** Parse a revenue-guidance clause into a USD range (or a growth range). */
export function parseGuidanceClause(clause: string): Omit<GuidanceHit, "quote"> | null {
  let m = clause.match(RE_PM);
  if (m) {
    const scale = unitScale(m[2]);
    const mid = scale ? usd(m[1]!, scale) : null;
    const pct = parsePrinted(m[3]!);
    if (mid !== null && pct) {
      // mid × (1 ± pct/100), exact in micro-units: pct.micro is pct × 1e6.
      const delta = (mid * pct.micro) / 100_000_000n;
      return { kind: "usd", low: mid - delta, high: mid + delta, raw: m[0] };
    }
  }
  m = clause.match(RE_RANGE);
  if (m) {
    const hiScale = unitScale(m[4]);
    const loScale = unitScale(m[2]) ?? hiScale;
    if (hiScale && loScale) {
      const low = usd(m[1]!, loScale);
      const high = usd(m[3]!, hiScale);
      if (low !== null && high !== null && low <= high) return { kind: "usd", low, high, raw: m[0] };
    }
  }
  m = clause.match(RE_POINT);
  if (m) {
    const scale = unitScale(m[2]);
    const v = scale ? usd(m[1]!, scale) : null;
    if (v !== null) return { kind: "usd", low: v, high: v, raw: m[0] };
  }
  m = clause.match(RE_PCT);
  if (m && /growth|grow|increase|up |decline|year[- ]over[- ]year|y\/y|compared/i.test(clause)) {
    return { kind: "growth_pct", low: null, high: null, raw: m[0] };
  }
  return null;
}

const QUARTER_CUE = /\b(first|second|third|fourth|next|current|following|upcoming)\s+(fiscal\s+)?quarter\b|\bq[1-4]\b|\bquarter end(ing|ed)?\b|\bthree months end/i;
const YEAR_ONLY = /\bfull[- ]year\b|\bfiscal (year )?20\d\d\b(?![^.]*quarter)|\bannual\b|\bfy\s?'?\d{2,4}\b(?![^.]*q[1-4])/i;
const OUTLOOK = /outlook|guidance|expects?|expected|anticipates?|forecast|targets?|projects?|estimates?/i;
const REVENUE = /\b(total )?(net )?(revenues?|sales)\b/i;

/** The slice of a sentence that talks about revenue, stopping at the next metric. */
function revenueClause(sentence: string): string | null {
  const r = sentence.search(REVENUE);
  if (r < 0) return null;
  const tail = sentence.slice(r);
  const stop = tail.slice(8).search(/;|\b(gaap|non-gaap|diluted|eps|earnings per share|gross margin|operating (margin|income|expenses?)|net income|ebitda|tax rate|free cash flow)\b/i);
  return stop < 0 ? tail : tail.slice(0, stop + 8);
}

function sentences(p: string): string[] {
  return p.split(/(?<=[.!?])\s+(?=[A-Z(••])/);
}

export function extractGuidance(doc: DocModel): GuidanceHit | null {
  // 1) Prose: an outlook sentence about next-quarter revenue, or a bullet under
  //    an outlook heading that names the quarter.
  let heading = "";
  let headingAge = 99;
  for (const para of doc.paragraphs) {
    headingAge++;
    if (OUTLOOK.test(para) && QUARTER_CUE.test(para) && para.length < 400) {
      heading = para;
      headingAge = 0;
    }
    for (const s of sentences(para)) {
      if (!REVENUE.test(s) || !/\$|%/.test(s)) continue;
      const ownQuarter = QUARTER_CUE.test(s);
      const ctxQuarter = headingAge <= 8 && QUARTER_CUE.test(heading);
      if (!ownQuarter && !ctxQuarter) continue;
      // Skip full-year statements unless the quarter is the subject.
      if (YEAR_ONLY.test(s) && !ownQuarter) continue;
      const from = ownQuarter ? Math.max(0, s.search(QUARTER_CUE)) : 0;
      const clause = revenueClause(s.slice(from)) ?? revenueClause(s);
      if (!clause) continue;
      // The forward-looking verb must govern this revenue figure: either it sits
      // between the quarter cue and the figure, or the bullet hangs under an
      // outlook heading. "Third Quarter Revenues of $112.7 Billion" is a result.
      const window = s.slice(from, s.indexOf(clause) + clause.length);
      const forward = OUTLOOK.test(window) || /\bwill be\b|\bto be\b|\bof between\b/i.test(window);
      if (!forward && !(ctxQuarter && !ownQuarter && OUTLOOK.test(heading))) continue;
      const hit = parseGuidanceClause(clause);
      if (hit) return { ...hit, quote: s.trim() };
    }
  }

  // 2) Outlook tables: a revenue row read from a quarter-labelled column.
  for (const t of doc.tables) {
    const ctx = t.before.slice(-300) + " " + t.rows.slice(0, 3).map(renderRow).join(" ");
    if (!OUTLOOK.test(ctx)) continue;
    for (const row of t.rows) {
      const label = normLabel(row.cells.find((c) => c.text.trim() !== "")?.text ?? "");
      if (!/^(total )?(net )?(revenues?|sales)\b/.test(label) || /growth|cost|deferred/.test(label)) continue;
      const header = logicalRows(t)[0]?.header ?? t.rows.slice(0, 2);
      for (const cell of row.cells.slice(1)) {
        if (!/\d/.test(cell.text)) continue;
        const info = columnInfo(header, cell.col);
        const head = info.header + " " + ctx;
        if (!QUARTER_CUE.test(info.header) && !(QUARTER_CUE.test(head) && !YEAR_ONLY.test(info.header))) continue;
        if (YEAR_ONLY.test(info.header) && !QUARTER_CUE.test(info.header)) continue;
        const text = cell.text.includes("$") ? cell.text : "$" + cell.text;
        const hit = parseGuidanceClause(text);
        if (hit) return { ...hit, quote: renderRow(row) };
      }
    }
  }
  return null;
}
