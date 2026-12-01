// The two baselines the resolver is graded against.
//   A: one naive LLM pass over the whole release with a plain question.
//   B: regex first-match on the "Total revenue(s)" line and the first "diluted" figure.

import { chat, parseJsonReply, type ChatResult } from "../src/llm/venice.js";
import type { DocModel } from "../src/extract/html.js";
import { applyScale, microToDecimal, parsePrinted, type Scale } from "../src/extract/decimal.js";
import { findScale } from "../src/extract/table.js";

export interface BaselinePrediction {
  REVENUE: string | null; // decimal USD
  EPS_GAAP_DILUTED: string | null;
}

/** Characters of release text sent to the naive pass (≈35k tokens; keeps cost bounded). */
export const NAIVE_MAX_CHARS = 120_000;

export async function naiveLlm(
  doc: DocModel,
  opts: { model?: string; purpose: string },
): Promise<{ prediction: BaselinePrediction; call: Omit<ChatResult, "content">; raw: string }> {
  const text = doc.text.slice(0, NAIVE_MAX_CHARS);
  const res = await chat({
    model: opts.model,
    purpose: opts.purpose,
    maxTokens: 200,
    messages: [
      { role: "system", content: "You are a helpful financial analyst." },
      {
        role: "user",
        content:
          `Here is a company's quarterly earnings press release.\n\n${text}\n\n` +
          `What was the company's total revenue for the most recent quarter, in US dollars, and its diluted earnings per share for that quarter? ` +
          `Respond with JSON: {"revenue_usd": number, "diluted_eps": number}`,
      },
    ],
  });
  const j = parseJsonReply<{ revenue_usd?: unknown; diluted_eps?: unknown }>(res.content);
  const num = (v: unknown): string | null => {
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    if (typeof v === "string") {
      const p = parsePrinted(v.replace(/[^0-9.,()$-]/g, ""));
      return p ? microToDecimal(p.micro) : null;
    }
    return null;
  };
  const { content, ...call } = res;
  return { prediction: { REVENUE: num(j?.revenue_usd), EPS_GAAP_DILUTED: num(j?.diluted_eps) }, call, raw: content };
}

const NUMBER = /\(?\$?\s?\d[\d,]*(?:\.\d+)?\)?/;

export function regexBaseline(doc: DocModel): BaselinePrediction {
  const lines = doc.text.split("\n");
  let revenue: string | null = null;
  for (let i = 0; i < lines.length && revenue === null; i++) {
    const line = lines[i]!;
    const m = line.match(/total (net )?revenues?/i);
    if (!m) continue;
    const after = line.slice((m.index ?? 0) + m[0].length);
    const n = after.match(NUMBER);
    if (!n) continue;
    const p = parsePrinted(n[0]);
    if (!p) continue;
    const word = after.slice((n.index ?? 0) + n[0].length).match(/^\s*(billion|million|thousand)/i)?.[1];
    const scale: Scale =
      (word ? ((word.toLowerCase() + "s") as Scale) : null) ?? findScale(lines.slice(0, i).join("\n"), true) ?? "units";
    revenue = microToDecimal(applyScale(p.micro, scale));
  }
  let eps: string | null = null;
  for (const line of lines) {
    if (!/diluted/i.test(line)) continue;
    const n = line.match(/\(?\$?\s?\d+\.\d{2}\)?/);
    if (!n) continue;
    const p = parsePrinted(n[0]);
    if (p) {
      eps = microToDecimal(p.micro);
      break;
    }
  }
  return { REVENUE: revenue, EPS_GAAP_DILUTED: eps };
}
