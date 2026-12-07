import { NextResponse } from "next/server";
import { createWalletClient, erc20Abi, http, parseEventLogs, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import {
  eventRegistryAbi,
  eventSpec,
  metricId,
  registeredMetrics,
  sandbagHubAbi,
  specFromDataUri,
  specHash,
  specToDataUri,
  toScaled,
  u0Wad,
  type EventSpec,
} from "@sandbag/sdk";
import { addresses, CHAIN_ID, RPC_URL } from "@/lib/config";
import { publicClient } from "@/lib/chain";
import { REPLAYS, type Replay } from "@/lib/replays";

/**
 * Testnet demonstration: open a short-lived market on a release that has already been filed, priced from the
 * company's own guidance before that release. Trading closes three minutes later and the resolver settles it from
 * the real 8-K. One open replay at a time; anyone who asks while one is open is sent to it.
 */
export const maxDuration = 60;

const SEED = 20_000_000n; // 20 tUSD per strike
const CLOSE_IN = 180;
let lastCreated = 0;

function ladder(r: Replay): { v: number; p: number; why: string }[] {
  const L = Number(r.guideLow);
  const H = Number(r.guideHigh);
  if (L === H) {
    return [
      { v: L * 0.98, p: 0.95, why: "2% below the company's guidance" },
      { v: L, p: 0.85, why: "the company's own guidance" },
      { v: L * 1.02, p: 0.6, why: "2% above the company's guidance" },
      { v: L * 1.04, p: 0.3, why: "4% above the company's guidance" },
    ];
  }
  return [
    { v: L, p: 0.95, why: "low end of the company's own guidance range" },
    { v: (L + H) / 2, p: 0.88, why: "midpoint of the company's own guidance range" },
    { v: H, p: 0.75, why: "top of the company's own guidance range" },
    { v: H * 1.02, p: 0.4, why: "2% above the top of the company's own range" },
  ];
}

const round = (v: number) => {
  const step = v >= 1e10 ? 5e7 : v >= 1e9 ? 1e7 : 1e6;
  return Math.round(v / step) * step;
};
const fmt = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(v >= 1e10 ? 2 : 3).replace(/0+$/, "").replace(/\.$/, "")}B` : `$${(v / 1e6).toFixed(0)}M`);
const iso = (t: number) => new Date(t * 1000).toISOString();

function buildSpec(r: Replay, now: number): EventSpec {
  return eventSpec.parse({
    version: 1,
    event: {
      ticker: r.ticker,
      company: r.company,
      cik: r.cik,
      fiscalPeriod: r.fiscalPeriod,
      periodEnd: r.periodEnd,
      stock: { chainId: 8453, address: r.stock, symbol: r.symbol },
    },
    schedule: { closeTime: iso(now + CLOSE_IN), expectedReportTime: iso(now + CLOSE_IN + 30), deadline: iso(now + 86400), maxDeadline: iso(now + 7 * 86400) },
    source: {
      primary: `SEC EDGAR, Form 8-K Item 2.02, Exhibit 99.1 earnings release filed by CIK ${Number(r.cik)}`,
      rule: `Replay: the Item 2.02 8-K that reports fiscal ${r.fiscalPeriod}, which has already been filed.`,
      fallback: `Form 10-Q (or 10-K) for ${r.fiscalPeriod}.`,
    },
    metrics: [{ id: "REVENUE", definition: `Total revenue for the three months of fiscal ${r.fiscalPeriod}, GAAP, USD, as presented in the statement of operations.`, unit: "USD" }],
    markets: ladder(r).map((s) => ({
      metric: "REVENUE",
      comparator: ">=",
      threshold: String(round(s.v)),
      label: `Revenue ≥ ${fmt(round(s.v))}`,
      basis: `${s.why}, from ${r.ticker}'s previous earnings release (8-K ${r.guideAccession})`,
      openingProbability: s.p,
    })),
    rules: {
      missingMetric: "A figure missing from the release resolves the market INVALID: every position redeems at $0.50.",
      delay: "The deadline can be pushed back once, never past maxDeadline; after that anyone can void the event.",
      dispute: "The Sandbag resolver asserts every listed figure to the court with an evidence bundle and a bond. Anyone can dispute within the challenge window by matching the bond, and anyone can then escalate to UMA's Optimistic Oracle V3 claiming the figures are not what the release reports; if UMA agrees, the assertion is rejected and nothing settles until a correct one is posted. An event not settled by its deadline is voided and every position redeems at 0.50.",
      invalid: "Trading closes before settlement starts.",
    },
    notes: [`Replay of a release that is already public, run on Base Sepolia to show the full cycle in a few minutes.`],
  });
}

