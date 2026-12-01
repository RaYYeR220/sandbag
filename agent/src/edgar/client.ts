// EDGAR lookups used by the resolver: ticker → CIK, filing history, the
// earnings 8-K (Item 2.02) and its press-release exhibit, and XBRL facts.

import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import { secGetJson, secGetText } from "./http.js";

export interface CompanyRef {
  ticker: string;
  cik: number;
  title: string;
}

export interface Filing {
  accession: string; // 0000320193-26-000070
  form: string;
  filingDate: string; // YYYY-MM-DD
  reportDate: string; // period of report
  acceptanceDateTime: string; // ISO timestamp from EDGAR
  items: string[];
  primaryDocument: string;
}

export interface Submissions {
  cik: number;
  name: string;
  fiscalYearEnd: string; // MMDD
  filings: Filing[];
}

export interface ExhibitRef {
  url: string;
  type: string;
  description: string;
}

export interface Exhibit extends ExhibitRef {
  html: string;
  sha256: string;
}

export const cik10 = (cik: number) => String(cik).padStart(10, "0");
export const accessionPath = (accession: string) => accession.replace(/-/g, "");

/** SEC writes class shares with a dash (BRK-B); exchanges often use a dot. */
export function normalizeTicker(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/\./g, "-");
}

let tickerMap: Map<string, CompanyRef> | null = null;

export async function lookupCik(ticker: string): Promise<CompanyRef> {
  if (!tickerMap) {
    const raw = await secGetJson<Record<string, { cik_str: number; ticker: string; title: string }>>(
      "https://www.sec.gov/files/company_tickers.json",
    );
    tickerMap = new Map();
    for (const row of Object.values(raw)) {
      const t = normalizeTicker(row.ticker);
      if (!tickerMap.has(t)) tickerMap.set(t, { ticker: t, cik: row.cik_str, title: row.title });
    }
  }
  const hit = tickerMap.get(normalizeTicker(ticker));
  if (!hit) throw new Error(`No SEC registrant for ticker ${ticker}`);
  return hit;
}

interface RecentFilings {
  accessionNumber: string[];
  filingDate: string[];
  reportDate: string[];
  acceptanceDateTime: string[];
  form: string[];
  items: string[];
  primaryDocument: string[];
}

export async function getSubmissions(cik: number): Promise<Submissions> {
  const raw = await secGetJson<{
    cik: string;
    name: string;
    fiscalYearEnd: string;
    filings: { recent: RecentFilings };
  }>(`https://data.sec.gov/submissions/CIK${cik10(cik)}.json`);
  const r = raw.filings.recent;
  const filings: Filing[] = r.accessionNumber.map((accession, i) => ({
    accession,
    form: r.form[i] ?? "",
    filingDate: r.filingDate[i] ?? "",
    reportDate: r.reportDate[i] ?? "",
    acceptanceDateTime: r.acceptanceDateTime[i] ?? "",
    items: (r.items[i] ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    primaryDocument: r.primaryDocument[i] ?? "",
  }));
  return { cik, name: raw.name, fiscalYearEnd: raw.fiscalYearEnd ?? "", filings };
}

/** 8-K filings that carry Item 2.02 (Results of Operations), newest first. */
export function earningsFilings(subs: Submissions): Filing[] {
  return subs.filings
    .filter((f) => (f.form === "8-K" || f.form === "8-K/A") && f.items.includes("2.02"))
    .sort((a, b) => b.acceptanceDateTime.localeCompare(a.acceptanceDateTime));
}

export function periodicReports(subs: Submissions): Filing[] {
  return subs.filings
    .filter((f) => ["10-Q", "10-K", "10-Q/A", "10-K/A", "20-F", "40-F"].includes(f.form))
    .sort((a, b) => b.filingDate.localeCompare(a.filingDate));
}

export function filingIndexUrl(cik: number, accession: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionPath(accession)}/${accession}-index.htm`;
}

/** Parse the filing index page into its document table. */
export async function listFilingDocuments(cik: number, accession: string): Promise<ExhibitRef[]> {
  const indexUrl = filingIndexUrl(cik, accession);
  const html = await secGetText(indexUrl);
  const $ = cheerio.load(html);
  const docs: ExhibitRef[] = [];
  $("table.tableFile tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (tds.length < 4) return;
    const description = $(tds[1]).text().trim();
    const href = $(tds[2]).find("a").attr("href");
    const type = $(tds[3]).text().trim();
    if (!href) return;
    // Inline-XBRL viewer links look like /ix?doc=/Archives/...; keep the raw path.
    const path = href.startsWith("/ix?doc=") ? href.slice("/ix?doc=".length) : href;
    docs.push({ url: new URL(path, "https://www.sec.gov").toString(), type, description });
  });
  return docs;
}

const isHtmlDoc = (url: string) => /\.html?$/i.test(url);

/**
 * Locate the earnings press release. Exhibit 99.1 by type, then any EX-99.x
 * whose description names a press release, then the first EX-99 HTML document.
 */
export function pickPressRelease(docs: ExhibitRef[]): ExhibitRef | null {
  const html = docs.filter((d) => isHtmlDoc(d.url));
  const byType = (re: RegExp) => html.find((d) => re.test(d.type.toUpperCase()));
  return (
    byType(/^EX-99\.0*1$/) ??
    byType(/^EX-99\.?\(?1\)?$/) ??
    html.find((d) => /^EX-99/i.test(d.type) && /press release|earnings|results/i.test(d.description)) ??
    byType(/^EX-99/) ??
    null
  );
}

export async function fetchExhibit(ref: ExhibitRef): Promise<Exhibit> {
  const html = await secGetText(ref.url);
  return { ...ref, html, sha256: createHash("sha256").update(html, "utf8").digest("hex") };
}

const hasFinancials = (html: string) => /<table/i.test(html) && /diluted/i.test(html) && /revenue|net sales/i.test(html);

/**
 * The exhibit that carries the quarter's financial statements. Usually that
 * is Exhibit 99.1; some issuers file a one-page announcement as 99.1 and put
 * the statements in a shareholder letter (99.2), so fall through to the next
 * EX-99 document when 99.1 has no income statement.
 */
export async function getPressRelease(cik: number, accession: string): Promise<Exhibit | null> {
  const docs = await listFilingDocuments(cik, accession);
  const first = pickPressRelease(docs);
  if (!first) return null;
  const primary = await fetchExhibit(first);
  if (hasFinancials(primary.html)) return primary;
  const others = docs.filter((d) => d.url !== first.url && /^EX-99/i.test(d.type) && isHtmlDoc(d.url));
  for (const ref of others) {
    const ex = await fetchExhibit(ref);
    if (hasFinancials(ex.html)) return ex;
  }
  return primary;
}

// ---------------------------------------------------------------- XBRL facts

export interface XbrlFact {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy: number | null;
  fp: string | null;
  form: string;
  filed: string;
  frame?: string;
}

export interface CompanyFacts {
  cik: number;
  entityName: string;
  facts: Record<string, Record<string, { label?: string; units: Record<string, XbrlFact[]> }>>;
}

export async function getCompanyFacts(cik: number): Promise<CompanyFacts> {
  return secGetJson<CompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10(cik)}.json`);
}
