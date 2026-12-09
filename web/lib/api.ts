import { INDEXER_URL } from "./config";

/** Shapes served by the indexer (bigints arrive as decimal strings). */
export interface MarketRow {
  id: string;
  eventId: string;
  metric: `0x${string}`;
  threshold: string;
  horizon: number;
  feeBps: number;
  u: string;
  price: string;
  openingPrice: string;
  volume: string;
  fees: string;
  trades: number;
  liquidityAdded: string;
  resolution: "UNRESOLVED" | "NO_WINS" | "YES_WINS" | "INVALID";
  createdAt: number;
}

export interface EventRow {
  id: string;
  stock: `0x${string}`;
  ticker: string;
  fiscalPeriod: string;
  closeTime: number;
  expectedReportTime: number;
  deadline: number;
  maxDeadline: number;
  specHash: `0x${string}`;
  specURI?: string;
  status: "SCHEDULED" | "SETTLED" | "INVALID";
  closedEarlyAt: number | null;
  closedEarlyReason: string | null;
  deadlineReason: string | null;
  evidenceHash: `0x${string}` | null;
  settledAt: number | null;
  createdAt: number;
  createdTx: `0x${string}`;
}

export interface ValueRow {
  eventId: string;
  metric: `0x${string}`;
  value: string;
}

export interface TradeRow {
  id: string;
  marketId: string;
  eventId: string;
  trader: `0x${string}`;
  outcome: 0 | 1;
  isBuy: boolean;
  collateral: string;
  tokens: string;
  fee: string;
  priceAfter: string;
  timestamp: number;
  txHash: `0x${string}`;
  attributed: boolean;
}

export interface AssertionRow {
  id: string;
  eventId: string;
  asserter: `0x${string}`;
  metrics: `0x${string}`[];
  values: string[];
  evidenceHash: `0x${string}`;
  evidenceURI: string;
  state: "PENDING" | "DISPUTED" | "ESCALATED" | "ACCEPTED" | "REJECTED";
  assertedAt: number;
  assertedTx: `0x${string}`;
  disputer: `0x${string}` | null;
  disputedAt: number | null;
  umaAssertionId: `0x${string}` | null;
  escalator: `0x${string}` | null;
  counterEvidenceURI: string | null;
  finalizedAt: number | null;
  finalizedTx: `0x${string}` | null;
}

export interface PositionRow {
  account: `0x${string}`;
  marketId: string;
  yes: string;
  no: string;
  shares: string;
  redeemed: string;
}

export type EventListItem = EventRow & {
  markets: MarketRow[];
  values: ValueRow[];
  /** latest court assertion for the event (absent on older indexers) */
  latestAssertion?: { id: string; state: AssertionRow["state"]; assertedAt: number; disputedAt: number | null } | null;
};
export interface EventDetail {
  event: EventRow;
  markets: MarketRow[];
  values: ValueRow[];
  assertions: AssertionRow[];
  trades: TradeRow[];
}
export interface AccountDetail {
  account: { address: string; firstSeen: number; trades: number; volume: string; provided: string; redeemed: string } | null;
  positions: PositionRow[];
  markets: MarketRow[];
  events: EventRow[];
  trades: TradeRow[];
}
export interface Stats {
  totals: {
    accounts: number;
    traders: number;
    trades: number;
    attributedTrades: number;
    volume: string;
    fees: string;
    liquidityProvided: string;
    markets: number;
    events: number;
    eventsSettled: number;
    assertions: number;
    disputes: number;
    redeemed: string;
  };
  daily: { day: number; trades: number; volume: string; newAccounts: number }[];
  recent: TradeRow[];
}

async function get<T>(path: string, revalidate = 5): Promise<T> {
  // revalidate 0 = always fresh: a stale-while-revalidate hit can otherwise serve minutes-old state to the first
  // visitor of a rarely viewed page (e.g. "ready to settle" on an event that settled long ago)
  const init = revalidate === 0 ? { cache: "no-store" as const } : ({ next: { revalidate } } as RequestInit);
  const res = await fetch(`${INDEXER_URL}${path}`, init);
  if (!res.ok) throw new Error(`indexer ${path}: ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  events: () => get<EventListItem[]>("/events", 0),
  event: (id: string | bigint) => get<EventDetail>(`/events/${id}`, 0),
  account: (address: string) => get<AccountDetail>(`/accounts/${address}`, 2),
  stats: () => get<Stats>("/stats", 15),
};
