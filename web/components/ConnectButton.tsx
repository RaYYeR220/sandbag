"use client";

import { useAccount, useConnect, useDisconnect } from "wagmi";
import { shortAddr } from "@/lib/format";

export function ConnectButton({ compact = false }: { compact?: boolean }) {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending } = useConnect();
  const { disconnect } = useDisconnect();

  if (isConnected && address) {
    return (
      <button
        onClick={() => disconnect()}
        className="num rounded-full border hair px-3 py-1.5 text-sm hover:bg-black/5"
        title="Disconnect"
      >
        {shortAddr(address)}
      </button>
    );
  }
  const base = connectors.find((c) => c.id === "baseAccount");
  const injected = connectors.find((c) => c.id === "injected");
  return (
    <div className="flex items-center gap-2">
      {base && (
        <button
          disabled={isPending}
          onClick={() => connect({ connector: base })}
          className="rounded-full bg-ink px-4 py-1.5 text-sm font-medium text-ground disabled:opacity-60"
        >
          {isPending ? "Connecting…" : compact ? "Sign in" : "Sign in with passkey"}
        </button>
      )}
      {injected && !compact && (
        <button
          onClick={() => connect({ connector: injected })}
          className="rounded-full border hair px-3 py-1.5 text-sm hover:bg-black/5"
        >
          Browser wallet
        </button>
      )}
    </div>
  );
}
