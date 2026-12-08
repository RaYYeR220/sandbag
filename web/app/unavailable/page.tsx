import Link from "next/link";
import { PageHead } from "@/components/ui";

export default function Unavailable() {
  return (
    <main className="wrap page" style={{ maxWidth: 720 }}>
      <PageHead
        eyebrow="Availability"
        title="Not available in your region"
        lead="Sandbag markets reference Coinbase tokenized stocks, which are offered only outside the United States. Trading is not available to US persons. You can still read how it works and see the usage figures."
      />
      <div className="flex gap-3">
        <Link href="/" className="btn quiet sm" prefetch={false}>
          Home
        </Link>
        <Link href="/stats" className="btn quiet sm">
          Stats
        </Link>
      </div>
    </main>
  );
}
