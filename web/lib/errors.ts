/** One short, human line for a failed wallet or contract call (viem errors carry a `shortMessage`). */
export function friendlyError(e: unknown): string {
  const raw =
    e instanceof Error ? ((e as Error & { shortMessage?: string }).shortMessage ?? e.message) : typeof e === "string" ? e : String(e);
  if (/user (rejected|denied|cancel)|rejected the request|request (was )?rejected|denied transaction|cancell?ed/i.test(raw)) {
    return "You cancelled in your wallet. Nothing was sent.";
  }
  if (/insufficient funds/i.test(raw)) return "Your wallet does not have enough ETH on this network to pay for gas.";
  if (/exceeds balance|transfer amount exceeds/i.test(raw)) return "Your balance is too low for this.";
  if (/chain mismatch|switch chain|unrecognized chain/i.test(raw)) return "Switch your wallet to the app's network and try again.";
  const line = raw.split("\n")[0]!.trim();
  return line.length > 180 ? `${line.slice(0, 177)}…` : line || "Something went wrong.";
}
