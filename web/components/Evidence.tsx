"use client";

import { keccak256, stringToHex } from "viem";
import { metricId } from "@sandbag/sdk";
import { figure, metricInfo } from "@/lib/format";

/**
 * Anyone can assert, so the evidence bundle is untrusted input. It is parsed defensively, its hash is checked
 * against the one stored onchain, links are only rendered to sec.gov, and the readers' agreement is shown as the
 * asserter's own claim. Readers should open the filing and compare.
 */

interface Figure {
  value: string;
  scaled: string;
  quote: string;
  table?: string;
  llm?: string;
}
interface Bundle {
  ticker: string;
  fiscalPeriod: string;
  source: { accession: string; acceptanceDateTime: string; exhibitUrl: string; exhibitSha256: string; filingIndex: string };
  figures: Record<string, Figure>;
}

const PREFIX = "data:application/json;base64,";
const str = (v: unknown, max = 600): string | null => (typeof v === "string" && v.length <= max ? v : null);

function parse(text: string): Bundle | null {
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
    const figures: Record<string, Figure> = {};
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
      source: source as Bundle["source"],
      figures,
    };
  } catch {
    return null;
  }
}

const secLink = (u: string) => (/^https:\/\/www\.sec\.gov\//.test(u) ? u : null);

export function Evidence({ uri, hash }: { uri: string; hash: string }) {
  let text: string | null = null;
  if (typeof uri === "string" && uri.startsWith(PREFIX) && uri.length < 20_000) {
    try {
      const bin = atob(uri.slice(PREFIX.length));
      text = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    } catch {
      text = null;
    }
  }
  const b = text ? parse(text) : null;
  const matches = text ? keccak256(stringToHex(text)).toLowerCase() === hash.toLowerCase() : false;

  if (!b) {
    return <p className="num mt-2 text-xs text-ink-3">Evidence {hash.slice(0, 10)}… could not be read. Check the filing directly.</p>;
  }
  const index = secLink(b.source.filingIndex);
  const exhibit = secLink(b.source.exhibitUrl);
  return (
    <div className="mt-3 rounded-[var(--radius)] border hair p-3 text-xs">
      <div className={`num mb-2 ${matches ? "text-ink-2" : "text-red-700"}`}>
        {matches ? "Evidence matches the hash stored onchain" : "EVIDENCE DOES NOT MATCH THE ONCHAIN HASH"}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-ink-3">
        {index ? (
          <a href={index} target="_blank" rel="noreferrer noopener" className="num underline">
            8-K {b.source.accession}
          </a>
        ) : (
          <span className="num">8-K {b.source.accession} (link not on sec.gov)</span>
        )}
        <span className="num">accepted {b.source.acceptanceDateTime.replace("T", " ").slice(0, 16)} UTC</span>
        {exhibit && (
          <a href={exhibit} target="_blank" rel="noreferrer noopener" className="underline">
            Exhibit 99.1
          </a>
        )}
        <span className="num" title="sha256 of the exhibit, as stated by the asserter">
          sha256 {b.source.exhibitSha256.slice(0, 8)}…{b.source.exhibitSha256.slice(-4)}
        </span>
      </div>
      <ul className="mt-3 space-y-2">
        {Object.entries(b.figures).map(([metric, f]) => {
          let label = metric;
          let shown = f.value;
          try {
            const id = metricId(metric);
            label = metricInfo(id).label;
            shown = figure(id, f.scaled);
          } catch {
            // keep raw strings
          }
          return (
            <li key={metric}>
              <div className="flex justify-between gap-4">
                <span>{label}</span>
                <span className="num text-ink">{shown}</span>
              </div>
              <div className="num mt-0.5 break-words text-ink-3">“{f.quote}”</div>
              <div className="mt-0.5 text-ink-3">
                As stated by the asserter: statement-table reader {f.table === f.value ? "agrees" : "differs"}, language-model reader{" "}
                {f.llm === f.value ? "agrees" : "differs"}. Open the filing to check.
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
