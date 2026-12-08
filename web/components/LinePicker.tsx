"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { MarketRow } from "@/lib/api";
import { cents, prob, strikeLabel } from "@/lib/format";
import { IconCheck, IconChevron, PixelBar } from "./ui";

const noPrice = (price: string) => (10n ** 18n - BigInt(price)).toString();

/**
 * The line picker: a button showing the chosen strike with its YES/NO prices, opening a listbox of every line.
 * Keyboard: ↑/↓ (or Enter/Space) open it; inside, ↑/↓/Home/End move, Enter/Space pick, Escape/Tab close.
 * Focus stays on the listbox and the active option is announced through aria-activedescendant.
 */
export function LinePicker({ markets, value, onChange }: { markets: MarketRow[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  const selIdx = Math.max(
    0,
    markets.findIndex((m) => m.id === value),
  );
  const sel = markets[selIdx]!;

  useEffect(() => {
    if (!open) return;
    list.current?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // keep the active option in view while moving with the keyboard
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${uid}-o${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, uid]);

  const show = (at = selIdx) => {
    setActive(at);
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };
  const pick = (i: number) => {
    const m = markets[i];
    if (m) onChange(m.id);
    close();
  };

  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      show(e.key === "ArrowUp" ? Math.max(0, selIdx - 1) : selIdx);
    }
  };
  const onListKey = (e: KeyboardEvent) => {
    const last = markets.length - 1;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActive((a) => Math.min(last, a + 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
        break;
      case "Home":
        e.preventDefault();
        setActive(0);
        break;
      case "End":
        e.preventDefault();
        setActive(last);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        pick(active);
        break;
      case "Escape":
        e.preventDefault();
        close();
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  return (
    <div className="lp-box" ref={box}>
      <button
        ref={trigger}
        type="button"
        className="lp-trigger"
        data-line-trigger=""
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${uid}-list` : undefined}
        aria-labelledby={`${uid}-lbl ${uid}-val`}
        onClick={() => (open ? close() : show())}
        onKeyDown={onTriggerKey}
      >
        <span id={`${uid}-lbl`} className="sr-only">
          Line
        </span>
        <span id={`${uid}-val`} className="min-w-0">
          <span className="t1">{strikeLabel(sel.metric, sel.threshold)}</span>
          <span className="t2">
            YES <span className="text-blue">{cents(sel.price)}</span> · NO {cents(noPrice(sel.price))}
          </span>
        </span>
        <PixelBar p={prob(sel.price)} cells={10} className="mini" />
        <span className="lp-chev">
          <IconChevron />
        </span>
      </button>
      {open && (
        <div
          ref={list}
          id={`${uid}-list`}
          role="listbox"
          tabIndex={-1}
          aria-labelledby={`${uid}-lbl`}
          aria-activedescendant={`${uid}-o${active}`}
          className="lp-pop"
          onKeyDown={onListKey}
        >
          <div className="lp-head" aria-hidden="true">
            <span />
            <span>Line</span>
            <span>Yes</span>
            <span>No</span>
          </div>
          {markets.map((m, i) => {
            const selected = m.id === sel.id;
            return (
              <div
                key={m.id}
                id={`${uid}-o${i}`}
                role="option"
                aria-selected={selected}
                data-active={i === active}
                className="lp-opt"
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(i)}
              >
                <span className="tick">{selected && <IconCheck />}</span>
                <span className="min-w-0">
                  <span className="t1">{strikeLabel(m.metric, m.threshold)}</span>
                  <PixelBar p={prob(m.price)} tone={selected ? "blue" : "ink"} className="opt-bar" />
                </span>
                <span className="px y">{cents(m.price)}</span>
                <span className="px n">{cents(noPrice(m.price))}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
