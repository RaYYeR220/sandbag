import { erc20Abi, parseAbi, type Hex } from "viem";
import {
  eventRegistryAbi,
  metricName,
  NOT_REPORTED,
  registeredMetrics,
  resolutionCourtAbi,
  sandbagHubAbi,
  specFromDataUri,
  type EventSpec,
} from "@sandbag/sdk";
import { clients } from "../chain/clients.ts";
import { setMutableCacheTtl } from "../edgar/http.ts";
import { earningsFilings, getSubmissions, lookupCik } from "../edgar/client.ts";
import { resolveForPeriod } from "./period.ts";
import { METRICS, type MetricKey, type ResolutionRecord } from "../types.ts";
import { buildEvidence, evidenceToChain } from "./evidence.ts";

/**
 * The resolver's operating loop. Each pass, for every scheduled event:
 *   - before close: watch EDGAR near the expected report time; if the release is already out, close trading early;
 *   - after close: read the release with both methods and, only if they agree on every figure in the event's
 *     registered metric list (or both find a metric absent), assert the whole list to the court with the
 *     evidence bundle. This agent is the only asserter the court accepts;
 *   - settle its assertions once the challenge window passed, or once a dispute went unescalated;
 *   - when someone escalated to UMA, settle the UMA assertion after its liveness so the court hears the outcome;
 *     after a rejection, never re-assert the same figures on its own;
 *   - void events whose deadline passed with nothing settled.
 * Anything it cannot decide on its own is logged as NEEDS_HUMAN and left alone.
 */

const STATUS = ["NONE", "SCHEDULED", "SETTLED", "INVALID"] as const;
const STATE = ["NONE", "PENDING", "DISPUTED", "ESCALATED", "ACCEPTED", "REJECTED"] as const;
const ooAbi = parseAbi(["function settleAssertion(bytes32 assertionId)"]);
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

/**
 * The figures to assert for every metric in the event's registered list. A metric both readers agree on gets its
 * value; a metric neither reader finds in the release is stated as NOT_REPORTED (its markets resolve INVALID);
 * anything else (one reader only, a disagreement, a metric this resolver cannot read) blocks the assertion.
 */
function figuresFor(rec: ResolutionRecord, registered: string[]) {
  const metrics: Hex[] = registeredMetrics(registered);
  const values: bigint[] = [];
  const reported: MetricKey[] = [];
  const missing: string[] = [];
  const blocked: string[] = [];
  for (const id of metrics) {
    const name = metricName(id);
    if (!(METRICS as readonly string[]).includes(name)) {
      blocked.push(`${name}: not a metric this resolver reads`);
      values.push(0n);
      continue;
    }
    const v = rec.values[name as MetricKey];
    if (!v || (!v.methods.table && !v.methods.llm)) {
      missing.push(name);
      values.push(NOT_REPORTED);
    } else if (!v.agree || !v.scaled) {
      blocked.push(`${name}: readers disagree`);
      values.push(0n);
    } else {
      reported.push(name as MetricKey);
      values.push(BigInt(v.scaled));
    }
  }
  return { ok: blocked.length === 0 && reported.length > 0, metrics, values, reported, missing, blocked };
}

