/**
 * The pile: a ladder of "figure >= strike" prices read as a survival curve, turned into a smoothed density.
 * Mass per bucket = P(>=Xi) - P(>=Xi+1); the open-ended tails are drawn as triangles half a ladder wide.
 */

export const NS = 320;

/** Pool-adjacent-violators: make pAbove non-increasing in strike (same rule as the SDK's impliedDistribution). */
export function monotone(P: number[]): number[] {
  const blocks: { sum: number; n: number }[] = [];
  for (const p of P) {
    blocks.push({ sum: p, n: 1 });
    while (blocks.length > 1) {
      const l = blocks[blocks.length - 1]!;
      const pr = blocks[blocks.length - 2]!;
      if (pr.sum / pr.n >= l.sum / l.n) break;
      blocks.splice(-2, 2, { sum: pr.sum + l.sum, n: pr.n + l.n });
    }
  }
  const out: number[] = [];
  for (const b of blocks) for (let i = 0; i < b.n; i++) out.push(b.sum / b.n);
  return out;
}

export interface Pile {
  LO: number;
  HI: number;
  DV: number;
  span: number;
  tail: number;
  tailLo: number;
  tailHi: number;
  density: (P: number[]) => Float32Array;
  implied: (P: number[]) => number;
  densAt: (d: Float32Array, v: number) => number;
}

const KER = (() => {
  const s = 15;
  const k: number[] = [];
  let t = 0;
  for (let j = -45; j <= 45; j++) {
    const w = Math.exp((-j * j) / (2 * s * s));
    k.push(w);
    t += w;
  }
  return k.map((w) => w / t);
})();

export function makePile(strikes: number[], marks: number[]): Pile {
  const S = strikes;
  const n = S.length;
  const span = Math.max(S[n - 1]! - S[0]!, 1e-9);
  const tail = span / 2;
  let LO = S[0]! - span * 0.5833;
  let HI = S[n - 1]! + span * 0.5833;
  for (const m of marks) {
    if (m - span * 0.15 < LO) LO = m - span * 0.15;
    if (m + span * 0.15 > HI) HI = m + span * 0.15;
  }
  const DV = (HI - LO) / (NS - 1);
  const tailLo = S[0]! - tail;
  const tailHi = S[n - 1]! + tail;

  function density(P: number[]): Float32Array {
    const M = monotone(P);
    const d = new Float32Array(NS);
    for (let i = 0; i < NS; i++) {
      const x = LO + i * DV;
      let v = 0;
      if (x >= tailLo && x < S[0]!) v = ((2 * (1 - M[0]!)) / tail) * ((x - tailLo) / tail);
      else if (x >= S[n - 1]! && x < tailHi) v = ((2 * M[n - 1]!) / tail) * ((tailHi - x) / tail);
      else
        for (let j = 0; j < n - 1; j++)
          if (x >= S[j]! && x < S[j + 1]!) {
            v = Math.max(0, M[j]! - M[j + 1]!) / (S[j + 1]! - S[j]!);
            break;
          }
      d[i] = v;
    }
    const o = new Float32Array(NS);
    for (let i = 0; i < NS; i++) {
      let a = 0;
      for (let j = -45; j <= 45; j++) {
        const ii = i + j;
        if (ii >= 0 && ii < NS) a += d[ii]! * KER[j + 45]!;
      }
      o[i] = a;
    }
    return o;
  }

  function implied(P: number[]): number {
    const F = monotone(P).map((p) => 1 - p);
    if (F[0]! >= 0.5) return S[0]!;
    for (let i = 0; i < n - 1; i++)
      if (F[i]! <= 0.5 && F[i + 1]! >= 0.5) {
        const df = F[i + 1]! - F[i]!;
        return df === 0 ? (S[i]! + S[i + 1]!) / 2 : S[i]! + ((S[i + 1]! - S[i]!) * (0.5 - F[i]!)) / df;
      }
    return S[n - 1]!;
  }

  function densAt(d: Float32Array, v: number): number {
    const f = (v - LO) / DV;
    if (f < 0 || f >= NS - 1) return 0;
    const i = f | 0;
    const t = f - i;
    return d[i]! * (1 - t) + d[i + 1]! * t;
  }

  return { LO, HI, DV, span, tail, tailLo, tailHi, density, implied, densAt };
}

export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

export const hash = (a: number, b: number) => {
  let n = (a * 374761393 + b * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
