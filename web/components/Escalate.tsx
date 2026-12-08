"use client";

import { useId, useState } from "react";
import { erc20Abi, formatUnits } from "viem";
import { useReadContract } from "wagmi";
import { useWalletAddress } from "@/lib/hydrated";
import { IS_TESTNET, NET_SHORT } from "@/lib/config";
import { countdown, duration } from "@/lib/format";
import { escalateCalls, MAX_REASON_BYTES, reasonBytes, useUmaBond, type CourtTerms } from "@/lib/court";
import { execute } from "@/lib/tx";
import { friendlyError } from "@/lib/errors";
import { ConnectButton } from "./ConnectButton";
import { IconAlert, Note, Spinner, TxReceipt } from "./ui";

const PLACEHOLDER = "The 8-K's statement of operations shows total revenue of …";

export const tokenAmount = (v: bigint, decimals: number, symbol: string) =>
  `${Number(formatUnits(v, decimals)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`;

/**
 * "Escalate to UMA" for a DISPUTED assertion inside its escalation window. Collapsed it is one button and the time
 * left; open, it explains what escalating claims and what happens either way, takes a short reason (the court stores
 * it as counterEvidenceURI, at most 512 bytes) and shows UMA's bond before anything is signed.
 */
export function EscalatePanel({
  assertionId,
  deadline,
  now,
  terms,
}: {
  assertionId: string;
  deadline: number;
  now: number;
  terms: CourtTerms;
}) {
  const address = useWalletAddress();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ hashes: string[]; sponsored: boolean } | null>(null);
  const id = useId();

  const umaBond = useUmaBond(terms);
  const bond = umaBond.data;
  const bondBalance = useReadContract({
    address: terms.bondToken,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address && !!bond, refetchInterval: 15_000 },
  });

  const bytes = reasonBytes(reason.trim());
  const tooLong = bytes > MAX_REASON_BYTES;
  const empty = bytes === 0;
  const bondText = bond === undefined ? null : bond === 0n ? "None" : tokenAmount(bond, terms.decimals, terms.symbol);
  const shortForBond = !!bond && bondBalance.data !== undefined && bondBalance.data < bond;

  async function escalate() {
    if (!address) return;
    setBusy(true);
    setError(null);
    try {
      const res = await execute(address, await escalateCalls(BigInt(assertionId), reason));
      setDone({ hashes: res.hashes, sponsored: res.sponsored });
      setOpen(false);
      setReason("");
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="mt-5">
        <TxReceipt title="Escalated to UMA" hashes={done.hashes} sponsored={done.sponsored} onClose={() => setDone(null)}>
          UMA&apos;s liveness of {duration(terms.umaLiveness)} has started. The timeline updates once the indexer sees it.
        </TxReceipt>
      </div>
    );
  }

  if (!open) {
    return (
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className="btn line sm" onClick={() => setOpen(true)} aria-expanded={false} aria-controls={`${id}-form`}>
          Escalate to UMA
        </button>
        <span className="text-[13px] leading-5 text-ink-2">
          Think the posted figures are wrong? Anyone can escalate for <span className="num text-ink">{countdown(deadline, now)}</span>.
        </span>
      </div>
    );
  }

  return (
    <section id={`${id}-form`} aria-labelledby={`${id}-title`} className="mt-5 rounded-[12px] border hair p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-4">
        <h3 id={`${id}-title`} className="font-display text-[17px] font-medium tracking-[-0.01em]">
          Escalate to UMA
        </h3>
        <span className="num text-[12px] text-ink-2">
          closes in <span className="text-blue">{countdown(deadline, now)}</span>
        </span>
      </div>
      <ul className="mt-3 space-y-1.5 text-[13px] leading-5 text-ink-2">
        <li className="flex gap-2.5">
          <span className="mt-[7px] h-[5px] w-[5px] flex-none bg-ink" aria-hidden="true" />
          <span>
            You claim the asserted figures are <b className="font-medium text-ink">not</b> what the 8-K reports.
          </span>
        </li>
        <li className="flex gap-2.5">
          <span className="mt-[7px] h-[5px] w-[5px] flex-none bg-blue" aria-hidden="true" />
          <span>If UMA agrees, the assertion is rejected, nothing settles, and the resolver must post the figures again.</span>
        </li>
        <li className="flex gap-2.5">
          <span className="mt-[7px] h-[5px] w-[5px] flex-none" style={{ background: "var(--sb-ink-3)" }} aria-hidden="true" />
          <span>If UMA disagrees, the asserted figures settle the markets as posted.</span>
        </li>
        <li className="flex gap-2.5">
          <span className="mt-[7px] h-[5px] w-[5px] flex-none" style={{ background: "var(--sb-line-2)" }} aria-hidden="true" />
          <span>
            UMA&apos;s liveness is <span className="num text-ink">{duration(terms.umaLiveness)}</span>: your claim stands unless someone
            challenges it on UMA in that time, which sends it to UMA&apos;s voters.
          </span>
        </li>
      </ul>

      <div className="flabel mt-5">
        <label htmlFor={`${id}-reason`}>What does the filing actually report?</label>
        <span className={`num text-[12px] whitespace-nowrap ${tooLong ? "text-[var(--sb-err)]" : "text-ink-3"}`} aria-live="polite">
          {bytes}/{MAX_REASON_BYTES} bytes
        </span>
      </div>
      <textarea
        id={`${id}-reason`}
        className="field"
        rows={4}
        value={reason}
        placeholder={PLACEHOLDER}
        onChange={(e) => setReason(e.target.value)}
        aria-invalid={tooLong}
        aria-describedby={`${id}-help`}
      />
      <p id={`${id}-help`} className={`help${tooLong ? " err" : ""}`}>
        {tooLong && <IconAlert />}
        {tooLong
          ? `Too long by ${bytes - MAX_REASON_BYTES} bytes. The court stores at most ${MAX_REASON_BYTES}.`
          : "Quote the line and the number. It is stored onchain with a hash of the text and shown to UMA."}
      </p>

      <dl className="quote mt-4">
        <div>
          <dt>UMA bond</dt>
          <dd className={bond ? "hi" : undefined}>{bondText ?? <span className="skel">000.00 USDC</span>}</dd>
        </div>
        {!!bond && address && (
          <div>
            <dt>Your {terms.symbol}</dt>
            <dd>{bondBalance.data === undefined ? <span className="skel">000.00</span> : tokenAmount(bondBalance.data, terms.decimals, terms.symbol)}</dd>
          </div>
        )}
        <div>
          <dt>UMA liveness</dt>
          <dd>{duration(terms.umaLiveness)}</dd>
        </div>
      </dl>
      {bond === 0n ? (
        <p className="help">UMA asks for no bond on {NET_SHORT}{IS_TESTNET ? ", so escalating here costs only gas" : ""}.</p>
      ) : bond ? (
        <Note className="mt-3">
          The court takes <b className="num">{bondText}</b> from your wallet and posts it with UMA (your wallet asks to approve it first).{" "}
          <b>If UMA agrees with you, it comes back with a reward</b>: the asserter&apos;s court bond. If UMA disagrees, you lose it.
        </Note>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {!address ? (
          <ConnectButton label="Connect a wallet to escalate" />
        ) : (
          <button
            type="button"
            className={`btn primary sm${busy ? " is-busy" : ""}`}
            disabled={busy || empty || tooLong || bond === undefined || shortForBond}
            onClick={escalate}
          >
            {busy && <Spinner />}
            {busy
              ? "Confirm in your wallet…"
              : shortForBond
                ? `Not enough ${terms.symbol} for the bond`
                : bond
                  ? `Escalate · post ${bondText}`
                  : "Escalate to UMA"}
          </button>
        )}
        <button type="button" className="btn quiet sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
      {error && (
        <Note tone="err" className="mt-3">
          {error}
        </Note>
      )}
    </section>
  );
}
