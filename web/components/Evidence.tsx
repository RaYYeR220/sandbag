"use client";

import { metricId } from "@sandbag/sdk";
import { figure, metricInfo } from "@/lib/format";
import { decodeEvidence, evidenceMatches, parseEvidence, secLink } from "@/lib/evidence";

/**
 * Anyone can assert, so the evidence bundle is untrusted input. It is parsed defensively (lib/evidence.ts), its hash
 * is checked against the one stored onchain, links are only rendered to sec.gov, and the readers' agreement is shown
 * as the asserter's own claim. Readers should open the filing and compare.
 */
export function Evidence({ uri, hash }: { uri: string; hash: string }) {
  const text = decodeEvidence(uri);
  const b = text ? parseEvidence(text) : null;
  const matches = text ? evidenceMatches(text, hash) : false;

  if (!b) {
    return <p className="num mt-3 text-xs text-ink-2">Evidence {hash.slice(0, 10)}… could not be read. Check the filing directly.</p>;
  }
  const index = secLink(b.source.filingIndex);
  const exhibit = secLink(b.source.exhibitUrl);
  return (
    <div className="mt-5 rounded-[8px] bg-raise p-4 text-xs">
      <div className={`num mb-2 flex items-center gap-2 ${matches ? "text-ink-2" : "font-medium text-[var(--sb-err)]"}`}>
        {matches && <span className="dot" style={{ background: "var(--sb-blue)" }} />}
        {matches ? "Evidence matches the hash stored onchain" : "Evidence does not match the hash stored onchain"}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-ink-2">
        {index ? (
          <a href={index} target="_blank" rel="noreferrer noopener" className="num link text-ink">
            8-K {b.source.accession}
          </a>
        ) : (
          <span className="num">8-K {b.source.accession} (link not on sec.gov)</span>
        )}
        <span className="num">accepted {b.source.acceptanceDateTime.replace("T", " ").slice(0, 16)} UTC</span>
        {exhibit && (
          <a href={exhibit} target="_blank" rel="noreferrer noopener" className="link">
            Exhibit 99.1
          </a>
        )}
        <span className="num" title="sha256 of the exhibit, as stated by the asserter">
          sha256 {b.source.exhibitSha256.slice(0, 8)}…{b.source.exhibitSha256.slice(-4)}
        </span>
      </div>
      <ul className="mt-3 space-y-3">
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
              <div className="flex justify-between gap-4 text-[13px]">
                <span>{label}</span>
                <span className="num font-medium text-blue">{shown}</span>
              </div>
              <div className="num mt-1 break-words text-ink-2">“{f.quote}”</div>
              <div className="mt-1 text-ink-2">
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
