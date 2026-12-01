import { parseUnits } from "viem";
import { eventRegistryAbi } from "@sandbag/sdk";
import { clients } from "../chain/clients.ts";
import { createFromSpec } from "./create.ts";
import { draftSpec, writeSpec } from "./specwriter.ts";

/**
 * Curator commands.
 *   draft <TICKER> <YYYY-MM-DD> <AMC|BMO> [--out specs/x.json]   (draft a spec from primary sources, for review)
 *   create <spec.json> [--seed 2] [--fee 100] [--horizon-hours 48] [--dry-run]
 *   close-early <eventId> "<reason>"         (guardian: the company filed ahead of schedule)
 *   extend <eventId> <hours> "<reason>"       (delay rule: never beyond the spec's maxDeadline)
 */
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string, def?: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : def;
};

async function main() {
  if (cmd === "draft") {
    const [ticker, date, session] = rest as [string, string, "AMC" | "BMO"];
    const { spec, review } = await draftSpec({ ticker, reportDate: date, session });
    const out = flag("out", `specs/${ticker.toLowerCase()}-${spec.event.fiscalPeriod.toLowerCase()}.json`)!;
    writeSpec(spec, out);
    console.log(`${spec.event.company} ${spec.event.fiscalPeriod} -> ${out}`);
    console.log(`  close ${spec.schedule.closeTime} | report ~${spec.schedule.expectedReportTime} | ${spec.event.stock.symbol} ${spec.event.stock.address}`);
    for (const m of spec.markets) console.log(`  ${m.label.padEnd(22)} open ${(m.openingProbability * 100).toFixed(0)}%  | ${m.basis.slice(0, 120)}`);
    for (const r of review) console.log(`  REVIEW: ${r}`);
    return;
  }
  if (cmd === "create") {
    const path = rest[0];
    if (!path) throw new Error("usage: create <spec.json>");
    await createFromSpec(path, {
      seedPerMarket: parseUnits(flag("seed", "2")!, 6),
      feeBps: Number(flag("fee", "100")),
      horizonSeconds: Number(flag("horizon-hours", "48")) * 3600,
      dryRun: rest.includes("--dry-run"),
    });
    return;
  }
  if (cmd === "close-early") {
    const { deployment, walletClient, publicClient } = clients("agent");
    const h = await walletClient.writeContract({
      address: deployment.registry,
      abi: eventRegistryAbi,
      functionName: "closeEarly",
      args: [BigInt(rest[0]!), rest[1] ?? "early filing"],
    });
    await publicClient.waitForTransactionReceipt({ hash: h });
    console.log("closed early", h);
    return;
  }
  if (cmd === "extend") {
    const { deployment, walletClient, publicClient } = clients("curator");
    const ev = await publicClient.readContract({ address: deployment.registry, abi: eventRegistryAbi, functionName: "getEvent", args: [BigInt(rest[0]!)] });
    const next = ev.deadline + BigInt(Math.round(Number(rest[1]) * 3600));
    const h = await walletClient.writeContract({
      address: deployment.registry,
      abi: eventRegistryAbi,
      functionName: "extendDeadline",
      args: [BigInt(rest[0]!), next, rest[2] ?? "report delayed"],
    });
    await publicClient.waitForTransactionReceipt({ hash: h });
    console.log("deadline extended to", new Date(Number(next) * 1000).toISOString(), h);
    return;
  }
  console.log("commands: draft | create | close-early | extend");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
