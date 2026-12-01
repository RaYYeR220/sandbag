import { erc20Abi, type Hex } from "viem";
import {
  eventRegistryAbi,
  metricId,
  metricName,
  resolutionCourtAbi,
  sandbagHubAbi,
  specFromDataUri,
  type EventSpec,
} from "@sandbag/sdk";
import { clients } from "../chain/clients.ts";
import { setMutableCacheTtl } from "../edgar/http.ts";
import { resolveEarnings } from "../resolver.ts";
import { METRICS, type MetricKey, type ResolutionRecord } from "../types.ts";
import { buildEvidence, evidenceFromUri, evidenceToChain } from "./evidence.ts";

/**
 * The resolver's operating loop. Each pass, for every scheduled event:
 *   - before close: watch EDGAR near the expected report time; if the release is already out, close trading early;
 *   - after close: read the release with both methods and, only if they agree on every figure a market needs,
 *     assert those figures to the court with the evidence bundle;
 *   - settle unchallenged assertions once their window has passed;
 *   - re-check assertions made by anyone else and dispute any that disagree with the filing;
 *   - void events whose deadline passed with nothing settled.
 * Anything it cannot decide on its own is logged as NEEDS_HUMAN and left alone.
 */

const STATUS = ["NONE", "SCHEDULED", "SETTLED", "INVALID"] as const;
const STATE = ["NONE", "PENDING", "DISPUTED", "ESCALATED", "ACCEPTED", "OVERTURNED"] as const;
const WATCH_BEFORE_REPORT = 3 * 3600;

/**
 * Testnet only: accept a release filed before the event was created, so a past print can be replayed end to end
 * as a live demo. Ignored on Base mainnet, where a qualifying filing must always come after the terms were frozen.
 */
function filedAfterCreation(chainId: number, acceptance: string, createdAt: bigint): boolean {
  if (chainId !== 8453 && process.env.ALLOW_PAST_FILINGS === "1") return true;
  return new Date(acceptance).getTime() / 1000 >= Number(createdAt);
}

const log = (level: "INFO" | "ACT" | "NEEDS_HUMAN" | "ERROR", msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }));

interface Ctx {
  c: ReturnType<typeof clients>;
  now: bigint;
}

async function marketsByEvent(ctx: Ctx): Promise<Map<bigint, { id: bigint; metric: Hex }[]>> {
  const { publicClient, deployment } = ctx.c;
  const count = await publicClient.readContract({ address: deployment.hub, abi: sandbagHubAbi, functionName: "marketCount" });
  const out = new Map<bigint, { id: bigint; metric: Hex }[]>();
  for (let i = 1n; i <= count; i++) {
    const m = await publicClient.readContract({ address: deployment.hub, abi: sandbagHubAbi, functionName: "getMarket", args: [i] });
    const list = out.get(m.eventId) ?? [];
    list.push({ id: i, metric: m.metric });
    out.set(m.eventId, list);
  }
  return out;
}

function figuresFor(rec: ResolutionRecord, needed: MetricKey[]): { ok: boolean; metrics: MetricKey[]; values: bigint[]; missing: MetricKey[]; disagree: MetricKey[] } {
  const metrics: MetricKey[] = [];
  const values: bigint[] = [];
  const missing: MetricKey[] = [];
  const disagree: MetricKey[] = [];
  for (const m of needed) {
    const v = rec.values[m];
    if (!v || (!v.methods.table && !v.methods.llm)) missing.push(m);
    else if (!v.agree || !v.scaled) disagree.push(m);
    else {
      metrics.push(m);
      values.push(BigInt(v.scaled));
    }
  }
  return { ok: disagree.length === 0 && metrics.length > 0, metrics, values, missing, disagree };
}

async function send(ctx: Ctx, req: Parameters<ReturnType<typeof clients>["walletClient"]["writeContract"]>[0]) {
  const hash = await ctx.c.walletClient.writeContract(req);
  const r = await ctx.c.publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`reverted ${hash}`);
  return hash;
}

