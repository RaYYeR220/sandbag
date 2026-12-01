// Venice AI chat-completions client. Every response is cached on disk
// by a hash of the request, every billed call is appended to a spend ledger,
// and a per-process budget refuses calls that would cross it.

import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE_DIR } from "../edgar/http.js";

const API = "https://api.venice.ai/api/v1";
export const DEFAULT_MODEL = process.env.SANDBAG_LLM_MODEL ?? "mistral-small-3-2-24b-instruct";

const VENICE_DIR = join(CACHE_DIR, "venice");
const LEDGER = join(VENICE_DIR, "ledger.jsonl");

/**
 * The API key comes from VENICE_API_KEY, or from a dotenv-style secrets file
 * named by SANDBAG_SECRETS_FILE. The file is parsed for that single line and
 * never executed.
 */
export function veniceKey(): string {
  const fromEnv = process.env.VENICE_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const file = process.env.SANDBAG_SECRETS_FILE;
  if (file) {
    const line = readFileSync(file, "utf8")
      .split(/\r?\n/)
      .find((l) => /^\s*(export\s+)?VENICE_API_KEY\s*=/.test(l));
    if (line) {
      const v = line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
      if (v) return v;
    }
  }
  throw new Error("VENICE_API_KEY is not set (env or SANDBAG_SECRETS_FILE)");
}

export interface Pricing {
  inUsdPerM: number;
  outUsdPerM: number;
  contextTokens: number;
}

let pricingCache: Record<string, Pricing> | null = null;

export async function modelPricing(model: string): Promise<Pricing> {
  if (!pricingCache) {
    const path = join(VENICE_DIR, "models.json");
    let raw: string | null = null;
    try {
      raw = await readFile(path, "utf8");
      const age = Date.now() - JSON.parse(raw).fetchedAt;
      if (age > 24 * 3600 * 1000) raw = null;
    } catch {
      raw = null;
    }
    if (!raw) {
      const res = await fetch(`${API}/models?type=text`, { headers: { Authorization: `Bearer ${veniceKey()}` } });
      if (!res.ok) throw new Error(`Venice models: HTTP ${res.status}`);
      const j = (await res.json()) as { data: { id: string; model_spec?: { availableContextTokens?: number; pricing?: { input?: { usd?: number }; output?: { usd?: number } } } }[] };
      const models: Record<string, Pricing> = {};
      for (const d of j.data) {
        models[d.id] = {
          inUsdPerM: d.model_spec?.pricing?.input?.usd ?? 0,
          outUsdPerM: d.model_spec?.pricing?.output?.usd ?? 0,
          contextTokens: d.model_spec?.availableContextTokens ?? 32000,
        };
      }
      raw = JSON.stringify({ fetchedAt: Date.now(), models });
      await mkdir(VENICE_DIR, { recursive: true });
      await writeFile(path, raw);
    }
    pricingCache = JSON.parse(raw).models as Record<string, Pricing>;
  }
  const p = pricingCache[model];
  if (!p) throw new Error(`Unknown Venice model ${model}`);
  return p;
}

export async function veniceBalanceUsd(): Promise<number | null> {
  try {
    const res = await fetch(`${API}/api_keys/rate_limits`, { headers: { Authorization: `Bearer ${veniceKey()}` } });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: { balances?: { USD?: number } } };
    return j.data?.balances?.USD ?? null;
  } catch {
    return null;
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  maxTokens: number;
  /** JSON schema for structured output; falls back to plain JSON mode when absent. */
  schema?: { name: string; schema: Record<string, unknown> };
  purpose: string;
}

export interface ChatResult {
  content: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  cached: boolean;
  latencyMs: number;
}

export class BudgetExceededError extends Error {}

let budgetUsd = Number(process.env.SANDBAG_LLM_BUDGET_USD ?? "1");
let spentUsd = 0;

export function setBudget(usd: number, alreadySpent = 0): void {
  budgetUsd = usd;
  spentUsd = alreadySpent;
}

export function spentThisProcess(): number {
  return spentUsd;
}

export async function ledgerSpend(purposePrefix = ""): Promise<number> {
  try {
    const lines = (await readFile(LEDGER, "utf8")).split("\n").filter(Boolean);
    return lines
      .map((l) => JSON.parse(l) as { purpose: string; costUsd: number })
      .filter((e) => e.purpose.startsWith(purposePrefix))
      .reduce((s, e) => s + e.costUsd, 0);
  } catch {
    return 0;
  }
}

function cacheKey(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

export async function chat(req: ChatRequest): Promise<ChatResult> {
  const model = req.model ?? DEFAULT_MODEL;
  const body = {
    model,
    messages: req.messages,
    temperature: 0,
    max_tokens: req.maxTokens,
    response_format: req.schema
      ? { type: "json_schema", json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } }
      : { type: "json_object" },
    venice_parameters: { include_venice_system_prompt: false, disable_thinking: true },
  };
  const key = cacheKey(body);
  const cachePath = join(VENICE_DIR, "responses", `${key}.json`);
  try {
    const hit = JSON.parse(await readFile(cachePath, "utf8")) as ChatResult;
    return { ...hit, cached: true };
  } catch {
    /* not cached */
  }

  const price = await modelPricing(model);
  const promptChars = req.messages.reduce((s, m) => s + m.content.length, 0);
  const estimate = ((promptChars / 3) * price.inUsdPerM + req.maxTokens * price.outUsdPerM) / 1e6;
  if (spentUsd + estimate > budgetUsd) {
    throw new BudgetExceededError(`LLM budget $${budgetUsd.toFixed(2)} would be exceeded (spent $${spentUsd.toFixed(4)}, next ≈ $${estimate.toFixed(4)})`);
  }

  const started = Date.now();
  let res: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await fetch(`${API}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${veniceKey()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    // Rate limits and transient upstream errors are retried; a timeout is not
    // (it may already have been billed).
    if (res.status === 429 || res.status === 502 || res.status === 503) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    break;
  }
  if (!res || !res.ok) {
    const text = res ? await res.text() : "no response";
    throw new Error(`Venice chat HTTP ${res?.status}: ${text.slice(0, 300)}`);
  }
  const j = (await res.json()) as {
    choices: { message: { content: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const promptTokens = j.usage?.prompt_tokens ?? 0;
  const completionTokens = j.usage?.completion_tokens ?? 0;
  const costUsd = (promptTokens * price.inUsdPerM + completionTokens * price.outUsdPerM) / 1e6;
  spentUsd += costUsd;
  const result: ChatResult = {
    content: j.choices[0]?.message?.content ?? "",
    model,
    promptTokens,
    completionTokens,
    costUsd,
    cached: false,
    latencyMs: Date.now() - started,
  };
  await mkdir(join(VENICE_DIR, "responses"), { recursive: true });
  await writeFile(cachePath, JSON.stringify(result));
  await appendFile(
    LEDGER,
    JSON.stringify({ at: new Date().toISOString(), purpose: req.purpose, model, promptTokens, completionTokens, costUsd }) + "\n",
  );
  return result;
}

/** Parse a JSON object out of a model reply, tolerating code fences. */
export function parseJsonReply<T>(content: string): T | null {
  const s = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(s) as T;
  } catch {
    const a = s.indexOf("{");
    const b = s.lastIndexOf("}");
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(s.slice(a, b + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}
