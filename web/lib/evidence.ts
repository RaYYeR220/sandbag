import { keccak256, stringToHex } from "viem";

/**
 * Anyone can assert, so the evidence bundle is untrusted input. It is parsed defensively, its hash is checked
 * against the one stored onchain, and links are only rendered to sec.gov. Shared by the event page (client)
 * and the landing page (server).
 */

export interface EvidenceFigure {
  value: string;
  scaled: string;
  quote: string;
  table?: string;
  llm?: string;
}
export interface EvidenceBundle {
  ticker: string;
  fiscalPeriod: string;
  source: { accession: string; acceptanceDateTime: string; exhibitUrl: string; exhibitSha256: string; filingIndex: string };
  figures: Record<string, EvidenceFigure>;
}

const PREFIX = "data:application/json;base64,";
const str = (v: unknown, max = 600): string | null => (typeof v === "string" && v.length <= max ? v : null);

/** data: URI -> JSON text, or null if it is not a small base64 JSON data URI. */
export function decodeEvidence(uri: string): string | null {
  if (typeof uri !== "string" || !uri.startsWith(PREFIX) || uri.length >= 20_000) return null;
  try {
    const bin = atob(uri.slice(PREFIX.length));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function parseEvidence(text: string): EvidenceBundle | null {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const s = j.source as Record<string, unknown> | undefined;
    const figs = j.figures as Record<string, Record<string, unknown>> | undefined;
    if (!s || !figs || typeof figs !== "object") return null;
    const source = {
      accession: str(s.accession, 40),
      acceptanceDateTime: str(s.acceptanceDateTime, 40),
      exhibitUrl: str(s.exhibitUrl, 300),
      exhibitSha256: str(s.exhibitSha256, 80),
      filingIndex: str(s.filingIndex, 300),
    };
    if (Object.values(source).some((v) => v === null)) return null;
    const figures: Record<string, EvidenceFigure> = {};
    for (const [k, f] of Object.entries(figs).slice(0, 8)) {
      if (!/^[A-Z_]{3,31}$/.test(k) || !f) continue;
      const value = str(f.value, 40);
      const scaled = str(f.scaled, 40);
      const quote = str(f.quote, 400);
      if (!value || !scaled || !/^-?\d+$/.test(scaled) || quote === null) continue;
      figures[k] = { value, scaled, quote, table: str(f.table, 40) ?? undefined, llm: str(f.llm, 40) ?? undefined };
    }
    return {
      ticker: str(j.ticker, 12) ?? "",
      fiscalPeriod: str(j.fiscalPeriod, 12) ?? "",
      source: source as EvidenceBundle["source"],
      figures,
    };
  } catch {
    return null;
  }
}

export const evidenceMatches = (text: string, hash: string) => keccak256(stringToHex(text)).toLowerCase() === hash.toLowerCase();

export const secLink = (u: string) => (/^https:\/\/www\.sec\.gov\//.test(u) ? u : null);
