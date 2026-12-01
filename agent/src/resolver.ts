// End-to-end resolution for one company: find the earnings 8-K on EDGAR, pull
// Exhibit 99.1, read it with both methods and emit the resolution record.

import { earningsFilings, getCompanyFacts, getPressRelease, getSubmissions, lookupCik, type Filing } from "./edgar/client.js";
import { fiscalPeriodLabel, fiscalYearOffset, periodKeyToDate } from "./edgar/fiscal.js";
import { resolveExhibit, type Resolution } from "./extract/resolve.js";

export interface ResolveEarningsOptions {
  ticker: string;
  /** A specific 8-K; defaults to the latest Item 2.02 filing. */
  accession?: string;
  /** The market's fiscal period label. When given, the release must report that period. */
  fiscalPeriod?: string;
  llm?: { model?: string; purpose: string } | false;
}

export interface EarningsResolution extends Resolution {
  filing: Filing;
  periodEnd: string | null;
  inferredFiscalPeriod: string;
}

export async function resolveEarnings(opts: ResolveEarningsOptions): Promise<EarningsResolution> {
  const company = await lookupCik(opts.ticker);
  const subs = await getSubmissions(company.cik);
  const filings = earningsFilings(subs);
  const filing = opts.accession ? subs.filings.find((f) => f.accession === opts.accession) : filings[0];
  if (!filing) throw new Error(`No earnings 8-K found for ${opts.ticker}${opts.accession ? ` (${opts.accession})` : ""}`);

  const exhibit = await getPressRelease(company.cik, filing.accession);
  if (!exhibit) throw new Error(`No Exhibit 99 press release in ${filing.accession}`);

  const res = await resolveExhibit(
    {
      ticker: company.ticker,
      cik: company.cik,
      fiscalPeriod: opts.fiscalPeriod ?? "",
      accession: filing.accession,
      acceptanceDateTime: filing.acceptanceDateTime,
      exhibitUrl: exhibit.url,
      exhibitSha256: exhibit.sha256,
      html: exhibit.html,
    },
    { llm: opts.llm ?? { purpose: "resolve" } },
  );

  const periodEnd = periodKeyToDate(res.tableResult.periodKey) ?? res.llmResult?.periodEnd ?? null;
  let inferred = "";
  if (periodEnd && subs.fiscalYearEnd) {
    let offset = 0;
    try {
      offset = fiscalYearOffset(await getCompanyFacts(company.cik), subs.fiscalYearEnd);
    } catch {
      offset = 0;
    }
    inferred = fiscalPeriodLabel(periodEnd, subs.fiscalYearEnd, offset);
  }
  if (!opts.fiscalPeriod) res.record.fiscalPeriod = inferred;
  else if (inferred && inferred !== opts.fiscalPeriod) {
    // The release reports a different quarter than the market asks about.
    res.record.status = "MISSING";
    res.record.values = {};
  }
  return { ...res, filing, periodEnd, inferredFiscalPeriod: inferred };
}
