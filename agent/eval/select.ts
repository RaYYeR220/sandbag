// Builds eval/cases.json: the last two reported quarters for a fixed panel of
// companies that have Coinbase tokenized stocks on Base, each paired with its
// earnings 8-K, Exhibit 99.1 and the XBRL answer key from the 10-Q/10-K.
//
//   pnpm eval:select

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  earningsFilings,
  getCompanyFacts,
  getPressRelease,
  getSubmissions,
  lookupCik,
  periodicReports,
} from "../src/edgar/client.js";
import { fiscalPeriodLabel, fiscalYearOffset } from "../src/edgar/fiscal.js";
import { setMutableCacheTtl } from "../src/edgar/http.js";
import { answerKey, type AnswerKey } from "./answer-key.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Development panel, chosen for diversity: mega-cap tech, fiscal years that do not end in
 * December (Oracle May, Broadcom/Adobe November, Salesforce/Walmart/Nvidia
 * January, Nike May, Palo Alto July, Microsoft June, Apple September), retail
 * ("net sales"), banks ("total net revenue"), and small caps that report in
 * thousands. Non-GAAP EPS reporters are heavily represented.
 */
export const PANEL = [
  "AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA",
  "ORCL", "AVGO", "ADBE", "CRM", "PANW",
  "WMT", "HD", "LULU", "NKE",
  "JPM", "GS",
  "DUOL", "CAVA", "YETI",
  "UNH", "SEZL", "DIS",
];

/**
 * Holdout panel: companies never inspected while the table reader was being
 * built. Its results are reported separately as the out-of-sample check.
 */
export const HOLDOUT = [
  "KO", "MCD", "NFLX", "AMD", "UBER", "PLTR",
  "INTU", "MU", "CRWD", "SNOW", "ULTA",
  "BAC", "ELF", "SHAK", "DECK",
];

const QUARTERS_PER_COMPANY = 2;

export interface EvalCase {
  id: string; // TICKER-FY2027Q2
  set: "dev" | "holdout";
  ticker: string;
  cik: number;
  fiscalPeriod: string;
  fiscalYearEnd: string;
  accession: string; // earnings 8-K
  acceptanceDateTime: string;
  exhibitUrl: string;
  exhibitSha256: string;
  periodicAccession: string;
  periodicForm: string;
  periodEnd: string;
  key: AnswerKey;
  traps: string[];
}

async function coinbaseSymbols(): Promise<Set<string>> {
  const res = await fetch("https://api.coinbase.com/v1/tokenized-stocks?page_size=500");
  if (!res.ok) throw new Error(`Coinbase tokenized-stocks: HTTP ${res.status}`);
  const j = (await res.json()) as { tokens: { symbol: string }[] };
  return new Set(j.tokens.map((t) => t.symbol.replace(/c$/, "").toUpperCase()));
}

const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

async function casesFor(ticker: string, set: EvalCase["set"]): Promise<EvalCase[]> {
  const company = await lookupCik(ticker);
  const subs = await getSubmissions(company.cik);
  const eightKs = earningsFilings(subs);
  const facts = await getCompanyFacts(company.cik);
  const offset = fiscalYearOffset(facts, subs.fiscalYearEnd);
  const out: EvalCase[] = [];

  for (const report of periodicReports(subs)) {
    if (out.length >= QUARTERS_PER_COMPANY) break;
    if (!["10-Q", "10-K"].includes(report.form) || !report.reportDate) continue;
    // The earnings release for this period: filed after the period closed and
    // no later than a few days after the periodic report itself.
    const window = eightKs
      .filter((f) => f.filingDate > report.reportDate && f.filingDate <= addDays(report.filingDate, 3))
      .sort((a, b) => a.filingDate.localeCompare(b.filingDate));
    for (const filing of window) {
      const exhibit = await getPressRelease(company.cik, filing.accession);
      if (!exhibit || !/per (common )?share|diluted/i.test(exhibit.html)) continue;
      const key = answerKey(facts, report.accession, report.reportDate);
      if (!key.REVENUE && !key.EPS_GAAP_DILUTED) break;
      // The company's own label ("fiscal 2027 Q1" for Oracle's August quarter);
      // XBRL fy/fp is kept alongside because some filers tag it inconsistently.
      const fiscalPeriod = fiscalPeriodLabel(report.reportDate, subs.fiscalYearEnd, offset);
      out.push({
        id: `${company.ticker}-${fiscalPeriod}`,
        set,
        ticker: company.ticker,
        cik: company.cik,
        fiscalPeriod,
        fiscalYearEnd: subs.fiscalYearEnd,
        accession: filing.accession,
        acceptanceDateTime: filing.acceptanceDateTime,
        exhibitUrl: exhibit.url,
        exhibitSha256: exhibit.sha256,
        periodicAccession: report.accession,
        periodicForm: report.form,
        periodEnd: report.reportDate,
        key,
        traps: [],
      });
      break;
    }
  }
  return out;
}

async function main() {
  setMutableCacheTtl(Number.POSITIVE_INFINITY);
  const listed = await coinbaseSymbols();
  const traps = JSON.parse(await readFile(join(HERE, "traps.json"), "utf8").catch(() => "{}")) as Record<string, string[]>;
  const cases: EvalCase[] = [];
  const panel = [...PANEL.map((t) => [t, "dev"] as const), ...HOLDOUT.map((t) => [t, "holdout"] as const)];
  for (const [ticker, set] of panel) {
    if (!listed.has(ticker)) {
      console.warn(`skip ${ticker}: not a Coinbase tokenized stock`);
      continue;
    }
    try {
      const found = await casesFor(ticker, set);
      for (const c of found) {
        c.traps = [...(traps[c.id] ?? [])];
        // Fiscal Q4 has no quarterly XBRL fact; the key is derived (annual − nine-month YTD).
        if (c.key.REVENUE?.derived) c.traps.push("q4_from_annual");
      }
      cases.push(...found);
      console.log(`${ticker}: ${found.map((c) => `${c.id} rev=${c.key.REVENUE?.concept ?? "-"}${c.key.REVENUE?.derived ? "(derived)" : ""} eps=${c.key.EPS_GAAP_DILUTED ? "y" : "-"}`).join("  ")}`);
    } catch (err) {
      console.warn(`skip ${ticker}: ${err instanceof Error ? err.message : err}`);
    }
  }
  await writeFile(join(HERE, "cases.json"), JSON.stringify({ generatedAt: new Date().toISOString(), cases }, null, 2) + "\n");
  console.log(`${cases.length} cases written`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