async function handleEvent(ctx: Ctx, eventId: bigint, markets: { id: bigint; metric: Hex }[]) {
  const { publicClient, deployment, account } = ctx.c;
  const e = await publicClient.readContract({ address: deployment.registry, abi: eventRegistryAbi, functionName: "getEvent", args: [eventId] });
  if (STATUS[e.status] !== "SCHEDULED") return;
  let spec: EventSpec;
  try {
    spec = specFromDataUri(e.specURI);
  } catch {
    return log("NEEDS_HUMAN", "spec unreadable", { eventId: eventId.toString() });
  }
  const tag = { eventId: eventId.toString(), ticker: spec.event.ticker, period: spec.event.fiscalPeriod };
  const needed = [...new Set(markets.map((m) => metricName(m.metric)))].filter((m): m is MetricKey =>
    (METRICS as readonly string[]).includes(m),
  );

  // ---- void after the deadline
  const live = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "liveAssertionOf", args: [eventId] });
  if (ctx.now > e.deadline && live === 0n) {
    const h = await send(ctx, { address: deployment.registry, abi: eventRegistryAbi, functionName: "voidEvent", args: [eventId], account, chain: ctx.c.chain });
    return log("ACT", "voided after deadline", { ...tag, tx: h });
  }

  // ---- before close: early-filing guard
  if (ctx.now < e.closeTime) {
    if (ctx.now + BigInt(WATCH_BEFORE_REPORT) < e.expectedReportTime) return;
    const res = await resolveEarnings({ ticker: spec.event.ticker, fiscalPeriod: spec.event.fiscalPeriod, llm: false }).catch(() => null);
    if (res && res.record.status !== "MISSING" && process.env.ALLOW_PAST_FILINGS !== "1" && filedAfterCreation(ctx.c.chain.id, res.filing.acceptanceDateTime, e.createdAt)) {
      const h = await send(ctx, {
        address: deployment.registry,
        abi: eventRegistryAbi,
        functionName: "closeEarly",
        args: [eventId, `8-K ${res.filing.accession} accepted ${res.filing.acceptanceDateTime}`],
        account,
        chain: ctx.c.chain,
      });
      log("ACT", "closed early: release already filed", { ...tag, accession: res.filing.accession, tx: h });
    }
    return;
  }

  // ---- after close, no live assertion: read the filing and assert
  if (live === 0n) {
    const res = await resolveEarnings({ ticker: spec.event.ticker, fiscalPeriod: spec.event.fiscalPeriod }).catch((err) => {
      log("INFO", "no qualifying release yet", { ...tag, reason: String(err?.message ?? err).slice(0, 120) });
      return null;
    });
    if (!res || res.record.status === "MISSING") return;
    if (!filedAfterCreation(ctx.c.chain.id, res.filing.acceptanceDateTime, e.createdAt)) return;
    const f = figuresFor(res.record, needed);
    if (!f.ok) return log("NEEDS_HUMAN", "readers disagree; not asserting", { ...tag, disagree: f.disagree, missing: f.missing });
    if (f.missing.length) log("INFO", "metric not reported in the release; those markets will resolve INVALID", { ...tag, missing: f.missing });

    const bundle = buildEvidence(eventId, res.record, f.metrics);
    const ev = evidenceToChain(bundle);
    const bond = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "bond" });
    if (bond > 0n) {
      const allowance = await publicClient.readContract({ address: deployment.bondToken, abi: erc20Abi, functionName: "allowance", args: [account.address, deployment.court] });
      if (allowance < bond) {
        await send(ctx, { address: deployment.bondToken, abi: erc20Abi, functionName: "approve", args: [deployment.court, bond * 20n], account, chain: ctx.c.chain });
      }
    }
    const h = await send(ctx, {
      address: deployment.court,
      abi: resolutionCourtAbi,
      functionName: "assertValues",
      args: [eventId, f.metrics.map((m) => metricId(m)), f.values, ev.hash, ev.uri],
      account,
      chain: ctx.c.chain,
    });
    return log("ACT", "asserted figures from the filing", {
      ...tag,
      accession: res.filing.accession,
      figures: Object.fromEntries(f.metrics.map((m, i) => [m, f.values[i]!.toString()])),
      tx: h,
    });
  }

  // ---- a live assertion exists
  const a = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "getAssertion", args: [live] });
  const state = STATE[a.state];
  const window = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "challengeWindow" });

  const mine = a.asserter.toLowerCase() === account.address.toLowerCase();
  if (state === "PENDING" && !mine) {
    // Watchdog for third-party assertions. Fail closed: unless the filing confirms every asserted figure AND the
    // assertion leaves out nothing the filing reports for these markets, dispute (inside the window) or escalate
    // to a human. We never settle a third-party assertion we could not verify.
    const theirs = evidenceFromUri(a.evidenceURI);
    const res = await resolveEarnings({ ticker: spec.event.ticker, fiscalPeriod: spec.event.fiscalPeriod }).catch(() => null);
    const readable = !!res && res.record.status !== "MISSING" && filedAfterCreation(ctx.c.chain.id, res.filing.acceptanceDateTime, e.createdAt);
    if (!readable) {
      return log("NEEDS_HUMAN", "cannot verify a third-party assertion against the filing; not settling it", { ...tag, assertionId: live.toString() });
    }
    const asserted = new Map(a.metrics.map((mid, i) => [metricName(mid), a.values[i]!] as const));
    const problems: string[] = [];
    for (const [name, value] of asserted) {
      const v = res!.record.values[name as MetricKey];
      if (!v?.agree || !v.scaled) problems.push(`${name}: not confirmed by the filing`);
      else if (BigInt(v.scaled) !== value) problems.push(`${name}: asserted ${value}, filing ${v.scaled}`);
    }
    for (const name of needed) {
      const v = res!.record.values[name];
      if (v?.agree && v.scaled && !asserted.has(name)) problems.push(`${name}: reported in the filing but left out`);
    }
    if (problems.length) {
      if (ctx.now < BigInt(a.assertedAt) + BigInt(window)) {
        const bond = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "bond" });
        if (bond > 0n) await send(ctx, { address: deployment.bondToken, abi: erc20Abi, functionName: "approve", args: [deployment.court, bond], account, chain: ctx.c.chain });
        const h = await send(ctx, { address: deployment.court, abi: resolutionCourtAbi, functionName: "dispute", args: [live], account, chain: ctx.c.chain });
        return log("NEEDS_HUMAN", "disputed a third-party assertion; escalate to UMA with the filing's figures", {
          ...tag,
          assertionId: live.toString(),
          problems,
          theirAccession: theirs?.source.accession,
          ourAccession: res!.filing.accession,
          tx: h,
        });
      }
      return log("NEEDS_HUMAN", "third-party assertion disagrees with the filing but the window has closed", { ...tag, problems });
    }
  }

  // Settle our own assertions, and third-party ones only after the checks above found nothing wrong.
  if (state === "PENDING" && ctx.now >= BigInt(a.assertedAt) + BigInt(window)) {
    const h = await send(ctx, { address: deployment.court, abi: resolutionCourtAbi, functionName: "finalize", args: [live], account, chain: ctx.c.chain });
    log("ACT", "settled after an unchallenged window", { ...tag, assertionId: live.toString(), tx: h });
    for (const m of markets) {
      await send(ctx, { address: deployment.hub, abi: sandbagHubAbi, functionName: "resolve", args: [m.id], account, chain: ctx.c.chain }).catch(() => undefined);
    }
    return;
  }
  if (state === "DISPUTED") {
    const esc = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "escalationWindow" });
    if (ctx.now >= BigInt(a.disputedAt) + BigInt(esc)) {
      const h = await send(ctx, { address: deployment.court, abi: resolutionCourtAbi, functionName: "finalize", args: [live], account, chain: ctx.c.chain });
      return log("ACT", "dispute was not escalated in time; original figures settled", { ...tag, tx: h });
    }
    return log("NEEDS_HUMAN", "assertion disputed; waiting for escalation window", { ...tag, assertionId: live.toString() });
  }
}

