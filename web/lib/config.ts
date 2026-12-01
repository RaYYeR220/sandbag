import { deployments } from "@sandbag/sdk";
import { Attribution } from "ox/erc8021";
import { base, baseSepolia } from "viem/chains";
import type { Address, Hex } from "viem";

export const CHAIN_ID = (Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 84532) === 8453 ? 8453 : 84532) as 8453 | 84532;
export const chain = CHAIN_ID === 8453 ? base : baseSepolia;
export const IS_TESTNET = CHAIN_ID === 84532;

type Deployment = {
  registry: Address;
  hub: Address;
  court: Address;
  collateral: Address;
  bondToken: Address;
  umaOptimisticOracleV3: Address;
  startBlock: number;
};

const fallback = {
  registry: "0x0000000000000000000000000000000000000000",
  hub: "0x0000000000000000000000000000000000000000",
  court: "0x0000000000000000000000000000000000000000",
  collateral: "0x0000000000000000000000000000000000000000",
  bondToken: "0x0000000000000000000000000000000000000000",
  umaOptimisticOracleV3: "0x0000000000000000000000000000000000000000",
  startBlock: 0,
} as const satisfies Deployment;

export const addresses: Deployment = ((deployments as Record<number, Deployment>)[CHAIN_ID] ?? fallback) as Deployment;

export const COLLATERAL_SYMBOL = IS_TESTNET ? "tUSD" : "USDC";
export const COLLATERAL_DECIMALS = 6;

export const INDEXER_URL = (process.env.NEXT_PUBLIC_INDEXER_URL ?? "http://localhost:42069").replace(/\/$/, "");
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL;
export const EXPLORER = CHAIN_ID === 8453 ? "https://basescan.org" : "https://sepolia.basescan.org";

/** ERC-8021 suffix carrying our Base Builder Code, appended to every transaction the app sends. */
export const BUILDER_CODE = process.env.NEXT_PUBLIC_BUILDER_CODE ?? "";
export const DATA_SUFFIX: Hex | undefined = BUILDER_CODE ? Attribution.toDataSuffix({ codes: [BUILDER_CODE] }) : undefined;

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (a: string) => `${EXPLORER}/address/${a}`;

/** Gas is sponsored through /api/paymaster when the deployment has a paymaster configured. */
export const GAS_SPONSORED = process.env.NEXT_PUBLIC_GAS_SPONSORED === "true";
