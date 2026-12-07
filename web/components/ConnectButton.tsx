"use client";

import { useAccount, useConnect, useDisconnect } from "wagmi";
import { shortAddr } from "@/lib/format";

export function ConnectButton({ compact = false }: { compact?: boolean }) {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending } = useConnect();
  const { disconnect } = useDisconnect();

  if (isConnected && address) {
    return (
      <button onClick={() => disconnect()} className="btn line sm num" style={{ fontSize: 13 }} title="Disconnect">
        <span className="dot" style={{ background: "var(--sb-blue)" }} />
        {shortAddr(address)}
      </button>
    );
  }
  const base = connectors.find((c) => c.id === "baseAccount");
  const injected = connectors.find((c) => c.id === "injected");
  return (
    <div className="flex flex-wrap items-center gap-2">
      {base && (
        <button disabled={isPending} onClick={() => connect({ connector: base })} className="btn primary sm">
          {isPending ? "Connecting…" : compact ? "Sign in" : "Sign in with passkey"}
        </button>
      )}
      {injected && !compact && (
        <button onClick={() => connect({ connector: injected })} className="btn quiet sm">
          Browser wallet
        </button>
      )}
    </div>
  );
}
