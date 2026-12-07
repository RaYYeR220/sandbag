import { formatFigure, fromScaled, impliedDistribution, metricName, verifySpec, type EventSpec } from "@sandbag/sdk";
import type { EventDetail, EventListItem, MarketRow, ValueRow } from "./api";
import { CHAIN_ID, DEMO_CHAIN_ID, DEMO_INDEXER_URL, DEMO_URL, INDEXER_URL, IS_TESTNET, type ChainId } from "./config";
import { companyName, periodLabel } from "./companies";
import { decodeEvidence, evidenceMatches, parseEvidence, secLink } from "./evidence";
import { REPLAYS } from "./replays";
import type { HeroScenario, HeroTrade } from "@/components/landing/scenario";

/**
 * Server-side data for the landing page. Every read is cached for 30s and fails soft: if the indexer is down the
 * page falls back to the design's static content, tagged DEMO.
 *
 * On mainnet, until a market of its own has settled, the settlement showcase (hero replay + evidence card) is taken
 * from the testnet demo's indexer instead, labelled as testnet and linked to the testnet site and explorer.
 */
export const LANDING_REVALIDATE = 30;

/** Where a settlement was read from: this build's own indexer, or the testnet demo's. */
interface Source {
  indexer: string;
  chainId: ChainId;
  /** origin for event links; "" = this site */
  site: string;
  /** read from the testnet demo by a build on another chain */
  fromDemo: boolean;
}
const OWN: Source = { indexer: INDEXER_URL, chainId: CHAIN_ID, site: "", fromDemo: false };
const DEMO: Source = { indexer: DEMO_INDEXER_URL, chainId: DEMO_CHAIN_ID, site: DEMO_URL, fromDemo: true };

