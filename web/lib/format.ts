import { formatUnits, type Hex } from "viem";
import { formatFigure, fromScaled, metricName } from "@sandbag/sdk";

export const usd = (v: string | bigint, digits = 2) =>
  `$${Number(formatUnits(BigInt(v), 6)).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

/** WAD price -> cents label, e.g. 0.624e18 -> "62¢" */
export const cents = (wad: string | bigint) => `${Math.round(Number(BigInt(wad)) / 1e16)}¢`;
export const prob = (wad: string | bigint) => Number(BigInt(wad)) / 1e18;

const METRIC_LABEL: Record<string, { label: string; unit: "USD" | "USD/share" }> = {
  REVENUE: { label: "Revenue", unit: "USD" },
  EPS_GAAP_DILUTED: { label: "GAAP EPS", unit: "USD/share" },
  EPS_NONGAAP_DILUTED: { label: "Adjusted EPS", unit: "USD/share" },
  GUIDE_NEXTQ_REV_LOW: { label: "Next-quarter guide (low)", unit: "USD" },
  GUIDE_NEXTQ_REV_HIGH: { label: "Next-quarter guide (high)", unit: "USD" },
};

export function metricInfo(metric: Hex) {
  const name = metricName(metric);
  return { name, ...(METRIC_LABEL[name] ?? { label: name, unit: "USD" as const }) };
}

export function strikeLabel(metric: Hex, threshold: string | bigint) {
  const m = metricInfo(metric);
  return `${m.label} ≥ ${formatFigure(fromScaled(BigInt(threshold)), m.unit)}`;
}

export function figure(metric: Hex, scaled: string | bigint) {
  return formatFigure(fromScaled(BigInt(scaled)), metricInfo(metric).unit);
}

export function countdown(to: number, now = Math.floor(Date.now() / 1000)) {
  const total = Math.max(0, to - now);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${sec.toString().padStart(2, "0")}s`;
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const utc = (ts: number) => new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
