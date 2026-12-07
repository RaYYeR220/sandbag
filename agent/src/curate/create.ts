import { readFileSync } from "node:fs";
import { erc20Abi, parseEventLogs, type Hex } from "viem";
import {
  eventRegistryAbi,
  eventSpec,
  metricId,
  registeredMetrics,
  sandbagHubAbi,
  specHash,
  specToDataUri,
  toScaled,
  u0Wad,
  type EventSpec,
} from "@sandbag/sdk";
import { clients } from "../chain/clients.ts";

export interface CreateOptions {
  /** collateral seeded into each strike's pool, in token units (6 decimals) */
  seedPerMarket: bigint;
  feeBps: number;
  /** pm-AMM horizon = closeTime + horizonSeconds (liquidity reaches zero there) */
  horizonSeconds: number;
  dryRun?: boolean;
}

const secs = (iso: string) => BigInt(Math.floor(new Date(iso).getTime() / 1000));

/** Store the spec onchain, then open one pool per strike in the spec. */
export async function createFromSpec(path: string, opts: CreateOptions) {
  const spec: EventSpec = eventSpec.parse(JSON.parse(readFileSync(path, "utf8")));
  const hash = specHash(spec);
  const uri = specToDataUri(spec);
  const { deployment, publicClient, walletClient, account } = clients("curator");

  const close = secs(spec.schedule.closeTime);
  const args = [
    spec.event.stock.address as Hex,
    spec.event.ticker,
    spec.event.fiscalPeriod,
    close,
    secs(spec.schedule.expectedReportTime),
    secs(spec.schedule.deadline),
    secs(spec.schedule.maxDeadline),
    hash,
    uri,
  ] as const;
  console.log(`spec ${spec.event.ticker} ${spec.event.fiscalPeriod} hash ${hash} (${uri.length} bytes onchain)`);
  if (opts.dryRun) {
    const sim = await publicClient.simulateContract({ account, address: deployment.registry, abi: eventRegistryAbi, functionName: "createEvent", args });
    console.log("dry run ok, eventId would be", sim.result.toString());
    return;
  }

  const tx = await walletClient.writeContract({ address: deployment.registry, abi: eventRegistryAbi, functionName: "createEvent", args });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  const created = parseEventLogs({ abi: eventRegistryAbi, logs: receipt.logs, eventName: "EventCreated" })[0];
  if (!created) throw new Error("EventCreated not found");
  const eventId = created.args.eventId;
  console.log(`event #${eventId} created in ${tx}`);

  // Freeze the metric list every assertion must state before any market exists.
  const metrics = registeredMetrics(spec.metrics.map((m) => m.id));
  const mt = await walletClient.writeContract({ address: deployment.registry, abi: eventRegistryAbi, functionName: "setMetrics", args: [eventId, metrics] });
  await publicClient.waitForTransactionReceipt({ hash: mt });

  const total = opts.seedPerMarket * BigInt(spec.markets.length);
  const allowance = await publicClient.readContract({
    address: deployment.collateral,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account.address, deployment.hub],
  });
  if (allowance < total) {
    const a = await walletClient.writeContract({ address: deployment.collateral, abi: erc20Abi, functionName: "approve", args: [deployment.hub, total] });
    await publicClient.waitForTransactionReceipt({ hash: a });
  }

  const horizon = close + BigInt(opts.horizonSeconds);
  for (const m of spec.markets) {
    const h = await walletClient.writeContract({
      address: deployment.hub,
      abi: sandbagHubAbi,
      functionName: "createMarket",
      args: [eventId, metricId(m.metric), toScaled(m.threshold), horizon, opts.feeBps, u0Wad(m.openingProbability), opts.seedPerMarket],
    });
    const r = await publicClient.waitForTransactionReceipt({ hash: h });
    const mc = parseEventLogs({ abi: sandbagHubAbi, logs: r.logs, eventName: "MarketCreated" })[0];
    console.log(`  market #${mc?.args.marketId} ${m.label} @ ${(m.openingProbability * 100).toFixed(0)}% in ${h}`);
  }
  return eventId;
}
