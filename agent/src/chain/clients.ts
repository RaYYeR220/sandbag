import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { deployments } from "@sandbag/sdk";

export type ChainId = 8453 | 84532;

export interface Deployment {
  chainId: ChainId;
  registry: Address;
  hub: Address;
  court: Address;
  collateral: Address;
  bondToken: Address;
  umaOptimisticOracleV3: Address;
  startBlock: number;
}

/** Secrets come from the environment, or from a local KEY=VALUE file named by SANDBAG_SECRETS_FILE. Never logged. */
export function secret(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const file = process.env.SANDBAG_SECRETS_FILE;
  if (!file) return undefined;
  try {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const i = line.indexOf("=");
      if (i > 0 && line.slice(0, i).trim() === name) return line.slice(i + 1).trim();
    }
  } catch {
    // no secrets file
  }
  return undefined;
}

export function network(): { chainId: ChainId; deployment: Deployment } {
  const chainId = (Number(process.env.SANDBAG_CHAIN_ID ?? 84532) === 8453 ? 8453 : 84532) as ChainId;
  const d = process.env.DEPLOYMENT_FILE
    ? (JSON.parse(readFileSync(process.env.DEPLOYMENT_FILE, "utf8")) as Deployment)
    : ((deployments as Record<number, Deployment>)[chainId] as Deployment | undefined);
  if (!d) throw new Error(`no deployment for chain ${chainId}`);
  return { chainId, deployment: { ...d, chainId } };
}

export function clients(role: "curator" | "agent") {
  const { chainId, deployment } = network();
  const chain = chainId === 8453 ? base : baseSepolia;
  const rpc = process.env.RPC_URL ?? secret(chainId === 8453 ? "SANDBAG_RPC_BASE" : "SANDBAG_RPC_SEPOLIA");
  // SANDBAG_CURATOR_KEY names another secret to act as curator (e.g. the testnet demo curator)
  const keyName = role === "curator" ? (process.env.SANDBAG_CURATOR_KEY ?? "SANDBAG_DEPLOYER_PK") : "SANDBAG_AGENT_PK";
  const pk = secret(keyName) as Hex | undefined;
  if (!pk) throw new Error(`missing ${keyName}`);
  const account = privateKeyToAccount(pk);
  const transport = http(rpc);
  return {
    chain,
    deployment,
    account,
    publicClient: createPublicClient({ chain, transport }),
    walletClient: createWalletClient({ chain, transport, account }),
  };
}
