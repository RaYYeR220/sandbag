// SEC fair-access HTTP client: one shared queue (≤5 requests/second), a
// descriptive User-Agent, and a write-through disk cache so a rerun never
// re-downloads a document it has already seen.

import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";


const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const CACHE_DIR = process.env.SANDBAG_CACHE_DIR ?? join(AGENT_ROOT, ".cache");

/** Minimum spacing between two SEC requests: 5 req/s ceiling with headroom. */
const MIN_INTERVAL_MS = 210;

let nextSlot = 0;
let networkRequests = 0;
let cacheHits = 0;

/**
 * How long a cached copy of a mutable endpoint (submissions, companyfacts,
 * ticker map) stays fresh. Archived filing documents never change and are
 * always served from cache once fetched. Evaluation runs pin this to Infinity
 * so results are reproducible offline.
 */
let mutableTtlMs = 6 * 60 * 60 * 1000;

export function setMutableCacheTtl(ms: number): void {
  mutableTtlMs = ms;
}

export function secStats(): { networkRequests: number; cacheHits: number } {
  return { networkRequests, cacheHits };
}

/** SEC EDGAR refuses (403) any client whose User-Agent does not name an organisation and a contact email. */
function userAgent(): string {
  const ua = process.env.SEC_USER_AGENT?.trim();
  if (!ua || !/\S+@\S+\.\S+/.test(ua)) {
    throw new Error('SEC_USER_AGENT must be "<organisation> <contact email>"; SEC EDGAR refuses requests without a contact.');
  }
  return ua;
}

async function takeSlot(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_INTERVAL_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

export function cachePathFor(url: string): string {
  const u = new URL(url);
  let path = u.pathname.replace(/^\/+/, "");
  if (path === "" || path.endsWith("/")) path += "index";
  // Keep paths readable but safe on every filesystem.
  path = path
    .split("/")
    .map((seg) => seg.replace(/[^A-Za-z0-9._-]/g, "_"))
    .join("/");
  if (u.search) path += "__" + createHash("sha1").update(u.search).digest("hex").slice(0, 12);
  return join(CACHE_DIR, "sec", u.hostname, path);
}

function isImmutable(url: string): boolean {
  return /\/Archives\/edgar\/data\//.test(url);
}

async function readFresh(path: string, immutable: boolean): Promise<string | null> {
  try {
    const s = await stat(path);
    if (!immutable && Date.now() - s.mtimeMs > mutableTtlMs) return null;
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

/** Fetch a SEC URL as text, honouring the cache and the request budget. */
export async function secGetText(url: string): Promise<string> {
  const path = cachePathFor(url);
  const cached = await readFresh(path, isImmutable(url));
  if (cached !== null) {
    cacheHits++;
    return cached;
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    await takeSlot();
    networkRequests++;
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": userAgent(),
          "Accept-Encoding": "gzip, deflate",
          Accept: "application/json, text/html, */*",
        },
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`SEC ${res.status} for ${url}`);
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      if (res.status === 403) {
        throw new HttpError(
          403,
          url,
          `SEC refused the request (403) for ${url}. EDGAR only serves clients that declare themselves; ` +
            `set SEC_USER_AGENT to "<organisation> <contact>" (current: "${userAgent()}").`,
        );
      }
      if (!res.ok) throw new HttpError(res.status, url);
      const body = await res.text();
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body, "utf8");
      return body;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function secGetJson<T>(url: string): Promise<T> {
  return JSON.parse(await secGetText(url)) as T;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    message?: string,
  ) {
    super(message ?? `HTTP ${status} for ${url}`);
  }
}
