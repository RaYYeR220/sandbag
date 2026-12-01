import { NextResponse, type NextRequest } from "next/server";
import {
  decodeFunctionData,
  getAddress,
  isAddress,
  isHex,
  parseAbi,
  slice,
  type Address,
  type Hex,
} from "viem";
import { addresses, CHAIN_ID } from "@/lib/config";
import { publicClient } from "@/lib/chain";

/**
 * Gas sponsorship (ERC-7677) for Sandbag only. A user operation is forwarded to the paymaster service only if:
 * - it targets EntryPoint v0.6 on our chain and comes from a genuine Coinbase Smart Wallet (official factory in
 *   initCode, or an ERC-1967 proxy pointing at an official implementation), so its callData means exactly what we
 *   decode;
 * - every inner call is an allowlisted function on our contracts, with arguments bound to the sender;
 * - its gas and fee fields sit under fixed caps.
 * The upstream request is rebuilt from the validated fields; nothing else from the client is passed through.
 * Everything else is refused (fail closed). Spend caps are also enforced on the paymaster service itself.
 */
const UPSTREAM = process.env.PAYMASTER_URL;
const ENTRY_POINT_V06 = "0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789";
const CBSW_FACTORIES = new Set(
  ["0xBA5ED110eFDBa3D005bfC882d75358ACBbB85842", "0x0BA5ED0c6AA8c49038F819E587E2633c4A9F428a"].map((a) => a.toLowerCase()),
);
const CBSW_IMPLEMENTATIONS = new Set(
  ["0x00000110dCdEdC9581cb5eCB8467282f2926534d", "0x000100abaad02f1cfC8Bbe32bD5a564817339E72"].map((a) => a.toLowerCase()),
);
const ERC1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

const CAPS = {
  callGasLimit: 2_000_000n,
  verificationGasLimit: 2_000_000n,
  preVerificationGas: 3_000_000n,
  maxFeePerGas: 2_000_000_000n, // 2 gwei; Base runs at a small fraction of this
  maxPriorityFeePerGas: 2_000_000_000n,
};
const MAX_APPROVAL = 1_000_000_000_000n; // 1M units of a 6-decimal token

const accountAbi = parseAbi([
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
  "function execute(address target, uint256 value, bytes data)",
]);
const hubAbi = parseAbi([
  "function buy(uint256,uint256,uint256,uint256,address)",
  "function sell(uint256,uint256,uint256,uint256,address)",
  "function redeem(uint256,address)",
  "function split(uint256,uint256,address)",
  "function merge(uint256,uint256,address)",
  "function addLiquidity(uint256,uint256,address)",
  "function removeLiquidity(uint256,uint256,address)",
  "function claimFees(uint256)",
  "function resolve(uint256)",
]);
const tokenAbi = parseAbi(["function approve(address,uint256)", "function faucet(address)"]);
const courtAbi = parseAbi(["function dispute(uint256)", "function finalize(uint256)"]);

type Op = {
  sender: Address;
  nonce: Hex;
  initCode: Hex;
  callData: Hex;
  callGasLimit: Hex;
  verificationGasLimit: Hex;
  preVerificationGas: Hex;
  maxFeePerGas: Hex;
  maxPriorityFeePerGas: Hex;
  paymasterAndData: Hex;
  signature: Hex;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function parseOp(raw: unknown): Op | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const hexes = ["nonce", "initCode", "callData", "callGasLimit", "verificationGasLimit", "preVerificationGas", "maxFeePerGas", "maxPriorityFeePerGas", "paymasterAndData", "signature"] as const;
  if (typeof r.sender !== "string" || !isAddress(r.sender)) return null;
  for (const k of hexes) if (typeof r[k] !== "string" || !isHex(r[k])) return null;
  return {
    sender: getAddress(r.sender),
    nonce: r.nonce as Hex,
    initCode: r.initCode as Hex,
    callData: r.callData as Hex,
    callGasLimit: r.callGasLimit as Hex,
    verificationGasLimit: r.verificationGasLimit as Hex,
    preVerificationGas: r.preVerificationGas as Hex,
    maxFeePerGas: r.maxFeePerGas as Hex,
    maxPriorityFeePerGas: r.maxPriorityFeePerGas as Hex,
    paymasterAndData: r.paymasterAndData as Hex,
    signature: r.signature as Hex,
  };
}

function withinCaps(op: Op): boolean {
  return (Object.keys(CAPS) as (keyof typeof CAPS)[]).every((k) => BigInt(op[k]) <= CAPS[k]);
}

