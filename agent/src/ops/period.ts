import { earningsFilings, getSubmissions, lookupCik } from "../edgar/client.ts";
import { resolveEarnings, type EarningsResolution } from "../resolver.ts";

/**
 * Find the earnings release that reports `fiscalPeriod` among the company's most recent Item 2.02 filings
 * (usually the latest one; older ones matter for replays or when a company files a second 8-K afterwards).
 * The cheap table-only pass picks the filing; the full two-reader pass runs only on that filing.
 */
export async function resolveForPeriod(ticker: string, fiscalPeriod: string, maxFilings = 4): Promise<EarningsResolution | null> {
  const company = await lookupCik(ticker);
  const filings = earningsFilings(await getSubmissions(company.cik)).slice(0, maxFilings);
  for (const f of filings) {
    const probe = await resolveEarnings({ ticker, accession: f.accession, fiscalPeriod, llm: false }).catch(() => null);
    if (!probe || probe.record.status === "MISSING") continue;
    return resolveEarnings({ ticker, accession: f.accession, fiscalPeriod });
  }
  return null;
}