async function getJSON<T>(base: string, path: string): Promise<T | null> {
  try {
    const res = await fetch(`${base}${path}`, {
      next: { revalidate: LANDING_REVALIDATE },
      signal: AbortSignal.timeout(6000),
    } as RequestInit);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function readSpec(e: EventDetail["event"]): EventSpec | null {
  if (!e.specURI) return null;
  try {
    const v = verifySpec(e.specURI, e.specHash);
    return v.ok ? v.spec : null;
  } catch {
    return null;
  }
}

const isReplay = (s: EventSpec | null) => !!s && (/^replay/i.test(s.source.rule) || s.notes.some((n) => /^replay/i.test(n)));
const revenueMarkets = (ms: MarketRow[]) =>
  ms.filter((m) => metricName(m.metric) === "REVENUE").sort((a, b) => (BigInt(a.threshold) < BigInt(b.threshold) ? -1 : 1));
const dollars = (scaled: string | bigint) => Number(fromScaled(BigInt(scaled)));
const wad = (v: string) => Number(BigInt(v)) / 1e18;
const strikeLabel = (scaled: string) => formatFigure(fromScaled(BigInt(scaled)), "USD");
const trimNum = (v: number) => String(Number(v.toFixed(3)));

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 1765133090 -> "Dec 7, 18:44 UTC" */
export function shortUtc(ts: number, withTime = true): string {
  const d = new Date(ts * 1000);
  const day = `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
  return withTime ? `${day}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC` : day;
}

export function printLabel(usd: number): string {
  return usd >= 1e9 ? `$${(usd / 1e9).toFixed(2)}B` : `$${(usd / 1e6).toFixed(1)}M`;
}

/** Guidance from the strike basis the curator wrote into the spec ("low end of the company's own guidance range"...). */
function guidanceFromSpec(spec: EventSpec | null, ticker: string, fiscalPeriod: string): { lo: number; hi: number } | null {
  const replay = REPLAYS.find((r) => r.ticker === ticker && r.fiscalPeriod === fiscalPeriod);
  if (replay) return { lo: Number(replay.guideLow), hi: Number(replay.guideHigh) };
  if (!spec) return null;
  let lo: number | null = null;
  let hi: number | null = null;
  for (const m of spec.markets) {
    if (m.metric !== "REVENUE") continue;
    const b = m.basis.toLowerCase();
    if (b.startsWith("low end of the company's own")) lo = Number(m.threshold);
    else if (b.startsWith("top of the company's own")) hi = Number(m.threshold);
    else if (b.startsWith("the company's own guidance")) lo = hi = Number(m.threshold);
  }
  return lo !== null && hi !== null ? { lo, hi } : null;
}

function guideText(g: { lo: number; hi: number }, unit: "B" | "M"): string {
  const s = unit === "B" ? 1e9 : 1e6;
  if (g.lo === g.hi) return `≈ $${trimNum(g.lo / s)}${unit}`;
  return `$${trimNum(g.lo / s)}–${trimNum(g.hi / s)}${unit}`;
}

/* ------------------------------------------------------------------ next prints */

export interface NextPrint {
  id: string;
  ticker: string;
  symbol: string;
  company: string;
  period: string;
  reportTs: number;
  closeTs: number;
  strikes: number;
}

export interface LadderPreview {
  id: string;
  ticker: string;
  company: string;
  period: string;
  rows: { label: string; p: number }[];
}

/* ------------------------------------------------------------------ settlement */

export interface FeaturedSettlement {
  eventId: string;
  /** the event's page: on this site, or on the testnet demo when `fromDemo` */
  href: string;
  /** the chain it settled on (for explorer links) */
  chainId: ChainId;
  /** settled on Base Sepolia */
  testnet: boolean;
  /** taken from the testnet demo because this (mainnet) build has no settlement of its own yet */
  fromDemo: boolean;
  ticker: string;
  company: string;
  symbol: string;
  period: string;
  replay: boolean;
  marketLabel: string;
  strike: string;
  won: boolean;
  print: string;
  accession: string;
  filingIndex: string | null;
  exhibitUrl: string | null;
  acceptance: string;
  quote: string;
  /** the part of the quote that carries the figure, for the highlight */
  mark: string | null;
  /** the quoted table's unit when the line itself carries none, e.g. "millions" */
  markUnit: string | null;
  readers: { name: string; value: string | null; agrees: boolean }[];
  hashOk: boolean;
  state: string;
  windowMin: number | null;
  disputed: boolean;
  assertedTx: string;
  finalizedTx: string | null;
}

export interface LandingData {
  live: boolean;
  nextPrints: NextPrint[] | null;
  ladder: LadderPreview | null;
  featured: FeaturedSettlement | null;
  hero: HeroScenario | null;
  agentExample: { id: string; ticker: string; first: string; last: string } | null;
}

/** Find the substring of a quote that states the figure (e.g. "$64,601" or "64.6 billion"). */
function findMark(quote: string, usd: number): { mark: string; unit: string | null } | null {
  const b = usd / 1e9;
  for (const d of [3, 2, 1]) {
    const hit = new RegExp(`\\$?\\s?${b.toFixed(d).replace(".", "\\.")}\\s?billion`).exec(quote);
    if (hit) return { mark: hit[0].trim(), unit: null };
  }
  const tries: [number, string][] = [
    [1e6, "millions"],
    [1e3, "thousands"],
  ];
  for (const [div, unit] of tries) {
    const n = Math.round(usd / div).toLocaleString("en-US");
    const hit = new RegExp(`\\$?\\s?${n}(\\.\\d+)?(\\s?(million|thousand))?(?![\\d,])`).exec(quote);
    if (hit) return { mark: hit[0].trim(), unit: /million|thousand/.test(hit[0]) ? null : unit };
  }
  return null;
}

type WithSpec = { d: EventDetail; spec: EventSpec | null };
const hasRevenue = (values: ValueRow[]) => values.some((v) => metricName(v.metric) === "REVENUE");

/** The latest events on one indexer (those `keep` accepts), with their verified specs; null if the indexer is unreachable. */
async function loadEvents(src: Source, keep: (e: EventListItem) => boolean = () => true): Promise<WithSpec[] | null> {
  const list = await getJSON<EventListItem[]>(src.indexer, "/events");
  if (!list || !Array.isArray(list)) return null;
  const recent = list
    .filter(keep)
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, 24);
  const details = (await Promise.all(recent.map((e) => getJSON<EventDetail>(src.indexer, `/events/${e.id}`)))).filter(
    (d): d is EventDetail => !!d && !!d.event,
  );
  return details.map((d) => ({ d, spec: readSpec(d.event) }));
}

export async function loadLanding(now = Math.floor(Date.now() / 1000)): Promise<LandingData> {
  const own = await loadEvents(OWN);
  let shown = own ? pickSettlement(own, OWN) : null;
  // mainnet with nothing settled yet (or its indexer down): showcase the testnet demo's latest settlement, labelled as such
  if (!shown && !IS_TESTNET) {
    const demo = await loadEvents(DEMO, (e) => e.status === "SETTLED" && hasRevenue(e.values));
    shown = demo ? pickSettlement(demo, DEMO) : null;
  }
  const featured = shown?.featured ?? null;
  const hero = shown?.hero ?? null;
  if (!own) return { live: false, nextPrints: null, ladder: null, featured, hero, agentExample: null };
  const withSpec = own;

  /* next prints: open, real (not a replay), soonest first */
  const open = withSpec
    .filter(({ d, spec }) => d.event.status === "SCHEDULED" && d.event.closeTime > now && !isReplay(spec))
    .sort((a, b) => a.d.event.closeTime - b.d.event.closeTime || Number(a.d.event.id) - Number(b.d.event.id));
  const nextPrints: NextPrint[] = open.map(({ d, spec }) => ({
    id: d.event.id,
    ticker: d.event.ticker,
    symbol: spec?.event.stock.symbol ?? `${d.event.ticker}c`,
    company: companyName(d.event.ticker, spec?.event.company),
    period: periodLabel(d.event.fiscalPeriod, true),
    reportTs: d.event.expectedReportTime,
    closeTs: d.event.closeTime,
    strikes: d.markets.length,
  }));

  let ladder: LadderPreview | null = null;
  let agentExample: LandingData["agentExample"] = null;
  const first = open[0];
  if (first) {
    const rev = revenueMarkets(first.d.markets);
    if (rev.length >= 3) {
      ladder = {
        id: first.d.event.id,
        ticker: first.d.event.ticker,
        company: companyName(first.d.event.ticker, first.spec?.event.company),
        period: periodLabel(first.d.event.fiscalPeriod),
        rows: rev.slice(0, 4).map((m) => ({ label: strikeLabel(m.threshold), p: wad(m.price) })),
      };
      agentExample = {
        id: first.d.event.id,
        ticker: first.d.event.ticker,
        first: `≥ ${strikeLabel(rev[0]!.threshold)} ${Math.round(wad(rev[0]!.price) * 100)}¢`,
        last: `≥ ${strikeLabel(rev[rev.length - 1]!.threshold)} ${Math.round(wad(rev[rev.length - 1]!.price) * 100)}¢`,
      };
    }
  }

  return { live: true, nextPrints, ladder, featured, hero, agentExample };
}

/** The settlement to showcase: the most recent SETTLED event with a revenue print and readable evidence; prefer one with guidance. */
function pickSettlement(withSpec: WithSpec[], src: Source): { featured: FeaturedSettlement; hero: HeroScenario } | null {
  const settled = withSpec
    .filter(({ d }) => d.event.status === "SETTLED" && hasRevenue(d.values))
    .sort((a, b) => (b.d.event.settledAt ?? 0) - (a.d.event.settledAt ?? 0));
  const scored = settled
    .map((x) => ({ ...x, guide: guidanceFromSpec(x.spec, x.d.event.ticker, x.d.event.fiscalPeriod) }))
    .sort((a, b) => Number(!!b.guide) - Number(!!a.guide));
  const testnet = src.chainId === 84532;

  for (const { d, spec, guide } of scored) {
    const assertion = [...d.assertions].reverse().find((a) => a.state === "ACCEPTED") ?? d.assertions.at(-1);
    if (!assertion) continue;
    const text = decodeEvidence(assertion.evidenceURI);
    const bundle = text ? parseEvidence(text) : null;
    const fig = bundle?.figures.REVENUE;
    if (!bundle || !fig) continue;
    const value = d.values.find((v) => metricName(v.metric) === "REVENUE")!;
    const printUsd = dollars(value.value);
    const rev = revenueMarkets(d.markets);
    if (rev.length < 2) continue;

    // the market to feature: the highest strike that paid YES (the print cleared it), else the lowest
    const wonIdx = rev.map((m) => m.resolution === "YES_WINS").lastIndexOf(true);
    const claimIdx = wonIdx >= 0 ? wonIdx : 0;
    const fm = rev[claimIdx]!;
    // readers report plain decimal dollars ("64601000000"), not the 1e6-scaled onchain value
    const readerVal = (v?: string) => (v && /^-?\d+(\.\d+)?$/.test(v) ? printLabel(Number(v)) : (v ?? null));
    const readers = [
      { name: "Statement-table reader", value: readerVal(fig.table), agrees: fig.table === fig.value },
      { name: "Language-model reader", value: readerVal(fig.llm), agrees: fig.llm === fig.value },
    ];
    const company = companyName(d.event.ticker, spec?.event.company);
    const symbol = spec?.event.stock.symbol ?? `${d.event.ticker}c`;
    const replay = isReplay(spec);
    const href = `${src.site}/e/${d.event.id}`;
    const featured: FeaturedSettlement = {
      eventId: d.event.id,
      href,
      chainId: src.chainId,
      testnet,
      fromDemo: src.fromDemo,
      ticker: d.event.ticker,
      company,
      symbol,
      period: periodLabel(d.event.fiscalPeriod),
      replay,
      marketLabel: `revenue ≥ ${strikeLabel(fm.threshold)}`,
      strike: strikeLabel(fm.threshold),
      won: fm.resolution === "YES_WINS",
      print: printLabel(printUsd),
      accession: bundle.source.accession,
      filingIndex: secLink(bundle.source.filingIndex),
      exhibitUrl: secLink(bundle.source.exhibitUrl),
      acceptance: bundle.source.acceptanceDateTime.replace("T", " ").slice(0, 16) + " UTC",
      quote: fig.quote,
      mark: findMark(fig.quote, printUsd)?.mark ?? null,
      markUnit: findMark(fig.quote, printUsd)?.unit ?? null,
      readers,
      hashOk: evidenceMatches(text!, assertion.evidenceHash),
      state: assertion.state,
      windowMin: assertion.finalizedAt ? Math.max(1, Math.round((assertion.finalizedAt - assertion.assertedAt) / 60)) : null,
      disputed: assertion.disputedAt !== null,
      assertedTx: assertion.assertedTx,
      finalizedTx: assertion.finalizedTx,
    };

    /* hero: the same market, from opening ladder to settlement */
    const unit: "B" | "M" = Number(fromScaled(BigInt(rev[rev.length - 1]!.threshold))) >= 1e9 ? "B" : "M";
    const scale = unit === "B" ? 1e9 : 1e6;
    const strikes = rev.map((m) => dollars(m.threshold) / scale);
    const pOpen = rev.map((m) => wad(m.openingPrice));
    // closing price = the last trade's price before the close (a resolved market's live price is not a forecast)
    const pCloseRaw = rev.map((m) => {
      const last = [...d.trades].filter((t) => t.marketId === m.id && t.timestamp <= d.event.closeTime).at(-1);
      return last ? wad(last.priceAfter) : wad(m.openingPrice);
    });
    const mono = impliedDistribution(strikes.map((s, i) => ({ strike: s, pAbove: pCloseRaw[i]! }))).points.map((p) => p.pAbove);
    const coherent = mono.every((p, i) => Math.abs(p - pCloseRaw[i]!) < 1e-9);
    const traded = d.trades.some((t) => t.timestamp <= d.event.closeTime);
    const pClose = coherent ? pCloseRaw : pOpen;
    const trades: HeroTrade[] = d.trades
      .filter((t) => t.isBuy && t.timestamp <= d.event.closeTime)
      .map((t) => ({ side: t.outcome === 1 ? ("YES" as const) : ("NO" as const), idx: rev.findIndex((m) => m.id === t.marketId), usd: Number(t.collateral) / 1e6 }))
      .filter((t) => t.idx >= 0)
      .slice(-15);
    const crowd = coherent && traded;
    const hero: HeroScenario = {
      real: true,
      eventId: d.event.id,
      ticker: d.event.ticker,
      company,
      token: symbol,
      period: periodLabel(d.event.fiscalPeriod),
      unit,
      strikes,
      strikeLabels: rev.map((m) => strikeLabel(m.threshold)),
      pOpen,
      pClose,
      guide: guide ? { lo: guide.lo / scale, hi: guide.hi / scale } : null,
      guideLabel: guide ? guideText(guide, unit) : null,
      print: printUsd / scale,
      trades,
      claimIdx,
      capLive: crowd ? "The crowd's number" : "Opening ladder",
      saidLabel: crowd ? "the crowd said" : "the ladder opened at",
      // on the mainnet build a testnet settlement must never read as a live one: no bare "Replay" chip there
      tag: !testnet ? "Settled on Base" : replay ? "Testnet replay" : "Testnet",
      tagShort: !testnet ? "Base" : replay && !src.fromDemo ? "Replay" : "Testnet",
      legend: !testnet
        ? `settled on Base from ${d.event.ticker}'s 8-K`
        : replay
          ? `${d.event.ticker}'s real 8-K, replayed on Base Sepolia`
          : `settled on Base Sepolia from ${d.event.ticker}'s 8-K`,
      grainNote: null,
      readersAgree: readers.every((r) => r.agrees),
      closeLabel: shortUtc(d.event.closeTime),
      href,
      aria: `The ladder's implied distribution of ${company}'s ${periodLabel(d.event.fiscalPeriod)} revenue, drawn as a pile of blue pixels, then cut at the reported figure ${printLabel(printUsd)} from the SEC 8-K. ${!testnet ? "Settled on Base." : replay ? "Testnet replay of a real filing." : "Base Sepolia testnet."} Move across the pile to read a strike's price.`,
    };
    return { featured, hero };
  }
  return null;
}
