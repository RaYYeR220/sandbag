// Dual-method resolution: a figure is asserted only when the deterministic
// table reader and the language-model reader return exactly the same value.

import type { MetricKey, MetricValue, ResolutionRecord, ResolutionStatus } from "../types.js";
import { microToDecimal } from "./decimal.js";
import { extractGuidance, type GuidanceHit } from "./guidance.js";
import { parseDocument, type DocModel } from "./html.js";
import { extractWithLlm, type LlmExtraction } from "./llm.js";
import { extractFromTables, type TableExtraction } from "./table.js";

export interface ResolveInput {
  ticker: string;
  cik: number;
  fiscalPeriod: string;
  accession: string;
  acceptanceDateTime: string;
  exhibitUrl: string;
  exhibitSha256: string;
  html: string;
}

export interface ResolveOptions {
  llm?: { model?: string; purpose: string } | false;
}

export interface Diagnostics {
  table: {
    statementTable: number | null;
    periodKey: number | null;
    columns: Partial<Record<MetricKey, string>>;
    confident: Partial<Record<MetricKey, boolean>>;
  };
  llm: {
    periodEnd: string | null;
    rejected: Partial<Record<MetricKey, string>>;
    model?: string;
    promptTokens?: number;
    completionTokens?: number;
    costUsd?: number;
    cached?: boolean;
    latencyMs?: number;
    error?: string;
  };
  guidance: {
    table: { kind: string; raw: string; quote: string } | null;
    llm: { kind: string; raw: string; quote: string } | null;
  };
}

export interface Resolution {
  record: ResolutionRecord;
  diagnostics: Diagnostics;
  doc: DocModel;
  tableResult: TableExtraction;
  guidanceResult: GuidanceHit | null;
  llmResult: LlmExtraction | null;
}

function combine(table: bigint | null | undefined, llm: bigint | null | undefined, quote: string): MetricValue | null {
  const t = table ?? null;
  const l = llm ?? null;
  if (t === null && l === null) return null;
  const agree = t !== null && l !== null && t === l;
  const methods: MetricValue["methods"] = {};
  if (t !== null) methods.table = microToDecimal(t);
  if (l !== null) methods.llm = microToDecimal(l);
  return {
    value: agree ? microToDecimal(t) : "",
    scaled: agree ? t.toString() : "",
    quote,
    methods,
    agree,
  };
}

export async function resolveExhibit(input: ResolveInput, opts: ResolveOptions = {}): Promise<Resolution> {
  const doc = parseDocument(input.html);
  const tableResult = extractFromTables(doc);
  const guidanceResult = extractGuidance(doc);

  let llmResult: LlmExtraction | null = null;
  let llmError: string | undefined;
  if (opts.llm !== false) {
    try {
      llmResult = await extractWithLlm(doc, opts.llm ?? { purpose: "resolve" });
    } catch (err) {
      llmError = err instanceof Error ? err.message : String(err);
    }
  }

  const values: ResolutionRecord["values"] = {};
  const put = (k: MetricKey, v: MetricValue | null) => {
    if (v) values[k] = v;
  };
  put("REVENUE", combine(tableResult.REVENUE?.micro, llmResult?.REVENUE?.micro, tableResult.REVENUE?.quote ?? llmResult?.REVENUE?.quote ?? ""));
  put(
    "EPS_GAAP_DILUTED",
    combine(tableResult.EPS_GAAP_DILUTED?.micro, llmResult?.EPS_GAAP_DILUTED?.micro, tableResult.EPS_GAAP_DILUTED?.quote ?? llmResult?.EPS_GAAP_DILUTED?.quote ?? ""),
  );
  put(
    "EPS_NONGAAP_DILUTED",
    combine(tableResult.EPS_NONGAAP_DILUTED?.micro, llmResult?.EPS_NONGAAP_DILUTED?.micro, tableResult.EPS_NONGAAP_DILUTED?.quote ?? llmResult?.EPS_NONGAAP_DILUTED?.quote ?? ""),
  );
  const g = guidanceResult?.kind === "usd" ? guidanceResult : null;
  const lg = llmResult?.guidance?.kind === "usd" ? llmResult.guidance : null;
  const gQuote = guidanceResult?.quote ?? llmResult?.guidance?.quote ?? "";
  put("GUIDE_NEXTQ_REV_LOW", combine(g?.low, lg?.low, gQuote));
  put("GUIDE_NEXTQ_REV_HIGH", combine(g?.high, lg?.high, gQuote));

  const present = Object.values(values);
  let status: ResolutionStatus;
  if (!values.REVENUE && !values.EPS_GAAP_DILUTED) status = "MISSING";
  else if (present.some((v) => !v.agree)) status = "DISAGREE";
  else status = "AGREED";

  const rejected: Diagnostics["llm"]["rejected"] = {};
  for (const k of ["REVENUE", "EPS_GAAP_DILUTED", "EPS_NONGAAP_DILUTED"] as const) {
    const f = llmResult?.[k];
    if (f && f.micro === null) rejected[k] = f.reason ?? "rejected";
  }

  const diagnostics: Diagnostics = {
    table: {
      statementTable: tableResult.statementTable,
      periodKey: tableResult.periodKey,
      columns: Object.fromEntries(
        (["REVENUE", "EPS_GAAP_DILUTED", "EPS_NONGAAP_DILUTED"] as const)
          .filter((k) => tableResult[k])
          .map((k) => [k, tableResult[k]!.column.header]),
      ),
      confident: Object.fromEntries(
        (["REVENUE", "EPS_GAAP_DILUTED", "EPS_NONGAAP_DILUTED"] as const)
          .filter((k) => tableResult[k])
          .map((k) => [k, tableResult[k]!.confident]),
      ),
    },
    llm: {
      periodEnd: llmResult?.periodEnd ?? null,
      rejected,
      ...(llmResult
        ? {
            model: llmResult.call.model,
            promptTokens: llmResult.call.promptTokens,
            completionTokens: llmResult.call.completionTokens,
            costUsd: llmResult.call.costUsd,
            cached: llmResult.call.cached,
            latencyMs: llmResult.call.latencyMs,
          }
        : {}),
      ...(llmError ? { error: llmError } : {}),
    },
    guidance: {
      table: guidanceResult ? { kind: guidanceResult.kind, raw: guidanceResult.raw, quote: guidanceResult.quote } : null,
      llm: llmResult?.guidance ? { kind: llmResult.guidance.kind, raw: llmResult.guidance.raw, quote: llmResult.guidance.quote } : null,
    },
  };

  const record: ResolutionRecord = {
    ticker: input.ticker,
    cik: input.cik,
    fiscalPeriod: input.fiscalPeriod,
    accession: input.accession,
    acceptanceDateTime: input.acceptanceDateTime,
    exhibitUrl: input.exhibitUrl,
    exhibitSha256: input.exhibitSha256,
    values,
    status,
  };
  return { record, diagnostics, doc, tableResult, guidanceResult, llmResult };
}
