import { createPublicClient, http } from "viem";
import { resolutionCourtAbi } from "@sandbag/sdk";
import { addresses, chain, RPC_URL } from "./config";

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

let cachedWindow: number | null = null;
export async function challengeWindow(): Promise<number> {
  if (cachedWindow !== null) return cachedWindow;
  try {
    cachedWindow = Number(
      await publicClient.readContract({ address: addresses.court, abi: resolutionCourtAbi, functionName: "challengeWindow" }),
    );
  } catch {
    cachedWindow = 3600;
  }
  return cachedWindow;
}
