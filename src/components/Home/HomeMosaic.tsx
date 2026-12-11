"use client";

import React, { useEffect, useRef } from "react";

/**
 * The opening screen's mosaics: Athena on the left, Nike on the right, and two
 * Ionic columns at the edges. Each is the canvas engine in /mosaic, embedded
 * as its own transparent page. At rest they are laid in stone, almost white;
 * the pointer lays gold leaf where it passes, and the gold dulls again after
 * 15 seconds without the pointer moving. Only the capitals show at rest, as a
 * hint that something is hidden here.
 *
 * The layer sits behind the header and the first wizard step and scrolls away
 * with them (scrollEl), so the places below never share the screen with it.
 * Below 1024px it is not shown yet (the small-screen layout is still to come).
 */

const ENGINE = "/mosaic/byzantine-mosaic.html";
const goddess = (fig: "athena" | "nike") =>
  `${ENGINE}?embed&rest=ghost&sweep=0&aw=1.02${fig === "athena" ? "&fh=0.79&ft=0.13" : "&fh=0.92&ft=0.15"}#gild-aura-${fig}`;
const COLUMN = `${ENGINE}?embed&rest=ghost&sweep=0&k=0.62&fh=1.12&ft=0.015&sx=1.55&gf=0.4&gt=32&gy=0.22&gl=0.12#gild-none-column`;

interface HomeMosaicProps {
  /** The element that scrolls the first step; the layer moves up with it */
  scrollEl: HTMLElement | null;
}

const HomeMosaic: React.FC<HomeMosaicProps> = ({ scrollEl }) => {
  const layer = useRef<HTMLDivElement>(null);
  const writing = useRef(false);

  useEffect(() => {
    const root = layer.current;
    if (!root) return;
    const frames = () => Array.from(root.querySelectorAll<HTMLIFrameElement>("iframe"));
    const goddesses = () => Array.from(root.querySelectorAll<HTMLIFrameElement>("iframe.hm-goddess"));
    const post = (f: HTMLIFrameElement, m: unknown) => f.contentWindow?.postMessage(m, "*");
    const send = (x: number, y: number, list = frames()) => {
      for (const f of list) {
        const b = f.getBoundingClientRect();
        post(f, { type: "ptr", x: x - b.left, y: y - b.top, active: y > b.top - 60 && y < b.bottom + 60 });
      }
    };

    // the pointer is passed into every mosaic (they ignore pointer events themselves)
    const onMove = (e: PointerEvent) => send(e.clientX, e.clientY);
    const onTouch = (e: TouchEvent) => { const t = e.touches[0]; if (t) send(t.clientX, t.clientY); };
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("touchmove", onTouch, { passive: true });

    const sc = scrollEl;
    // scroll away with the first step, and fade out on the way, so nothing of the goddesses
    // is left at the top of the screen (behind the header) once the places come into view
    const onScroll = () => {
      const st = sc?.scrollTop ?? 0, k = Math.max(0, 1 - st / (innerHeight * 0.6));
      root.style.transform = `translateY(${-st}px)`;
      root.style.opacity = String(Math.pow(k, 1.5));
      root.style.visibility = k > 0 ? "" : "hidden";
    };
    sc?.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    // while you write a destination, the goddesses step back
    const onFocus = (e: FocusEvent) => {
      const on = e.type === "focusin" && (e.target as HTMLElement)?.id === "wizard-destination";
      if (on !== writing.current) { writing.current = on; root.classList.toggle("hm-writing", on); }
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onFocus);

    // touch screens have no pointer to pass over the goddesses: a light wanders by itself,
    // passing for a while, then resting so the gold can fade back into the stone
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, t0 = 0;
    const wander = (now: number) => {
      if (!t0) t0 = now;
      const t = (now - t0) / 1000;
      if ((sc?.scrollTop ?? 0) < innerHeight * 0.8 && t % 34 < 16)
        send(innerWidth * (0.5 + 0.46 * Math.sin(t / 6.5)), innerHeight * (0.42 + 0.26 * Math.sin(t / 3.9 + 1)), goddesses());
      raf = requestAnimationFrame(wander);
    };
    const start = setTimeout(() => {
      if (matchMedia("(hover: none)").matches && !reduce) raf = requestAnimationFrame(wander);
    }, 3800);

    return () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("touchmove", onTouch);
      sc?.removeEventListener("scroll", onScroll);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onFocus);
      clearTimeout(start);
      cancelAnimationFrame(raf);
    };
  }, [scrollEl]);

  const frame = (cls: string, src: string) => (
    <iframe className={`hm-frame ${cls}`} src={src} title="" aria-hidden="true" tabIndex={-1} loading="eager" />
  );

  return (
    <div ref={layer} className="home-mosaic hidden lg:block" aria-hidden="true">
      {frame("hm-col hm-col-l", COLUMN)}
      {frame("hm-col hm-col-r", COLUMN)}
      {frame("hm-goddess hm-athena", goddess("athena"))}
      {frame("hm-goddess hm-nike", goddess("nike"))}
    </div>
  );
};

export default HomeMosaic;
