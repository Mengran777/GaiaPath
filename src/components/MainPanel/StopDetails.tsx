"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Activity } from "../../types/itinerary";
import UnsplashCredit from "../UI/UnsplashCredit";

type Credit = { photographerName: string; photographerUrl: string } | null;
type Photo = { url: string; credit: Credit };

/** Asks Unsplash for a size that suits where the photo is shown */
export function sizedPhoto(url: string, width: number): string {
  if (!url.includes("images.unsplash.com")) return url;
  return /[?&]w=\d+/.test(url) ? url.replace(/([?&]w=)\d+/, `$1${width}`) : `${url}${url.includes("?") ? "&" : "?"}w=${width}`;
}

/** "09:30-12:00" → "09:30 to 12:00" */
export const timeSpan = (time?: string) => (time ? time.replace(/\s*[-–]\s*/, " to ") : "");

// Extra photos and the longer description, kept across openings: both APIs are rate limited
const photoCache = new Map<string, Photo[]>();
const descriptionCache = new Map<string, string>();

/**
 * The traveller's note for one stop: a quiet underlined field that grows with
 * the text. Saves after a short pause and on leaving the field.
 */
export const StopNote: React.FC<{ value: string; title: string; onSave: (note: string) => void }> = ({ value, title, onSave }) => {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  const commit = (text: string) => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (text.trim() !== value.trim()) onSave(text.trim());
  };

  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      maxLength={1000}
      aria-label={`Your note for ${title}`}
      placeholder="Add a note…"
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => commit(text), 600);
      }}
      onBlur={(e) => {
        setFocused(false);
        commit(e.target.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
      }}
      className="field-line select-text resize-none overflow-hidden font-display italic text-[17px] leading-relaxed text-ink placeholder:not-italic placeholder:text-ink-muted/70"
    />
  );
};

interface StopDetailsProps {
  activity: Activity;
  destination: string;
  /** Directions by public transport instead of the default */
  transit?: boolean;
  onNoteChange: (note: string) => void;
  onClose: () => void;
}

/**
 * One stop, full screen: its photos, full time, the longer description, rating
 * and price, the traveller's note and directions. Esc or Close goes back; the
 * arrow keys move between photos.
 */
