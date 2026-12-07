import { earningsFilings, getSubmissions, lookupCik } from "../edgar/client.ts";
import { resolveEarnings, type EarningsResolution } from "../resolver.ts";

/** Full two-reader passes are memoised per filing and period, so the loop does not re-ask the model every pass. */
const memo = new Map<string, { at: number; res: EarningsResolution | null }>();
const MEMO_MS = 15 * 60_000;

async function fullPass(ticker: string, accession: string, fiscalPeriod: string): Promise<EarningsResolution | null> {
  const key = `${accession}|${fiscalPeriod}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.res;
  const res = await resolveEarnings({ ticker, accession, fiscalPeriod }).catch(() => null);
  const keep = res && res.record.status !== "MISSING" ? res : null;
  memo.set(key, { at: Date.now(), res: keep });
  return keep;
}

/**
 * Find the earnings release that reports `fiscalPeriod` among the company's most recent Item 2.02 filings
 * (usually the latest one; older ones matter for replays or when a company files a second 8-K afterwards).
 *
 * The cheap table-only pass picks the filing when it can establish the reporting period. Some statement layouts
 * hide the period from the table reader; for those filings the full two-reader pass (whose language-model reader
 * reports the period too) decides, so they are not silently skipped. `notBefore` drops filings accepted earlier,
 * which on mainnet means no model call happens until a new release exists.
 */
export async function resolveForPeriod(
  ticker: string,
  fiscalPeriod: string,
  opts: { maxFilings?: number; notBefore?: Date } = {},
): Promise<EarningsResolution | null> {
  const company = await lookupCik(ticker);
  const filings = earningsFilings(await getSubmissions(company.cik))
    .filter((f) => !opts.notBefore || new Date(f.acceptanceDateTime).getTime() >= opts.notBefore.getTime())
    .slice(0, opts.maxFilings ?? 4);
  for (const f of filings) {
    const probe = await resolveEarnings({ ticker, accession: f.accession, fiscalPeriod, llm: false }).catch(() => null);
    if (probe && probe.record.status !== "MISSING") return fullPass(ticker, f.accession, fiscalPeriod);
    // Which quarter does the table reader think this release reports? Empty means it cannot tell.
    const seen = await resolveEarnings({ ticker, accession: f.accession, llm: false }).catch(() => null);
    if (seen && !seen.record.fiscalPeriod) {
      // let both readers decide (the language-model reader reports the period too)
      const full = await fullPass(ticker, f.accession, fiscalPeriod);
      if (full) return full;
    }
  }
  return null;
}
