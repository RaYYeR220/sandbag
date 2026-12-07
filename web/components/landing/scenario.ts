/** What the hero pile replays: one market from opening ladder to settlement. Serializable (server -> client). */
export interface HeroTrade {
  side: "YES" | "NO";
  /** index into strikes */
  idx: number;
  usd: number;
}

export interface HeroScenario {
  /** false = illustrative numbers, tagged DEMO on screen */
  real: boolean;
  eventId: string | null;
  ticker: string;
  company: string;
  token: string;
  /** "FY27 Q2" */
  period: string;
  unit: "B" | "M";
  /** strike values in `unit`, ascending */
  strikes: number[];
  /** "$17.1B", same order */
  strikeLabels: string[];
  pOpen: number[];
  pClose: number[];
  /** guidance in `unit` (lo === hi for a point) */
  guide: { lo: number; hi: number } | null;
  guideLabel: string | null;
  print: number;
  trades: HeroTrade[];
  /** the market the claim chip pays out on */
  claimIdx: number;
  /** caption over the number while trading, e.g. "The crowd's number" */
  capLive: string;
  /** after the print: "the crowd said" */
  saidLabel: string;
  /** chip next to the caption: "Demo", "Testnet replay" */
  tag: string;
  /** the same, for phones */
  tagShort: string;
  /** right-hand floor text */
  legend: string;
  grainNote: string | null;
  readersAgree: boolean;
  closeLabel: string | null;
  href: string | null;
  aria: string;
}

/** The design's illustrative Oracle loop. Used only when no settled market with evidence exists. */
export const DEMO_HERO: HeroScenario = {
  real: false,
  eventId: null,
  ticker: "ORCL",
  company: "Oracle",
  token: "ORCLc",
  period: "FY27 Q2",
  unit: "B",
  strikes: [16.8, 17.0, 17.1, 17.2, 17.4],
  strikeLabels: ["$16.8B", "$17.0B", "$17.1B", "$17.2B", "$17.4B"],
  pOpen: [0.86, 0.58, 0.37, 0.21, 0.06],
  pClose: [0.89, 0.63, 0.42, 0.25, 0.07],
  guide: { lo: 16.8, hi: 16.8 },
  guideLabel: "$16.80B",
  print: 17.29,
  trades: (
    [
      ["YES", 2], ["YES", 1], ["NO", 4], ["YES", 3], ["YES", 2], ["YES", 1], ["NO", 4], ["YES", 2],
      ["YES", 3], ["YES", 0], ["YES", 2], ["NO", 4], ["YES", 1], ["YES", 2], ["YES", 3],
    ] as const
  ).map(([side, idx]) => ({ side, idx, usd: 1 })),
  claimIdx: 2,
  capLive: "The crowd's number",
  saidLabel: "the crowd said",
  tag: "Demo",
  tagShort: "Demo",
  legend: "illustrative ORCL ladder, replayed",
  grainNote: "each grain ≈ $1 bet",
  readersAgree: true,
  closeLabel: null,
  href: null,
  aria: "The crowd's implied distribution of Oracle's FY27 Q2 revenue, drawn as a pile of blue pixels. Demo data. Move across the pile to read a strike's price.",
};
