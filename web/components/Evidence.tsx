"use client";

import { metricInfo, figure } from "@/lib/format";
import { metricId } from "@sandbag/sdk";

interface Bundle {
  v: number;
  ticker: string;
  fiscalPeriod: string;
  source: {
    accession: string;
    acceptanceDateTime: string;
    exhibitUrl: string;
    exhibitSha256: string;
    filingIndex: string;
  };
  figures: Record<string, { value: string; scaled: string; quote: string; table?: string; llm?: string }>;
}

const PREFIX = "data:application/json;base64,";

function decode(uri: string): Bundle | null {
  if (!uri.startsWith(PREFIX)) return null;
  try {
    const bin = atob(uri.slice(PREFIX.length));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Bundle;
  } catch {
    return null;
  }
}

/** The evidence an assertion carries onchain, unpacked: where each figure was read, and by whom. */
export function Evidence({ uri, hash }: { uri: string; hash: string }) {
  const b = decode(uri);
  if (!b) {
    return (
      <p className="num text-xs text-ink-3">
        evidence {hash.slice(0, 10)}… {uri.startsWith("http") && <a href={uri} className="underline" target="_blank" rel="noreferrer">open</a>}
      </p>
    );
  }
  return (
    <div className="mt-2 rounded-[var(--radius)] border hair p-3 text-xs">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-ink-3">
        <a href={b.source.filingIndex} target="_blank" rel="noreferrer" className="num underline">
          8-K {b.source.accession}
        </a>
        <span className="num">accepted {b.source.acceptanceDateTime.replace("T", " ").slice(0, 16)} UTC</span>
        <a href={b.source.exhibitUrl} target="_blank" rel="noreferrer" className="underline">
          Exhibit 99.1
        </a>
        <span className="num" title="sha256 of the exhibit as fetched from EDGAR">
          sha256 {b.source.exhibitSha256.slice(0, 8)}…{b.source.exhibitSha256.slice(-4)}
        </span>
      </div>
      <ul className="mt-3 space-y-2">
        {Object.entries(b.figures).map(([metric, f]) => {
          const id = metricId(metric);
          return (
            <li key={metric}>
              <div className="flex justify-between gap-4">
                <span>{metricInfo(id).label}</span>
                <span className="num text-ink">{figure(id, f.scaled)}</span>
              </div>
              <div className="num mt-0.5 break-words text-ink-3">“{f.quote}”</div>
              <div className="mt-0.5 text-ink-3">
                Statement-table reader {f.table === f.value ? "✓" : "✗"} · language-model reader {f.llm === f.value ? "✓" : "✗"} · both must
                agree before anything is asserted
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
