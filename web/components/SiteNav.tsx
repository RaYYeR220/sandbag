"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ConnectButton } from "./ConnectButton";
import { BrandMark } from "./BrandMark";
import { IS_TESTNET } from "@/lib/config";

const SECTIONS: [string, string][] = [
  ["#how", "How it works"],
  ["#proof", "Proof"],
  ["#markets", "Markets"],
  ["#agents", "Agents"],
];
const APP: [string, string][] = [
  ["/markets", "Markets"],
  ["/portfolio", "Portfolio"],
  ["/stats", "Stats"],
  ["/agents", "For agents"],
];

export function SiteNav() {
  const pathname = usePathname();
  // Vercel's ISR regeneration of the home page renders with the pathname "/index" while the browser hydrates at "/";
  // treating both as the landing keeps the server HTML and the client render identical (React error #418 otherwise).
  const landing = pathname === "/" || pathname === "/index";
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <header className={`site-nav${scrolled ? " scrolled" : ""}${landing ? " is-landing" : ""}`}>
      <div className="wrap nav-row">
        {/* no prefetch: prefetching the landing preloads its stylesheet on app pages, which then sits unused (console warning) */}
        <Link className="brand" href="/" aria-label="Sandbag home" prefetch={false}>
          <BrandMark />
          Sandbag
        </Link>
        {landing ? (
          <nav className="nav-links" aria-label="Sections">
            {SECTIONS.map(([href, label]) => (
              <a key={href} href={href}>
                {label}
              </a>
            ))}
          </nav>
        ) : (
          <nav className="nav-links" aria-label="App">
            {APP.map(([href, label]) => (
              <Link key={href} href={href} className={pathname.startsWith(href) ? "on" : undefined}>
                {label}
              </Link>
            ))}
          </nav>
        )}
        <div className="nav-end">
          {landing ? (
            <Link className="btn primary sm" href="/markets">
              Open app
            </Link>
          ) : (
            <>
              {IS_TESTNET && <span className="tag net">Base Sepolia</span>}
              <ConnectButton compact />
            </>
          )}
        </div>
      </div>
      {!landing && (
        <nav className="wrap nav-mobile" aria-label="App">
          {APP.map(([href, label]) => (
            <Link key={href} href={href} className={pathname.startsWith(href) ? "on" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
