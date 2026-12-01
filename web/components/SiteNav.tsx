import Link from "next/link";
import { ConnectButton } from "./ConnectButton";
import { IS_TESTNET } from "@/lib/config";

export function SiteNav() {
  return (
    <header className="sticky top-0 z-30 border-b hair bg-ground/85 backdrop-blur">
      <nav className="mx-auto flex h-14 max-w-[1280px] items-center gap-6 px-5">
        <Link href="/" className="font-display text-[17px] font-semibold tracking-[-0.02em]">
          Sandbag
        </Link>
        <div className="hidden items-center gap-5 text-sm text-ink-2 sm:flex">
          <Link href="/markets" className="hover:text-ink">Markets</Link>
          <Link href="/portfolio" className="hover:text-ink">Portfolio</Link>
          <Link href="/stats" className="hover:text-ink">Stats</Link>
          <Link href="/agents" className="hover:text-ink">For agents</Link>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {IS_TESTNET && (
            <span className="num rounded-full border hair px-2 py-0.5 text-[11px] text-ink-3">Base Sepolia</span>
          )}
          <ConnectButton compact />
        </div>
      </nav>
    </header>
  );
}