async function openReplay(now: number): Promise<bigint | null> {
  const count = await publicClient.readContract({ address: addresses.registry, abi: eventRegistryAbi, functionName: "eventCount" });
  for (let id = count; id > 0n && id > count - 10n; id--) {
    const e = await publicClient.readContract({ address: addresses.registry, abi: eventRegistryAbi, functionName: "getEvent", args: [id] });
    if (e.status !== 1 || Number(e.closeTime) < now + 45) continue;
    try {
      if (specFromDataUri(e.specURI).notes.some((n) => n.startsWith("Replay"))) return id;
    } catch {
      // not ours
    }
  }
  return null;
}

export async function POST() {
  if (CHAIN_ID !== 84532) return NextResponse.json({ error: "Replays run on the testnet only." }, { status: 404 });
  const pk = process.env.DEMO_CURATOR_PK as Hex | undefined;
  if (!pk) return NextResponse.json({ error: "Replays are not configured." }, { status: 503 });

  const now = Number((await publicClient.getBlock()).timestamp);
  const existing = await openReplay(now);
  if (existing) return NextResponse.json({ eventId: existing.toString(), reused: true });
  if (Date.now() - lastCreated < 60_000) return NextResponse.json({ error: "A replay is being prepared, try again in a minute." }, { status: 429 });
  lastCreated = Date.now();

  const account = privateKeyToAccount(pk);
  const wallet = createWalletClient({ account, chain: baseSepolia, transport: http(RPC_URL) });
  const send = async (req: Parameters<typeof wallet.writeContract>[0]) => {
    const hash = await wallet.writeContract(req);
    const r = await publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`reverted ${hash}`);
    return r;
  };

  const r = REPLAYS[Math.floor(Date.now() / 60_000) % REPLAYS.length]!;
  const spec = buildSpec(r, now);
  const created = await send({
    address: addresses.registry,
    abi: eventRegistryAbi,
    functionName: "createEvent",
    args: [r.stock, r.ticker, r.fiscalPeriod, BigInt(now + CLOSE_IN), BigInt(now + CLOSE_IN + 30), BigInt(now + 86400), BigInt(now + 7 * 86400), specHash(spec), specToDataUri(spec)],
    account,
    chain: baseSepolia,
  });
  const ev = parseEventLogs({ abi: eventRegistryAbi, logs: created.logs, eventName: "EventCreated" })[0];
  if (!ev) return NextResponse.json({ error: "event not created" }, { status: 500 });
  const eventId = ev.args.eventId;
  await send({
    address: addresses.registry,
    abi: eventRegistryAbi,
    functionName: "setMetrics",
    args: [eventId, registeredMetrics(spec.metrics.map((m) => m.id))],
    account,
    chain: baseSepolia,
  });

  const need = SEED * BigInt(spec.markets.length);
  const bal = await publicClient.readContract({ address: addresses.collateral, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
  if (bal < need) return NextResponse.json({ error: "The demo pool is out of test dollars right now." }, { status: 503 });
  await send({ address: addresses.collateral, abi: erc20Abi, functionName: "approve", args: [addresses.hub, need], account, chain: baseSepolia });
  for (const m of spec.markets) {
    await send({
      address: addresses.hub,
      abi: sandbagHubAbi,
      functionName: "createMarket",
      args: [eventId, metricId(m.metric), toScaled(m.threshold), BigInt(now + CLOSE_IN + 3600), 100, u0Wad(m.openingProbability), SEED],
      account,
      chain: baseSepolia,
    });
  }
  return NextResponse.json({ eventId: eventId.toString(), reused: false, ticker: r.ticker, fiscalPeriod: r.fiscalPeriod });
}
