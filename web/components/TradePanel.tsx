"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { parseUnits, erc20Abi } from "viem";
import { useReadContract } from "wagmi";
import { useWalletAddress } from "@/lib/hydrated";
import { sandbagHubAbi } from "@sandbag/sdk";
import { addresses, COLLATERAL_SYMBOL, IS_TESTNET, NET_SHORT } from "@/lib/config";
import { cents, strikeLabel, usd, usdShort } from "@/lib/format";
import { execute } from "@/lib/tx";
import { buyCalls, faucetCalls } from "@/lib/trade";
import { friendlyError } from "@/lib/errors";
import type { MarketRow } from "@/lib/api";
import { ConnectButton } from "./ConnectButton";
import { LinePicker } from "./LinePicker";
import { IconAlert, Note, Spinner, TxReceipt } from "./ui";

const PRESETS = ["1", "5", "20"];
const MIN_UNITS = 10_000n; // $0.01
const ONE = 10n ** 18n;

/** Digits and one dot, at most 6 decimals (the collateral's precision). */
function cleanAmount(v: string) {
  let s = v.replace(/,/g, ".").replace(/[^0-9.]/g, "");
  const dot = s.indexOf(".");
  if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "").slice(0, 6);
  return s;
}
const plain = (units: bigint) => (Number(units) / 1e6).toString();

type Done = { title: string; body: ReactNode; hashes: string[]; sponsored: boolean };

