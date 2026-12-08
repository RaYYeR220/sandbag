import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import type { Call } from "./tx";

export type StockQuote =
  | { available: false; reason: string }
  | { available: true; router: Address; data: Hex; amountIn: string; amountOut: string; amountOutUsd: number; valueKept: number };

const USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

/** Quote turning `usdc` (6 decimals) of a payout into `stock` (a B20 tokenized stock), sent to `account`. */
export async function quoteStockClaim(stock: Address, usdc: bigint, account: Address): Promise<StockQuote> {
  try {
    const r = await fetch(`/api/swap?stock=${stock}&amount=${usdc}&account=${account}`, { cache: "no-store" });
    return (await r.json()) as StockQuote;
  } catch {
    return { available: false, reason: "Could not reach the swap route service." };
  }
}

/** Calls to append after the redeem: approve exactly the payout to the router, then swap it into the stock. */
export function stockClaimCalls(q: Extract<StockQuote, { available: true }>): Call[] {
  return [
    { to: USDC, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [q.router, BigInt(q.amountIn)] }) },
    { to: q.router, data: q.data },
  ];
}
