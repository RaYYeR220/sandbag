import { NextResponse, type NextRequest } from "next/server";
import { decodeFunctionData, getAddress, isAddress, parseAbi } from "viem";
import { CHAIN_ID } from "@/lib/config";

/**
 * Claim-in-stock quote: turn a USDC payout into the company's tokenized stock (B20) on Base through the KyberSwap
 * aggregator. Returns calldata for the user's own wallet to send; nothing is signed or held here.
 *
 * Fail closed: mainnet only, B20 tokens only, a known router, no ETH value, calldata decoded and checked (USDC in,
 * this stock out, this account receives, this amount, an onchain minimum within 0.6% of the quote, no fee
 * receivers), and only when the route keeps at least 97% of the dollar value (thin pools get "unavailable" and the
 * user claims USDC), and only for stocks whose deepest Base pool holds at least $50k according to an independent
 * source (DexScreener). Honest limit: no oracle price; the user sees the stock amount before signing and approves
 * exactly the payout.
 */
const KYBER = "https://aggregator-api.kyberswap.com/base/api/v1";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const KYBER_ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5"; // MetaAggregationRouterV2 on Base
const B20 = /^0xb2000000000000000000/i;
const MAX_AMOUNT = 10_000_000_000n; // 10,000 USDC
const MIN_VALUE_KEPT = 0.97;
/** Deepest Base pool for the stock must hold at least this much (independent source: DexScreener). */
const MIN_POOL_LIQUIDITY_USD = 50_000;

async function deepestPoolUsd(stock: string): Promise<number> {
  const j = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${stock}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  }).then((x) => x.json());
  const pools = ((j?.pairs ?? []) as { chainId?: string; liquidity?: { usd?: number } }[]).filter((p) => p.chainId === "base");
  return Math.max(0, ...pools.map((p) => Number(p.liquidity?.usd ?? 0)));
}
const HEADERS = { "x-client-id": "sandbag", "content-type": "application/json" };
const routerAbi = parseAbi([
  "struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct SwapExecutionParams { address callTarget; address approveTarget; bytes targetData; SwapDescriptionV2 desc; bytes clientData; }",
  "function swap(SwapExecutionParams execution) payable returns (uint256 returnAmount, uint256 gasUsed)",
]);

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
    // The aggregator prices the stock from the very pools it routes through, so a thin pool can look fine to it.
    // Require real depth from an independent source first.
    const depth = await deepestPoolUsd(stock).catch(() => 0);
    if (depth < MIN_POOL_LIQUIDITY_USD) {
      return no(`This stock has no deep pool on Base yet (largest about $${Math.round(depth).toLocaleString("en-US")}).`);
    }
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
    // Never forward calldata we have not read: it must swap exactly this USDC into this stock, for this account,
    // with an onchain minimum within 0.6% of the quoted output and no third-party fees.
    let desc;
    try {
      const call = decodeFunctionData({ abi: routerAbi, data: d.data });
      if (call.functionName !== "swap") throw new Error();
      desc = call.args[0].desc;
    } catch {
      return no("Unexpected route; claim in USDC.");
    }
    const quotedOut = BigInt(d.amountOut);
    const ok =
      getAddress(desc.srcToken) === getAddress(USDC) &&
      getAddress(desc.dstToken) === getAddress(stock) &&
      getAddress(desc.dstReceiver) === getAddress(account) &&
      desc.amount === amount &&
      desc.feeReceivers.length === 0 &&
      quotedOut > 0n &&
      desc.minReturnAmount * 1000n >= quotedOut * 994n; // 0.5% slippage plus rounding
    if (!ok) return no("Unexpected route; claim in USDC.");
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
