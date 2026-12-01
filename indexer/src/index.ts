import { ponder } from "ponder:registry";
import { account, assertion, dailyStat, earningsEvent, market, position, reportedValue, trade } from "ponder:schema";
import { sandbagHubAbi } from "@sandbag/sdk";
import type { Hex } from "viem";

const ZERO = "0x0000000000000000000000000000000000000000";
const RESOLUTION = ["UNRESOLVED", "NO_WINS", "YES_WINS", "INVALID"] as const;
const COURT_STATE = ["NONE", "PENDING", "DISPUTED", "ESCALATED", "ACCEPTED", "OVERTURNED"] as const;
/**
 * ERC-8021 attribution. Plain transactions end with the app's suffix; smart-wallet batches carry it inside the
 * user operation, so look for our exact suffix anywhere in the calldata (fall back to the generic marker).
 */
const ATTRIBUTION = (process.env.BUILDER_CODE_SUFFIX ?? "80218021802180218021802180218021").toLowerCase().replace(/^0x/, "");

const day = (ts: bigint) => Number(ts / 86400n);

// ------------------------------------------------------------------ registry

ponder.on("EventRegistry:EventCreated", async ({ event, context }) => {
  const a = event.args;
  await context.db.insert(earningsEvent).values({
    id: a.eventId,
    stock: a.stock,
    ticker: a.ticker,
    fiscalPeriod: a.fiscalPeriod,
    closeTime: Number(a.closeTime),
    expectedReportTime: Number(a.expectedReportTime),
    deadline: Number(a.deadline),
    maxDeadline: Number(a.maxDeadline),
    specHash: a.specHash,
    specURI: a.specURI,
    status: "SCHEDULED",
    createdAt: Number(event.block.timestamp),
    createdTx: event.transaction.hash,
  });
});

ponder.on("EventRegistry:ClosedEarly", async ({ event, context }) => {
  await context.db
    .update(earningsEvent, { id: event.args.eventId })
    .set({ closeTime: Number(event.args.at), closedEarlyAt: Number(event.args.at), closedEarlyReason: event.args.reason });
});

ponder.on("EventRegistry:DeadlineExtended", async ({ event, context }) => {
  await context.db
    .update(earningsEvent, { id: event.args.eventId })
    .set({ deadline: Number(event.args.newDeadline), deadlineReason: event.args.reason });
});

ponder.on("EventRegistry:Settled", async ({ event, context }) => {
  const { eventId, metrics, values, evidenceHash } = event.args;
  await context.db
    .update(earningsEvent, { id: eventId })
    .set({ status: "SETTLED", evidenceHash, settledAt: Number(event.block.timestamp) });
  for (let i = 0; i < metrics.length; i++) {
    await context.db
      .insert(reportedValue)
      .values({ eventId, metric: metrics[i]!, value: values[i]! })
      .onConflictDoUpdate({ value: values[i]! });
  }
});

ponder.on("EventRegistry:Voided", async ({ event, context }) => {
  await context.db.update(earningsEvent, { id: event.args.eventId }).set({ status: "INVALID" });
});

// ------------------------------------------------------------------ hub

ponder.on("SandbagHub:MarketCreated", async ({ event, context }) => {
  const a = event.args;
  const price = await context.client.readContract({
    abi: sandbagHubAbi,
    address: event.log.address,
    functionName: "priceOf",
    args: [a.marketId],
  });
  await context.db.insert(market).values({
    id: a.marketId,
    eventId: a.eventId,
    metric: a.metric,
    threshold: a.threshold,
    horizon: Number(a.horizon),
    feeBps: Number(a.feeBps),
    u: a.u0,
    price,
    openingPrice: price,
    volume: 0n,
    fees: 0n,
    trades: 0,
    liquidityAdded: 0n,
    resolution: "UNRESOLVED",
    createdAt: Number(event.block.timestamp),
  });
});

ponder.on("SandbagHub:Trade", async ({ event, context }) => {
  const a = event.args;
  const ts = Number(event.block.timestamp);
  const m = await context.db.find(market, { id: a.marketId });
  const input = (event.transaction.input ?? "0x") as Hex;
  await context.db.insert(trade).values({
    id: `${event.transaction.hash}-${event.log.logIndex}`,
    marketId: a.marketId,
    eventId: m?.eventId ?? 0n,
    trader: a.trader,
    outcome: Number(a.outcome),
    isBuy: a.isBuy,
    collateral: a.collateralAmount,
    tokens: a.tokenAmount,
    fee: a.fee,
    priceAfter: a.priceAfter,
    timestamp: ts,
    txHash: event.transaction.hash,
    attributed: input.toLowerCase().includes(ATTRIBUTION),
  });

  await context.db.update(market, { id: a.marketId }).set((row) => ({
    u: a.uAfter,
    price: a.priceAfter,
    volume: row.volume + a.collateralAmount,
    fees: row.fees + a.fee,
    trades: row.trades + 1,
  }));

  const existing = await context.db.find(account, { address: a.trader });
  if (!existing) {
    await context.db.insert(account).values({
      address: a.trader,
      firstSeen: ts,
      firstTx: event.transaction.hash,
      trades: 1,
      volume: a.collateralAmount,
      provided: 0n,
      redeemed: 0n,
    });
  } else {
    await context.db
      .update(account, { address: a.trader })
      .set({ trades: existing.trades + 1, volume: existing.volume + a.collateralAmount });
  }

  await context.db
    .insert(dailyStat)
    .values({ day: day(event.block.timestamp), trades: 1, volume: a.collateralAmount, newAccounts: existing ? 0 : 1 })
    .onConflictDoUpdate((row) => ({
      trades: row.trades + 1,
      volume: row.volume + a.collateralAmount,
      newAccounts: row.newAccounts + (existing ? 0 : 1),
    }));
});