async function isCoinbaseSmartWallet(op: Op): Promise<boolean> {
  if (op.initCode !== "0x" && op.initCode.length >= 42) {
    return CBSW_FACTORIES.has(slice(op.initCode, 0, 20).toLowerCase());
  }
  try {
    const raw = await publicClient.getStorageAt({ address: op.sender, slot: ERC1967_IMPL_SLOT });
    if (!raw) return false;
    return CBSW_IMPLEMENTATIONS.has(`0x${raw.slice(-40)}`.toLowerCase());
  } catch {
    return false;
  }
}

function innerCalls(callData: Hex): { target: Address; data: Hex; value: bigint }[] | null {
  try {
    const d = decodeFunctionData({ abi: accountAbi, data: callData });
    if (d.functionName === "executeBatch") return d.args[0].map((c) => ({ target: c.target, data: c.data, value: c.value }));
    return [{ target: d.args[0], value: d.args[1], data: d.args[2] }];
  } catch {
    return null;
  }
}

function callAllowed(sender: Address, c: { target: Address; data: Hex; value: bigint }): boolean {
  if (c.value !== 0n) return false;
  try {
    if (same(c.target, addresses.hub)) {
      const d = decodeFunctionData({ abi: hubAbi, data: c.data });
      const args = (d.args ?? []) as readonly unknown[];
      const last = args[args.length - 1];
      // every function that pays out names a recipient: it must be the sender itself
      return typeof last === "string" ? same(last, sender) : true;
    }
    if (same(c.target, addresses.collateral) || same(c.target, addresses.bondToken)) {
      const d = decodeFunctionData({ abi: tokenAbi, data: c.data });
      if (d.functionName === "approve") {
        const [spender, amount] = d.args;
        const ok = same(c.target, addresses.collateral) ? same(spender, addresses.hub) || same(spender, addresses.court) : same(spender, addresses.court);
        return ok && amount <= MAX_APPROVAL;
      }
      return same(c.target, addresses.collateral) && same(d.args[0], sender);
    }
    if (same(c.target, addresses.court)) {
      decodeFunctionData({ abi: courtAbi, data: c.data });
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

// Per-instance limiter keyed on the client IP (not attacker-chosen), plus a per-sender cap.
const hits = new Map<string, number[]>();
function limited(key: string, max: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 600_000);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5_000) hits.clear();
  return recent.length > max;
}

const rpcError = (id: unknown, message: string, code = -32000) =>
  NextResponse.json({ jsonrpc: "2.0", id: typeof id === "number" || typeof id === "string" ? id : null, error: { code, message } });

export async function POST(req: NextRequest) {
  let body: { id?: unknown; method?: unknown; params?: unknown };
  try {
    body = await req.json();
  } catch {
    return rpcError(null, "invalid JSON", -32700);
  }
  if (!UPSTREAM) return rpcError(body.id, "gas sponsorship is not configured");
  if (body.method !== "pm_getPaymasterStubData" && body.method !== "pm_getPaymasterData") {
    return rpcError(body.id, "method not supported", -32601);
  }
  const params = Array.isArray(body.params) ? body.params : [];
  const op = parseOp(params[0]);
  const entryPoint = params[1];
  const chainId = params[2];
  if (!op) return rpcError(body.id, "malformed user operation");
  if (typeof entryPoint !== "string" || !same(entryPoint, ENTRY_POINT_V06)) return rpcError(body.id, "unsupported entry point");
  if (typeof chainId !== "string" || Number(chainId) !== CHAIN_ID) return rpcError(body.id, "wrong chain");
  if (!withinCaps(op)) return rpcError(body.id, "gas limits too high");

  const ip = (req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? "unknown").split(",")[0]!.trim();
  if (limited(`ip:${ip}`, 60) || limited(`sender:${op.sender.toLowerCase()}`, 30)) {
    return rpcError(body.id, "too many requests, try again shortly");
  }

  const calls = innerCalls(op.callData);
  if (!calls || calls.length === 0 || calls.length > 6 || !calls.every((c) => callAllowed(op.sender, c))) {
    return rpcError(body.id, "only Sandbag calls are sponsored");
  }
  if (!(await isCoinbaseSmartWallet(op))) return rpcError(body.id, "unsupported account");

  const upstream = await fetch(UPSTREAM, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: body.method, params: [op, ENTRY_POINT_V06, chainId, {}] }),
  });
  const text = await upstream.text();
  // return the upstream answer under the caller's request id
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return NextResponse.json({ ...parsed, id: typeof body.id === "number" || typeof body.id === "string" ? body.id : null });
  } catch {
    return rpcError(body.id, "paymaster service error");
  }
}
