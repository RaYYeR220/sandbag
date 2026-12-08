"use client";

import { encodeFunctionData, erc20Abi, keccak256, parseAbi, toBytes, type Address } from "viem";
import { readContract } from "wagmi/actions";
import { useReadContract, useReadContracts } from "wagmi";
import { resolutionCourtAbi } from "@sandbag/sdk";
import { addresses } from "./config";
import { wagmiConfig } from "./wagmi";
import type { Call } from "./tx";

/** The court stores the escalator's reason as `counterEvidenceURI` and refuses anything longer than this many bytes. */
export const MAX_REASON_BYTES = 512;

/** UMA Optimistic Oracle V3: the one view the escalation flow needs. */
export const umaOracleAbi = parseAbi(["function getMinimumBond(address currency) view returns (uint256)"]);

export const reasonBytes = (s: string) => new TextEncoder().encode(s).length;

/** keccak256 of the reason's UTF-8 bytes: the `counterEvidenceHash` the court stores next to it. */
export const reasonHash = (reason: string) => keccak256(toBytes(reason));

/**
 * Calls for `escalate(id, counterEvidenceHash, counterEvidenceURI)`. The court pulls UMA's minimum bond in its own
 * `bondToken()` from the escalator, so when that bond is above zero an `approve(court, bond)` goes first. The bond is
 * read fresh here (not from the figure shown on screen) so a changed UMA minimum cannot make the call revert.
 */
export async function escalateCalls(assertionId: bigint, reason: string): Promise<Call[]> {
  const text = reason.trim();
  if (!text) throw new Error("Write a short reason first.");
  if (reasonBytes(text) > MAX_REASON_BYTES) throw new Error(`Keep the reason under ${MAX_REASON_BYTES} bytes.`);
  const [bondToken, oracle] = await Promise.all([
    readContract(wagmiConfig, { address: addresses.court, abi: resolutionCourtAbi, functionName: "bondToken" }),
    readContract(wagmiConfig, { address: addresses.court, abi: resolutionCourtAbi, functionName: "oracle" }),
  ]);
  const bond = await readContract(wagmiConfig, { address: oracle, abi: umaOracleAbi, functionName: "getMinimumBond", args: [bondToken] });
  const calls: Call[] = [];
  if (bond > 0n) {
    calls.push({ to: bondToken, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [addresses.court, bond] }) });
  }
  calls.push({
    to: addresses.court,
    data: encodeFunctionData({ abi: resolutionCourtAbi, functionName: "escalate", args: [assertionId, reasonHash(text), text] }),
  });
  return calls;
}

export interface CourtTerms {
  /** seconds after a dispute during which anyone may escalate */
  escalationWindow: number;
  /** UMA liveness for an escalated claim, seconds */
  umaLiveness: number;
  /** the court's dispute bond (raw units of `bondToken`) */
  disputeBond: bigint;
  bondToken: Address;
  oracle: Address;
  decimals: number;
  symbol: string;
}

/** The court's timing and bond terms, read once (they only change with a redeploy). */
export function useCourtTerms(): CourtTerms | undefined {
  const court = { address: addresses.court, abi: resolutionCourtAbi } as const;
  const base = useReadContracts({
    contracts: [
      { ...court, functionName: "escalationWindow" },
      { ...court, functionName: "umaLiveness" },
      { ...court, functionName: "bond" },
      { ...court, functionName: "bondToken" },
      { ...court, functionName: "oracle" },
    ],
    allowFailure: false,
    query: { staleTime: Infinity },
  });
  const bondToken = base.data?.[3];
  const meta = useReadContracts({
    contracts: [
      { address: bondToken, abi: erc20Abi, functionName: "decimals" },
      { address: bondToken, abi: erc20Abi, functionName: "symbol" },
    ],
    allowFailure: false,
    query: { enabled: !!bondToken, staleTime: Infinity },
  });
  if (!base.data || !meta.data) return undefined;
  const [escalationWindow, umaLiveness, disputeBond, token, oracle] = base.data;
  return {
    escalationWindow: Number(escalationWindow),
    umaLiveness: Number(umaLiveness),
    disputeBond,
    bondToken: token,
    oracle,
    decimals: meta.data[0],
    symbol: meta.data[1],
  };
}

/** UMA's minimum bond in the court's bond token: what an escalator puts up (0 on Base Sepolia, 500 USDC on Base). */
export function useUmaBond(terms: CourtTerms | undefined) {
  return useReadContract({
    address: terms?.oracle,
    abi: umaOracleAbi,
    functionName: "getMinimumBond",
    args: terms ? [terms.bondToken] : undefined,
    query: { enabled: !!terms, staleTime: 60_000 },
  });
}
