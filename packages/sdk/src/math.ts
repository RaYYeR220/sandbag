/**
 * Floating-point mirror of the onchain pricing, for previews and charts only. Execution always uses the
 * hub's own `quoteBuy` / `quoteSell` views.
 */

/** Same rational erfc fit as the contracts (constant pinned so erfc(0) = 1). */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const p =
    -1.26551226 +
    t *
      (1.00002368 +
        t *
          (0.37409196 +
            t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))));
  const ans = t * Math.exp(p - z * z);
  return x >= 0 ? ans : 2 - ans;
}

export const cdf = (x: number): number => erfc(-x / Math.SQRT2) / 2;
export const pdf = (x: number): number => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);

/** Inverse CDF (Acklam), used to turn an opening probability into the pool state u0. */
export function inverseCdf(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error("p must be in (0, 1)");
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  let q: number, r: number, x: number;
  if (p < lo) {
    q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  } else if (p > 1 - lo) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  } else {
    q = p - 0.5;
    r = q * q;
    x = ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
  }
  // one Newton refinement against our own cdf so the round trip matches the contracts
  return x - (cdf(x) - p) / pdf(x);
}

/** u0 for the hub, in WAD. */
export function u0Wad(p: number): bigint {
  return BigInt(Math.round(inverseCdf(p) * 1e9)) * 1_000_000_000n;
}

export interface LadderPoint {
  strike: number;
  /** market probability that the reported figure is >= strike */
  pAbove: number;
}

/**
 * A ladder of "figure >= strike" prices is a survival curve. Make it monotone (pool-adjacent-violators),
 * then read off the market-implied median and a coarse distribution for the event.
 */
export function impliedDistribution(points: LadderPoint[]): {
  points: LadderPoint[];
  median: number | null;
  buckets: { from: number | null; to: number | null; p: number }[];
} {
  const pts = [...points].sort((a, b) => a.strike - b.strike);
  // enforce non-increasing pAbove with strike
  const blocks: { sum: number; n: number; idx: number[] }[] = [];
  pts.forEach((pt, i) => {
    blocks.push({ sum: pt.pAbove, n: 1, idx: [i] });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1]!;
      const prev = blocks[blocks.length - 2]!;
      if (prev.sum / prev.n >= last.sum / last.n) break;
      blocks.splice(blocks.length - 2, 2, { sum: prev.sum + last.sum, n: prev.n + last.n, idx: [...prev.idx, ...last.idx] });
    }
  });
  const mono = pts.map((p) => ({ ...p }));
  for (const b of blocks) for (const i of b.idx) mono[i]!.pAbove = b.sum / b.n;

  let median: number | null = null;
  for (let i = 0; i < mono.length - 1; i++) {
    const a = mono[i]!;
    const b = mono[i + 1]!;
    if (a.pAbove >= 0.5 && b.pAbove <= 0.5 && a.pAbove !== b.pAbove) {
      median = a.strike + ((a.pAbove - 0.5) / (a.pAbove - b.pAbove)) * (b.strike - a.strike);
      break;
    }
  }
  const buckets: { from: number | null; to: number | null; p: number }[] = [];
  if (mono.length) {
    buckets.push({ from: null, to: mono[0]!.strike, p: 1 - mono[0]!.pAbove });
    for (let i = 0; i < mono.length - 1; i++) {
      buckets.push({ from: mono[i]!.strike, to: mono[i + 1]!.strike, p: mono[i]!.pAbove - mono[i + 1]!.pAbove });
    }
    buckets.push({ from: mono[mono.length - 1]!.strike, to: null, p: mono[mono.length - 1]!.pAbove });
  }
  return { points: mono, median, buckets };
}