const StopDetails: React.FC<StopDetailsProps> = ({ activity, destination, transit = false, onNoteChange, onClose }) => {
  const key = `${activity.title}|${destination}`;
  const [extra, setExtra] = useState<Photo[] | null>(photoCache.get(key) ?? null);
  const [description, setDescription] = useState<string | null>(descriptionCache.get(activity.title) ?? null);
  const [index, setIndex] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Up to two more photos of this stop
  useEffect(() => {
    if (photoCache.has(key)) return;
    let cancelled = false;
    fetch("/api/activity-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: activity.title, destination, count: 4 }),
    })
      .then((r) => (r.ok ? r.json() : { images: [] }))
      .then((d) => {
        const imgs: Photo[] = ((d?.images ?? []) as { url: string; photographerName: string; photographerUrl: string }[])
          .map((p) => ({ url: p.url, credit: { photographerName: p.photographerName, photographerUrl: p.photographerUrl } }));
        photoCache.set(key, imgs);
        if (!cancelled) setExtra(imgs);
      })
      .catch(() => {
        photoCache.set(key, []);
        if (!cancelled) setExtra([]);
      });
    return () => { cancelled = true; };
  }, [key, activity.title, destination]);

  // The longer description
  useEffect(() => {
    if (descriptionCache.has(activity.title)) return;
    let cancelled = false;
    fetch("/api/generate-activity-description", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: activity.title }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.description) return;
        descriptionCache.set(activity.title, d.description);
        if (!cancelled) setDescription(d.description);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activity.title]);

  // The stop's own photo first, then the others, without repeats (Unsplash adds
  // a different query string to the same photo on every search)
  const photos = useMemo(() => {
    const list: Photo[] = [];
    const seen = new Set<string>();
    const add = (p: Photo) => {
      const k = p.url.split("?")[0];
      if (seen.has(k)) return;
      seen.add(k);
      list.push(p);
    };
    if (activity.imageUrl) add({ url: activity.imageUrl, credit: activity.imageAttribution ?? null });
    (extra ?? []).forEach(add);
    return list.slice(0, 3);
  }, [activity.imageUrl, activity.imageAttribution, extra]);
  const count = photos.length;
  const shown = photos[Math.min(index, Math.max(count - 1, 0))];

  // Keys, focus and page scroll while open
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "Escape") onClose();
      if (tag === "TEXTAREA" || tag === "INPUT" || count < 2) return;
      if (e.key === "ArrowRight") setIndex((i) => (i + 1) % count);
      if (e.key === "ArrowLeft") setIndex((i) => (i - 1 + count) % count);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count, onClose]);

  const located = !!activity.latitude && !!activity.longitude;
  const directions = located
    ? `https://www.google.com/maps/dir/?api=1&destination=${activity.latitude},${activity.longitude}${transit ? "&travelmode=transit" : ""}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${activity.title}, ${destination}`)}`;
  const facts = [activity.rating != null ? `Rated ${activity.rating}` : null, activity.price || null].filter(Boolean).join(", ");

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activity.title}
      className="fixed inset-0 z-[90] bg-white grid grid-rows-[60px_minmax(0,1fr)_auto] grid-cols-[minmax(0,1fr)] px-5 pb-5 md:px-12 md:pb-7 animate-card-enter overscroll-contain"
    >
      <div className="flex items-center justify-end">
        <button ref={closeRef} type="button" onClick={onClose} className="link-quiet text-[13px]">
          Close
        </button>
      </div>

      <div className="min-h-0 overflow-y-auto md:overflow-visible grid content-start gap-6 md:grid-cols-[minmax(0,1.7fr)_minmax(280px,1fr)] md:gap-14 md:content-stretch">
        <div className="h-[44vh] md:h-auto min-h-0 bg-surface-dim overflow-hidden">
          {shown ? (
            <img key={shown.url} src={sizedPhoto(shown.url, 1800)} alt={activity.title} className="w-full h-full object-cover animate-card-enter" />
          ) : extra === null ? (
            <div className="w-full h-full animate-pulse" aria-hidden="true" />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-brand-100 px-8 text-center font-display text-[30px] leading-tight text-ink-soft">
              {activity.title}
            </div>
          )}
        </div>
        <div className="md:self-center md:max-h-full md:overflow-y-auto">
          <p className="text-[14px] text-ink-muted tabular-nums">{timeSpan(activity.time)}</p>
          <h2 className="mt-2 font-display text-[32px] md:text-[40px] leading-[1.08] text-ink">{activity.title}</h2>
          <p className="mt-4 font-display text-[19px] md:text-[20px] leading-[1.5] text-ink-soft">{description ?? activity.description}</p>
          {facts && <p className="mt-4 text-[14px] text-ink-muted">{facts}</p>}
          <div className="mt-6 max-w-[520px]">
            <StopNote value={activity.note ?? ""} title={activity.title} onSave={onNoteChange} />
          </div>
          <a href={directions} target="_blank" rel="noopener noreferrer" className="link-quiet inline-block mt-6 text-[14px]">
            Directions
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 pt-4">
        <div className="min-w-0">
          {shown?.credit && (
            <UnsplashCredit
              photographerName={shown.credit.photographerName}
              photographerUrl={shown.credit.photographerUrl}
              className="!text-ink-muted !drop-shadow-none"
            />
          )}
        </div>
        {count > 1 && (
          <div className="flex gap-1.5" role="tablist" aria-label="Photos">
            {photos.map((p, i) => (
              <button
                key={p.url}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`Photo ${i + 1} of ${count}`}
                onClick={() => setIndex(i)}
                className={`w-14 h-10 md:w-[72px] md:h-[52px] overflow-hidden transition-opacity duration-300 ${i === index ? "opacity-100" : "opacity-45 hover:opacity-100"}`}
              >
                <img src={sizedPhoto(p.url, 200)} alt="" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

export default StopDetails;
