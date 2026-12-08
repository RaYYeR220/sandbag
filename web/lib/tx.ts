"use client";

import { getAccount, getCapabilities, sendCalls, sendTransaction, switchChain, waitForCallsStatus, waitForTransactionReceipt } from "wagmi/actions";
import { concatHex, type Address, type Hex } from "viem";
import { wagmiConfig } from "./wagmi";
import { chain, DATA_SUFFIX, GAS_SPONSORED } from "./config";

export interface Call {
  to: Address;
  data: Hex;
  value?: bigint;
}

export interface TxResult {
  hashes: Hex[];
  sponsored: boolean;
  batched: boolean;
}

/**
 * Send a group of calls the best way the connected wallet allows:
 * - smart wallets (EIP-5792): one atomic batch, gas sponsored through our paymaster proxy, builder code as a
 *   dataSuffix capability;
 * - everything else: one transaction per call with the builder code appended to calldata.
 */
export async function execute(account: Address, calls: Call[], opts: { sponsor?: boolean } = {}): Promise<TxResult> {
  // Browser wallets may sit on another network: ask them to switch to the app's chain first.
  if (getAccount(wagmiConfig).chainId !== chain.id) await switchChain(wagmiConfig, { chainId: chain.id });
  let caps: Record<string, { status?: string; supported?: boolean }> | undefined;
  try {
    const all = (await getCapabilities(wagmiConfig, { account, chainId: chain.id })) as unknown as Record<
      string,
      { status?: string; supported?: boolean }
    >;
    caps = all;
  } catch {
    caps = undefined;
  }
  const atomic = caps?.atomic?.status === "supported" || caps?.atomic?.status === "ready" || caps?.atomicBatch?.supported;
  // Calls to third-party contracts (e.g. a swap router for claim-in-stock) are never sponsored: pass sponsor: false.
  const paymaster = GAS_SPONSORED && opts.sponsor !== false && caps?.paymasterService?.supported;

  if (atomic) {
    const capabilities: Record<string, unknown> = {};
    if (paymaster && typeof window !== "undefined") capabilities.paymasterService = { url: `${window.location.origin}/api/paymaster` };
    if (DATA_SUFFIX) capabilities.dataSuffix = { value: DATA_SUFFIX, optional: true };
    const { id } = await sendCalls(wagmiConfig, {
      account,
      chainId: chain.id,
      calls: calls.map((c) => ({ to: c.to, data: c.data, value: c.value ?? 0n })),
      capabilities,
      forceAtomic: true,
    });
    const status = await waitForCallsStatus(wagmiConfig, { id, timeout: 120_000 });
    if (status.status !== "success") throw new Error("The transaction batch did not go through.");
    return { hashes: (status.receipts ?? []).map((r) => r.transactionHash), sponsored: !!paymaster, batched: true };
  }

  const hashes: Hex[] = [];
  for (const c of calls) {
    const hash = await sendTransaction(wagmiConfig, {
      account,
      chainId: chain.id,
      to: c.to,
      data: DATA_SUFFIX ? concatHex([c.data, DATA_SUFFIX]) : c.data,
      value: c.value ?? 0n,
    });
    const receipt = await waitForTransactionReceipt(wagmiConfig, { hash, chainId: chain.id });
    if (receipt.status !== "success") throw new Error("Transaction reverted.");
    hashes.push(hash);
  }
  return { hashes, sponsored: false, batched: false };
}
