import { keccak256, stringToHex, type Hex } from "viem";
import { canonicalJson } from "@sandbag/sdk";
import type { MetricKey, ResolutionRecord } from "../types.ts";

/**
 * The evidence bundle an assertion points at. It is small enough to live onchain as a data URI, and it carries
 * everything a disputer needs to check the figures in a minute: the exact filing, the exhibit's hash, and the
 * verbatim line each figure was read from, plus what each independent reader returned.
 */
export interface EvidenceBundle {
  v: 1;
  eventId: string;
  ticker: string;
  fiscalPeriod: string;
  source: {
    form: "8-K";
    item: "2.02";
    accession: string;
    acceptanceDateTime: string;
    exhibitUrl: string;
    exhibitSha256: string;
    filingIndex: string;
  };
  method: "two independent readers (statement table, quoted language-model extraction) must return the identical figure";
  figures: Record<string, { value: string; scaled: string; quote: string; table?: string; llm?: string }>;
}

export function buildEvidence(eventId: bigint, rec: ResolutionRecord, metrics: MetricKey[]): EvidenceBundle {
  const figures: EvidenceBundle["figures"] = {};
  for (const m of metrics) {
    const v = rec.values[m];
    if (!v || !v.agree) continue;
    figures[m] = {
      value: v.value,
      scaled: v.scaled,
      quote: v.quote.length > 280 ? `${v.quote.slice(0, 277)}...` : v.quote,
      table: v.methods.table,
      llm: v.methods.llm,
    };
  }
  const acc = rec.accession.replace(/-/g, "");
  return {
    v: 1,
    eventId: eventId.toString(),
    ticker: rec.ticker,
    fiscalPeriod: rec.fiscalPeriod,
    source: {
      form: "8-K",
      item: "2.02",
      accession: rec.accession,
      acceptanceDateTime: rec.acceptanceDateTime,
      exhibitUrl: rec.exhibitUrl,
      exhibitSha256: rec.exhibitSha256,
      filingIndex: `https://www.sec.gov/Archives/edgar/data/${rec.cik}/${acc}/`,
    },
    method: "two independent readers (statement table, quoted language-model extraction) must return the identical figure",
    figures,
  };
}

const PREFIX = "data:application/json;base64,";

export function evidenceToChain(bundle: EvidenceBundle): { hash: Hex; uri: string } {
  const json = canonicalJson(bundle);
  return { hash: keccak256(stringToHex(json)), uri: PREFIX + Buffer.from(json, "utf8").toString("base64") };
}

export function evidenceFromUri(uri: string): EvidenceBundle | null {
  if (!uri.startsWith(PREFIX)) return null;
  try {
    return JSON.parse(Buffer.from(uri.slice(PREFIX.length), "base64").toString("utf8")) as EvidenceBundle;
  } catch {
    return null;
  }
}
