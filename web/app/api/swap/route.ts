import { NextResponse, type NextRequest } from "next/server";
import { isAddress, getAddress } from "viem";
import { CHAIN_ID } from "@/lib/config";

/**
 * Claim-in-stock quote: turn a USDC payout into the company's tokenized stock (B20) on Base through the KyberSwap
 * aggregator. Returns calldata for the user's own wallet to send; nothing is signed or held here.
 *
 * Fail closed: mainnet only, B20 tokens only, a known router, no ETH value, and only when the route keeps at least
 * 97% of the dollar value (thin pools get "unavailable" and the user claims USDC).
 */
const KYBER = "https://aggregator-api.kyberswap.com/base/api/v1";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const KYBER_ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5"; // MetaAggregationRouterV2 on Base
const B20 = /^0xb2000000000000000000/i;
const MAX_AMOUNT = 10_000_000_000n; // 10,000 USDC
const MIN_VALUE_KEPT = 0.97;
const HEADERS = { "x-client-id": "sandbag", "content-type": "application/json" };

type Quote = { available: false; reason: string } | {
  available: true;
  router: `0x${string}`;
  data: `0x${string}`;
  amountIn: string;
  amountOut: string;
  amountOutUsd: number;
  valueKept: number;
};

export async function GET(req: NextRequest) {
  const no = (reason: string, status = 200) => NextResponse.json({ available: false, reason } satisfies Quote, { status });
  if (CHAIN_ID !== 8453) return no("Claiming in stock is available on Base mainnet only.");
  const p = req.nextUrl.searchParams;
  const stock = p.get("stock") ?? "";
  const account = p.get("account") ?? "";
  let amount: bigint;
  try {
    amount = BigInt(p.get("amount") ?? "0");
  } catch {
    return no("bad amount", 400);
  }
  if (!isAddress(stock) || !B20.test(stock)) return no("not a tokenized stock", 400);
  if (!isAddress(account)) return no("bad account", 400);
  if (amount < 100_000n || amount > MAX_AMOUNT) return no("amount out of range", 400);

  try {
    const r = await fetch(`${KYBER}/routes?tokenIn=${USDC}&tokenOut=${getAddress(stock)}&amountIn=${amount}`, {
      headers: HEADERS,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    }).then((x) => x.json());
    const summary = r?.data?.routeSummary;
    if (!summary) return no("No route for this stock right now.");
    const b = await fetch(`${KYBER}/route/build`, {
      method: "POST",
      headers: HEADERS,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ routeSummary: summary, sender: getAddress(account), recipient: getAddress(account), slippageTolerance: 50 }),
    }).then((x) => x.json());
    const d = b?.data;
    if (!d?.data || !d?.routerAddress) return no("No route for this stock right now.");
    if (getAddress(d.routerAddress) !== getAddress(KYBER_ROUTER)) return no("Unexpected router; claim in USDC.");
    if (d.transactionValue && BigInt(d.transactionValue) !== 0n) return no("Unexpected route; claim in USDC.");
    const inUsd = Number(amount) / 1e6;
    const kept = Number(d.amountOutUsd) / inUsd;
    if (!(kept >= MIN_VALUE_KEPT)) return no(`The stock's pool is too thin right now (would keep ${(kept * 100).toFixed(0)}%).`);
    return NextResponse.json({
      available: true,
      router: getAddress(d.routerAddress),
      data: d.data,
      amountIn: amount.toString(),
      amountOut: String(d.amountOut),
      amountOutUsd: Number(d.amountOutUsd),
      valueKept: kept,
    } satisfies Quote);
  } catch {
    return no("The swap route service did not answer; claim in USDC.");
  }
}
