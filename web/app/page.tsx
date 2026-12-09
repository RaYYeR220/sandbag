import Link from "next/link";
import { HeroStage } from "@/components/landing/Hero";
import { Countdown, Dune, Reveal, SettleLink } from "@/components/landing/bits";
import { DEMO_HERO } from "@/components/landing/scenario";
import { proofCounts, proofRows } from "@/lib/facts";
import { loadLanding, shortUtc, type FeaturedSettlement, type LandingData } from "@/lib/landing";
import { GAS_SPONSORED, INDEXER_URL, IS_TESTNET, NET_LABEL, NET_SHORT, txUrl } from "@/lib/config";
import "./landing.css";

// Indexer reads are cached for 30s; the page re-renders at most that often.
export const revalidate = 30;

/** Stocks with a deep enough Base pool for claim-in-stock (see app/api/swap/route.ts). */
const CLAIMABLE_IN_STOCK = new Set(["AVGOc", "ORCLc"]);

// closing band one-liner; "no gas" only when the paymaster is on
const CLOSE_FACTS = [IS_TESTNET ? NET_LABEL : "Live on Base", !IS_TESTNET && "real USDC", "passkey wallet", GAS_SPONSORED && "no gas"]
  .filter(Boolean)
  .join(" · ");
const HOW_LEAD = IS_TESTNET
  ? `$1 bets, a passkey wallet${GAS_SPONSORED ? " and no gas" : ""}.`
  : `$1 bets in real USDC${GAS_SPONSORED ? ", a passkey wallet and no gas" : " and a passkey wallet"}.`;

const Arrow = () => (
  <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <path d="M2 7h10M8 3l4 4-4 4" />
  </svg>
);

export default async function Home() {
  const now = Math.floor(Date.now() / 1000);
  const data = await loadLanding(now);
  const hero = data.hero ?? DEMO_HERO;
  const next = data.nextPrints?.[0];

  return (
    <main className="lp" id="top">
      <section className="hero">
        <div className="copy wrap">
          <h1 className="rv">
            Companies sandbag.
            <br />
            Price the <span className="blue">real</span> print.
          </h1>
          <p className="sub rv d1">
            Pick a line on the ladder for $1. Trading closes before the report; an agent settles it from the SEC&nbsp;8-K. Claim
            in USDC, or in the company&apos;s tokenized stock where it trades on&nbsp;Base.
          </p>
          <div className="ctas rv d2">
            <Link className="btn primary" href={next ? `/e/${next.id}` : "/markets"}>
              Bet $1 on the next print
            </Link>
            <SettleLink className="btn quiet" href="#settle">
              See a market settle
              <Arrow />
            </SettleLink>
          </div>
        </div>
        <HeroStage sc={hero} />
      </section>

      <How data={data} />
      <Proof />
      <Settle featured={data.featured} />
      <Markets data={data} />
      <Agents data={data} />

      <section className="close" aria-label="Get started">
        <div className="wrap">
          <h2>Bet $1 on the next print.</h2>
          <p>{CLOSE_FACTS}</p>
          <div className="ctas">
            <Link className="btn w" href="/markets">
              Open app
            </Link>
            <SettleLink className="btn t" href="#top">
              See a market settle
            </SettleLink>
          </div>
        </div>
        <Dune sc={hero} />
      </section>
    </main>
  );
}

/* ------------------------------------------------------------------ 1 · how it works */

const DEMO_LADDER = [
  { label: "$17.0B", p: 0.63 },
  { label: "$17.1B", p: 0.42 },
  { label: "$17.2B", p: 0.25 },
  { label: "$17.4B", p: 0.07 },
];
const DOC_LINES = [22, 25, 17];
const DOC_LINES_2 = [24, 12];
const Ln = ({ n }: { n: number }) => (
  <div className="ln">
    {Array.from({ length: 26 }, (_, i) => (i < n ? <s key={i} /> : <i key={i} />))}
  </div>
);

