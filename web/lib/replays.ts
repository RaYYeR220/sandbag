// Releases that can be replayed on Base Sepolia as live demonstrations. Each strike ladder comes from the
// company's own next-quarter guidance in the release before, exactly as it would have been drafted at the time;
// the resolver then settles it from the real 8-K for that quarter. Testnet only.
export interface Replay {
  ticker: string;
  company: string;
  cik: string;
  fiscalPeriod: string;
  periodEnd: string;
  guideLow: string;
  guideHigh: string;
  guideAccession: string;
  stock: `0x${string}`;
  symbol: string;
}

export const REPLAYS: Replay[] = [
  {
    "ticker": "NVDA",
    "company": "NVIDIA CORP",
    "cik": "0001045810",
    "fiscalPeriod": "FY2027Q2",
    "guideLow": "89180000000",
    "guideHigh": "92820000000",
    "guideAccession": "0001045810-26-000051",
    "stock": "0xb20000000000000000000078ee7ce2fE4908108C",
    "symbol": "NVDAc",
    "periodEnd": "2026-07-26"
  },
  {
    "ticker": "META",
    "company": "Meta Platforms, Inc.",
    "cik": "0001326801",
    "fiscalPeriod": "FY2026Q3",
    "guideLow": "61000000000",
    "guideHigh": "64000000000",
    "guideAccession": "0001628280-26-050596",
    "stock": "0xb2000000000000000000008bC8786B856E61707C",
    "symbol": "METAc",
    "periodEnd": "2026-09-30"
  },
  {
    "ticker": "AVGO",
    "company": "Broadcom Inc.",
    "cik": "0001730168",
    "fiscalPeriod": "FY2026Q3",
    "guideLow": "29400000000",
    "guideHigh": "29400000000",
    "guideAccession": "0001730168-26-000051",
    "stock": "0xB200000000000000000000Fc737aeA6196aB5a4c",
    "symbol": "AVGOc",
    "periodEnd": "2026-08-02"
  },
  {
    "ticker": "ADBE",
    "company": "ADOBE INC.",
    "cik": "0000796343",
    "fiscalPeriod": "FY2026Q3",
    "guideLow": "6670000000",
    "guideHigh": "6720000000",
    "guideAccession": "0000796343-26-000109",
    "stock": "0xB20000000000000000000034533Ed3961f222Cd4",
    "symbol": "ADBEc",
    "periodEnd": "2026-08-28"
  },
  {
    "ticker": "CRM",
    "company": "Salesforce, Inc.",
    "cik": "0001108524",
    "fiscalPeriod": "FY2027Q2",
    "guideLow": "11270000000",
    "guideHigh": "11350000000",
    "guideAccession": "0001108524-26-000125",
    "stock": "0xB2000000000000000000006432a3a7991e718DBB",
    "symbol": "CRMc",
    "periodEnd": "2026-07-31"
  },
  {
    "ticker": "PANW",
    "company": "Palo Alto Networks Inc",
    "cik": "0001327567",
    "fiscalPeriod": "FY2027Q1",
    "guideLow": "3300000000",
    "guideHigh": "3310000000",
    "guideAccession": "0001327567-26-000019",
    "stock": "0xb2000000000000000000008b934a18e189efe90f",
    "symbol": "PANWc",
    "periodEnd": "2026-10-31"
  },
  {
    "ticker": "LULU",
    "company": "lululemon athletica inc.",
    "cik": "0001397187",
    "fiscalPeriod": "FY2026Q2",
    "guideLow": "2450000000",
    "guideHigh": "2475000000",
    "guideAccession": "0001397187-26-000077",
    "stock": "0xB200000000000000000000989dc22D3656717734",
    "symbol": "LULUc",
    "periodEnd": "2026-08-02"
  },
  {
    "ticker": "AMD",
    "company": "ADVANCED MICRO DEVICES INC",
    "cik": "0000002488",
    "fiscalPeriod": "FY2026Q3",
    "guideLow": "13000000000",
    "guideHigh": "13000000000",
    "guideAccession": "0000002488-26-000121",
    "stock": "0xB2000000000000000000000d8Ce462E99ee7A47B",
    "symbol": "AMDc",
    "periodEnd": "2026-09-26"
  },
  {
    "ticker": "PLTR",
    "company": "Palantir Technologies Inc.",
    "cik": "0001321655",
    "fiscalPeriod": "FY2026Q3",
    "guideLow": "2160000000",
    "guideHigh": "2164000000",
    "guideAccession": "0001321655-26-000039",
    "stock": "0xb2000000000000000000007d16372840dF4dAbbe",
    "symbol": "PLTRc",
    "periodEnd": "2026-09-30"
  },
  {
    "ticker": "CRWD",
    "company": "CrowdStrike Holdings, Inc.",
    "cik": "0001535527",
    "fiscalPeriod": "FY2027Q3",
    "guideLow": "1523200000",
    "guideHigh": "1529200000",
    "guideAccession": "0001535527-26-000029",
    "stock": "0xb200000000000000000000A0dE75786C9f8fC58c",
    "symbol": "CRWDc",
    "periodEnd": "2026-10-31"
  }
];
