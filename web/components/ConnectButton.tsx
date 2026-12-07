"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect, type Connector } from "wagmi";
import { shortAddr } from "@/lib/format";
import { GAS_SPONSORED } from "@/lib/config";

/** Base Account first, then every wallet the browser announces (EIP-6963: Rabby, MetaMask, …), else a generic one. */
function useWalletList(): { connector: Connector; label: string; icon?: string }[] {
  const { connectors } = useConnect();
  const base = connectors.find((c) => c.id === "baseAccount");
  const announced = connectors.filter((c) => c.type === "injected" && c.id !== "injected");
  const generic = connectors.find((c) => c.id === "injected");
  const list: { connector: Connector; label: string; icon?: string }[] = [];
  if (base) list.push({ connector: base, label: "Base Account (passkey)" });
  for (const c of announced) list.push({ connector: c, label: c.name, icon: c.icon });
  if (!announced.length && generic) list.push({ connector: generic, label: "Browser wallet" });
  return list;
}

export function ConnectButton({ compact = false }: { compact?: boolean }) {
  const { address, isConnected } = useAccount();
  const { connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const wallets = useWalletList();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (isConnected && address) {
    return (
      <button onClick={() => disconnect()} className="btn line sm num" style={{ fontSize: 13 }} title="Disconnect">
        <span className="dot" style={{ background: "var(--sb-blue)" }} />
        {shortAddr(address)}
      </button>
    );
  }

  const pick = (c: Connector) => {
    setOpen(false);
    connect({ connector: c });
  };

  return (
    <div ref={box} className="relative inline-flex flex-col items-end">
      <button
        disabled={isPending}
        onClick={() => setOpen((o) => !o)}
        className="btn primary sm"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {isPending ? "Connecting…" : compact ? "Sign in" : "Connect a wallet"}
      </button>
      {open && (
        <div
          role="menu"
          className="card absolute right-0 top-full z-50 mt-2 flex min-w-[240px] flex-col gap-1 p-2"
          style={{ background: "var(--sb-ground)" }}
        >
          {wallets.map(({ connector, label, icon }) => (
            <button
              key={connector.uid}
              role="menuitem"
              onClick={() => pick(connector)}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-left text-[14px] hover:bg-[var(--sb-raise)]"
            >
              {icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={icon} alt="" width={20} height={20} className="rounded" />
              ) : (
                <span className="dot" style={{ background: "var(--sb-blue)" }} />
              )}
              <span>{label}</span>
            </button>
          ))}
          {GAS_SPONSORED && (
            <p className="px-3 pb-1 pt-2 text-[12px] leading-4 text-ink-2">
              Passkey wallets get gas paid for. Other wallets pay their own gas.
            </p>
          )}
        </div>
      )}
      {error && !compact && <p className="num mt-2 max-w-[280px] text-right text-xs text-ink-2">{error.message.split("\n")[0]}</p>}
    </div>
  );
}