/** "Revenue | $ 64,601 | $ 51,242" + "$ 64,601" -> ["Revenue", "$ 64,601"] */
function docLine(f: FeaturedSettlement): [string, string] {
  if (!f.mark) return [f.quote.slice(0, 26), ""];
  const at = f.quote.indexOf(f.mark);
  const before = f.quote
    .slice(0, at)
    .replace(/[|•·:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 3)
    .join(" ");
  return [before || "Revenue", f.mark];
}

function How({ data }: { data: LandingData }) {
  const lad = data.ladder;
  const rows = lad ? lad.rows : DEMO_LADDER;
  const sel = rows.reduce((bi, r, i) => (Math.abs(r.p - 0.5) < Math.abs(rows[bi]!.p - 0.5) ? i : bi), 0);
  const f = data.featured;
  const [docA, docB] = f ? docLine(f) : ["Total revenues", "$17.29 billion"];
  return (
    <section className="sec" id="how">
      <div className="wrap">
        <div className="head">
          <div>
            <p className="eyebrow">How it works</p>
            <h2>
              One dollar on the number
              <br />a company will print.
            </h2>
          </div>
          <p className="lead" style={{ maxWidth: 420 }}>
            {HOW_LEAD} Every market&apos;s terms are stored onchain before the first trade.
          </p>
        </div>
        <div className="how">
          <article className="card">
            <div className="illus">
              {lad ? (
                <Link href={`/e/${lad.id}`} className="tag" title={`Live prices on ${NET_SHORT}`}>
                  {lad.ticker} · live
                </Link>
              ) : (
                <span className="tag">Demo</span>
              )}
              <div className="ladder" aria-hidden="true">
                {rows.map((r, i) => (
                  <div key={r.label} className={`lrow${i === sel ? " sel" : ""}`}>
                    <span>≥ {r.label}</span>
                    <span className="pbar">
                      {Array.from({ length: 20 }, (_, k) => (
                        <s key={k} className={k < Math.round(r.p * 20) ? "f" : undefined} />
                      ))}
                    </span>
                    <span className="p">{Math.round(r.p * 100)}¢</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="txt">
              <p className="n">01</p>
              <h3>Pick a line</h3>
              <p className="d">
                Each report gets a ladder of strikes: revenue ≥ {rows[0]!.label}, ≥ {rows[1]!.label}, ≥ {rows[2]!.label}. Buy YES
                or NO on any line for $1. Together the prices are the crowd&apos;s forecast.
              </p>
            </div>
          </article>
          <article className="card">
            <div className="illus">
              <Countdown />
            </div>
            <div className="txt">
              <p className="n">02</p>
              <h3>Trading closes before the report</h3>
              <p className="d">The market locks ahead of the release, so nobody trades on a number that is already out.</p>
            </div>
          </article>
          <article className="card">
            <div className="illus">
              {f ? (
                <Link href={f.href} className="tag" title={`The evidence posted onchain${f.testnet ? " (Base Sepolia)" : ""}`}>
                  {f.ticker} · {!f.testnet ? "settled" : f.replay ? (f.fromDemo ? "testnet replay" : "replay") : "testnet"}
                </Link>
              ) : (
                <span className="tag">Demo</span>
              )}
              <div aria-hidden="true" style={{ textAlign: "center" }}>
                <div className="doc">
                  <div className="hd">
                    <span>8-K · Ex. 99.1</span>
                    <span>Item 2.02</span>
                  </div>
                  {DOC_LINES.map((n, i) => (
                    <Ln key={i} n={n} />
                  ))}
                  <div className="hl">
                    {docA} … <b>{docB}</b>
                  </div>
                  {DOC_LINES_2.map((n, i) => (
                    <Ln key={i} n={n} />
                  ))}
                </div>
                <div className="toggle">
                  <span>USDC</span>
                  <span className="on">{f && CLAIMABLE_IN_STOCK.has(f.symbol) ? f.symbol : "ORCLc"}</span>
                </div>
              </div>
            </div>
            <div className="txt">
              <p className="n">03</p>
              <h3>Settled from the SEC 8-K</h3>
              <p className="d">
                An agent reads the number from the company&apos;s filing, then a dispute window opens. Winners claim in USDC, or in
                the company&apos;s tokenized stock where it has a pool on Base.
              </p>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ 2 · the sandbag stat (real data) */

const SMIN = -3,
  SMAX = 8;
const pos = (p: number) => (((p - SMIN) / (SMAX - SMIN)) * 100).toFixed(2) + "%";

function Proof() {
  const { n, above, beat, missed } = proofCounts;
  const rows = [...proofRows].sort((x, y) => y.sur - x.sur);
  return (
    <section className="sec band" id="proof">
      <div className="wrap proofgrid">
        <div>
          <p className="eyebrow">Why it&apos;s called Sandbag</p>
          <h2>
            Companies guide low,
            <br />
            then beat it.
          </h2>
          <div className="stat">
            <p className="big" aria-label={`${above} of ${n}`}>
              {above}/{n}
            </p>
            <p className="cap2">printed above the top of their own revenue guidance.</p>
            <p className="sec2">
              <b>
                {beat} of {n}
              </b>{" "}
              beat the midpoint. {missed === 1 ? "One" : missed} missed.
            </p>
          </div>
          <p className="pnote">
            {n} companies, one recent reported quarter each. Guidance is the range in each company&apos;s previous earnings
            release (8-K, Ex. 99.1); the print is revenue from its next 10-Q or 10-K.
          </p>
        </div>
        <Reveal
          className="card rows"
          label={`${above} of ${n} companies printed above the top of their own revenue guidance; ${beat} beat the midpoint.`}
        >
          <div className="rleg">
            <span className="k">
              <i className="sw-r" />
              the company&apos;s own range
            </span>
            <span className="k">
              <i className="sw-m" />
              its midpoint
            </span>
            <span className="k">
              <i className="sw-p" />
              what it printed
            </span>
            <span style={{ marginLeft: "auto" }}>tap a row for the quote</span>
          </div>
          {rows.map((r, i) => {
            const lo = ((r.lo - r.mid) / r.mid) * 100,
              hi = ((r.hi - r.mid) / r.mid) * 100;
            const cls = r.above ? "" : r.below ? "below" : "inr";
            const edge = r.above ? hi : lo,
              fL = Math.min(edge, r.sur),
              fW = Math.abs(r.sur - edge);
            const delay = { transitionDelay: `${i * 60}ms` };
            return (
              <details key={r.ticker} className={`row ${cls}`}>
                <summary>
                  <span className="tk">{r.ticker}</span>
                  <span className="track" style={{ ["--m" as string]: pos(0) }}>
                    <span className="rng" style={{ left: pos(lo), width: `${(((hi - lo) / (SMAX - SMIN)) * 100).toFixed(2)}%` }} />
                    <span className="mid" style={{ left: pos(0) }} />
                    {cls !== "inr" && (
                      <span className="fuse" style={{ left: pos(fL), width: `${((fW / (SMAX - SMIN)) * 100).toFixed(2)}%`, ...delay }} />
                    )}
                    <span className="pr" style={{ left: pos(r.sur), ...delay }} />
                  </span>
                  <span className="gp">
                    guided <b>{r.gs}</b>
                    <br />
                    printed <b>{r.ps}</b>
                  </span>
                  <span className="dl">
                    {r.sur >= 0 ? "+" : "−"}
                    {Math.abs(r.sur).toFixed(1)}%
                  </span>
                </summary>
                <div className="rowx">
                  <q>{r.quote}</q>
                  <p className="acc">
                    {r.period} · guidance 8-K {r.releaseAccn} · actual {r.actualAccn}
                  </p>
                </div>
              </details>
            );
          })}
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ 3 · settled by the filing */

// agent/eval/results/resolution-eval.json, combined.all: sandbag 143 correct / 5 abstain / 0 wrong of 148; naive_llm 21 wrong.
const CELLS_A = Array.from({ length: 148 }, (_, i) => (i < 143 ? "ok" : "hu"));
const BAD = new Set([7, 13, 22, 29, 31, 40, 48, 55, 61, 66, 74, 80, 89, 95, 101, 108, 117, 122, 130, 137, 144]);
const CELLS_B = Array.from({ length: 148 }, (_, i) => (BAD.has(i) ? "bad" : ""));

function Quote({ f }: { f: FeaturedSettlement }) {
  if (!f.mark) return <q>{f.quote}</q>;
  const at = f.quote.indexOf(f.mark);
  return (
    <q>
      {f.quote.slice(0, at)}
      <mark>{f.mark}</mark>
      {f.quote.slice(at + f.mark.length)}
    </q>
  );
}

function EvidenceCard({ f }: { f: FeaturedSettlement }) {
  const agree = f.readers.filter((r) => r.agrees).length;
  const label = !f.testnet ? "Base" : f.replay ? "Testnet replay" : "Base Sepolia";
  return (
    <article className="card ev" aria-label={`Settlement evidence for ${f.company} ${f.period} revenue`}>
      <div className="top">
        <div className="who">
          <span className="chip">{f.ticker}</span>
          <div>
            {f.company} · {f.period} total revenue
            <small>
              Market: {f.marketLabel}
            </small>
          </div>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <Link className="state" href={f.href}>
            <i />
            Settled {f.won ? "YES" : "NO"}
          </Link>
          <span className="tag">{label}</span>
        </div>
      </div>
      <div className="evr">
        <span className="label">Source</span>
        <span className="v">
          Form 8-K · Item 2.02 ·{" "}
          {f.exhibitUrl ? (
            <a className="ul" href={f.exhibitUrl} target="_blank" rel="noreferrer noopener">
              Exhibit 99.1
            </a>
          ) : (
            "Exhibit 99.1"
          )}{" "}
          <span className="g">— fixed in the market&apos;s terms</span>
        </span>
      </div>
      <div className="evr">
        <span className="label">Accession</span>
        <span className="v">
          {f.filingIndex ? (
            <a className="mono" href={f.filingIndex} target="_blank" rel="noreferrer noopener">
              {f.accession}
            </a>
          ) : (
            <span className="mono">{f.accession}</span>
          )}{" "}
          <span className="g">· accepted by EDGAR {f.acceptance}</span>
        </span>
      </div>
      <div className="evr">
        <span className="label">Quoted line</span>
        <span>
          <Quote f={f} />
          {f.markUnit && <span className="qnote"> · statement of operations, $ {f.markUnit}</span>}
        </span>
      </div>
      <div className="evr">
        <span className="label">Readers</span>
        <div className="v agree">
          {f.readers.map((r) => (
            <span key={r.name} className="contents" style={{ display: "contents" }}>
              <span>{r.name}</span>
              <span className={r.agrees ? "ok" : "no"}>{r.value ?? "—"}</span>
            </span>
          ))}
          <span className="sum">
            <b>
              {agree} of {f.readers.length} agree.
            </b>{" "}
            If they disagree, no answer is posted and a human looks.{" "}
            {f.hashOk ? "Evidence hash matches the one stored onchain." : "Evidence hash does not match the onchain hash."}
          </span>
        </div>
      </div>
      <div className="evr">
        <span className="label">Dispute</span>
        <span className="v">
          <span className="ring">
            {Array.from({ length: 12 }, (_, i) => (
              <s key={i} className={f.state === "PENDING" && i >= 7 ? "x" : undefined} />
            ))}
          </span>
          {f.disputed
            ? "Disputed, and escalated to UMA's Optimistic Oracle."
            : f.windowMin
              ? "No dispute. "
              : "Window open after the answer is posted. A challenge escalates to UMA."}
          {!f.disputed && f.windowMin && f.finalizedTx && (
            <a className="ul" href={txUrl(f.finalizedTx, f.chainId)} target="_blank" rel="noreferrer">
              Finalized onchain
            </a>
          )}
          {!f.disputed && f.windowMin ? ` ${f.windowMin} min after the answer was posted${f.testnet ? " (testnet window)" : ""}.` : ""}
        </span>
      </div>
      <div className="evr">
        <span className="label">Result</span>
        <span className="v">
          {f.print} {f.won ? "≥" : "<"} {f.strike} → <b style={{ fontWeight: 500 }}>{f.won ? "YES" : "NO"}</b>. Winning shares
          redeem for $1 each.
        </span>
      </div>
    </article>
  );
}

function DemoEvidenceCard() {
  return (
    <article className="card ev" aria-label="Example settlement evidence, demo data">
      <div className="top">
        <div className="who">
          <span className="chip">ORCL</span>
          <div>
            Oracle · FY27 Q2 total revenue<small>Market: revenue ≥ $17.1B</small>
          </div>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span className="state">
            <i />
            Settled YES
          </span>
          <span className="tag">Demo</span>
        </div>
      </div>
      <div className="evr">
        <span className="label">Source</span>
        <span className="v">
          Form 8-K · Item 2.02 · Exhibit 99.1 <span className="g">— fixed in the market&apos;s terms</span>
        </span>
      </div>
      <div className="evr">
        <span className="label">Accession</span>
        <span className="v">
          <span className="mono g">XXXXXXXXXX-26-XXXXXX</span> <span className="g">· linked to EDGAR</span>
        </span>
      </div>
      <div className="evr">
        <span className="label">Quoted line</span>
        <q>
          Total revenues … <mark>$17.29 billion</mark>
        </q>
      </div>
      <div className="evr">
        <span className="label">Readers</span>
        <div className="v agree">
          <span>Agent extraction</span>
          <span className="ok">$17.29B</span>
          <span>Independent parse of Ex. 99.1</span>
          <span className="ok">$17.29B</span>
          <span className="sum">
            <b>2 of 2 agree.</b> If they disagree, no answer is posted and a human looks.
          </span>
        </div>
      </div>
      <div className="evr">
        <span className="label">Dispute</span>
        <span className="v">
          <span className="ring">
            {Array.from({ length: 12 }, (_, i) => (
              <s key={i} className={i >= 7 ? "x" : undefined} />
            ))}
          </span>
          Window open after the answer is posted. A challenge escalates to UMA.
        </span>
      </div>
      <div className="evr">
        <span className="label">Result</span>
        <span className="v">
          $17.29B ≥ $17.1B → <b style={{ fontWeight: 500 }}>YES</b>. Claim in USDC or ORCLc.
        </span>
      </div>
    </article>
  );
}

function Settle({ featured }: { featured: FeaturedSettlement | null }) {
  return (
    <section className="sec" id="settle">
      <div className="wrap">
        <div className="head">
          <div>
            <p className="eyebrow">Settlement</p>
            <h2>Settled by the filing.</h2>
          </div>
          <p className="lead" style={{ maxWidth: 520 }}>
            Each market names its source before trading opens. Two independent readers must agree on the number; then anyone can
            dispute it, and a dispute escalates to UMA.
          </p>
        </div>
        <div className="setgrid">
          {featured ? <EvidenceCard f={featured} /> : <DemoEvidenceCard />}
          <Reveal as="article" className="card score" id="score">
            <p className="label" style={{ color: "var(--sb-blue)" }}>
              Graded, not promised
            </p>
            <h3 style={{ marginTop: 8 }}>The resolver vs the filings</h3>
            <p className="d">
              78 real earnings releases from 39 companies: 148 reported figures, checked against what the companies later filed in
              their 10-Q or 10-K.
            </p>
            <div className="strip">
              <div className="t">
                <span>Sandbag resolver</span>
                <b>
                  0<small>wrong</small>
                </b>
              </div>
              <div className="cells" aria-hidden="true">
                {CELLS_A.map((c, i) => (
                  <s key={i} className={c} style={{ transitionDelay: `${i * 4}ms` }} />
                ))}
              </div>
              <div className="k">
                <span>
                  <i />
                  143 correct
                </span>
                <span>
                  <i className="h" />5 handed to a human
                </span>
                <span>0 wrong</span>
              </div>
            </div>
            <div className="strip">
              <div className="t">
                <span>Single language-model pass</span>
                <b>
                  21<small>wrong</small>
                </b>
              </div>
              <div className="cells" aria-hidden="true">
                {CELLS_B.map((c, i) => (
                  <s key={i} className={c || undefined} style={{ transitionDelay: `${i * 4}ms` }} />
                ))}
              </div>
              <div className="k">
                <span>
                  <i className="b" />
                  21 of 148 wrong
                </span>
              </div>
            </div>
            <p className="foot">When the readers can&apos;t agree, the figure goes to a person instead of a guess.</p>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ 4 · markets */

const DEMO_MARKETS: [string, string, string][] = [
  ["GMEc", "GameStop", "Dec 8"],
  ["LULUc", "Lululemon", "Dec 8"],
  ["AVGOc", "Broadcom", "Dec 9"],
  ["ADBEc", "Adobe", "Dec 9"],
  ["ORCLc", "Oracle", "Dec 14"],
];

function gap(sec: number) {
  const h = Math.floor(sec / 3600),
    m = Math.round((sec % 3600) / 60);
  return h ? `${h}h${m ? ` ${String(m).padStart(2, "0")}m` : ""}` : `${m}m`;
}

function Markets({ data }: { data: LandingData }) {
  const live = data.nextPrints;
  return (
    <section className="sec band mk" id="markets">
      <div className="wrap">
        <div className="head">
          <div>
            <p className="eyebrow">Markets</p>
            <h2>Next prints</h2>
            <p className="lead">
              Earnings this month for tokenized stocks on Base.{" "}
              <span className="tag" style={{ verticalAlign: 3 }}>
                {live ? `Live · ${NET_SHORT}` : "Demo"}
              </span>
            </p>
          </div>
          <Link className="btn primary" href="/markets">
            Open app
          </Link>
        </div>
        <div className="card">
          <div className="mhead">
            <span>Token</span>
            <span>Company</span>
            <span>Reports</span>
            <span>Trading</span>
            <span />
          </div>
          {live && live.length > 0
            ? live.map((m) => (
                <div key={m.id} className="mrow">
                  <span>
                    <span className="chip">{m.symbol}</span>
                  </span>
                  <span className="co">
                    {m.company}
                    <small>
                      {m.period} revenue · {m.strikes} strikes
                    </small>
                  </span>
                  <span className="when">
                    Reports {shortUtc(m.reportTs, false)}
                    <small>expected ~{shortUtc(m.reportTs).split(", ")[1]}</small>
                  </span>
                  <span className="cl">
                    Trading closes <b>{gap(m.reportTs - m.closeTs)}</b> before the report
                  </span>
                  <Link className="btn quiet" href={`/e/${m.id}`}>
                    Bet $1
                  </Link>
                </div>
              ))
            : live
              ? (
                  <div className="mrow" style={{ gridTemplateColumns: "1fr auto" }}>
                    <span className="co">
                      No market is open right now.<small>New ladders open a few days before each report.</small>
                    </span>
                    <Link className="btn quiet" href="/markets">
                      All markets
                    </Link>
                  </div>
                )
              : DEMO_MARKETS.map(([tk, co, d]) => (
                  <div key={tk} className="mrow">
                    <span>
                      <span className="chip">{tk}</span>
                    </span>
                    <span className="co">
                      {co}
                      <small>Quarterly revenue · strike ladder</small>
                    </span>
                    <span className="when">
                      Reports {d}
                      <small>earnings release</small>
                    </span>
                    <span className="cl">
                      Trading closes <b>1h</b> before the report
                    </span>
                    <Link className="btn quiet" href="/markets">
                      Bet $1
                    </Link>
                  </div>
                ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ 5 · agents */

function Agents({ data }: { data: LandingData }) {
  const ex = data.agentExample;
  // the example must be readable at the indexer printed below, so not one borrowed from the testnet demo
  const ev = data.featured && !data.featured.fromDemo ? data.featured : null;
  return (
    <section className="sec" id="agents">
      <div className="wrap agrid">
        <div>
          <p className="eyebrow">For agents</p>
          <h2>Built for agents, too.</h2>
          <p className="lead">Everything on this page is readable over a plain HTTP API. Trading is three contract calls.</p>
          <ul className="alist">
            <li>
              <b>Read</b>events, ladders, prices and settlement evidence
            </li>
            <li>
              <b>Trade</b>quoteBuy → buy → redeem, from any Base wallet
            </li>
            <li>
              <b>Docs</b>
              <Link href="/agents">Routes, contract addresses and ABIs</Link>
            </li>
          </ul>
        </div>
        <div className="code">
          {!ex && <span className="tag">Demo</span>}
          <pre>
            <span className="c"># read a ladder{ex ? " (live)" : ""}</span>
            {"\n"}
            <span className="f">GET</span> /events/{ex ? ex.id : "1"}
            {"\n"}
            <span className="s">
              {ex ? `→ markets: ${ex.first} … ${ex.last}` : "→ { event, markets: [{ threshold, price }], values }"}
            </span>
            {"\n\n"}
            <span className="c"># settlement evidence</span>
            {"\n"}
            <span className="f">GET</span> /events/{ev ? ev.eventId : ":id"}
            {"  "}
            <span className="s">→ assertions[].evidenceURI</span>
            {"\n\n"}
            <span className="c"># trade in three calls</span>
            {"\n"}
            <span className="f">quoteBuy</span>(marketId, YES, 1e6){"        "}
            <span className="s">→ tokensOut, priceAfter</span>
            {"\n"}
            <span className="f">buy</span>(marketId, YES, 1e6, minOut, to)
            {"\n"}
            <span className="f">redeem</span>(marketId, to){"                "}
            <span className="s">→ $1 per winning share</span>
          </pre>
          <p className="base">
            {INDEXER_URL} · GET /events · /events/:id · /accounts/:address · /stats · POST /graphql
          </p>
        </div>
      </div>
    </section>
  );
}
