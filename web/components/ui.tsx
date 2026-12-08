import type { ReactNode } from "react";
import { txUrl } from "@/lib/config";

/** A 20-cell pixel bar for a probability, the same grammar as the landing's mini ladder. */
export function PixelBar({ p, tone = "blue", cells = 20, className }: { p: number; tone?: "blue" | "ink"; cells?: number; className?: string }) {
  const n = Math.round(Math.max(0, Math.min(1, p)) * cells);
  return (
    <span className={`pixbar${className ? ` ${className}` : ""}`} style={{ gridTemplateColumns: `repeat(${cells}, 1fr)` }} aria-hidden="true">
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

/* ---------------------------------------------------------------- icons (14px grid, 1.5 stroke) */

const svg = (d: ReactNode, vb = "0 0 14 14") => (
  <svg viewBox={vb} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
export const IconCheck = () => svg(<path d="M2.5 7.5l3 3 6-7" />);
export const IconExternal = () => svg(<path d="M5 2.5h6.5V9M11.5 2.5L3 11" />);
export const IconCopy = () =>
  svg(
    <>
      <rect x="4.5" y="4.5" width="7" height="7" rx="1.5" />
      <path d="M9.5 4.5V3A1.5 1.5 0 0 0 8 1.5H3A1.5 1.5 0 0 0 1.5 3v5A1.5 1.5 0 0 0 3 9.5h1.5" />
    </>,
  );
export const IconClose = () => svg(<path d="M3 3l8 8M11 3l-8 8" />);
export const IconChevron = () => svg(<path d="M3.5 5.5L7 9l3.5-3.5" />);
export const IconLock = () =>
  svg(
    <>
      <rect x="2.5" y="6.5" width="9" height="6" rx="1.5" />
      <path d="M4.5 6.5V4.5a2.5 2.5 0 0 1 5 0v2" />
    </>,
  );
export const IconAlert = () =>
  svg(
    <>
      <circle cx="7" cy="7" r="5.75" />
      <path d="M7 4v3.5M7 9.9v.1" />
    </>,
  );
export const IconInfo = () =>
  svg(
    <>
      <circle cx="7" cy="7" r="5.75" />
      <path d="M7 6.5V10M7 4.1v.1" />
    </>,
  );
export const IconKey = () =>
  svg(
    <>
      <circle cx="4.75" cy="7" r="2.75" />
      <path d="M7.5 7h5M10.5 7v2M12.5 7v1.5" />
    </>,
  );
export const IconWallet = () =>
  svg(
    <>
      <rect x="1.5" y="3.5" width="11" height="8" rx="1.5" />
      <path d="M9 7.5h1.5M1.5 5.5h11" />
    </>,
  );
export const IconExit = () => svg(<path d="M8.5 2.5H11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H8.5M5.5 4.5L2.5 7l3 2.5M2.5 7H9" />);

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

/* ---------------------------------------------------------------- states */

/** Empty state: a small pixel glyph, a title, one line of help and an optional action. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="glyph" aria-hidden="true">
        {[0, 0, 0, 0, 0, 0, 1, 1, 0].map((f, i) => (
          <s key={i} className={f ? "f" : undefined} />
        ))}
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Note({ tone = "info", children, className }: { tone?: "info" | "err" | "lock"; children: ReactNode; className?: string }) {
  return (
    <div className={`note${tone === "err" ? " err" : ""}${className ? ` ${className}` : ""}`} role={tone === "err" ? "alert" : undefined}>
      {tone === "err" ? <IconAlert /> : tone === "lock" ? <IconLock /> : <IconInfo />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export const shortHash = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;

/** Inline receipt after a transaction: what happened, then every transaction hash with an explorer link. */
export function TxReceipt({
  title,
  children,
  hashes,
  sponsored,
  onClose,
}: {
  title: string;
  children?: ReactNode;
  hashes: string[];
  sponsored?: boolean;
  onClose?: () => void;
}) {
  return (
    <div className="receipt" role="status">
      <div className="receipt-head">
        <span className="ok">
          <IconCheck />
        </span>
        <span>{title}</span>
        {onClose && (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Dismiss">
            <IconClose />
          </button>
        )}
      </div>
      {(children || sponsored) && (
        <div className="receipt-body">
          {children}
          {sponsored && <span className="block">Gas covered by Sandbag.</span>}
        </div>
      )}
      {hashes.length > 0 && (
        <div className="receipt-links">
          {hashes.map((h, i) => (
            <a key={h} href={txUrl(h)} target="_blank" rel="noreferrer" className="xlink">
              {hashes.length > 1 ? `Tx ${i + 1} ` : "View tx "}
              {shortHash(h)}
              <IconExternal />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