export function TradePanel({
  markets,
  tradingOpen,
  ticker,
  marketId,
  onMarketChange,
  settled,
}: {
  markets: MarketRow[];
  tradingOpen: boolean;
  ticker: string;
  marketId: string;
  onMarketChange: (id: string) => void;
  settled: boolean;
}) {
  const address = useWalletAddress();
  const [outcome, setOutcome] = useState<0 | 1>(1);
  const [amount, setAmount] = useState("1");
  const [busy, setBusy] = useState<"buy" | "faucet" | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const market = markets.find((m) => m.id === marketId) ?? markets[0];
  const amountUnits = useMemo(() => {
    try {
      return parseUnits(amount || "0", 6);
    } catch {
      return 0n;
    }
  }, [amount]);

  const quoteOn = !!market && amountUnits >= MIN_UNITS && tradingOpen;
  const quote = useReadContract({
    address: addresses.hub,
    abi: sandbagHubAbi,
    functionName: "quoteBuy",
    args: [BigInt(market?.id ?? 0), BigInt(outcome), amountUnits],
    // keep the last quote on screen while the next one loads, so typing an amount does not flash skeletons
    query: { enabled: quoteOn, refetchInterval: 6_000, placeholderData: (prev) => prev },
  });
  const balance = useReadContract({
    address: addresses.collateral,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address, refetchInterval: 10_000 },
  });

  if (!market) return null;

  if (!tradingOpen) {
    return (
      <div className="card p-5">
        <div className="label mb-4">Place a bet</div>
        <Note tone="lock">
          <b>Trading is closed.</b>{" "}
          {settled ? (
            <>
              This event has settled. Winning shares redeem for $1 each from your{" "}
              <Link href="/portfolio" className="link text-ink">
                portfolio
              </Link>
              .
            </>
          ) : (
            "It settles from the company's 8-K; the timeline below shows where it is."
          )}
        </Note>
      </div>
    );
  }

  const [tokensOut, priceAfter] = (quote.data ?? [0n, 0n]) as readonly [bigint, bigint];
  const label = strikeLabel(market.metric, market.threshold);
  const yesNo = outcome === 1 ? "YES" : "NO";
  const bal = balance.data;
  const short = !!address && bal !== undefined && bal < amountUnits;
  const tooSmall = amount !== "" && amountUnits < MIN_UNITS;
  const invalid = tooSmall || short;
  const sideCents = (p: string | bigint) => cents(outcome === 1 ? p : (ONE - BigInt(p)).toString());

  async function run(kind: "buy" | "faucet") {
    if (!address) return;
    setBusy(kind);
    setError(null);
    setDone(null);
    const spent = amountUnits;
    const got = tokensOut;
    const side = yesNo;
    const line = label;
    try {
      const calls =
        kind === "faucet"
          ? faucetCalls(address)
          : await buyCalls(address, BigInt(market!.id), outcome, spent, (got * 98n) / 100n);
      const res = await execute(address, calls);
      setDone(
        kind === "faucet"
          ? { title: "100 test dollars added", body: `Your ${COLLATERAL_SYMBOL} balance updates in a moment.`, hashes: res.hashes, sponsored: res.sponsored }
          : {
              title: "Bet placed",
              body: (
                <>
                  <span className="num text-ink">{(Number(got) / 1e6).toFixed(2)}</span> {side} on {line} for{" "}
                  <span className="num text-ink">{usd(spent)}</span>. It shows in your{" "}
                  <Link href="/portfolio" className="link text-ink">
                    portfolio
                  </Link>
                  .
                </>
              ),
              hashes: res.hashes,
              sponsored: res.sponsored,
            },
      );
      balance.refetch();
      quote.refetch();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  const presets = address && bal !== undefined && bal > 0n ? [...PRESETS, "max"] : [...PRESETS, "50"];
  const quoteLoading = quoteOn && quote.isPending;

  return (
    <div className="card p-5">
      <div className="label mb-4">Place a bet</div>

      <div className="flabel">
        <span>Line</span>
        <span className="text-[12px] text-ink-3">{markets.length} on the ladder</span>
      </div>
      <LinePicker markets={markets} value={market.id} onChange={onMarketChange} />

      <div className="flabel mt-5">
        <span>Your call</span>
      </div>
      <div className="outcomes" role="radiogroup" aria-label="Outcome">
        {([1, 0] as const).map((o) => {
          const on = outcome === o;
          return (
            <button
              key={o}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setOutcome(o)}
              onKeyDown={(e) => {
                if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
                  e.preventDefault();
                  setOutcome(o === 1 ? 0 : 1);
                  (e.currentTarget.parentElement?.querySelector(`[data-o="${o === 1 ? 0 : 1}"]`) as HTMLElement | null)?.focus();
                }
              }}
              tabIndex={on ? 0 : -1}
              data-o={o}
              className={`btn outcome ${on ? (o === 1 ? "primary" : "ink") : "line"}`}
            >
              <span>{o === 1 ? "Yes" : "No"}</span>
              <span className={`num ${on ? "opacity-90" : "text-ink-2"}`}>
                {cents(o === 1 ? market.price : (ONE - BigInt(market.price)).toString())}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flabel mt-5">
        <label htmlFor="bet-amount">Amount</label>
        {address && (
          <span className="num text-[12px]">
            {bal === undefined ? (
              <span className="skel">Balance $00.00</span>
            ) : (
              <>
                Balance <span className="text-ink">{usd(bal)}</span>
              </>
            )}
          </span>
        )}
      </div>
      <div className={`field affix${invalid ? " invalid" : ""}`} onClick={() => input.current?.focus()}>
        <span className="pre">$</span>
        <input
          ref={input}
          id="bet-amount"
          value={amount}
          onChange={(e) => setAmount(cleanAmount(e.target.value))}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder="0.00"
          aria-invalid={invalid}
          aria-describedby="bet-amount-help"
        />
        <span className="suf">{COLLATERAL_SYMBOL}</span>
      </div>
      <div className="presets" role="group" aria-label="Quick amounts">
        {presets.map((p) => {
          const value = p === "max" ? plain(bal ?? 0n) : p;
          return (
            <button key={p} type="button" className="preset" aria-pressed={amount === value} onClick={() => setAmount(value)}>
              {p === "max" ? "Max" : `$${p}`}
            </button>
          );
        })}
      </div>
      <div id="bet-amount-help" aria-live="polite">
        {tooSmall ? (
          <p className="help err">
            <IconAlert />
            The smallest bet is $0.01.
          </p>
        ) : short ? (
          <p className="help err">
            <IconAlert />
            That is more than your balance of {usd(bal!)}.
          </p>
        ) : amount === "" ? (
          <p className="help">Enter an amount in dollars.</p>
        ) : null}
      </div>

      {quoteOn && (
        <div className="quote mt-4" aria-live="polite" aria-busy={quoteLoading}>
          {quote.isError && !quote.data ? (
            <p style={{ margin: 0, padding: 0, border: 0 }}>Could not price this line right now. Prices refresh every few seconds.</p>
          ) : (
            <>
              <dl>
                <div>
                  <dt>You get</dt>
                  <dd className="hi">{quoteLoading ? <span className="skel">00.00 YES</span> : `${(Number(tokensOut) / 1e6).toFixed(2)} ${yesNo}`}</dd>
                </div>
                <div>
                  <dt>Pays if right</dt>
                  <dd>{quoteLoading ? <span className="skel">$00.00</span> : usd(tokensOut)}</dd>
                </div>
                <div>
                  <dt>Average price</dt>
                  <dd>
                    {quoteLoading || tokensOut === 0n ? (
                      <span className="skel">00¢</span>
                    ) : (
                      `${Math.round((Number(amountUnits) / Number(tokensOut)) * 100)}¢`
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{yesNo} price after</dt>
                  <dd>{quoteLoading ? <span className="skel">00¢</span> : sideCents(priceAfter)}</dd>
                </div>
              </dl>
              <p>
                Each share pays $1 if {ticker} {outcome === 1 ? "reports" : "does not report"} {label.replace(/^Revenue/, "revenue")}. The most you
                can lose is the <span className="num text-ink">{usd(amountUnits)}</span> you put in.
              </p>
            </>
          )}
        </div>
      )}

      <div className="mt-4">
        {!address ? (
          <ConnectButton block label="Connect a wallet to bet" />
        ) : IS_TESTNET && short ? (
          <>
            <button disabled={!!busy} onClick={() => run("faucet")} className={`btn primary block${busy ? " is-busy" : ""}`}>
              {busy === "faucet" && <Spinner />}
              {busy === "faucet" ? "Confirm in your wallet…" : "Get 100 test dollars"}
            </button>
            <p className="help justify-center">Free {COLLATERAL_SYMBOL} on {NET_SHORT}, then place the bet.</p>
          </>
        ) : (
          <>
            <button
              disabled={!!busy || amountUnits < MIN_UNITS || short}
              onClick={() => run("buy")}
              className={`btn primary block${busy ? " is-busy" : ""}`}
            >
              {busy === "buy" && <Spinner />}
              {busy === "buy"
                ? "Confirm in your wallet…"
                : short
                  ? `Not enough ${COLLATERAL_SYMBOL}`
                  : `Bet ${usdShort(amountUnits)} on ${outcome === 1 ? "Yes" : "No"}`}
            </button>
            {short && !IS_TESTNET && (
              <Note className="mt-3">
                This wallet holds <b className="num">{usd(bal!)}</b> {COLLATERAL_SYMBOL} on {NET_SHORT}. Lower the amount, or send{" "}
                {COLLATERAL_SYMBOL} on {NET_SHORT} to this address and the button unlocks.
              </Note>
            )}
          </>
        )}
      </div>

      {done && (
        <div className="mt-3">
          <TxReceipt title={done.title} hashes={done.hashes} sponsored={done.sponsored} onClose={() => setDone(null)}>
            {done.body}
          </TxReceipt>
        </div>
      )}
      {error && (
        <Note tone="err" className="mt-3">
          {error}
        </Note>
      )}
    </div>
  );
}
