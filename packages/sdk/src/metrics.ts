import { hexToString, stringToHex, type Hex } from "viem";
import type { MetricId } from "./spec.ts";

/** Every figure is stored onchain as an integer scaled by 1e6 (USD, or USD per share). */
export const VALUE_SCALE = 1_000_000n;

export function metricId(metric: MetricId | string): Hex {
  return stringToHex(metric, { size: 32 });
}

/**
 * The metric list an event is registered with (EventRegistry.setMetrics) and every assertion must state:
 * the spec's metric ids as bytes32, unique, sorted ascending.
 */
export function registeredMetrics(ids: readonly string[]): Hex[] {
  const set = [...new Set(ids.map((m) => metricId(m).toLowerCase() as Hex))];
  return set.sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0));
}

/** Value an asserter states for a listed metric the source does not report (EventRegistry.NOT_REPORTED). */
export const NOT_REPORTED = -(2n ** 255n);

export function metricName(id: Hex): string {
  return hexToString(id, { size: 32 }).replace(/\0+$/, "");
}

/** "17100000000" or "1.47" -> scaled bigint (exact, no floating point). */
export function toScaled(decimal: string): bigint {
  const neg = decimal.startsWith("-");
  const [int = "0", frac = ""] = (neg ? decimal.slice(1) : decimal).split(".");
  if (frac.length > 6) throw new Error(`more than 6 decimals: ${decimal}`);
  const v = BigInt(int) * VALUE_SCALE + BigInt((frac + "000000").slice(0, 6));
  return neg ? -v : v;
}

export function fromScaled(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const int = a / VALUE_SCALE;
  const frac = (a % VALUE_SCALE).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${int}${frac ? "." + frac : ""}`;
}

/** Compact money label for strikes: 17100000000 -> "$17.1B", 1.47 -> "$1.47". */
export function formatFigure(decimal: string, unit: "USD" | "USD/share"): string {
  const n = Number(decimal);
  if (unit === "USD/share") return `$${n.toFixed(2)}`;
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(abs >= 1e11 ? 1 : 2).replace(/\.?0+$/, "")}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  return `$${n.toLocaleString("en-US")}`;
}