/** Assertions this court already rejected for the event, as "metric=value,..." strings. */
async function rejectedFigures(ctx: Ctx, eventId: bigint): Promise<Set<string>> {
  const { publicClient, deployment } = ctx.c;
  const out = new Set<string>();
  const n = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "assertionCount" });
  for (let i = 1n; i <= n; i++) {
    const a = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "getAssertion", args: [i] });
    if (a.eventId === eventId && STATE[a.state] === "REJECTED") out.add(a.values.map((v) => v.toString()).join(","));
  }
  return out;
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

  // ---- void after the deadline
  const live = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "liveAssertionOf", args: [eventId] });
  if (ctx.now > e.deadline && live === 0n) {
    const h = await send(ctx, { address: deployment.registry, abi: eventRegistryAbi, functionName: "voidEvent", args: [eventId], account, chain: ctx.c.chain });
    return log("ACT", "voided after deadline", { ...tag, tx: h });
  }

  // ---- before close: early-filing guard
  if (ctx.now < e.closeTime) {
    if (ctx.now + BigInt(WATCH_BEFORE_REPORT) < e.expectedReportTime) return;
    // Any earnings 8-K (Item 2.02) accepted after the terms were frozen means the number is public: stop trading,
    // whether or not the readers can parse it yet.
    if (process.env.ALLOW_PAST_FILINGS === "1" && ctx.c.chain.id !== 8453) return;
    const company = await lookupCik(spec.event.ticker).catch(() => null);
    const latest = company ? earningsFilings(await getSubmissions(company.cik)).at(0) : undefined;
    if (latest && filedAfterCreation(ctx.c.chain.id, latest.acceptanceDateTime, e.createdAt)) {
      const res = { filing: latest };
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
    const replay = ctx.c.chain.id !== 8453 && process.env.ALLOW_PAST_FILINGS === "1";
    const notBefore = replay ? undefined : new Date(Number(e.createdAt) * 1000);
    const res = await resolveForPeriod(spec.event.ticker, spec.event.fiscalPeriod, { notBefore }).catch((err) => {
      log("INFO", "no qualifying release yet", { ...tag, reason: String(err?.message ?? err).slice(0, 120) });
      return null;
    });
    if (!res || res.record.status === "MISSING") {
      // Say so (once an hour) when the release should long be out but nothing readable reports this quarter.
      const overdue = ctx.now - e.expectedReportTime;
      if (overdue > 6n * 3600n && overdue % 3600n < BigInt(Number(process.env.LOOP_SECONDS ?? 60))) {
        log("NEEDS_HUMAN", "no readable release for this quarter yet", { ...tag, hoursOverdue: Number(overdue / 3600n) });
      }
      return;
    }
    if (!filedAfterCreation(ctx.c.chain.id, res.filing.acceptanceDateTime, e.createdAt)) return;
    const f = figuresFor(res.record, spec.metrics.map((m) => m.id));
    if (!f.ok) return log("NEEDS_HUMAN", "cannot state every registered metric; not asserting", { ...tag, blocked: f.blocked, missing: f.missing });
    if (f.missing.length) log("INFO", "metric not reported in the release; its markets will resolve INVALID", { ...tag, missing: f.missing });
    if ((await rejectedFigures(ctx, eventId)).has(f.values.map((v) => v.toString()).join(","))) {
      return log("NEEDS_HUMAN", "UMA rejected these exact figures before; not re-asserting them", { ...tag });
    }

    const bundle = buildEvidence(eventId, res.record, f.reported);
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
      args: [eventId, f.metrics, f.values, ev.hash, ev.uri],
      account,
      chain: ctx.c.chain,
    });
    return log("ACT", "asserted figures from the filing", {
      ...tag,
      accession: res.filing.accession,
      figures: Object.fromEntries(f.metrics.map((m, i) => [metricName(m), f.values[i] === NOT_REPORTED ? "NOT_REPORTED" : f.values[i]!.toString()])),
      tx: h,
    });
  }

  // ---- a live assertion exists
  const a = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "getAssertion", args: [live] });
  const state = STATE[a.state];
  const window = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "challengeWindow" });

  if (a.asserter.toLowerCase() !== account.address.toLowerCase()) {
    // Only the guardian may assert; a foreign asserter means the guardian was rotated. Leave it to a human.
    return log("NEEDS_HUMAN", "live assertion from another resolver address", { ...tag, assertionId: live.toString(), asserter: a.asserter });
  }

  // Settle our own assertion once its challenge window has passed.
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
    return log("INFO", "assertion disputed; waiting for the escalation window", { ...tag, assertionId: live.toString() });
  }
  if (state === "ESCALATED") {
    // Someone told UMA our figures are not what the filing reports. A human decides whether to contest it on UMA;
    // once UMA's liveness has passed (or its vote is in), anyone may settle, and the court hears the result.
    const oracle = await publicClient.readContract({ address: deployment.court, abi: resolutionCourtAbi, functionName: "oracle" });
    try {
      await publicClient.simulateContract({ account, address: oracle, abi: ooAbi, functionName: "settleAssertion", args: [a.umaAssertionId] });
    } catch {
      return log("NEEDS_HUMAN", "our assertion was escalated to UMA; review it and contest on UMA if the figures are right", {
        ...tag,
        assertionId: live.toString(),
        umaAssertionId: a.umaAssertionId,
        counterEvidence: a.counterEvidenceURI.slice(0, 200),
      });
    }
    const h = await send(ctx, { address: oracle, abi: ooAbi, functionName: "settleAssertion", args: [a.umaAssertionId], account, chain: ctx.c.chain });
    return log("ACT", "settled the UMA escalation; the court applied UMA's answer", { ...tag, assertionId: live.toString(), tx: h });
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
  // Bonds are credited by the court, not pushed: take them back so the next assertion can be bonded.
  const owed = await c.publicClient.readContract({ address: c.deployment.court, abi: resolutionCourtAbi, functionName: "bondsOwed", args: [c.account.address] });
  if (owed > 0n) {
    const h = await send(ctx, { address: c.deployment.court, abi: resolutionCourtAbi, functionName: "withdrawBonds", args: [c.account.address], account: c.account, chain: c.chain });
    log("ACT", "withdrew settled bonds", { amount: owed.toString(), tx: h });
  }
}

async function main() {
  setMutableCacheTtl(30_000); // EDGAR submissions are re-read at most every 30 s
  const every = Number(process.env.LOOP_SECONDS ?? 60) * 1000;
  const once = process.argv.includes("--once");
  log("INFO", "resolver loop started", { agent: clients("agent").account.address, every });
  do {
    await pass().catch((err) => log("ERROR", "pass failed", { error: String(err?.message ?? err).slice(0, 300) }));
    if (once) process.exit(0);
    await new Promise((r) => setTimeout(r, every));
  } while (true);
}

if (process.argv[1]?.endsWith("loop.ts")) {
  main().catch((err) => {
    log("ERROR", "fatal", { error: String(err?.message ?? err) });
    process.exit(1);
  });
}
