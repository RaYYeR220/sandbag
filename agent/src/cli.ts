// Usage: pnpm resolve <TICKER> [--accession 0000000000-00-000000] [--period FY2027Q2] [--no-llm] [--diagnostics]

import { resolveEarnings } from "./resolver.js";

const args = process.argv.slice(2);
const ticker = args.find((a) => !a.startsWith("--"));
if (!ticker) {
  console.error("usage: resolve <TICKER> [--accession ACC] [--period FY2027Q2] [--no-llm] [--diagnostics]");
  process.exit(2);
}
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const res = await resolveEarnings({
  ticker,
  accession: flag("--accession"),
  fiscalPeriod: flag("--period"),
  llm: args.includes("--no-llm") ? false : { purpose: "resolve:cli" },
});
const out = args.includes("--diagnostics") ? { record: res.record, diagnostics: res.diagnostics, periodEnd: res.periodEnd } : res.record;
console.log(JSON.stringify(out, null, 2));
