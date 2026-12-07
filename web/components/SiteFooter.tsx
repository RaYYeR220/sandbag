import Link from "next/link";
import { BrandMark } from "./BrandMark";
import { addresses, addressUrl, CHAIN_ID } from "@/lib/config";

export function SiteFooter() {
  const net = CHAIN_ID === 8453 ? "Base" : "Base Sepolia testnet";
  return (
    <footer className="site-foot">
      <div className="wrap">
        <div className="fgrid">
          <div>
            <Link className="brand" href="/" aria-label="Sandbag home">
              <BrandMark />
              Sandbag
            </Link>
            <p className="ftag">Prediction markets on company earnings, for tokenized stocks on Base.</p>
          </div>
          <div>
            <h4>Product</h4>
            <ul>
              <li><Link href="/#how">How it works</Link></li>
              <li><Link href="/#proof">Proof</Link></li>
              <li><Link href="/#settle">Settlement</Link></li>
              <li><Link href="/stats">Usage</Link></li>
            </ul>
          </div>
          <div>
            <h4>App</h4>
            <ul>
              <li><Link href="/markets">Markets</Link></li>
              <li><Link href="/portfolio">Portfolio</Link></li>
              <li><Link href="/agents">Agent API</Link></li>
            </ul>
          </div>
          <div>
            <h4>Build</h4>
            <ul>
              <li>
                <a href={addressUrl(addresses.hub)} target="_blank" rel="noreferrer">
                  Contracts on Basescan
                </a>
              </li>
              <li>
                <a href={addressUrl(addresses.court)} target="_blank" rel="noreferrer">
                  Resolution court
                </a>
              </li>
            </ul>
          </div>
        </div>
        <div className="legal">
          <p>
            <b>{net}.</b> {CHAIN_ID === 8453 ? "" : "Test funds only. "}Not available to US persons. Not investment advice.
          </p>
          <p>Sandbag is an independent project built on Base; not affiliated with or endorsed by Base or Coinbase.</p>
        </div>
      </div>
    </footer>
  );
}
