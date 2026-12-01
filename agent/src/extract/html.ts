// HTML → ordered document model: prose paragraphs and tables with each cell's
// grid position, so a figure can be traced back to its column header.

import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";

export interface Cell {
  text: string;
  col: number; // first grid column the cell occupies
  span: number;
}

export interface TableRow {
  cells: Cell[];
}

export interface DocTable {
  index: number;
  rows: TableRow[];
  /** Prose immediately preceding the table (captions such as "(in millions)"). */
  before: string;
  /** The last short prose line before the table, typically its heading. */
  heading: string;
}

export interface DocModel {
  tables: DocTable[];
  paragraphs: string[];
  /** Whole document flattened to text, one table row per line. */
  text: string;
}

const BLOCK = new Set([
  "p", "div", "br", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6",
  "tr", "table", "section", "article", "center", "blockquote", "hr", "pre", "font-block",
]);

export function cleanText(s: string): string {
  return s
    .replace(/[    ​﻿]/g, " ")
    .replace(/’/g, "'")
    .replace(/[ \t\r\n]+/g, " ")
    .trim();
}

/** Footnote superscripts ("1", "(a)", "*") are noise inside figures and labels. */
function isFootnoteSup(text: string): boolean {
  return /^\s*[([]?\s*([a-z]|\d{1,2}|\*+|[†‡§])\s*[)\]]?\s*$/i.test(text);
}

function nodeText($: cheerio.CheerioAPI, node: AnyNode, out: string[]): void {
  if (node.type === "text") {
    out.push((node as unknown as { data: string }).data);
    return;
  }
  if (node.type !== "tag" && node.type !== "root") return;
  const el = node as Element;
  const name = el.name?.toLowerCase();
  if (name === "script" || name === "style" || name === "head" || name === "title") return;
  if (name === "sup" && isFootnoteSup($(el).text())) return;
  if (name === "br") {
    out.push("\n");
    return;
  }
  const block = name !== undefined && BLOCK.has(name);
  if (block) out.push("\n");
  if (name === "td" || name === "th") out.push(" ␟ "); // cell separator, rendered later
  for (const child of el.children ?? []) nodeText($, child, out);
  if (block) out.push("\n");
}

function cellText($: cheerio.CheerioAPI, el: Element): string {
  const out: string[] = [];
  for (const child of el.children ?? []) nodeText($, child, out);
  return cleanText(out.join(" ").replace(/␟/g, " "));
}

export function parseDocument(html: string): DocModel {
  const $ = cheerio.load(html);
  const tables: DocTable[] = [];

  // Innermost tables only: layout tables that wrap other tables are skipped.
  const tableEls = $("table")
    .toArray()
    .filter((t) => $(t).find("table").length === 0);

  const tableSet = new Set<Element>(tableEls);
  const placeholders = new Map<Element, number>();

  tableEls.forEach((t, index) => {
    placeholders.set(t, index);
    const rows: TableRow[] = [];
    $(t)
      .find("tr")
      .each((_, tr) => {
        const cells: Cell[] = [];
        let col = 0;
        $(tr)
          .children("td,th")
          .each((__, td) => {
            const span = Math.max(1, Math.min(50, parseInt($(td).attr("colspan") ?? "1", 10) || 1));
            cells.push({ text: cellText($, td as Element), col, span });
            col += span;
          });
        if (cells.some((c) => c.text !== "")) rows.push({ cells });
      });
    tables.push({ index, rows, before: "", heading: "" });
  });

  // Flatten the document, emitting a marker where each table sits.
  const parts: string[] = [];
  const walk = (node: AnyNode): void => {
    if (node.type === "tag" && tableSet.has(node as Element)) {
      parts.push(`\n␂TABLE${placeholders.get(node as Element)}␂\n`);
      return;
    }
    if (node.type === "text") {
      parts.push((node as unknown as { data: string }).data);
      return;
    }
    if (node.type !== "tag" && node.type !== "root") return;
    const el = node as Element;
    const name = el.name?.toLowerCase();
    if (name === "script" || name === "style" || name === "head" || name === "title") return;
    if (name === "sup" && isFootnoteSup($(el).text())) return;
    if (name === "br") {
      parts.push("\n");
      return;
    }
    const block = name !== undefined && BLOCK.has(name);
    if (block) parts.push("\n");
    if (name === "td" || name === "th") parts.push(" ");
    for (const child of el.children ?? []) walk(child);
    if (block) parts.push("\n");
  };
  const root = $.root()[0];
  if (root) walk(root);

  const flat = parts.join("");
  const segments = flat.split(/␂TABLE(\d+)␂/);
  const paragraphs: string[] = [];
  const textLines: string[] = [];
  let recentProse = "";
  let lastLine = "";
  for (let i = 0; i < segments.length; i++) {
    if (i % 2 === 0) {
      const lines = (segments[i] ?? "").split("\n").map(cleanText).filter(Boolean);
      for (const l of lines) {
        paragraphs.push(l);
        textLines.push(l);
      }
      if (lines.length) {
        const last = lines[lines.length - 1]!;
        const prev = lines[lines.length - 2] ?? "";
        lastLine = last.length >= 160 ? "" : prev && prev.length < 80 && last.length < 80 ? `${prev} ${last}` : last;
      }
      recentProse = (recentProse + " " + lines.join(" ")).slice(-800);
    } else {
      const t = tables[Number(segments[i])];
      if (!t) continue;
      t.before = recentProse.trim();
      t.heading = lastLine;
      lastLine = "";
      for (const row of t.rows) textLines.push(renderRow(row));
      // A table's own title rows also caption the next table.
      recentProse = (recentProse + " " + t.rows.slice(0, 3).map(renderRow).join(" ")).slice(-800);
    }
  }
  return { tables, paragraphs, text: textLines.join("\n") };
}

/** Render a table row as "label | $16,058 | $13,307" with split cells merged. */
export function renderRow(row: TableRow): string {
  const texts = row.cells.map((c) => c.text).filter((t) => t !== "");
  return texts
    .join(" | ")
    .replace(/(^|\| )(\$|\(|\$\(|\(\$)\s*\| /g, "$1$2")
    .replace(/ \| (\)|%|\)%|%\))(?= \||$)/g, "$1")
    .trim();
}

export function renderTable(t: DocTable): string {
  return t.rows.map(renderRow).join("\n");
}