export async function pass() {
  const c = clients("agent");
  // contracts judge time by the block, so the loop does too
  const ctx: Ctx = { c, now: (await c.publicClient.getBlock()).timestamp };
  const count = await c.publicClient.readContract({ address: c.deployment.registry, abi: eventRegistryAbi, functionName: "eventCount" });
  const byEvent = await marketsByEvent(ctx);
  for (let id = 1n; id <= count; id++) {
    try {
      await handleEvent(ctx, id, byEvent.get(id) ?? []);
    } catch (err) {
      log("ERROR", "pass failed for event", { eventId: id.toString(), error: String((err as Error)?.message ?? err).slice(0, 300) });
    }
  }
}

async function main() {
  setMutableCacheTtl(30_000); // EDGAR submissions are re-read at most every 30 s
  const every = Number(process.env.LOOP_SECONDS ?? 60) * 1000;
  const once = process.argv.includes("--once");
  log("INFO", "resolver loop started", { agent: clients("agent").account.address, every });
  do {
    await pass().catch((err) => log("ERROR", "pass failed", { error: String(err?.message ?? err).slice(0, 300) }));
    if (once) break;
    await new Promise((r) => setTimeout(r, every));
  } while (true);
}

if (process.argv[1]?.endsWith("loop.ts")) {
  main().catch((err) => {
    log("ERROR", "fatal", { error: String(err?.message ?? err) });
    process.exit(1);
  });
}
