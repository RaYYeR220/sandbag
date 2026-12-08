"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAccount, useConnect, useDisconnect, type Connector } from "wagmi";
import { shortAddr } from "@/lib/format";
import { addressUrl, GAS_SPONSORED, NET_SHORT } from "@/lib/config";
import { friendlyError } from "@/lib/errors";
import { useHydrated } from "@/lib/hydrated";
import { IconCheck, IconChevron, IconCopy, IconExit, IconExternal, IconKey, IconWallet, Spinner } from "./ui";

/** Base Account first, then every wallet the browser announces (EIP-6963: Rabby, MetaMask, …), else a generic one. */
function useWalletList(): { connector: Connector; label: string; icon?: string; hint?: string }[] {
  const { connectors } = useConnect();
  const base = connectors.find((c) => c.id === "baseAccount");
  const announced = connectors.filter((c) => c.type === "injected" && c.id !== "injected");
  const generic = connectors.find((c) => c.id === "injected");
  const list: { connector: Connector; label: string; icon?: string; hint?: string }[] = [];
  if (base) list.push({ connector: base, label: "Base Account", hint: GAS_SPONSORED ? "Passkey, no extension · gas paid" : "Passkey, no extension" });
  for (const c of announced) list.push({ connector: c, label: c.name, icon: c.icon, hint: "Browser wallet" });
  if (!announced.length && generic) list.push({ connector: generic, label: "Browser wallet", hint: "Injected (window.ethereum)" });
  return list;
}

/** Open/close, outside click, Escape (focus back on the trigger) and arrow-key movement between menu items. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "Tab") setOpen(false);
  };
  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" && !open) {
      e.preventDefault();
      setOpen(true);
    }
  };
  return { open, setOpen, box, trigger, menu, onKey, onTriggerKey };
}

/**
 * Sign-in pill and wallet menu. `compact` is the nav version; `block` fills its container (the bet panel).
 * Signed in, the pill opens an account menu (copy, explorer, disconnect) instead of disconnecting on click.
 */
export function ConnectButton({ compact = false, block = false, label }: { compact?: boolean; block?: boolean; label?: string }) {
  const account = useAccount();
  const hydrated = useHydrated();
  const address = hydrated ? account.address : undefined;
  const isConnected = hydrated && account.isConnected;
  const { connect, isPending: pending, error, variables } = useConnect();
  const isPending = hydrated && pending;
  const { disconnect } = useDisconnect();
  const wallets = useWalletList();
  const m = useMenu();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(t);
  }, [copied]);

  // close the picker once a wallet connects
  const { setOpen } = m;
  useEffect(() => {
    if (isConnected) setOpen(false);
  }, [isConnected, setOpen]);

  const wrap = `relative ${block ? "flex w-full flex-col" : "inline-flex flex-col items-end"}`;

  if (isConnected && address) {
    return (
      <div ref={m.box} className={wrap}>
        <button
          ref={m.trigger}
          type="button"
          onClick={() => m.setOpen((o) => !o)}
          onKeyDown={m.onTriggerKey}
          className={`btn line sm num${block ? " block" : ""}`}
          style={{ fontSize: 13, gap: 8 }}
          aria-haspopup="menu"
          aria-expanded={m.open}
          aria-label={`Account ${shortAddr(address)}`}
        >
          <span className="dot" style={{ background: "var(--sb-blue)" }} />
          {shortAddr(address)}
          <span className="lp-chev" style={{ width: 12, height: 12, transform: m.open ? "rotate(180deg)" : undefined }}>
            <IconChevron />
          </span>
        </button>
        {m.open && (
          <div ref={m.menu} role="menu" aria-label="Account" className={`menu${block ? " full" : compact ? "" : " center"}`} onKeyDown={m.onKey}>
            <div className="menu-h">Signed in · {NET_SHORT}</div>
            <p className="num px-2.5 pb-2 text-[12px] leading-[18px] break-all text-ink">{address}</p>
            <div className="menu-sep" />
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => navigator.clipboard?.writeText(address).then(() => setCopied(true), () => undefined)}
            >
              <span className="ico">{copied ? <IconCheck /> : <IconCopy />}</span>
              {copied ? "Copied" : "Copy address"}
            </button>
            <a role="menuitem" className="menu-item" href={addressUrl(address)} target="_blank" rel="noreferrer" onClick={() => m.setOpen(false)}>
              <span className="ico">
                <IconExternal />
              </span>
              View on Basescan
            </a>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                m.setOpen(false);
                disconnect();
              }}
            >
              <span className="ico">
                <IconExit />
              </span>
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  const pick = (c: Connector) => connect({ connector: c });
  const asked = variables?.connector;
  const pendingUid = isPending && asked && "uid" in asked ? asked.uid : undefined;

  return (
    <div ref={m.box} className={wrap}>
      <button
        ref={m.trigger}
        type="button"
        onClick={() => m.setOpen((o) => !o)}
        onKeyDown={m.onTriggerKey}
        className={`btn primary ${block ? "block" : "sm"}${isPending ? " is-busy" : ""}`}
        aria-haspopup="menu"
        aria-expanded={m.open}
      >
        {isPending && <Spinner />}
        {isPending ? "Connecting…" : (label ?? (compact ? "Sign in" : "Connect a wallet"))}
      </button>
      {m.open && (
        <div ref={m.menu} role="menu" aria-label="Choose a wallet" className={`menu${block ? " full up" : compact ? "" : " center"}`} onKeyDown={m.onKey}>
          <div className="menu-h">Sign in with</div>
          {wallets.map(({ connector, label: name, icon, hint }) => {
            const busy = pendingUid === connector.uid;
            return (
              <button key={connector.uid} type="button" role="menuitem" onClick={() => pick(connector)} className="menu-item" disabled={isPending && !busy}>
                {icon ? (
                  <span className="ico" style={{ background: "transparent" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={icon} alt="" width={28} height={28} />
                  </span>
                ) : (
                  <span className={`ico${connector.id === "baseAccount" ? " blue" : ""}`}>{connector.id === "baseAccount" ? <IconKey /> : <IconWallet />}</span>
                )}
                <span className="min-w-0">
                  {name}
                  {hint && <small>{hint}</small>}
                </span>
                {busy && (
                  <span className="end">
                    <Spinner />
                  </span>
                )}
              </button>
            );
          })}
          {error && <p className="menu-foot err">{friendlyError(error)}</p>}
          {GAS_SPONSORED && !error && <p className="menu-foot">Passkey wallets get gas paid for. Other wallets pay their own gas.</p>}
        </div>
      )}
      {error && !m.open && !compact && <p className="help err mt-2">{friendlyError(error)}</p>}
    </div>
  );
}
