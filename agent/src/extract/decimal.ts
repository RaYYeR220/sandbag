// Exact decimal handling. Every figure is carried as a bigint of micro-units
// (value × 1e6) so a market threshold comparison never touches floating point.

export type Scale = "units" | "thousands" | "millions" | "billions";

export const SCALE_EXP: Record<Scale, number> = { units: 0, thousands: 3, millions: 6, billions: 9 };

const MICRO = 6;

const DASHES = /^[—–‒―−-]+$/;

export interface Printed {
  /** value × 1e6 as printed, before applying the table's scale */
  micro: bigint;
  negative: boolean;
  decimals: number;
  printed: string;
}

/**
 * Parse a number as printed in a filing cell: "16,058", "$ 1.23", "(0.45)",
 * "(1,234", "−12.5", "1,234 (2)". Returns null for dashes, blanks and text.
 */
export function parsePrinted(raw: string): Printed | null {
  let s = raw
    .replace(/[   ​]/g, " ")
    .replace(/−/g, "-")
    .trim();
  if (!s || DASHES.test(s)) return null;
  // Footnote markers glued to a figure: "1,234(2)", "1,234 (a)", "1.23*", "5[1]".
  // A bare "(12)" stays a negative twelve: the marker is only dropped when
  // digits remain in front of it.
  for (;;) {
    const m = s.match(/\s*(\((?:[a-z]|\d{1,2})\)|\[\d{1,2}\]|\*+|[†‡§]+)$/i);
    if (!m || m.index === undefined) break;
    const rest = s.slice(0, m.index);
    if (!/\d/.test(rest)) break;
    s = rest.trimEnd();
  }
  s = s.replace(/\s+/g, "").replace(/^(US|USD)(?=[$\d(])/i, "").replace(/^\+(?=[$\d.])/, "");
  const negative = s.includes("(") || /^\$?-/.test(s);
  const core = s.replace(/[$()%-]/g, "");
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(core) && !/^\.\d+$/.test(core)) return null;
  const [intPart = "0", fracPart = ""] = core.replace(/,/g, "").split(".");
  if (fracPart.length > MICRO) return null;
  const micro = BigInt(intPart || "0") * 10n ** BigInt(MICRO) + BigInt((fracPart + "000000").slice(0, MICRO));
  return { micro: negative ? -micro : micro, negative, decimals: fracPart.length, printed: raw.trim() };
}

export function applyScale(micro: bigint, scale: Scale): bigint {
  return micro * 10n ** BigInt(SCALE_EXP[scale]);
}

/** Canonical decimal string of a micro-unit amount: 16058000000, 1.23, -0.45. */
export function microToDecimal(micro: bigint): string {
  const neg = micro < 0n;
  const abs = neg ? -micro : micro;
  const int = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(MICRO, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${int}${frac ? "." + frac : ""}`;
}

/** Parse a canonical or loosely formatted decimal string back to micro-units. */
export function decimalToMicro(dec: string): bigint {
  const p = parsePrinted(dec);
  if (!p) throw new Error(`Not a decimal: ${dec}`);
  return p.micro;
}

export function scaleFromWord(word: string | undefined | null): Scale | null {
  if (!word) return null;
  const w = word.toLowerCase().trim();
  if (/^(units?|dollars?|usd|\$|ones|none)$/.test(w)) return "units";
  if (/^(thousands?|000s?|k|\(000s?\)|\$000s?)$/.test(w)) return "thousands";
  if (/^(millions?|mm|mn|m)$/.test(w)) return "millions";
  if (/^(billions?|bn|b)$/.test(w)) return "billions";
  return null;
}
