"use client";

import { encodeFunctionData, erc20Abi, type Address } from "viem";
import { readContract } from "wagmi/actions";
import { resolutionCourtAbi, sandbagHubAbi, testUSDAbi } from "@sandbag/sdk";
import { addresses } from "./config";
import { wagmiConfig } from "./wagmi";
import type { Call } from "./tx";

async function approveIfNeeded(token: Address, owner: Address, spender: Address, amount: bigint): Promise<Call[]> {
  if (amount === 0n) return [];
  const allowance = await readContract(wagmiConfig, {
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, spender],
  });
  if (allowance >= amount) return [];
  return [{ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }) }];
}

export async function buyCalls(account: Address, marketId: bigint, outcome: 0 | 1, amount: bigint, minOut: bigint): Promise<Call[]> {
  return [
    ...(await approveIfNeeded(addresses.collateral, account, addresses.hub, amount)),
    {
      to: addresses.hub,
      data: encodeFunctionData({ abi: sandbagHubAbi, functionName: "buy", args: [marketId, BigInt(outcome), amount, minOut, account] }),
    },
  ];
}

export function sellCalls(account: Address, marketId: bigint, outcome: 0 | 1, tokens: bigint, minOut: bigint): Call[] {
  return [
    {
      to: addresses.hub,
      data: encodeFunctionData({ abi: sandbagHubAbi, functionName: "sell", args: [marketId, BigInt(outcome), tokens, minOut, account] }),
    },
  ];
}

export function redeemCalls(account: Address, marketIds: bigint[]): Call[] {
  return marketIds.map((id) => ({
    to: addresses.hub,
    data: encodeFunctionData({ abi: sandbagHubAbi, functionName: "redeem", args: [id, account] }),
  }));
}

export function faucetCalls(account: Address): Call[] {
  return [{ to: addresses.collateral, data: encodeFunctionData({ abi: testUSDAbi, functionName: "faucet", args: [account] }) }];
}

export async function disputeCalls(account: Address, assertionId: bigint): Promise<Call[]> {
  const bond = await readContract(wagmiConfig, { address: addresses.court, abi: resolutionCourtAbi, functionName: "bond" });
  return [
    ...(await approveIfNeeded(addresses.bondToken, account, addresses.court, bond)),
    { to: addresses.court, data: encodeFunctionData({ abi: resolutionCourtAbi, functionName: "dispute", args: [assertionId] }) },
  ];
}

export function finalizeCalls(assertionId: bigint): Call[] {
  return [{ to: addresses.court, data: encodeFunctionData({ abi: resolutionCourtAbi, functionName: "finalize", args: [assertionId] }) }];
}