async function bump(
  context: Parameters<Parameters<typeof ponder.on<"SandbagHub:Transfer">>[1]>[0]["context"],
  who: Hex,
  marketId: bigint,
  delta: { yes?: bigint; no?: bigint; shares?: bigint; redeemed?: bigint },
) {
  await context.db
    .insert(position)
    .values({
      account: who,
      marketId,
      yes: delta.yes ?? 0n,
      no: delta.no ?? 0n,
      shares: delta.shares ?? 0n,
      redeemed: delta.redeemed ?? 0n,
    })
    .onConflictDoUpdate((row) => ({
      yes: row.yes + (delta.yes ?? 0n),
      no: row.no + (delta.no ?? 0n),
      shares: row.shares + (delta.shares ?? 0n),
      redeemed: row.redeemed + (delta.redeemed ?? 0n),
    }));
}

ponder.on("SandbagHub:Transfer", async ({ event, context }) => {
  const { from, to, id, amount } = event.args;
  const marketId = id >> 1n;
  const isYes = (id & 1n) === 1n;
  const d = (v: bigint) => (isYes ? { yes: v } : { no: v });
  if (from !== ZERO) await bump(context, from, marketId, d(-amount));
  if (to !== ZERO) await bump(context, to, marketId, d(amount));
});

ponder.on("SandbagHub:LiquidityAdded", async ({ event, context }) => {
  const { marketId, provider, amount, shares } = event.args;
  await bump(context, provider, marketId, { shares });
  await context.db.update(market, { id: marketId }).set((row) => ({ liquidityAdded: row.liquidityAdded + amount }));
  const existing = await context.db.find(account, { address: provider });
  if (!existing) {
    await context.db.insert(account).values({
      address: provider,
      firstSeen: Number(event.block.timestamp),
      firstTx: event.transaction.hash,
      trades: 0,
      volume: 0n,
      provided: amount,
      redeemed: 0n,
    });
  } else {
    await context.db.update(account, { address: provider }).set({ provided: existing.provided + amount });
  }
});

ponder.on("SandbagHub:LiquidityRemoved", async ({ event, context }) => {
  await bump(context, event.args.provider, event.args.marketId, { shares: -event.args.shares });
});

ponder.on("SandbagHub:Resolved", async ({ event, context }) => {
  await context.db
    .update(market, { id: event.args.marketId })
    .set({ resolution: RESOLUTION[Number(event.args.resolution)] ?? "UNRESOLVED" });
});

ponder.on("SandbagHub:Redeemed", async ({ event, context }) => {
  const { marketId, account: who, payout } = event.args;
  await bump(context, who, marketId, { redeemed: payout });
  const existing = await context.db.find(account, { address: who });
  if (existing) await context.db.update(account, { address: who }).set({ redeemed: existing.redeemed + payout });
});

// ------------------------------------------------------------------ court

ponder.on("ResolutionCourt:Asserted", async ({ event, context }) => {
  const a = event.args;
  await context.db.insert(assertion).values({
    id: a.assertionId,
    eventId: a.eventId,
    asserter: a.asserter,
    metrics: [...a.metrics],
    values: [...a.values],
    evidenceHash: a.evidenceHash,
    evidenceURI: a.evidenceURI,
    state: "PENDING",
    assertedAt: Number(event.block.timestamp),
    assertedTx: event.transaction.hash,
  });
});

ponder.on("ResolutionCourt:Disputed", async ({ event, context }) => {
  await context.db
    .update(assertion, { id: event.args.assertionId })
    .set({ state: "DISPUTED", disputer: event.args.disputer, disputedAt: Number(event.block.timestamp) });
});

ponder.on("ResolutionCourt:Escalated", async ({ event, context }) => {
  await context.db.update(assertion, { id: event.args.assertionId }).set({
    state: "ESCALATED",
    umaAssertionId: event.args.umaAssertionId,
    counterValues: [...event.args.counterValues],
    counterEvidenceURI: event.args.evidenceURI,
  });
});

ponder.on("ResolutionCourt:Finalized", async ({ event, context }) => {
  await context.db.update(assertion, { id: event.args.assertionId }).set({
    state: COURT_STATE[Number(event.args.outcome)] ?? "ACCEPTED",
    finalizedAt: Number(event.block.timestamp),
    finalizedTx: event.transaction.hash,
  });
});
