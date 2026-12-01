import Link from "next/link";

// Placeholder landing: replaced by the chosen hero once the art direction is picked.
export default function Home() {
  return (
    <main className="mx-auto max-w-[1280px] px-5 pt-24 pb-16">
      <h1 className="max-w-[900px] font-display text-[clamp(48px,8vw,104px)] leading-[0.95] font-medium tracking-[-0.045em]">
        Bet on the number before the company prints it.
      </h1>
      <p className="mt-6 max-w-[620px] text-lg text-ink-2">
        Pick a line on the ladder for $1. Trading closes before the report; an agent settles it from the SEC 8-K, with a window
        to dispute. Claim in USDC or in the company&apos;s stock on Base.
      </p>
      <div className="mt-8 flex gap-3">
        <Link href="/markets" className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-ground">
          Bet $1 on the next print
        </Link>
        <Link href="/stats" className="rounded-full border hair px-5 py-2.5 text-sm">
          See the usage
        </Link>
      </div>
    </main>
  );
}
