import { NextResponse, type NextRequest } from "next/server";
import { decodeFunctionData, parseAbi, toFunctionSelector, type Address, type Hex } from "viem";
import { addresses, CHAIN_ID } from "@/lib/config";

/**
 * Gas sponsorship (ERC-7677) for Sandbag only. The wallet sends us the user operation; we forward it to the
 * paymaster service only if every call in it targets our contracts with an allowed function. Anything else is
 * refused (fail closed), so the sponsor can never be used to pay for unrelated transactions.
 */
const UPSTREAM = process.env.PAYMASTER_URL;

const accountAbi = parseAbi([
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
  "function execute(address target, uint256 value, bytes data)",
]);

const allowed: Record<string, Set<string>> = {
  [addresses.hub.toLowerCase()]: new Set(
    [
      "buy(uint256,uint256,uint256,uint256,address)",
      "sell(uint256,uint256,uint256,uint256,address)",
      "redeem(uint256,address)",
      "split(uint256,uint256,address)",
      "merge(uint256,uint256,address)",
      "addLiquidity(uint256,uint256,address)",
      "removeLiquidity(uint256,uint256,address)",
      "claimFees(uint256)",
      "resolve(uint256)",
    ].map((s) => toFunctionSelector(s)),
  ),
  [addresses.collateral.toLowerCase()]: new Set(
    ["approve(address,uint256)", "faucet(address)"].map((s) => toFunctionSelector(s)),
  ),
  [addresses.court.toLowerCase()]: new Set(
    ["dispute(uint256)", "finalize(uint256)"].map((s) => toFunctionSelector(s)),
  ),
};
// The court's bond token may differ from the collateral (testnet); allow approving it.
if (addresses.bondToken.toLowerCase() !== addresses.collateral.toLowerCase()) {
  allowed[addresses.bondToken.toLowerCase()] = new Set([toFunctionSelector("approve(address,uint256)")]);
}

function callsOf(callData: Hex): { target: Address; data: Hex; value: bigint }[] | null {
  try {
    const d = decodeFunctionData({ abi: accountAbi, data: callData });
    if (d.functionName === "executeBatch") return d.args[0].map((c) => ({ target: c.target, data: c.data, value: c.value }));
    return [{ target: d.args[0], value: d.args[1], data: d.args[2] }];
  } catch {
    return null;
  }
}

function permitted(callData: Hex): boolean {
  const calls = callsOf(callData);
  if (!calls || calls.length === 0 || calls.length > 6) return false;
  return calls.every((c) => {
    if (c.value !== 0n) return false;
    const sels = allowed[c.target.toLowerCase()];
    return !!sels && c.data.length >= 10 && sels.has(c.data.slice(0, 10).toLowerCase());
  });
}

// Light per-instance limiter: a sender can request sponsorship at most 30 times per 10 minutes.
const hits = new Map<string, number[]>();
function limited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 600_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > 30;
}

const rpcError = (id: unknown, message: string, code = -32000) =>
  NextResponse.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

export async function POST(req: NextRequest) {
  let body: { id?: unknown; method?: string; params?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return rpcError(null, "invalid JSON", -32700);
  }
  if (!UPSTREAM) return rpcError(body.id, "gas sponsorship is not configured");
  if (body.method !== "pm_getPaymasterStubData" && body.method !== "pm_getPaymasterData") {
    return rpcError(body.id, "method not supported", -32601);
  }
  const [op, , chainId] = (body.params ?? []) as [{ sender?: Address; callData?: Hex }, Address, Hex];
  if (!op?.sender || !op.callData) return rpcError(body.id, "missing user operation");
  if (chainId && Number(chainId) !== CHAIN_ID) return rpcError(body.id, "wrong chain");
  if (!permitted(op.callData)) return rpcError(body.id, "only Sandbag calls are sponsored");
  if (limited(op.sender.toLowerCase())) return rpcError(body.id, "too many requests, try again shortly");

  const upstream = await fetch(UPSTREAM, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return new NextResponse(await upstream.text(), { status: upstream.status, headers: { "content-type": "application/json" } });
}
