import { readFileSync } from "node:fs";
import { createConfig } from "ponder";
import { deployments, eventRegistryAbi, resolutionCourtAbi, sandbagHubAbi } from "@sandbag/sdk";

/**
 * One indexer instance follows one network, chosen by SANDBAG_CHAIN_ID (8453 = Base, 84532 = Base Sepolia).
 * RPC_URL should be a provider with generous eth_getLogs limits; Base produces a block every 200 ms.
 */
const chainId = Number(process.env.SANDBAG_CHAIN_ID ?? 84532) as 8453 | 84532;
type Deployment = { registry: `0x${string}`; hub: `0x${string}`; court: `0x${string}`; startBlock: number };
// DEPLOYMENT_FILE points at a deployments/*.json written by the deploy script (useful for local forks)
const d: Deployment | undefined = process.env.DEPLOYMENT_FILE
  ? JSON.parse(readFileSync(process.env.DEPLOYMENT_FILE, "utf8"))
  : (deployments as Record<number, Deployment>)[chainId];
if (!d) throw new Error(`no deployment for chain ${chainId}; run the deploy script and pnpm --filter @sandbag/sdk gen`);

const chain = chainId === 8453 ? "base" : "baseSepolia";

export default createConfig({
  database: process.env.DATABASE_URL ? { kind: "postgres", connectionString: process.env.DATABASE_URL } : { kind: "pglite", directory: process.env.PGLITE_DIR },
  chains: {
    [chain]: {
      id: chainId,
      // comma-separated list: the first is primary, the rest are fallbacks
      rpc: (process.env.RPC_URL ?? (chainId === 8453 ? "https://base-rpc.publicnode.com" : "https://base-sepolia-rpc.publicnode.com")).split(",").map((s) => s.trim()),
      pollingInterval: 1_000,
      ethGetLogsBlockRange: Number(process.env.LOGS_RANGE ?? 9_000),
    },
  },
  contracts: {
    EventRegistry: { chain, abi: eventRegistryAbi, address: d.registry, startBlock: d.startBlock },
    SandbagHub: { chain, abi: sandbagHubAbi, address: d.hub, startBlock: d.startBlock },
    ResolutionCourt: { chain, abi: resolutionCourtAbi, address: d.court, startBlock: d.startBlock },
  },
});
