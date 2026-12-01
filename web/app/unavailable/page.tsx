import Link from "next/link";

export default function Unavailable() {
  return (
    <main className="mx-auto max-w-[640px] px-5 py-24">
      <h1 className="font-display text-4xl font-medium tracking-[-0.03em]">Not available in your region</h1>
      <p className="mt-4 text-ink-2">
        Sandbag markets reference Coinbase tokenized stocks, which are offered only outside the United States. Trading is not
        available to US persons. You can still read how it works and see the usage figures.
      </p>
      <div className="mt-8 flex gap-4 text-sm">
        <Link href="/" className="underline">Home</Link>
        <Link href="/stats" className="underline">Stats</Link>
      </div>
    </main>
  );
}
