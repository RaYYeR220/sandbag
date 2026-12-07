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
  const landing = pathname === "/";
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
        <Link className="brand" href="/" aria-label="Sandbag home">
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
