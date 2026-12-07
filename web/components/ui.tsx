import type { ReactNode } from "react";

/** A 20-cell pixel bar for a probability, the same grammar as the landing's mini ladder. */
export function PixelBar({ p, tone = "blue", cells = 20 }: { p: number; tone?: "blue" | "ink"; cells?: number }) {
  const n = Math.round(Math.max(0, Math.min(1, p)) * cells);
  return (
    <span className="pixbar" style={{ gridTemplateColumns: `repeat(${cells}, 1fr)` }} aria-hidden="true">
      {Array.from({ length: cells }, (_, i) => (
        <s key={i} className={i < n ? (tone === "blue" ? "f" : "fi") : undefined} />
      ))}
    </span>
  );
}

export function PageHead({ eyebrow, title, lead, children }: { eyebrow: string; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
        {lead && <p className="page-lead">{lead}</p>}
      </div>
      {children}
    </div>
  );
}

/** Settlement result as a compact chip: YES in blue, NO muted, void in ink. */
export function Result({ r }: { r: "UNRESOLVED" | "NO_WINS" | "YES_WINS" | "INVALID" }) {
  if (r === "YES_WINS") return <span className="res yes">YES</span>;
  if (r === "NO_WINS") return <span className="res no">NO</span>;
  if (r === "INVALID") return <span className="res void">VOID</span>;
  return null;
}
