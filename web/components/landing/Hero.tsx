"use client";

import { useEffect, useRef } from "react";
import type { HeroScenario } from "./scenario";
import { BAYER, clamp, hash, makePile, smooth } from "./pile";
import { IS_TESTNET, NET_LABEL } from "@/lib/config";

export const SETTLE_EVENT = "sandbag:settle";

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const easeIn = (t: number) => t * t * t;

/* timeline (s): trading -> closed -> 8-K filed -> asserted -> dispute window -> settled */
const T = 17.5,
  TC = 7.6,
  TB0 = 9.3,
  TB1 = 9.95,
  TS1 = 11.7,
  TA = 11.3,
  TDW = 12.3,
  TSET = 13.9,
  TR = 16.6,
  FROZEN = 15.4;
const STEPS = ["Trading", "Closed", "8-K filed", "Asserted", "Dispute window", "Settled"];
const stepAt = (t: number) => (t < TC ? 0 : t < TB1 ? 1 : t < TA ? 2 : t < TDW ? 3 : t < TSET ? 4 : 5);

/**
 * The hero pile: one market replayed from opening ladder to settlement, drawn as a dithered pixel field.
 * Imperative by design (one canvas, a handful of overlays moved per frame); React only renders the shell.
 */
export function HeroStage({ sc }: { sc: HeroScenario }) {
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const q = <E extends HTMLElement>(sel: string) => stage.querySelector(sel) as E;
    const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;

    const STRIKES = sc.strikes;
    const P_OPEN = sc.pOpen;
    const P_CLOSE = sc.pClose;
    const GUIDE = sc.guide ? (sc.guide.lo + sc.guide.hi) / 2 : null;
    const PRINT = sc.print;
    const pile = makePile(STRIKES, GUIDE === null ? [PRINT] : [PRINT, GUIDE]);
    const { LO, HI, span, tailLo, tailHi } = pile;
    const lerpP = (k: number) => P_OPEN.map((p, i) => p + (P_CLOSE[i]! - p) * k);
    const D_CLOSE = pile.density(P_CLOSE);
    const D_REF = Math.max(...D_CLOSE) || 1;
    const dCache = new Map<number, Float32Array>();
    const densK = (k: number) => {
      const key = Math.round(k * 40);
      let d = dCache.get(key);
      if (!d) dCache.set(key, (d = pile.density(lerpP(key / 40))));
      return d;
    };
    const fmtV = (v: number) => (sc.unit === "B" ? `$${v.toFixed(2)}B` : `$${v.toFixed(1)}M`);
    const fmtS = (i: number) => sc.strikeLabels[i]!;
    const cents = (p: number) => Math.round(p * 100) + "¢";
    const pays = (p: number) => "$" + (1 / Math.max(p, 0.01)).toFixed(2);
    const usdS = (v: number) => (Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`);
    const grainW = span * 0.3667;

    /* trades, spread over the trading phase */
    const TRADES = sc.trades.map((tr, i, a) => ({ ...tr, t: a.length > 1 ? 0.55 + (i * (7.2 - 0.55)) / (a.length - 1) : 2.5 }));
    const YES_TOTAL = Math.max(1, TRADES.filter((t) => t.side === "YES").length);
    const VOL_TOTAL = sc.trades.reduce((s, t) => s + t.usd, 0);

    const stepsEl = q<HTMLOListElement>(".steps");
    stepsEl.innerHTML = STEPS.map((s) => `<li><i></i>${s}</li>`).join("");
    const stepLis = [...stepsEl.children] as HTMLElement[];
    let stepShown = -1;
    function setStep(k: number) {
      if (k === stepShown) return;
      stepShown = k;
      stepLis.forEach((li, i) => {
        li.className = i < k ? "done" : i === k ? "on" : "";
      });
    }

    const WIDE = matchMedia("(color-gamut: p3)").matches && window.CSS && CSS.supports("color", "color(display-p3 0 0 1)");
    const CSO: CanvasRenderingContext2DSettings | undefined = WIDE ? { colorSpace: "display-p3" } : undefined;
    const cv = q<HTMLCanvasElement>("canvas");
    const ctx = cv.getContext("2d", CSO)!;
    const off = document.createElement("canvas");
    const octx = off.getContext("2d", CSO)!;
    const readout = q<HTMLDivElement>(".readout");
    const numEl = q<HTMLDivElement>(".rnum");
    const metaEl = q<HTMLDivElement>(".meta");
    const capt = q<HTMLSpanElement>(".capt");
    const claimEl = q<HTMLDivElement>(".claim");
    const stakeEl = q<HTMLDivElement>(".stake");
    const bladeEl = q<HTMLDivElement>(".bladel");
    const ttag = q<HTMLDivElement>(".ttag");
    const scrub = q<HTMLDivElement>(".scrub");
    const sk = q<HTMLElement>(".sk");
    const sy = q<HTMLElement>(".sy");
    const sg = q<HTMLElement>(".sg");

    const pack = (r: number, g: number, b: number, a: number) => ((Math.round(a * 255) << 24) | (b << 16) | (g << 8) | r) >>> 0;
    // tone 0 = Base Blue grain, tone 1 = pale blue (dust, losing side), tone 2 = ink
    const PAL: number[][] = [];
    for (let a = 0; a <= 16; a++) PAL.push([pack(0, 0, 255, a / 16), pack(0, 0, 255, (0.26 * a) / 16), pack(10, 11, 13, a / 16)]);

    let W = 0,
      H = 0,
      dpr = 1,
      img: ImageData,
      buf: Uint32Array,
      BW = 0,
      BH = 0,
      CELL = 4,
      GR = 3,
      cols = 0,
      px0 = 0,
      pileW = 0,
      floorY = 0,
      Hmax = 0,
      mobile = false;
    let colV = new Float32Array(0),
      noiseC = new Float32Array(0),
      spill = new Uint8Array(0),
      bump: Float32Array | null = null;
    const vToX = (v: number) => px0 + ((v - LO) / (HI - LO)) * pileW;
    const xToV = (x: number) => LO + ((x - px0) / pileW) * (HI - LO);

    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = stage!.clientWidth;
      H = stage!.clientHeight;
      mobile = W < 640;
      BW = Math.max(1, Math.round(W * dpr));
      BH = Math.max(1, Math.round(H * dpr));
      cv.width = off.width = BW;
      cv.height = off.height = BH;
      cv.style.width = W + "px";
      cv.style.height = H + "px";
      try {
        img = CSO ? octx.createImageData(BW, BH, CSO) : octx.createImageData(BW, BH);
      } catch {
        img = octx.createImageData(BW, BH);
      }
      buf = new Uint32Array(img.data.buffer);
      CELL = mobile ? 3 : 4;
      GR = mobile ? 2 : 3;
      pileW = Math.min(W >= 1700 ? 1280 : 1200, W - (mobile ? 16 : 64));
      px0 = (W - pileW) / 2;
      floorY = H - (mobile ? 76 : 48);
      cols = Math.ceil(W / CELL);
      colV = new Float32Array(cols);
      noiseC = new Float32Array(cols);
      spill = new Uint8Array(cols);
      const old = bump;
      bump = new Float32Array(cols);
      if (old) bump.set(old.subarray(0, Math.min(old.length, cols)));
      for (let c = 0; c < cols; c++) {
        const x = c * CELL + CELL / 2;
        colV[c] = xToV(x);
        noiseC[c] = Math.sin(c * 0.11 + 1.3) * 0.5 + Math.sin(c * 0.037 + 4.1) * 0.35 + (hash(c, 7) - 0.5) * 0.9;
        const v = colV[c]!;
        const dist = v < tailLo ? tailLo - v : v > tailHi ? v - tailHi : 0;
        spill[c] = hash(c, 3) < 0.5 * Math.exp((-dist * 2.52) / span) ? 1 : 0;
      }
      const rh = readout.offsetHeight || 170;
      Hmax = Math.max(80, Math.min(mobile ? 170 : 330, floorY - rh - (mobile ? 22 : 30)));
    }

    function dot(x: number, y: number, col: number) {
      const x0 = Math.round(x * dpr),
        y0 = Math.round(y * dpr),
        s = Math.max(1, Math.round(GR * dpr));
      if (x0 < 0 || y0 < 0 || x0 + s > BW || y0 + s > BH) return;
      for (let j = 0; j < s; j++) {
        const o = (y0 + j) * BW + x0;
        for (let i = 0; i < s; i++) buf[o + i] = col;
      }
    }

    /* digit roll = Base's vertical glyph swap */
    let shown = "";
    const timers = new Set<ReturnType<typeof setTimeout>>();
    function setNum(str: string, instant?: boolean) {
      if (str === shown) return;
      const prev = shown;
      shown = str;
      if (instant || prev.length !== str.length) {
        numEl.innerHTML = str
          .split("")
          .map((ch) => `<span class="d"><span>${ch}</span></span>`)
          .join("");
        return;
      }
      const slots = numEl.querySelectorAll<HTMLElement>(".d");
      str.split("").forEach((ch, i) => {
        if (prev[i] === ch) return;
        const slot = slots[i]!;
        const cur = slot.querySelector<HTMLElement>("span:not(.out)");
        const nw = document.createElement("span");
        nw.textContent = ch;
        nw.style.transform = "translateY(100%)";
        nw.style.opacity = "0";
        slot.appendChild(nw);
        if (cur) {
          cur.classList.add("out");
          requestAnimationFrame(() => {
            cur.style.transform = "translateY(-100%)";
            cur.style.opacity = "0";
          });
          const tm = setTimeout(() => {
            cur.remove();
            timers.delete(tm);
          }, 620);
          timers.add(tm);
        }
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            nw.style.transform = "";
            nw.style.opacity = "";
          }),
        );
      });
    }
    let metaShown = "";
    const setMeta = (html: string) => {
      if (html !== metaShown) {
        metaShown = html;
        metaEl.innerHTML = html;
      }
    };

    type Grain = { x: number; y: number; vy: number; delay: number };
    let grainY0 = 0,
      grains: Grain[] = [],
      tradeIdx = 0,
      yesDone = 0,
      volDone = 0,
      tradesDone = 0,
      lastT = 0,
      tagT = -9,
      tagX = 0,
      tagTxt = "",
      cycle = 0;
    let scrubX: number | null = null,
      scrubTarget = 0,
      scrubIdx = -1,
      betFlash = 0;
    function resetCycle() {
      grains = [];
      tradeIdx = 0;
      yesDone = 0;
      volDone = 0;
      tradesDone = 0;
      bump?.fill(0);
      tagT = -9;
      claimEl.classList.remove("on");
    }
    function cd(sec: number) {
      const d = Math.floor(sec / 86400),
        h = Math.floor((sec % 86400) / 3600),
        m = Math.floor((sec % 3600) / 60);
      return `${d}d ${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m`;
    }
    function spawnTrade(tr: (typeof TRADES)[number]) {
      const s = STRIKES[tr.idx]!;
      const a = tr.side === "YES" ? s : s - grainW,
        b = tr.side === "YES" ? s + grainW : s;
      const d = densK(yesDone / YES_TOTAL);
      const n = mobile ? 5 : 8;
      let cx = 0;
      for (let i = 0; i < n; i++) {
        let v = a + Math.random() * (b - a);
        for (let k = 0; k < 6; k++) {
          const c = a + Math.random() * (b - a);
          if (pile.densAt(d, c) > pile.densAt(d, v)) v = c;
        }
        const x = vToX(v);
        cx += x;
        grains.push({ x: Math.round(x / CELL) * CELL, y: grainY0 - 8 - i * 10 - Math.random() * 6, vy: 40 + Math.random() * 40, delay: i * 0.045 });
      }
      tagX = cx / n;
      tagT = lastT;
      tagTxt = `${usdS(tr.usd)} ${tr.side} · ≥ ${fmtS(tr.idx)}`;
      if (tr.side === "YES") yesDone++;
      volDone += tr.usd;
      tradesDone++;
    }
    function surfaceH(c: number, d: Float32Array, vol: number) {
      const base = pile.densAt(d, colV[c]!) / D_REF;
      if (base <= 0) return 0;
      const amp = (mobile ? 2.4 : 3.6) * Math.sqrt(Math.min(1, base * 1.3));
      return Math.max(0, Hmax * base * vol + noiseC[c]! * amp + bump![c]!);
    }

    // strings from the onchain spec are escaped before they go near innerHTML
    const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const company = sc.company;
    // the guidance clause is dropped on phones (the stake on the pile still carries it)
    const guideHtml = sc.guideLabel ? `<span class="lgm"><span class="s">, ${esc(company)} guided</span> <b>${esc(sc.guideLabel)}</b></span>` : "";
    const guideHtmlDot = sc.guideLabel ? `<span class="lgm"> <span class="s">· ${esc(company)} guided</span> <b>${esc(sc.guideLabel)}</b></span>` : "";

    function frame(t: number, dt: number) {
      const enter = cycle === 0 ? ease(clamp(t / 1.1)) : 1;
      const kPrice = yesDone / YES_TOTAL;
      const d = densK(kPrice);
      const vol = (0.8 + 0.2 * clamp(t / TC)) * enter;
      const crust = t >= TC;
      const blade = ease(clamp((t - TB0) / (TB1 - TB0)));
      const slide = clamp((t - TB1 - 0.15) / (TS1 - TB1 - 0.15));
      const fadeOut = t > TR ? 1 - smooth(TR, T, t) : 1;
      const fadeIn = cycle > 0 ? smooth(0, 0.6, t) : 1;
      const alpha = fadeOut * fadeIn;
      const bladeX = vToX(PRINT);
      const tick = Math.floor(t * 8);

      if (!RM) while (tradeIdx < TRADES.length && TRADES[tradeIdx]!.t <= t) spawnTrade(TRADES[tradeIdx++]!);
      if (dt > 0) {
        const k = Math.exp(-dt / 2.2);
        for (let c = 1; c < cols - 1; c++) bump![c] = (bump![c]! * 0.8 + (bump![c - 1]! + bump![c + 1]!) * 0.1) * k;
      }

      buf.fill(0);
      const aIdx = Math.round(alpha * 16);
      for (let c = 0; c < cols; c++) {
        let h = surfaceH(c, d, vol);
        let x = c * CELL,
          a = aIdx,
          far = false;
        if (blade > 0.98 && x > bladeX) far = true;
        if (slide > 0 && x > bladeX) {
          const s = easeIn(slide);
          x += s * (220 + (x - bladeX) * 0.6);
          a = Math.round(aIdx * (1 - slide));
          h *= 1 - 0.45 * slide;
          if (a <= 0) continue;
        }
        const pal = PAL[a]!;
        if (h <= 0) {
          if (spill[c]) dot(x, floorY - CELL, PAL[Math.round(aIdx * 0.8)]![1]!);
          continue;
        }
        const hc = h / CELL,
          rows = Math.ceil(hc);
        for (let r = 0; r < rows; r++) {
          const depth = hc - r - 1;
          let v = 0.13 + 0.5 * smooth(0, 16, depth); // sparse surface, dense core
          if (!crust && depth < 3) v += (hash(c * 31 + r, tick) - 0.5) * 0.5; // the surface shimmers while trading
          if (crust && depth < 1) v = 1; // after close: a solid crust line
          else if (crust && depth < 4) v = Math.max(v, 0.4);
          if (v <= BAYER[(r & 3) * 4 + (c & 3)]!) continue;
          const tone = far ? 1 : !crust && depth < 1.5 && hash(c, r + tick) < 0.35 ? 1 : 0;
          dot(x, floorY - (r + 1) * CELL, pal[tone]!);
        }
        if (!crust && hash(c, tick) < 0.01) dot(x, floorY - h - CELL * (2 + ((hash(c, tick + 1) * 4) | 0)), pal[1]!);
      }
      if (!RM) {
        for (let i = grains.length - 1; i >= 0; i--) {
          const g = grains[i]!;
          if (g.delay > 0) {
            g.delay -= dt;
            continue;
          }
          g.vy += 980 * dt;
          g.y += g.vy * dt;
          const c = Math.max(0, Math.min(cols - 1, Math.floor(g.x / CELL)));
          const sy0 = floorY - surfaceH(c, d, vol);
          if (g.y >= sy0 - 1) {
            bump![c]! += CELL * 0.9;
            if (c > 0) bump![c - 1]! += CELL * 0.45;
            if (c < cols - 1) bump![c + 1]! += CELL * 0.45;
            grains.splice(i, 1);
            continue;
          }
          if (g.y > grainY0) dot(g.x, Math.round(g.y / CELL) * CELL, PAL[Math.round(aIdx * clamp((g.y - grainY0) / 40))]![0]!);
        }
      }

      /* where the readout sits (needed before the blade, which must not cut through the number) */
      const imp = pile.implied(lerpP(kPrice));
      let peakH = 0;
      const ic = Math.floor(vToX(imp) / CELL);
      for (let c = ic - 8; c <= ic + 8; c++) if (c >= 0 && c < cols) peakH = Math.max(peakH, surfaceH(c, d, vol));
      const rw = readout.offsetWidth,
        rh = readout.offsetHeight;
      let rx = vToX(imp) - rw / 2;
      rx = Math.max(8, Math.min(W - rw - 8, rx));
      const ry = Math.max(0, floorY - Math.max(peakH, Hmax * 0.6) - rh - (mobile ? 12 : 20));
      const bladeTop = bladeX > rx - 4 && bladeX < rx + rw + 4 ? Math.round(ry + rh + 12) : 4;

      octx.putImageData(img, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, BW, BH);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#dadada";
      ctx.fillRect(0, floorY + 1, W, 1); // floor hairline
      let gx = 0,
        stakeTop = 0;
      if (GUIDE !== null) {
        gx = Math.round(vToX(GUIDE));
        const gh = surfaceH(Math.max(0, Math.min(cols - 1, Math.floor(gx / CELL))), d, vol);
        stakeTop = Math.round(floorY - gh - (mobile ? 44 : 64));
        ctx.fillStyle = "#0a0b0d";
        ctx.fillRect(gx, stakeTop, 1, floorY - stakeTop + 6);
        ctx.fillRect(gx - 2, stakeTop, 5, 5); // guidance stake
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(off, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (blade > 0 && alpha > 0) {
        // the print: a blade
        const top = bladeTop,
          len = (floorY + 8 - top) * blade;
        ctx.fillStyle = "#0a0b0d";
        ctx.fillRect(Math.round(bladeX), top, 1, len);
        if (blade > 0.98) ctx.fillRect(Math.round(bladeX) - 2, top, 5, 5);
      }
      if (scrubX != null) {
        scrubX += (scrubTarget - scrubX) * Math.min(1, dt * 14 || 1);
        const sc0 = Math.max(0, Math.min(cols - 1, Math.floor(scrubX / CELL)));
        const sTop = floorY - surfaceH(sc0, d, vol) - 26;
        ctx.fillStyle = "rgba(10,11,13,.55)";
        ctx.fillRect(Math.round(scrubX), sTop, 1, floorY - sTop);
        ctx.fillStyle = "#0000ff";
        ctx.fillRect(Math.round(scrubX) - 3, floorY - 2, 7, 7);
      }
      ctx.globalAlpha = 1;

      /* HTML overlays */
      readout.style.transform = `translate(${Math.round(rx)}px,${Math.round(ry)}px)`;
      grainY0 = ry + rh + 4; // trades fall from under the readout, never through the number
      readout.style.opacity = String(alpha);
      setStep(stepAt(t));

      const said = `<b>${fmtV(pile.implied(P_CLOSE))}</b>`;
      if (t < TB1) {
        numEl.classList.remove("printed");
        capt.textContent = mobile ? `${sc.capLive} · ${sc.ticker} ${sc.period}` : `${sc.capLive} · ${company} ${sc.period} revenue`;
        setNum(fmtV(imp), RM);
        if (t < TC) {
          if (sc.real) {
            setMeta(
              `<span class="s">trades so far</span> ${tradesDone} <span class="s">· volume</span> ${usdS(volDone)}${
                sc.closeLabel ? `<span class="lgm"> <span class="s">· closes</span> ${esc(sc.closeLabel)}</span>` : ""
              }`,
            );
          } else {
            const sec = 6 * 86400 + 3 * 3600 + 12 * 60 - (6 * 86400 + 2 * 3600 + 12 * 60) * clamp(t / TC);
            setMeta(`<span class="s">prints in</span> ${cd(sec)} <span class="s">· trading closes 1h before</span>`);
          }
        } else if (sc.real) {
          setMeta(
            `<span class="s">trading closed ·</span> ${tradesDone} trade${tradesDone === 1 ? "" : "s"} <span class="s">·</span> ${usdS(VOL_TOTAL)} <span class="s">traded</span>`,
          );
        } else {
          const sec = 3600 * (1 - clamp((t - TC) / (TB0 - TC)));
          setMeta(`<span class="s">trading closed · prints in</span> ${cd(sec)}`);
        }
      } else {
        numEl.classList.add("printed");
        capt.textContent = "Printed · 8-K Item 2.02 · Ex. 99.1";
        setNum(fmtV(PRINT), true);
        if (t < TA) setMeta(`<span class="s">${sc.saidLabel}</span> ${said}${guideHtmlDot}`);
        else if (t < TDW)
          setMeta(`<span class="s">${sc.readersAgree ? "two readers agree on Ex. 99.1 · answer posted" : "answer posted from Ex. 99.1"}</span>`);
        else if (t < TSET) setMeta(`<span class="s">dispute window open · a challenge goes to UMA</span>`);
        else setMeta(`<span class="s">settled · ${sc.saidLabel}</span> ${said}${guideHtml}`);
      }
      claimEl.classList.toggle("on", t >= TSET + 0.3 && t < TR);
      {
        const cw = claimEl.offsetWidth;
        let cx = bladeX + 24,
          cy = floorY - (mobile ? 30 : 112);
        if (cx + cw > W - 8) {
          cx = (W - cw) / 2;
          cy = floorY - (mobile ? 40 : 64);
        }
        claimEl.style.transform = `translate(${Math.round(cx)}px,${Math.round(cy)}px)`;
      }

      if (GUIDE !== null) {
        const sw = stakeEl.offsetWidth,
          sxL = gx - sw - 10;
        stakeEl.style.transform = sxL >= 6 ? `translate(${Math.round(sxL)}px,${stakeTop - 6}px)` : `translate(6px,${stakeTop - 24}px)`;
        stakeEl.style.opacity = String(alpha);
      }
      bladeEl.style.opacity = blade > 0.95 ? String(alpha) : "0";
      {
        const bw = bladeEl.offsetWidth;
        const bx = bladeX + 12 + bw > W - 6 ? bladeX - 12 - bw : bladeX + 12;
        bladeEl.style.transform = `translate(${Math.round(bx)}px,${bladeTop === 4 ? 0 : bladeTop - 6}px)`;
      }

      const ta = t - tagT;
      if (ta >= 0 && ta < 1.6 && t < TC + 0.3) {
        ttag.textContent = tagTxt;
        const op = ta < 0.2 ? ta / 0.2 : ta > 1.1 ? 1 - (ta - 1.1) / 0.5 : 1;
        const tc = Math.max(0, Math.min(cols - 1, Math.floor(tagX / CELL)));
        const tw = ttag.offsetWidth;
        ttag.style.opacity = String(op);
        ttag.style.transform = `translate(${Math.round(Math.max(6, Math.min(W - tw - 6, tagX - tw / 2)))}px,${Math.round(floorY - surfaceH(tc, d, vol) + 18 - ta * 6)}px)`;
      } else ttag.style.opacity = "0";

      if (scrubIdx >= 0 && scrubX != null) {
        const P = t < TC ? lerpP(kPrice) : P_CLOSE;
        const p = P[scrubIdx]!;
        sk.textContent = `≥ ${fmtS(scrubIdx)}`;
        if (t >= TSET) {
          const won = PRINT >= STRIKES[scrubIdx]!;
          sy.textContent = won ? "settled YES" : "settled NO";
          sy.style.color = won ? "" : "var(--sb-ink-3)";
          sg.textContent = won ? `paid ${pays(p)} per $1` : "paid $0";
        } else if (t >= TC) {
          sy.textContent = `YES ${cents(p)}`;
          sy.style.color = "";
          sg.textContent = "trading closed";
        } else {
          sy.textContent = `YES ${cents(p)}`;
          sy.style.color = "";
          sg.textContent = betFlash > 0 ? `$1 YES · pays ${pays(p)} if it prints ≥ ${fmtS(scrubIdx)}` : "Bet $1 →";
        }
        const cw = scrub.offsetWidth;
        scrub.style.transform = `translate(${Math.round(Math.max(8, Math.min(W - cw - 8, scrubX - cw / 2)))}px,${floorY - (mobile ? 50 : 72)}px)`;
        betFlash -= dt;
      }
    }

    /* scrub: hover the pile -> nearest real strike's price; click = $1 bet preview */
    function onMove(e: PointerEvent) {
      const r = stage!.getBoundingClientRect();
      const x = e.clientX - r.left;
      const v = xToV(x);
      if (v < STRIKES[0]! - span / 3 || v > STRIKES[STRIKES.length - 1]! + span / 3) {
        onLeave();
        return;
      }
      let bi = 0,
        bd = Infinity;
      STRIKES.forEach((s, i) => {
        const dd = Math.abs(s - v);
        if (dd < bd) {
          bd = dd;
          bi = i;
        }
      });
      scrubIdx = bi;
      scrubTarget = vToX(STRIKES[bi]!);
      if (scrubX == null) scrubX = scrubTarget;
      scrub.classList.add("on");
      if (RM) frame(FROZEN, 0);
    }
    function onLeave() {
      scrub.classList.remove("on");
      scrubIdx = -1;
      scrubX = null;
      if (RM && W) frame(FROZEN, 0);
    }
    const onDown = (e: PointerEvent) => {
      onMove(e);
      betFlash = 2.2;
      if (RM) frame(FROZEN, 0);
    };
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerdown", onDown);
    stage.addEventListener("pointerleave", onLeave);

    /* "See a market settle" jumps the replay to the close */
    let t0 = performance.now(),
      prev = t0;
    const onSettle = () => {
      if (window.scrollY > 200) window.scrollTo({ top: 0, behavior: RM ? "auto" : "smooth" });
      if (RM) return;
      const now = performance.now();
      const t = (now - t0) / 1000;
      if (t < TC - 0.4 || t > TR) {
        if (t > TR) {
          t0 = now;
          cycle++;
          resetCycle();
        }
        while (tradeIdx < TRADES.length) {
          const tr = TRADES[tradeIdx++]!;
          if (tr.side === "YES") yesDone++;
          volDone += tr.usd;
          tradesDone++;
        }
        t0 = now - (TC - 0.4) * 1000;
      }
    };
    window.addEventListener(SETTLE_EVENT, onSettle);

    let raf = 0;
    let heroVisible = true;
    function tickLoop(now: number) {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      let t = (now - t0) / 1000;
      if (t >= T) {
        t0 += T * 1000;
        t -= T;
        cycle++;
        resetCycle();
      }
      lastT = t;
      if (heroVisible) frame(t, dt);
      raf = requestAnimationFrame(tickLoop);
    }
    let io: IntersectionObserver | null = null;
    if ("IntersectionObserver" in window) {
      io = new IntersectionObserver((es) => {
        heroVisible = es[0]!.isIntersecting;
      });
      io.observe(stage);
    }

    let started = false;
    let dead = false;
    function start() {
      if (started || dead) return;
      started = true;
      setNum(fmtV(pile.implied(P_OPEN)), true);
      setMeta(sc.real ? `<span class="s">trades so far</span> 0` : '<span class="s">prints in</span> 6d 03h 12m');
      setStep(0);
      resize();
      if (RM) {
        yesDone = YES_TOTAL;
        tradesDone = TRADES.length;
        volDone = VOL_TOTAL;
        cycle = 1;
        lastT = FROZEN;
        setNum(fmtV(PRINT), true);
        frame(FROZEN, 0);
        claimEl.classList.add("on");
        return;
      }
      t0 = prev = performance.now();
      raf = requestAnimationFrame(tickLoop);
    }
    let rz: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(rz);
      rz = setTimeout(() => {
        if (!started) return;
        resize();
        if (RM) frame(FROZEN, 0);
      }, 80);
    };
    window.addEventListener("resize", onResize);
    (document.fonts?.ready ?? Promise.resolve()).then(start);
    const failsafe = setTimeout(start, 1500);

    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      clearTimeout(failsafe);
      clearTimeout(rz);
      timers.forEach(clearTimeout);
      io?.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener(SETTLE_EVENT, onSettle);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerdown", onDown);
      stage.removeEventListener("pointerleave", onLeave);
    };
  }, [sc]);

  const claimP = sc.pClose[sc.claimIdx] ?? 0.5;
  const claimWon = sc.print >= (sc.strikes[sc.claimIdx] ?? 0);
  const claimPays = (1 / Math.max(0.01, claimWon ? claimP : 1 - claimP)).toFixed(2);

  return (
    <div className="stage rv d4" ref={stageRef} role="img" aria-label={sc.aria}>
      <canvas aria-hidden="true" />
      {sc.guideLabel && (
        <div className="olay stake">
          <span className="lg">{sc.company} </span>guided <b>{sc.guideLabel}</b>
        </div>
      )}
      <div className="olay bladel">
        8-K print <b>{sc.unit === "B" ? `$${sc.print.toFixed(2)}B` : `$${sc.print.toFixed(1)}M`}</b>
      </div>
      <div className="olay ttag" />
      <div className="readout">
        <div className="cap">
          <span className="label capt">
            {sc.capLive} · {sc.company} {sc.period} revenue
          </span>
          <span className="tag">
            <span className="tag-l">{sc.tag}</span>
            <span className="tag-s">{sc.tagShort}</span>
          </span>
        </div>
        <div className="rnum" aria-live="off" />
        <div className="meta" />
        <ol className="steps" />
      </div>
      <div className="olay claim">
        <span className="k">
          $1 on {claimWon ? "" : "NO · "}≥ {sc.strikeLabels[sc.claimIdx]} → claim <b>${claimPays}</b>
        </span>
        <span className="opt">USDC</span>
        <span className="opt hi">{sc.token}</span>
      </div>
      <div className="olay scrub">
        <b className="sk">≥ {sc.strikeLabels[sc.claimIdx]}</b>
        <span className="y sy">YES</span>
        <span className="go sg">Bet $1</span>
      </div>
      <div className="floor">
        <div className="wrap">
          <p className="proof">
            <i />
            <span>
              <b>{IS_TESTNET ? NET_LABEL : "Live on Base"}</b> · terms stored onchain before trading · settled from the SEC 8-K
            </span>
          </p>
          <p className="legend">
            {sc.grainNote && <span className="g">{sc.grainNote}</span>}
            <span className="tag">{sc.tag}</span>
            {sc.href ? (
              <a href={sc.href} className="legend-link">
                {sc.legend} →
              </a>
            ) : (
              <span>{sc.legend}</span>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
