/** Short display names; SEC conformed names ("ORACLE CORP", "lululemon athletica inc.") read badly in a table. */
const SHORT: Record<string, string> = {
  AAPL: "Apple",
  ADBE: "Adobe",
  AMD: "AMD",
  AMZN: "Amazon",
  AVGO: "Broadcom",
  CHWY: "Chewy",
  COIN: "Coinbase",
  CRM: "Salesforce",
  CRWD: "CrowdStrike",
  GME: "GameStop",
  GOOGL: "Alphabet",
  LULU: "Lululemon",
  META: "Meta",
  MSFT: "Microsoft",
  NFLX: "Netflix",
  NVDA: "NVIDIA",
  ORCL: "Oracle",
  PANW: "Palo Alto Networks",
  PL: "Planet Labs",
  PLTR: "Palantir",
  SNOW: "Snowflake",
  TSLA: "Tesla",
};

export function companyName(ticker: string, specCompany?: string | null): string {
  if (SHORT[ticker]) return SHORT[ticker];
  if (!specCompany) return ticker;
  return specCompany
    .replace(/,?\s+(inc\.?|corp\.?|corporation|holdings|plc|pbc|ltd\.?)$/i, "")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** "FY2026Q3" -> "FY26 Q3" (compact) or "FY2026 Q3" (long). */
export function periodLabel(fp: string, long = false): string {
  const m = /^FY(\d{4})Q([1-4])$/.exec(fp);
  if (!m) return fp;
  return long ? `FY${m[1]} Q${m[2]}` : `FY${m[1]!.slice(2)} Q${m[2]}`;
}
