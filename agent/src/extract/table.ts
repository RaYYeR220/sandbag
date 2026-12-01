// Method A: deterministic table reader. Finds the income statement, works out
// which column is the quarter just reported from the column headers, reads
// the revenue and EPS rows, and applies the table's stated unit scale.

import { applyScale, parsePrinted, type Scale } from "./decimal.js";
import { cleanText, renderRow, type DocModel, type DocTable, type TableRow } from "./html.js";

// ------------------------------------------------------------------ tokens

export interface Token {
  micro: bigint; // printed value × 1e6, before the table scale
  printed: string;
  col: number;
  percent: boolean;
  decimals: number;
  yearLike: boolean;
}

export interface LogicalRow {
  rowIndex: number;
  label: string;
  section: string;
  tokens: Token[];
  text: string;
  header: TableRow[];
}

const PREFIX_ONLY = /^(\$|\(|\$\(|\(\$|US\$|\(US\$|C\$|€|£)$/i;
const CLOSER_ONLY = /^(\)|%|\)%|%\)|\)\s*%)$/;
const YEAR = /^(19|20)\d{2}$/;

export function tokenizeRow(row: TableRow): { label: string; tokens: Token[] } {
  const labelParts: string[] = [];
  const tokens: Token[] = [];
  let prefix = "";
  // A closing ")" or "%" cell belongs to the figure immediately before it,
  // never to one separated from it by another (unparsed) cell.
  let lastIsFigure = false;
  for (const cell of row.cells) {
    const t = cell.text.trim();
    if (!t) continue;
    if (PREFIX_ONLY.test(t)) {
      prefix += t;
      continue;
    }
    if (CLOSER_ONLY.test(t)) {
      const last = lastIsFigure ? tokens[tokens.length - 1] : undefined;
      if (last) {
        if (t.includes("%")) last.percent = true;
        if (t.includes(")") && last.micro > 0n && last.printed.startsWith("(")) last.micro = -last.micro;
      }
      prefix = "";
      lastIsFigure = false;
      continue;
    }
    const numeric = /\d/.test(t) && !/[a-z]{3,}/i.test(t.replace(/\((?:[a-z]|\d{1,2})\)\s*$/i, ""));
    const p = numeric ? parsePrinted(prefix.replace(/US|C|€|£/gi, "") + t) : null;
    lastIsFigure = !!p;
    if (p) {
      const printed = (prefix + t).trim();
      const opened = prefix.includes("(") || t.startsWith("(") || t.startsWith("$(");
      tokens.push({
        micro: opened && p.micro > 0n ? -p.micro : p.micro,
        printed: opened && !printed.startsWith("(") ? "(" + printed.replace(/^\$?\(?/, "") : printed,
        col: cell.col,
        percent: /%/.test(t),
        decimals: p.decimals,
        yearLike: !prefix && YEAR.test(t),
      });
      prefix = "";
      continue;
    }
    prefix = "";
    if (tokens.length === 0) labelParts.push(t);
  }
  return { label: cleanText(labelParts.join(" ")), tokens };
}

const KIND_CUE = /\b(months?|weeks?|quarters?|ended|ending|fiscal|q[1-4]|fy\s?'?\d{2,4})\b|\b(19|20)\d{2}\b/i;

function isHeaderLike(row: TableRow, label: string, dataTokens: Token[]): boolean {
  if (dataTokens.length > 0) return false;
  const firstText = row.cells.findIndex((c) => c.text.trim() !== "");
  const othersHaveText = row.cells.some((c, i) => i > firstText && c.text.trim() !== "" && !PREFIX_ONLY.test(c.text.trim()));
  return othersHaveText || KIND_CUE.test(label);
}

export function logicalRows(table: DocTable): LogicalRow[] {
  const out: LogicalRow[] = [];
  let header: TableRow[] = [];
  let sawData = false;
  let section = "";
  table.rows.forEach((row, rowIndex) => {
    const { label, tokens } = tokenizeRow(row);
    const dataTokens = tokens.filter((t) => !t.yearLike);
    if (dataTokens.length === 0) {
      if (isHeaderLike(row, label, dataTokens)) {
        if (sawData) {
          header = [];
          sawData = false;
        }
        header.push(row);
      } else if (label) {
        section = label;
      }
      return;
    }
    sawData = true;
    out.push({ rowIndex, label, section, tokens: dataTokens, text: renderRow(row), header });
  });
  return out;
}

// ---------------------------------------------------------- column headers

export type PeriodKind = "Q" | "Y" | "?";
export type Basis = "DEFAULT" | "GAAP" | "NONGAAP" | "ADJ" | "CHANGE";

export interface ColumnInfo {
  kind: PeriodKind;
  sortKey: number | null;
  basis: Basis;
  header: string;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const Y_CUE =
  /\b(six|nine|twelve|6|9|12)[- ]months?\b|\byears? ended\b|\byear[- ]to[- ]date\b|\bytd\b|\bfull[- ]year\b|\b(twenty[- ]four|twenty[- ]six|twenty[- ]eight|thirty[- ]six|thirty[- ]nine|forty|forty[- ]eight|fifty[- ]two|fifty[- ]three|24|26|28|36|39|40|48|52|53)[- ]weeks?\b|\bfiscal (year|20\d\d)\b(?!.*\bquarter)/i;
const Q_CUE =
  /\b(three|3)[- ]months?\b|\bquarters?\b|\b(twelve|thirteen|fourteen|sixteen|seventeen|12|13|14|16|17)[- ]weeks?\b|\bq[1-4]\b|\b[1-4]q\s*['’]?\d{2}\b|\b(first|second|third|fourth) quarter\b/i;

function periodKind(text: string): PeriodKind {
  const y = Y_CUE.test(text);
  const q = Q_CUE.test(text);
  if (q && !y) return "Q";
  if (y && !q) return "Y";
  return "?";
}

function basisOf(text: string): Basis {
  if (/%|\bchange\b|growth|increase|decrease|variance|\bvs\.?\b|versus|\by\/y\b|\bq\/q\b|\byoy\b|constant currency|\bcc\b|percent|\bbps\b|\bfx\b|currency impact/i.test(text))
    return "CHANGE";
  if (/non[- ]?gaap/i.test(text)) return "NONGAAP";
  if (/\badj\.|\badjustments?\b|reconcil|excluded items|special items|impact (of|from)/i.test(text)) return "ADJ";
  if (/\bgaap\b|as reported/i.test(text)) return "GAAP";
  return "DEFAULT";
}

interface DateParts {
  year: number; // 0 when absent
  monthDay: number; // mmdd, 0 when absent
  fiscal: number | null; // fiscal-quarter label such as "Q3 FY26" → 20260300
}

function dateParts(text: string): DateParts | null {
  const fq =
    text.match(/\bq([1-4])\s*['’-]?\s*(?:fy|f)\s*['’]?\s*((?:19|20)?\d{2})\b/i) ??
    text.match(/\bq([1-4])\s*['’-]?\s*((?:19|20)\d{2})\b/i) ??
    text.match(/\bq([1-4])\s*['’]\s*(\d{2})\b/i) ??
    text.match(/\b([1-4])q\s*['’]?\s*((?:19|20)?\d{2})\b/i);
  if (fq) {
    const yy = fq[2]!.length === 2 ? 2000 + Number(fq[2]) : Number(fq[2]);
    return { year: yy, monthDay: 0, fiscal: yy * 10000 + Number(fq[1]) * 100 };
  }
  const md = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b,?\s*((?:19|20)\d{2})?/i);
  const yr = text.match(/\b((?:19|20)\d{2})\b/);
  if (!yr && !md) return null;
  const year = md?.[3] ? Number(md[3]) : yr ? Number(yr[1]) : 0;
  const monthDay = md ? (MONTHS[md[1]!.slice(0, 3).toLowerCase()] ?? 0) * 100 + Number(md[2]) : 0;
  return { year, monthDay, fiscal: null };
}

function headerWidth(header: TableRow[]): number {
  let w = 0;
  for (const r of header) for (const c of r.cells) w = Math.max(w, c.col + c.span);
  return w;
}

type HeaderCell = { text: string; span: number; col: number };

/**
 * Header cells above grid column `col`, one per header row. Filings often
 * misalign narrow header cells by a column (the year sits over the "$" cell),
 * so a row without a direct hit is resolved inside the column group defined
 * by a wider cell that does cover `col`, then by distance with ties going
 * left (headers sit over the currency sign, which precedes the figure).
 */
function coveringCells(header: TableRow[], col: number): HeaderCell[] {
  const textCells = header.map((row) => row.cells.filter((c) => c.text.trim() !== "" && !PREFIX_ONLY.test(c.text.trim())));
  const direct = textCells.map((cells) => cells.find((c) => c.col <= col && col < c.col + c.span));
  const anchor = direct
    .filter((c): c is NonNullable<typeof c> => !!c && c.col > 0)
    .sort((a, b) => a.span - b.span)[0];
  const out: HeaderCell[] = [];
  textCells.forEach((cells, i) => {
    let hit = direct[i];
    if (!hit && anchor) {
      const inGroup = cells.filter((c) => c.col < anchor.col + anchor.span && c.col + c.span > anchor.col && c.span < anchor.span);
      if (inGroup.length === 1) hit = inGroup[0];
    }
    if (!hit) {
      let best: (typeof cells)[number] | undefined;
      let bestD = 3;
      for (const c of cells) {
        if (c.col === 0) continue;
        const d = col < c.col ? c.col - col : col - (c.col + c.span - 1);
        const left = c.col < col;
        if (d < bestD || (d === bestD && left && best && best.col > col)) {
          best = c;
          bestD = d;
        }
      }
      hit = best;
    }
    if (hit) out.push({ text: hit.text, span: hit.span, col: hit.col });
  });
  return out;
}

export function columnInfo(header: TableRow[], col: number): ColumnInfo {
  const cells = coveringCells(header, col).sort((a, b) => a.span - b.span);
  const text = cells.map((c) => c.text).join(" ");
  let kind: PeriodKind = "?";
  for (const c of cells) {
    const k = periodKind(c.text);
    if (k !== "?") {
      kind = k;
      break;
    }
  }
  // Year from the narrowest cell that carries one; month/day likewise.
  let year = 0;
  let monthDay = 0;
  let fiscalKey: number | null = null;
  for (const c of cells) {
    const d = dateParts(c.text);
    if (!d) continue;
    if (d.fiscal !== null) {
      if (fiscalKey === null) fiscalKey = d.fiscal;
      continue;
    }
    if (!year && d.year) year = d.year;
    if (!monthDay && d.monthDay) monthDay = d.monthDay;
  }
  const sortKey = fiscalKey ?? (year ? year * 10000 + monthDay : null);
  // Basis comes from column-specific cells; captions spanning the whole table
  // ("(in millions, except per share and %)") say nothing about one column.
  const width = headerWidth(header);
  let basis: Basis = "DEFAULT";
  for (const c of cells) {
    if (c.col === 0) continue; // title rows that also span the label column
    if (width > 4 && c.span >= 0.7 * width) continue;
    if (/\bin (thousands|millions|billions)\b|unaudited/i.test(c.text)) continue;
    const b = basisOf(c.text);
    if (b === "CHANGE") {
      basis = b;
      break;
    }
    if (b !== "DEFAULT" && basis === "DEFAULT") basis = b;
  }
  return { kind, sortKey, basis, header: text };
}

// ------------------------------------------------------------------- scale

const SCALE_RE = new RegExp(
  [
    // "in millions", "In millions of USD", "(in US$ thousands)"
    String.raw`\bin\s+(?:u\.?s\.?\s*)?(?:\$|dollars|usd)?\s*(thousands|millions|billions)\b`,
    // "($ millions, except per share data)", "$ in millions", "USD millions"
    String.raw`(?:\$|usd|us\$|dollars)\s*(?:in\s+)?(thousands|millions|billions)\b`,
    // "(000s)", "($000's)", "in 000s"
    String.raw`\(\s*\$?\s*(000)['’]?s?\s*\)|\bin\s+(000)['’]?s\b`,
    // "$ in MM", "($B)"
    String.raw`\$\s*(?:in\s*)?(mm|bn|m|b)\b(?!\w)`,
  ].join("|"),
  "gi",
);

function scaleWord(m: RegExpMatchArray): Scale | null {
  const w = (m.slice(1).find((g) => g !== undefined) ?? "").toLowerCase();
  if (w.startsWith("thousand") || w === "000") return "thousands";
  if (w.startsWith("million") || w === "mm" || w === "m") return "millions";
  if (w.startsWith("billion") || w === "bn" || w === "b") return "billions";
  return null;
}

export function findScale(text: string, last = false): Scale | null {
  const all = [...text.matchAll(SCALE_RE)];
  if (all.length === 0) return null;
  const m = last ? all[all.length - 1]! : all[0]!;
  return scaleWord(m);
}

/**
 * Scale stated by the caption nearest the table. A caption such as "(In
 * millions, except number of shares, which are reflected in thousands, and
 * per-share amounts)" is read from its first unit word, not its last.
 */
export function captionScale(text: string): Scale | null {
  const all = [...text.matchAll(SCALE_RE)];
  const last = all[all.length - 1];
  if (!last || last.index === undefined) return null;
  const open = text.lastIndexOf("(", last.index);
  const close = text.lastIndexOf(")", last.index);
  if (open >= 0 && open > close) {
    const first = findScale(text.slice(open, last.index + last[0].length));
    if (first) return first;
  }
  return scaleWord(last);
}

export function tableScale(table: DocTable): Scale | null {
  const own = table.rows
    .slice(0, 8)
    .map((r) => r.cells.map((c) => c.text).join(" "))
    .join(" ");
  return findScale(own) ?? captionScale(table.before.slice(-400));
}

// ------------------------------------------------------------------ labels

export function normLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/\((?:[a-z]|\d{1,2})\)|\[\d+\]|[*†‡§]/g, " ")
    .replace(/&/g, " and ")
    .replace(/[—–]/g, "-")
    .replace(/\s*[:;]\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function rowScaleOverride(label: string): Scale | null {
  const m = label.match(/\((?:in\s+)?(?:\$|usd)?\s*(?:in\s+)?(thousands|millions|billions|bn|mm|m|b)\)/i);
  if (!m) return null;
  const w = m[1]!.toLowerCase();
  if (w.startsWith("thousand")) return "thousands";
  if (w.startsWith("million") || w === "mm" || w === "m") return "millions";
  return "billions";
}

const REV_EXCLUDE =
  /cost|deferred|unearned|backlog|% of|percent|growth|margin|per |excluding|ex-|constant currency|non-gaap|adjusted|organic|managed|fte|fully taxable|pro forma|recurring|remaining performance|guidance|outlook|change|segment|other revenue|interest|noninterest|fees|product|service|subscription|license|hardware|cloud|advertising|membership|retail|wholesale|direct|international|americas|europe|asia|china|u\.s\.|united states/;

/** Score a row as the company-total revenue line: 2 for "Total …", 1 for a bare caption, 0 otherwise. */
export function revenueScore(row: LogicalRow): number {
  const raw = normLabel(row.label)
    .replace(/\((?:in )?(?:\$|usd)?\s*(?:in )?(thousands|millions|billions|bn|mm|m|b)\)/g, "")
    .replace(/\s*[-,(]\s*(as )?reported\)?$/, "")
    .replace(/^gaap\s+/, "")
    .replace(/\s*\(gaap\)$/, "")
    .trim();
  const sec = normLabel(row.section);
  if (raw === "total" && /revenue|net sales/.test(sec) && !REV_EXCLUDE.test(sec)) return 2;
  if (/^total (net )?revenues?(,? net)?$/.test(raw)) return 2;
  if (/^total (net )?revenues?,? net of interest expense$/.test(raw)) return 2;
  if (/^total net revenues?$/.test(raw)) return 2;
  if (/^total (net )?sales( and (operating )?revenues?)?$/.test(raw)) return 2;
  if (REV_EXCLUDE.test(raw)) return 0;
  if (/^(net )?revenues?(,? net)?$/.test(raw)) return 1;
  if (/^(total )?(net )?operating revenues?$/.test(raw)) return /^total/.test(raw) ? 2 : 1;
  if (/^revenues?,? net of interest expense$/.test(raw)) return 1;
  if (/^(net )?sales( and (operating )?revenues?)?$/.test(raw)) return 1;
  if (/^(total )?revenues? and other income$/.test(raw)) return 0;
  return 0;
}

const EPS_CUE = /per (common |ordinary |diluted )?share|\beps\b|earnings per|income per|\(loss\) per|loss per/;
const SHARE_COUNT = /weighted|shares used|average (common )?(shares|number)|number of shares|shares outstanding|share count|diluted shares|dilutive (securities|shares)/;
const NON_GAAP = /non[- ]?gaap|adjusted|excluding|ex-items|\bcore\b|pro forma|underlying|operating eps|cash eps/;

function effLabel(row: LogicalRow): string {
  const label = normLabel(row.label);
  const sec = normLabel(row.section);
  return sec && (label.length < 24 || !EPS_CUE.test(label)) ? `${sec} ${label}` : label;
}

/** 2: GAAP diluted EPS for net income; 1: continuing operations only; 0: not a match. */
export function gaapEpsScore(row: LogicalRow): number {
  const label = normLabel(row.label);
  const eff = effLabel(row);
  if (!/dilut/.test(eff) || !EPS_CUE.test(eff)) return 0;
  if (SHARE_COUNT.test(label) || (SHARE_COUNT.test(eff) && !EPS_CUE.test(label) && !/^diluted/.test(label))) return 0;
  if (SHARE_COUNT.test(eff) && !/per share|eps/.test(label)) return 0;
  if (NON_GAAP.test(eff) || /discontinued/.test(eff)) return 0;
  if (/basic/.test(label) && !/dilut/.test(label)) return 0;
  if (/continuing/.test(eff)) return 1;
  return 2;
}

export function nonGaapEpsScore(row: LogicalRow): number {
  const label = normLabel(row.label);
  const eff = effLabel(row);
  if (!NON_GAAP.test(eff) || !EPS_CUE.test(eff)) return 0;
  if (!/non[- ]?gaap|adjusted|excluding (certain|special|notable) items/.test(eff)) return 0;
  if (SHARE_COUNT.test(label) || /discontinued|weighted|shares used/.test(eff)) return 0;
  if (/basic/.test(label) && !/dilut/.test(label)) return 0;
  if (/basic/.test(eff) && !/dilut/.test(eff)) return 0;
  return /dilut/.test(eff) ? 2 : 1;
}

// ------------------------------------------------------- column selection

export interface Pick {
  token: Token;
  info: ColumnInfo;
  confident: boolean;
}

const BEFORE_Q = /three months|quarter|13 weeks|thirteen weeks|12 weeks|twelve weeks|16 weeks|sixteen weeks/i;
const BEFORE_Y = /year ended|twelve months|nine months|six months|fiscal year|full year/i;

/**
 * Pick the token in `row` that belongs to the quarter just reported:
 * quarter-length columns only, most recent period wins, leftmost on ties.
 */
export function pickCurrent(row: LogicalRow, table: DocTable, basis: "GAAP" | "NONGAAP" | "ANY"): Pick | null {
  let cands = row.tokens
    .filter((t) => !t.percent)
    .map((token) => ({ token, info: columnInfo(row.header, token.col) }))
    .filter(({ info }) => info.basis !== "CHANGE" && info.basis !== "ADJ");
  // Side-by-side "GAAP | Non-GAAP" layouts: read from the column whose basis
  // matches the metric, and never from the other one.
  if (basis === "GAAP") {
    cands = cands.filter(({ info }) => info.basis !== "NONGAAP");
    if (cands.some(({ info }) => info.basis === "GAAP")) cands = cands.filter(({ info }) => info.basis === "GAAP");
  } else if (basis === "NONGAAP") {
    cands = cands.filter(({ info }) => info.basis === "NONGAAP");
  } else {
    cands = cands.filter(({ info }) => info.basis !== "GAAP");
    if (cands.some(({ info }) => info.basis === "NONGAAP")) cands = cands.filter(({ info }) => info.basis === "NONGAAP");
  }
  if (cands.length === 0) return null;

  let pool = cands.filter((c) => c.info.kind === "Q");
  let confident = true;
  if (pool.length === 0) {
    const unknown = cands.filter((c) => c.info.kind === "?");
    if (unknown.length === 0) return null; // only year-to-date / annual columns
    const context = table.before.slice(-300) + " " + table.rows.slice(0, 4).map(renderRow).join(" ");
    if (BEFORE_Y.test(context) && !BEFORE_Q.test(context)) return null;
    pool = unknown;
    if (!BEFORE_Q.test(context)) {
      confident = false;
      // Unlabelled four-column layouts are conventionally quarter pair then YTD pair.
      if (pool.length >= 4 && pool.length % 2 === 0) pool = pool.slice(0, pool.length / 2);
    }
  }
  const dated = pool.filter((c) => c.info.sortKey !== null);
  if (dated.length === 0) return { ...pool[0]!, confident: false };
  const maxKey = Math.max(...dated.map((c) => c.info.sortKey!));
  const best = dated.find((c) => c.info.sortKey === maxKey)!;
  return { ...best, confident };
}

// ------------------------------------------------------------ extraction

export type Metric = "REVENUE" | "EPS_GAAP_DILUTED" | "EPS_NONGAAP_DILUTED" | "GUIDE_NEXTQ_REV_LOW" | "GUIDE_NEXTQ_REV_HIGH";

export interface TableHit {
  metric: Metric;
  micro: bigint; // USD × 1e6 after scale (EPS: dollars × 1e6)
  quote: string;
  tableIndex: number;
  rowIndex: number;
  column: ColumnInfo;
  scale: Scale | null;
  confident: boolean;
  periodKey: number | null;
}

/** Table title: its first rows plus the short heading line right above it. */
function titleText(t: DocTable): string {
  return (t.heading + " " + t.rows.slice(0, 3).map(renderRow).join(" ")).toLowerCase();
}

const STATEMENT_TITLE =
  /statements? of (consolidated )?(operations|income|earnings)|income statements?|statements? of (comprehensive )?(income|operations)|consolidated results/;

function tableTitleScore(t: DocTable): number {
  const title = titleText(t);
  let s = 0;
  if (STATEMENT_TITLE.test(title) || STATEMENT_TITLE.test(t.before.slice(-160).toLowerCase())) s += 3;
  if (/non-gaap|reconciliation|supplemental|segment|guidance|outlook/.test(title)) s -= 3;
  return s;
}

function readRevenue(t: DocTable, rows: LogicalRow[]): TableHit | null {
  const scored = rows.map((r) => ({ r, s: revenueScore(r) })).filter((x) => x.s > 0);
  if (scored.length === 0) return null;
  const top = Math.max(...scored.map((x) => x.s));
  for (const { r } of scored.filter((x) => x.s === top)) {
    const pick = pickCurrent(r, t, "GAAP");
    if (!pick) continue;
    const scale = rowScaleOverride(r.label) ?? tableScale(t);
    let micro: bigint;
    if (scale) micro = applyScale(pick.token.micro, scale);
    else if (pick.token.micro >= 10_000_000n * 1_000_000n) micro = pick.token.micro; // raw dollars
    else continue; // unit unknown and too small to be whole dollars: refuse
    return {
      metric: "REVENUE",
      micro,
      quote: r.text,
      tableIndex: t.index,
      rowIndex: r.rowIndex,
      column: pick.info,
      scale,
      confident: pick.confident,
      periodKey: pick.info.sortKey,
    };
  }
  return null;
}

/** A summary table presented wholly on a non-GAAP basis (its caption says so). */
export function tableIsNonGaap(t: DocTable): boolean {
  const title = titleText(t);
  if (STATEMENT_TITLE.test(title)) return false;
  // A title that also names plain GAAP is a side-by-side layout, not a non-GAAP table.
  const mentionsGaap = /\bgaap\b/.test(title.replace(/non[- ]?gaap/g, ""));
  return /non-gaap/.test(title) && !mentionsGaap && !/reconcil/.test(title);
}

function readEps(t: DocTable, rows: LogicalRow[], metric: "EPS_GAAP_DILUTED" | "EPS_NONGAAP_DILUTED"): TableHit | null {
  const plausible = (tok: Token) => tok.decimals >= 1 && tok.micro < 1000n * 1_000_000n && tok.micro > -1000n * 1_000_000n;
  const wholeTableNonGaap = tableIsNonGaap(t);
  const attempts: { r: LogicalRow; s: number; basis: "GAAP" | "NONGAAP" | "ANY" }[] = [];
  for (const r of rows) {
    if (metric === "EPS_GAAP_DILUTED") {
      if (wholeTableNonGaap) break;
      const s = gaapEpsScore(r);
      if (s > 0) attempts.push({ r, s, basis: "GAAP" });
    } else {
      const s = nonGaapEpsScore(r);
      if (s > 0) attempts.push({ r, s: s + 1, basis: "ANY" });
      // A plain "Diluted EPS" row read from a Non-GAAP column, or from a
      // table that is captioned as non-GAAP as a whole.
      const g = gaapEpsScore(r);
      if (g > 0) attempts.push({ r, s: g, basis: wholeTableNonGaap ? "GAAP" : "NONGAAP" });
    }
  }
  attempts.sort((a, b) => b.s - a.s || a.r.rowIndex - b.r.rowIndex);
  for (const { r, basis } of attempts) {
    const restricted: LogicalRow = { ...r, tokens: r.tokens.filter(plausible) };
    const pick = pickCurrent(restricted, t, basis);
    if (!pick) continue;
    return {
      metric,
      micro: pick.token.micro,
      quote: r.text,
      tableIndex: t.index,
      rowIndex: r.rowIndex,
      column: pick.info,
      scale: "units",
      confident: pick.confident,
      periodKey: pick.info.sortKey,
    };
  }
  return null;
}

export interface TableExtraction {
  REVENUE?: TableHit;
  EPS_GAAP_DILUTED?: TableHit;
  EPS_NONGAAP_DILUTED?: TableHit;
  /** Period of the selected income-statement column, yyyymmdd (0 for unknown day). */
  periodKey: number | null;
  statementTable: number | null;
}

export function extractFromTables(doc: DocModel): TableExtraction {
  // Outlook tables report targets, not results.
  const parsed = doc.tables
    .filter((t) => !/\b(guidance|outlook|targets)\b/.test(titleText(t)))
    .map((t) => ({ t, rows: logicalRows(t), title: tableTitleScore(t) }));
  const out: TableExtraction = { periodKey: null, statementTable: null };

  // Income statement: the best-titled table that yields both revenue and GAAP EPS.
  const candidates = parsed
    .map((p) => ({ ...p, rev: readRevenue(p.t, p.rows), eps: readEps(p.t, p.rows, "EPS_GAAP_DILUTED") }))
    .filter((p) => p.rev || p.eps)
    .map((p) => ({ ...p, score: p.title + (p.rev ? 2 : 0) + (p.eps ? 2 : 0) + (p.rows.some((r) => /^net (income|earnings|loss)/.test(normLabel(r.label))) ? 1 : 0) }))
    .sort((a, b) => b.score - a.score || a.t.index - b.t.index);

  const statement = candidates[0];
  if (statement) {
    out.statementTable = statement.t.index;
    if (statement.rev) out.REVENUE = statement.rev;
    if (statement.eps) out.EPS_GAAP_DILUTED = statement.eps;
  }
  if (!out.REVENUE) out.REVENUE = candidates.find((c) => c.rev)?.rev ?? undefined;
  if (!out.EPS_GAAP_DILUTED) out.EPS_GAAP_DILUTED = candidates.find((c) => c.eps)?.eps ?? undefined;
  if (!out.REVENUE) delete out.REVENUE;
  if (!out.EPS_GAAP_DILUTED) delete out.EPS_GAAP_DILUTED;
  out.periodKey = out.REVENUE?.periodKey ?? out.EPS_GAAP_DILUTED?.periodKey ?? null;

  // Non-GAAP EPS: first table that reports it for the same period.
  for (const p of parsed) {
    const hit = readEps(p.t, p.rows, "EPS_NONGAAP_DILUTED");
    if (!hit) continue;
    if (out.periodKey && hit.periodKey && !samePeriod(out.periodKey, hit.periodKey)) continue;
    out.EPS_NONGAAP_DILUTED = hit;
    break;
  }
  // Releases laid out as slides carry their tables as flat text runs.
  if (!out.REVENUE || !out.EPS_GAAP_DILUTED || !out.EPS_NONGAAP_DILUTED) {
    const flat = extractFromTextTables(doc);
    for (const k of ["REVENUE", "EPS_GAAP_DILUTED", "EPS_NONGAAP_DILUTED"] as const) {
      if (!out[k] && flat[k]) out[k] = flat[k];
    }
    out.periodKey ??= flat.periodKey ?? null;
  }
  if (!out.EPS_NONGAAP_DILUTED) {
    const textHit = nonGaapEpsFromText(doc);
    if (textHit) out.EPS_NONGAAP_DILUTED = textHit;
  }
  return out;
}

// ------------------------------------------------------- flat text tables

const PERIOD_LABEL = /\b(?:q([1-4])\s?[-'’ ]?\s?(?:fy\s?)?((?:19|20)?\d{2})|([1-4])q\s?['’]?((?:19|20)?\d{2}))\b/gi;
const FLAT_VALUE = /^(?:\$\s?)?(?:\(?-?\d[\d,]*(?:\.\d+)?\)?%?|[-—–])(?=\s|$)/;

/** A run of ≥3 adjacent period labels ("Q3-2025 Q4-2025 … Q3-2026") inside a paragraph. */
function periodRun(p: string): { keys: number[]; start: number; end: number } | null {
  const labels = [...p.matchAll(PERIOD_LABEL)];
  let run: RegExpMatchArray[] = [];
  for (const m of labels) {
    const prev = run[run.length - 1];
    if (prev && (m.index ?? 0) - ((prev.index ?? 0) + prev[0].length) <= 3) run.push(m);
    else if (run.length >= 3) break;
    else run = [m];
  }
  if (run.length < 3) return null;
  const keys = run.map((m) => {
    const q = Number(m[1] ?? m[3]);
    const y = m[2] ?? m[4] ?? "0";
    return (y.length === 2 ? 2000 + Number(y) : Number(y)) * 10000 + q * 100;
  });
  return { keys, start: run[0]!.index ?? 0, end: (run[run.length - 1]!.index ?? 0) + run[run.length - 1]![0].length };
}

/**
 * A statement header flattened to prose: "Three Months Ended September 30,
 * Nine Months Ended September 30, 2026 2025 2026 2025". Quarter columns come
 * first when a year-to-date group follows them.
 */
function yearRun(p: string): { keys: number[]; start: number; end: number; quarterCols: number } | null {
  const kind = p.match(/\b(three months|quarter|13 weeks|thirteen weeks|12 weeks|twelve weeks|16 weeks|sixteen weeks) ended\b/i);
  if (!kind || kind.index === undefined) return null;
  const tail = p.slice(kind.index, kind.index + 260);
  const run = tail.match(/\b((?:19|20)\d{2})(?:\s+((?:19|20)\d{2})){1,5}\b/);
  if (!run || run.index === undefined) return null;
  const years = run[0].split(/\s+/).map(Number);
  const ytd = /\b(six|nine|twelve) months ended|\byears? ended|\b(26|39|52|53) weeks ended/i.test(tail.slice(0, run.index));
  const quarterCols = ytd && years.length % 2 === 0 ? years.length / 2 : years.length;
  return {
    keys: years.map((y) => y * 10000),
    start: kind.index,
    end: kind.index + run.index + run[0].length,
    quarterCols,
  };
}

/** Read `n` figures following position `at`; null if prose interrupts the run. */
function takeFigures(s: string, at: number, n: number): { values: string[]; end: number } | null {
  const values: string[] = [];
  let i = at;
  while (values.length < n) {
    while (s[i] === " ") i++;
    const m = s.slice(i).match(FLAT_VALUE);
    if (!m) return null;
    values.push(m[0].replace(/^\$\s?/, ""));
    i += m[0].length;
  }
  return { values, end: i };
}

export function extractFromTextTables(doc: DocModel): Partial<TableExtraction> {
  const out: Partial<TableExtraction> = {};
  const rows: { metric: "REVENUE" | "EPS_GAAP_DILUTED" | "EPS_NONGAAP_DILUTED"; re: RegExp }[] = [
    { metric: "REVENUE", re: /\btotal (?:net )?revenues?\b/gi },
    {
      metric: "EPS_GAAP_DILUTED",
      re: /\beps[^.]{0,60}?diluted \(gaap\)|per share[^.$]{0,120}?basic[^a-z]+(?:[^a-z]+ )*?diluted\b|\bdiluted (?:net )?(?:earnings|income|\(loss\)|loss)[^$\d]{0,40}per (?:common )?share[^$\d]{0,100}/gi,
    },
    { metric: "EPS_NONGAAP_DILUTED", re: /\beps[^.]{0,60}?diluted \(non-gaap\)|non-gaap[^.]{0,40}?diluted (?:eps|earnings per share)\b/gi },
  ];
  for (const para of doc.paragraphs) {
    const p = para.replace(/\s?\.{3,}\s?/g, " ");
    const labelled = periodRun(p);
    const years = labelled ? null : yearRun(p);
    const run = labelled ? { ...labelled, quarterCols: labelled.keys.length } : years;
    if (!run) continue;
    if (/guidance|outlook/i.test(p.slice(Math.max(0, run.start - 120), run.start))) continue;
    const qKeys = run.keys.slice(0, run.quarterCols);
    const cur = qKeys.indexOf(Math.max(...qKeys));
    const body = p.slice(run.end);
    if (!labelled && /non-gaap|adjusted/i.test(p.slice(0, run.start))) continue;
    const scale = captionScale(p.slice(0, run.start)) ?? findScale(p);
    for (const { metric, re } of rows) {
      if (out[metric]) continue;
      for (const m of body.matchAll(re)) {
        const figs = takeFigures(body, (m.index ?? 0) + m[0].length, run.keys.length);
        if (!figs) continue;
        const parsed = parsePrinted(figs.values[cur] ?? "");
        if (!parsed) continue;
        const perShare = metric !== "REVENUE";
        if (perShare && parsed.decimals === 0) continue;
        if (!perShare && !scale) continue;
        out[metric] = {
          metric,
          micro: perShare ? parsed.micro : applyScale(parsed.micro, scale!),
          quote: body.slice(m.index ?? 0, figs.end).trim(),
          tableIndex: -1,
          rowIndex: -1,
          column: { kind: "Q", sortKey: run.keys[cur]!, basis: metric === "EPS_NONGAAP_DILUTED" ? "NONGAAP" : "DEFAULT", header: p.slice(run.start, run.end) },
          scale: perShare ? "units" : scale,
          confident: true,
          periodKey: run.keys[cur]!,
        };
        break;
      }
    }
  }
  return out;
}

/** Same period if both keys agree on year and month (or either is a fiscal label). */
function samePeriod(a: number, b: number): boolean {
  if (a === b) return true;
  const da = a % 100;
  const db = b % 100;
  if (da === 0 || db === 0) return Math.floor(a / 10000) === Math.floor(b / 10000) || Math.abs(a - b) < 10000;
  return Math.floor(a / 100) === Math.floor(b / 100);
}

const QUARTER_PHRASE = String.raw`(?: for the (?:first|second|third|fourth|fiscal [a-z]+) quarter(?: of (?:fiscal )?(?:year )?\d{4})?)?`;
const NONGAAP_TEXT = [
  new RegExp(
    String.raw`non-gaap (?:diluted )?(?:earnings per (?:diluted )?share|eps|net income per (?:diluted )?share)(?: \((?:eps)\))?${QUARTER_PHRASE}(?: (?:was|were|of|totaled|came in at))?:?\s*(?:a (?:record|loss) of\s*)?\$\s?(\(?\d+\.\d{2}\)?)`,
    "gi",
  ),
  new RegExp(
    String.raw`adjusted (?:diluted )?(?:earnings per (?:diluted )?share|eps)(?: \((?:eps)\))?${QUARTER_PHRASE}(?: (?:was|were|of|totaled))?:?\s*\$\s?(\(?\d+\.\d{2}\)?)`,
    "gi",
  ),
  /\$\s?(\d+\.\d{2}) (?:of |in )?non-gaap (?:diluted )?(?:earnings per share|eps|net income per share)/gi,
  /adjusted (?:net )?earnings (?:of|were) \$\s?(\d+\.\d{2}) per (?:diluted )?share/gi,
];

/** "compared with adjusted EPS of $4.68 in the same period of fiscal 2025" is the comparison, not the result. */
function isPriorPeriodMention(para: string, index: number, length: number): boolean {
  const before = para.slice(Math.max(0, index - 40), index);
  const after = para.slice(index + length, index + length + 50);
  return (
    /(compared (?:with|to)|versus|vs\.?|from|up from|down from)\s*$/i.test(before) ||
    /^\s*(?:in|for) (?:the )?(?:same|prior|comparable|year[- ]ago)|^\s*(?:a year ago|last year|in the prior year)/i.test(after)
  );
}

export function nonGaapEpsFromText(doc: DocModel): TableHit | null {
  for (const raw of doc.paragraphs) {
    const para = raw.replace(/([a-z])\((?:\d{1,2}|[a-z])\)/gi, "$1");
    if (/(year|prior|last year|guidance|outlook|expects?|expected)\b.{0,40}non-gaap/i.test(para) && !/quarter/i.test(para)) continue;
    for (const re of NONGAAP_TEXT) {
      const m = [...para.matchAll(re)].find((x) => !isPriorPeriodMention(para, x.index ?? 0, x[0].length));
      if (!m) continue;
      const p = parsePrinted(m[1]!);
      if (!p) continue;
      const start = Math.max(0, (m.index ?? 0) - 60);
      return {
        metric: "EPS_NONGAAP_DILUTED",
        micro: p.micro,
        quote: para.slice(start, (m.index ?? 0) + m[0].length + 40).trim(),
        tableIndex: -1,
        rowIndex: -1,
        column: { kind: "?", sortKey: null, basis: "NONGAAP", header: "" },
        scale: "units",
        confident: false,
        periodKey: null,
      };
    }
  }
  return null;
}
