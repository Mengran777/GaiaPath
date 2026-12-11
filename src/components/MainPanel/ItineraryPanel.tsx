// src/components/MainPanel/ItineraryPanel.tsx
"use client";

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { DragDropContext, Droppable, Draggable, DropResult } from "@hello-pangea/dnd";
import { DayItinerary, Activity } from "../../types/itinerary";
import Lozenge from "../UI/Lozenge";
import { retimeDay } from "@/lib/retime";
import type { Leg } from "@/lib/travelTimes";
import StopDetails, { sizedPhoto, timeSpan } from "./StopDetails";
import UnsplashCredit from "../UI/UnsplashCredit";
import { useScrollFade } from "@/lib/useScrollFade";
import { Loader2 } from "lucide-react";

// ── Props ──────────────────────────────────────────────────────────────────────

/** Where the reader is: the day and stop that have reached the middle of the screen */
export interface ReadingSpot {
  day: number | null;
  index: number | null;
}

interface ItineraryPanelProps {
  itinerary: DayItinerary[];
  routeId?: string;
  destination?: string;
  transportationModes?: string[];
  userId?: string | null;
  onSave?: (itinerary: DayItinerary[]) => void;
  isSaving?: boolean;
  /** Every change to the itinerary, so the session keeps edits even without "Done" */
  onDraftChange?: (itinerary: DayItinerary[]) => void;
  /** A stop picked on the map: bring it into view (nonce makes repeat clicks count) */
  focusStop?: { name: string; latitude: number; longitude: number; nonce: number } | null;
  /** The day and stop being read changed, so the map can follow */
  onReadingChange?: (spot: ReadingSpot) => void;
  /** Travel between consecutive stops, keyed by legKey(from, to) */
  legs?: Map<string, Leg>;
  /** The route's name and the ways out, shown at the top of the list */
  intro?: {
    title: string;
    subtitle?: string;
    onBack: () => void;
    isFavorite?: boolean;
    onToggleFavorite?: () => void;
  };
  /** A stop's small map was clicked: open the full map at that day */
  onOpenMap?: (day: number) => void;
}

const ROMAN = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII","XIII","XIV","XV"];
const toRoman = (n: number) => ROMAN[n - 1] ?? String(n);

// "2027-05-14" -> "Friday, May 14"; anything unparseable is shown as-is
const formatDayDate = (date: string) => {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return date;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
};

// "2027-05-14" -> "Fri 14"
const shortDay = (date: string) => {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return date;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${d.getDate()}`;
};

/**
 * The day's own name ("The old town"), when the route has a usable one. Trips
 * made before day names existed carry titles like "Arrival Day in Lisbon":
 * those show the date alone.
 */
const dayName = (d: DayItinerary): string | null => {
  const t = d.title?.trim();
  if (!t || t.length > 40) return null;
  if (/\bday\s*\d|\barrival\b|\bdeparture\b|\bday (in|of)\b|^day\b/i.test(t)) return null;
  return t;
};

/** Key for the travel between two stops (by coordinates, so edits keep it right) */
export const legKey = (a: { latitude?: number; longitude?: number }, b: { latitude?: number; longitude?: number }) =>
  `${a.latitude},${a.longitude}>${b.latitude},${b.longitude}`;

// "09:30-12:00" -> { start: 570, end: 720 } (minutes); missing parts are null
const span = (time?: string) => {
  const [s, e] = (time ?? "").split(/\s*[-–]\s*/);
  const mins = (t?: string) => {
    const m = t?.match(/(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  return { start: mins(s), end: mins(e) };
};
const startTime = (time?: string) => (time ?? "").split(/\s*[-–]\s*/)[0];

/**
 * The quiet line between two stops: the way there, and free time when there is
 * at least half an hour of it ("Lunch, then a 6 min walk").
 */
function betweenStops(a: Activity, b: Activity, leg: Leg | null | undefined): string | null {
  const way = leg?.label ?? null;
  const end = span(a.time).end;
  const start = span(b.time).start;
  const free = end != null && start != null ? start - end - (leg?.minutes ?? 0) : 0;
  if (free >= 30 && end != null && start != null) {
    const what = end <= 13 * 60 + 30 && start >= 13 * 60 ? "Lunch" : "Time to yourself";
    return way ? `${what}, then ${/^\d/.test(way) ? `a ${way}` : way}` : what;
  }
  return way;
}

// Returned by POST /api/modify-itinerary — matches the ItineraryPanel-side
// application logic in handleAiSubmit below.
interface ModifyOperation {
  type: "replace" | "add";
  day: number;
  activityIndex?: number;
  activity: Activity;
}

interface TouchedInfo {
  wasActivity: Activity | null; // null for "add" operations — nothing to revert to but removal
  addedByAI: boolean;
}

// Quick-start prompts for the AI composer — each is a complete, directly
// submittable request (the model picks which day/activity fits best).
const AI_SUGGESTIONS = [
  { label: "Fewer steps", prompt: "Too much walking — swap something for a relaxed spot" },
  { label: "More local tables", prompt: "Add more local food stops" },
  { label: "Somewhere quieter", prompt: "Feels too crowded — find quieter alternatives" },
];

// ── StopMap: the day around one stop ─────────────────────────────────────────────
// A still map (Mapbox Static Images) centred on the stop, with the day's way between
// stops and its numbered stops drawn over it, so a page of many stops costs no
// live maps. Clicking it opens the full map.

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
const WORLD = 512; // Mapbox static maps use 512px tiles

// Web Mercator position at zoom 0, in pixels
const project = (lat: number, lon: number): [number, number] => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [((lon + 180) / 360) * WORLD, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD];
};
const hasPlace = (a: Activity) => !!a.latitude && !!a.longitude;

const StopMap: React.FC<{ stops: Activity[]; index: number; onOpen: () => void }> = ({ stops, index, onOpen }) => {
  const ref = useRef<HTMLButtonElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = Math.min(1280, Math.round(el.clientWidth));
      const h = Math.min(1280, Math.round(el.clientHeight));
      // a new picture only when the size changes noticeably
      setSize((p) => (w > 0 && h > 0 && (!p || Math.abs(p.w - w) > 24 || Math.abs(p.h - h) > 24) ? { w, h } : p));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const here = stops[index];
  const view = useMemo(() => {
    if (!size || !here || !hasPlace(here)) return null;
    const c = project(here.latitude!, here.longitude!);
    const placed = stops.map((a, i) => ({ i, p: hasPlace(a) ? project(a.latitude!, a.longitude!) : null }));
    // close enough to show the whole day around this stop, never closer than a street
    let zoom = 15;
    for (const { p } of placed) {
      if (!p) continue;
      const dx = Math.abs(p[0] - c[0]), dy = Math.abs(p[1] - c[1]);
      if (dx > 0) zoom = Math.min(zoom, Math.log2((size.w / 2 - 34) / dx));
      if (dy > 0) zoom = Math.min(zoom, Math.log2((size.h / 2 - 34) / dy));
    }
    zoom = Math.max(11, Math.floor(zoom * 4) / 4);
    const k = 2 ** zoom;
    const at = (p: [number, number]) => [(p[0] - c[0]) * k + size.w / 2, (p[1] - c[1]) * k + size.h / 2] as const;
    const marks = placed.filter((m) => m.p).map((m) => ({ i: m.i, xy: at(m.p!) }));
    const url = `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${here.longitude!.toFixed(5)},${here.latitude!.toFixed(5)},${zoom}/${size.w}x${size.h}@2x?access_token=${MAPBOX_TOKEN}&logo=false&attribution=false`;
    return { url, marks };
  }, [size, stops, here]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-label="Open the map"
      className="group/map relative block w-full h-full overflow-hidden bg-[#f4f4f2] text-left"
    >
      {view && MAPBOX_TOKEN ? (
        <>
          <img
            src={view.url}
            alt=""
            loading="lazy"
            className="absolute inset-0 w-full h-full object-cover grayscale-[0.6] transition-transform duration-[1400ms] ease-editorial group-hover/map:scale-[1.02]"
          />
          <svg className="absolute inset-0 w-full h-full" viewBox={`0 0 ${size!.w} ${size!.h}`} aria-hidden="true">
            {view.marks.length > 1 && (
              <polyline
                points={view.marks.map((m) => m.xy.join(",")).join(" ")}
                fill="none"
                stroke="#a65a3a"
                strokeWidth="1.6"
                strokeOpacity="0.85"
              />
            )}
            {view.marks.map((m) => {
              const on = m.i === index;
              return (
                <g key={m.i} transform={`translate(${m.xy[0]} ${m.xy[1]})`}>
                  <circle r={on ? 13 : 11} fill={on ? "#111" : "#fff"} stroke="#111" strokeWidth="1" />
                  <text
                    textAnchor="middle"
                    dy="0.36em"
                    fontSize={on ? 13 : 12}
                    fill={on ? "#fff" : "#111"}
                    style={{ fontFamily: "var(--font-display), serif" }}
                  >
                    {m.i + 1}
                  </text>
                </g>
              );
            })}
          </svg>
          <span className="absolute right-2 bottom-1.5 text-[9px] text-ink-muted">© Mapbox © OpenStreetMap</span>
        </>
      ) : (
        <span className="absolute inset-0 flex items-center justify-center px-6 text-center text-[13px] text-ink-muted">
          {here && !hasPlace(here) ? "Not on the map yet" : ""}
        </span>
      )}
    </button>
  );
};

// ── ListRow: one stop in the list on the left ─────────────────────────────────────
// Photo, time and name; Edit and Remove come up under the pointer. The whole row
// drags, even into another day. The hairline at its foot fills as the stop is read.

interface ListRowProps {
  activity: Activity;
  rowKey: string;
  on: boolean;
  enriching: boolean;
  isRemoving: boolean;
  isDragging: boolean;
  onGo: () => void;
  onEdit: () => void;
  onRemove: () => void;
  aiBadgeText?: string;
  onUndoAiChange?: () => void;
  aiWasLine?: string;
}

const ListRow: React.FC<ListRowProps> = ({
  activity, rowKey, on, enriching, isRemoving, isDragging, onGo, onEdit, onRemove, aiBadgeText, onUndoAiChange, aiWasLine,
}) => (
  <div
    data-row={rowKey}
    className={`group/row relative grid grid-cols-[10px_76px_minmax(0,1fr)_auto] gap-x-3.5 items-center py-3 cursor-grab active:cursor-grabbing border-b border-line bg-white transition-[opacity,transform] duration-[400ms] ease-editorial
      ${isRemoving ? "opacity-0 -translate-x-5" : ""} ${isDragging ? "outline outline-1 outline-ink" : ""}`}
  >
    {/* the grip: says the row can be dragged */}
    <svg
      width="10"
      height="16"
      viewBox="0 0 10 16"
      aria-hidden="true"
      className={`transition-colors duration-300 ${isDragging ? "text-ink" : "text-ink-faint group-hover/row:text-ink-muted"}`}
    >
      {[2, 8].map((x) => [3, 8, 13].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.25" fill="currentColor" />))}
    </svg>
    <button type="button" onClick={onGo} tabIndex={-1} aria-hidden="true" className="block aspect-[4/3] overflow-hidden bg-surface-dim">
      {activity.imageUrl ? (
        <img
          src={sizedPhoto(activity.imageUrl, 240)}
          alt=""
          loading="lazy"
          className={`w-full h-full object-cover transition-[filter,opacity] duration-700 ease-editorial ${
            on ? "" : "grayscale-[1] sepia-[.18] opacity-75 group-hover/row:opacity-100"
          }`}
        />
      ) : enriching ? (
        <span className="block w-full h-full animate-pulse" />
      ) : (
        <span className="block w-full h-full bg-brand-100" />
      )}
    </button>
    <button type="button" onClick={onGo} aria-current={on ? "true" : undefined} className="min-w-0 text-left">
      {aiBadgeText && <span className="block eyebrow !text-gold-500">{aiBadgeText}</span>}
      <span className={`block text-[12px] tabular-nums transition-colors duration-500 ${on ? "text-ink" : "text-ink-faint"}`}>
        {startTime(activity.time)}
      </span>
      <span className={`block mt-px font-display text-[19px] leading-[1.25] transition-colors duration-500 ${on ? "text-ink" : "text-ink-muted group-hover/row:text-ink"}`}>
        {activity.title}
      </span>
      {aiWasLine && <span className="block mt-0.5 text-[12px] text-ink-muted line-through">Was: {aiWasLine}</span>}
    </button>
    <span className="flex flex-col items-end gap-0.5 text-[12px] opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity duration-300">
      {onUndoAiChange && (
        <button type="button" onClick={onUndoAiChange} className="link-quiet">{aiWasLine ? "Undo change" : "Remove"}</button>
      )}
      <button type="button" onClick={onEdit} className="link-quiet">Edit</button>
      {!onUndoAiChange && <button type="button" onClick={onRemove} className="link-quiet">Remove</button>}
    </span>
    <span data-prog aria-hidden="true" className="absolute left-0 -bottom-px h-px w-full bg-ink origin-left scale-x-0" />
  </div>
);

// ── StopSection: one stop, read in full on the right ─────────────────────────────

interface StopSectionProps {
  day: DayItinerary;
  index: number;
  enriching: boolean;
  legs?: Map<string, Leg>;
  onOpen: () => void;
  onOpenMap: () => void;
}

const StopSection: React.FC<StopSectionProps> = ({ day, index, enriching, legs, onOpen, onOpenMap }) => {
  const a = day.activities[index];
  const prev = day.activities[index - 1];
  const next = day.activities[index + 1];
  const fromPrev = prev ? legs?.get(legKey(prev, a))?.label : null;
  const toNext = next ? legs?.get(legKey(a, next))?.label : null;
  return (
    <article
      id={`stop-${day.day}-${index}`}
      data-stop={`${day.day}:${index}`}
      className="rv scroll-mt-6"
    >
      <div className="grid gap-2.5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:h-[min(60vh,600px)]">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`More about ${a.title}`}
          className="rv-photo relative block overflow-hidden bg-surface-dim aspect-[4/3] lg:aspect-auto"
        >
          {a.imageUrl ? (
            <img
              data-drift
              src={sizedPhoto(a.imageUrl, 1600)}
              alt={a.title}
              loading="lazy"
              className="absolute left-0 top-[-8%] w-full h-[116%] object-cover will-change-transform"
            />
          ) : enriching ? (
            <span className="block w-full h-full animate-pulse" aria-hidden="true" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center bg-brand-100 px-8 text-center font-display text-[28px] leading-tight text-ink-soft">
              {a.title}
            </span>
          )}
        </button>
        <div className="rv-map aspect-[4/3] lg:aspect-auto">
          <StopMap stops={day.activities} index={index} onOpen={onOpenMap} />
        </div>
      </div>
      {a.imageAttribution && (
        <UnsplashCredit
          photographerName={a.imageAttribution.photographerName}
          photographerUrl={a.imageAttribution.photographerUrl}
          className="mt-2 !text-ink-muted !drop-shadow-none"
        />
      )}

      <div className="mt-7 lg:grid lg:grid-cols-[minmax(0,1fr)_260px] lg:gap-14">
        <div>
          <p data-r style={{ "--r": 0 } as React.CSSProperties} className="eyebrow">{timeSpan(a.time)}</p>
          <h3 data-r style={{ "--r": 1 } as React.CSSProperties} className="mt-3 max-w-[16ch] font-display text-[34px] md:text-[46px] xl:text-[54px] leading-[1.02] tracking-[-0.015em] text-ink">
            {a.title}
          </h3>
          {a.description && (
            <p data-r style={{ "--r": 2 } as React.CSSProperties} className="mt-4 max-w-[38ch] font-display text-[19px] md:text-[21px] leading-[1.5] text-ink-soft">
              {a.description}
            </p>
          )}
          {a.note && (
            <p data-r style={{ "--r": 3 } as React.CSSProperties} className="mt-3.5 max-w-[38ch] font-display italic text-[18px] leading-[1.5] text-ink-muted">
              <span className="sr-only">Your note: </span>{a.note}
            </p>
          )}
          <button data-r style={{ "--r": 3 } as React.CSSProperties} type="button" onClick={onOpen} className="mt-5 link-quiet text-[13px]">
            More photos, and your note
          </button>
        </div>
        {(a.rating || a.price || fromPrev || toNext) && (
          <dl data-r style={{ "--r": 3 } as React.CSSProperties} className="mt-8 lg:mt-1 text-[13px] border-t border-ink">
            {a.rating ? <div className="flex justify-between gap-4 py-2.5 border-b border-line"><dt className="text-ink-muted">Rating</dt><dd>{a.rating}</dd></div> : null}
            {a.price ? <div className="flex justify-between gap-4 py-2.5 border-b border-line"><dt className="text-ink-muted">Entry</dt><dd>{a.price}</dd></div> : null}
            {fromPrev ? <div className="flex justify-between gap-4 py-2.5 border-b border-line"><dt className="text-ink-muted">From {prev!.title}</dt><dd className="whitespace-nowrap">{fromPrev}</dd></div> : null}
            {toNext ? <div className="flex justify-between gap-4 py-2.5 border-b border-line"><dt className="text-ink-muted">Then {next!.title}</dt><dd className="whitespace-nowrap">{toNext}</dd></div> : null}
          </dl>
        )}
      </div>
    </article>
  );
};

// ── ActivityForm ───────────────────────────────────────────────────────────────

interface LocationHit {
  name: string;
  displayName: string;
  lat: number;
  lon: number;
}

function parseTimePreset(time: string): {
  preset: "morning" | "afternoon" | "evening" | "custom" | null;
  customStart: string;
  customEnd: string;
} {
  if (!time) return { preset: null, customStart: "09:00", customEnd: "12:00" };
  if (time === "08:00-12:00") return { preset: "morning", customStart: "08:00", customEnd: "12:00" };
  if (time === "12:00-17:00") return { preset: "afternoon", customStart: "12:00", customEnd: "17:00" };
  if (time === "17:00-21:00") return { preset: "evening", customStart: "17:00", customEnd: "21:00" };
  const m = time.match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/);
  if (m) return { preset: "custom", customStart: m[1], customEnd: m[2] };
  return { preset: "custom", customStart: "09:00", customEnd: "12:00" };
}

interface ActivityFormProps {
  onSubmit: (activity: Activity, locationName: string) => void;
  onCancel: () => void;
  initialActivity?: Activity;
  isEditing?: boolean;
}

const ActivityForm: React.FC<ActivityFormProps> = ({
  onSubmit,
  onCancel,
  initialActivity,
  isEditing = false,
}) => {
  const initTime = parseTimePreset(initialActivity?.time ?? "");
  const [title, setTitle] = useState(initialActivity?.title ?? "");
  const [description, setDescription] = useState(initialActivity?.description ?? "");
  const [timePreset, setTimePreset] = useState<"morning" | "afternoon" | "evening" | "custom" | null>(initTime.preset);
  const [customStart, setCustomStart] = useState(initTime.customStart);
  const [customEnd, setCustomEnd] = useState(initTime.customEnd);
  const [price, setPrice] = useState(initialActivity?.price ?? "");

  const TIME_PRESETS = {
    morning:   { label: "08:00 – 12:00", value: "08:00-12:00" },
    afternoon: { label: "12:00 – 17:00", value: "12:00-17:00" },
    evening:   { label: "17:00 – 21:00", value: "17:00-21:00" },
  } as const;
  const getTimeValue = () => {
    if (!timePreset) return "";
    if (timePreset === "custom") return `${customStart}-${customEnd}`;
    return TIME_PRESETS[timePreset].value;
  };
  const getTimeLabel = () => {
    if (!timePreset) return "";
    if (timePreset === "custom") return `${customStart} – ${customEnd}`;
    return TIME_PRESETS[timePreset].label;
  };
  const [locationQuery, setLocationQuery] = useState("");
  const [selectedLocationName, setSelectedLocationName] = useState("");
  const [suggestions, setSuggestions] = useState<LocationHit[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [loadingLoc, setLoadingLoc] = useState(false);
  const [lat, setLat] = useState(initialActivity?.latitude ?? 0);
  const [lon, setLon] = useState(initialActivity?.longitude ?? 0);
  const locWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (locWrapperRef.current && !locWrapperRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (locationQuery.trim().length < 2) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    const timer = setTimeout(async () => {
      setLoadingLoc(true);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(locationQuery)}&limit=5`,
          { headers: { Accept: "application/json", "User-Agent": "GaiaPath-TravelApp/1.0" } }
        );
        const data = await res.json();
        const hits: LocationHit[] = data.slice(0, 5).map((item: any) => ({
          name: item.name || item.display_name.split(",")[0],
          displayName: item.display_name,
          lat: parseFloat(item.lat),
          lon: parseFloat(item.lon),
        }));
        setSuggestions(hits);
        setShowSuggestions(hits.length > 0);
      } catch {
        /* silent */
      } finally {
        setLoadingLoc(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [locationQuery]);

  const handleSelectLocation = (hit: LocationHit) => {
    setLocationQuery(hit.name);
    setSelectedLocationName(hit.name);
    setLat(hit.lat);
    setLon(hit.lon);
    setShowSuggestions(false);
    setSuggestions([]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSubmit(
      {
        title: title.trim(),
        description: description.trim(),
        time: getTimeValue(),
        price: price.trim() || undefined,
        latitude: lat,
        longitude: lon,
        imageUrl: initialActivity?.imageUrl,
      },
      selectedLocationName
    );
  };

  const hasCoords = (initialActivity?.latitude ?? 0) !== 0 || (initialActivity?.longitude ?? 0) !== 0;

  return (
    <form
      onSubmit={handleSubmit}
      onClick={(e) => e.stopPropagation()}
      className="my-2 px-5 pt-4 pb-5 bg-brand-50"
    >
      <p className="eyebrow mb-2">{isEditing ? "Edit stop" : "Add a stop"}</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
        <div className="sm:col-span-2">
          <label htmlFor="af-title" className="eyebrow block">Name</label>
          <input
            id="af-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Visit the Eiffel Tower…"
            name="stop-name"
            autoComplete="off"
            required
            className="field-line font-display text-[20px]"
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="af-desc" className="eyebrow block">Description</label>
          <input
            id="af-desc"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional short description"
            className="field-line text-[15px]"
          />
        </div>

        <div className="sm:col-span-2">
          <p className="eyebrow mb-1">Time</p>
          <div className="flex flex-wrap gap-0.5">
            {([
              { key: "morning", label: "Morning" },
              { key: "afternoon", label: "Afternoon" },
              { key: "evening", label: "Evening" },
              { key: "custom", label: "Custom" },
            ] as const).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={timePreset === key}
                onClick={() => setTimePreset(timePreset === key ? null : key)}
                className="pill-sand text-[15px] !px-3 !py-1"
              >
                {label}
              </button>
            ))}
          </div>
          {timePreset === "custom" && (
            <div className="mt-2 flex items-center gap-3 max-w-xs">
              <input type="time" value={customStart} onChange={(e) => setCustomStart(e.target.value)} aria-label="Start time" className="field-line text-sm" />
              <span className="text-ink-muted text-sm flex-shrink-0">to</span>
              <input type="time" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} aria-label="End time" className="field-line text-sm" />
            </div>
          )}
          {timePreset && <p className="mt-1.5 text-xs text-ink-muted">{getTimeLabel()}</p>}
        </div>

        <div>
          <label htmlFor="af-price" className="eyebrow block">Price</label>
          <input
            id="af-price"
            type="text"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="Free, or €10"
            className="field-line text-[15px]"
          />
        </div>

        <div ref={locWrapperRef} className="relative">
          <label htmlFor="af-loc" className="eyebrow block">Location</label>
          <div className="relative">
            <input
              id="af-loc"
              type="text"
              value={locationQuery}
              onChange={(e) => {
                setLocationQuery(e.target.value);
                setSelectedLocationName("");
                if (!isEditing) { setLat(0); setLon(0); }
              }}
              placeholder={isEditing ? "Search to change the place" : "Search a place"}
              className="field-line text-[15px] pr-7"
            />
            {loadingLoc && (
              <Loader2 size={14} className="absolute right-0 top-1/2 -translate-y-1/2 animate-spin text-ink-muted" aria-hidden="true" />
            )}
            {selectedLocationName && !loadingLoc && (
              <Lozenge className="absolute right-1 top-1/2 -translate-y-1/2 w-[8px] h-[8px] text-ink" />
            )}
          </div>
          {isEditing && hasCoords && !selectedLocationName && (
            <p className="mt-1 text-xs text-ink-muted">
              Current place saved ({initialActivity!.latitude!.toFixed(4)}, {initialActivity!.longitude!.toFixed(4)})
            </p>
          )}
          {isEditing && <p className="mt-1 text-xs text-ink-muted">Changing the place refreshes the photo and description.</p>}
          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute z-50 mt-1 w-full bg-white shadow-lg max-h-48 overflow-y-auto">
              {suggestions.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => handleSelectLocation(s)}
                  className="w-full text-left px-3 py-2.5 hover:bg-brand-50 transition-colors border-b border-line last:border-b-0"
                >
                  <span className="block font-display text-[16px] text-ink">{s.name}</span>
                  <span className="block text-xs text-ink-muted truncate">{s.displayName}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-6 mt-6">
        <button type="submit" disabled={!title.trim()} className="btn-ink !h-10 !px-6">
          {isEditing ? "Save changes" : "Add stop"}
        </button>
        <button type="button" onClick={onCancel} className="link-quiet text-[13px]">
          Cancel
        </button>
      </div>
    </form>
  );
};

// ── Main Panel ─────────────────────────────────────────────────────────────────
// The trip as one page. On the left, the list of every stop (always editable) with
// Ask Gaia at its foot; it holds still on wide screens. On the right, each day opens
// with its numeral and each stop follows in full: photo, a small map, the words.
// As the page scrolls, the list lights the stop being read.

const ItineraryPanel: React.FC<ItineraryPanelProps> = ({
  itinerary,
  destination = "",
  transportationModes = [],
  userId,
  onSave,
  isSaving = false,
  onDraftChange,
  focusStop,
  onReadingChange,
  legs,
  intro,
  onOpenMap,
}) => {
  const transit = transportationModes.includes("public_transport");
  const [localItinerary, setLocalItinerary] = useState<DayItinerary[]>(itinerary);
  const [removingKeys, setRemovingKeys] = useState<Set<string>>(new Set());
  const [undoStack, setUndoStack] = useState<{
    dayNumber: number;
    index: number;
    activity: Activity;
  }[]>([]);
  const [addingDay, setAddingDay] = useState<number | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [enrichingKeys, setEnrichingKeys] = useState<Set<string>>(new Set());
  const panelRef = useRef<HTMLDivElement>(null);

  // AI-modify state: which activities the AI composer has touched this edit
  // session (keyed by "day:currentTitle"), plus the composer's own UI state.
  const [touched, setTouched] = useState<Map<string, TouchedInfo>>(new Map());
  const [aiInput, setAiInput] = useState("");
  const askInputRef = useRef<HTMLTextAreaElement>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatusText, setAiStatusText] = useState("");
  const [aiError, setAiError] = useState<string | null>(null);

  // The stop open full screen
  const [details, setDetails] = useState<{ day: number; index: number } | null>(null);
  // Where the reader is (drives the index, the day tabs and the map)
  const [reading, setReading] = useState<ReadingSpot>({ day: null, index: null });

  // Sync when itinerary prop changes
  useEffect(() => {
    setLocalItinerary(itinerary);
    setRemovingKeys(new Set());
    setDetails(null);
    setUndoStack([]);
    setAddingDay(null);
    setEditingKey(null);
    setEnrichingKeys(new Set());
    setTouched(new Map());
    setAiInput("");
    setAiError(null);
  }, [itinerary]);

  // The stop being read: the last one whose top has passed 42% of the screen. Its
  // row in the list fills its hairline as the stop scrolls by, and each photo
  // drifts a little inside its frame.
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const root = panelRef.current;
      if (!root) return;
      const line = window.innerHeight * 0.42;
      let cur: HTMLElement | null = null;
      let frac = 0;
      root.querySelectorAll<HTMLElement>("[data-stop]").forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.top <= line) { cur = el; frac = Math.min(1, Math.max(0, (line - b.top) / (b.height + window.innerHeight * 0.16))); }
      });
      const key = (cur as HTMLElement | null)?.dataset.stop ?? null;
      root.querySelectorAll<HTMLElement>("[data-row]").forEach((r) => {
        const bar = r.querySelector<HTMLElement>("[data-prog]");
        if (bar) bar.style.transform = `scaleX(${r.dataset.row === key ? frac : 0})`;
      });
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        root.querySelectorAll<HTMLElement>("img[data-drift]").forEach((img) => {
          const b = img.parentElement!.getBoundingClientRect();
          if (b.bottom < 0 || b.top > window.innerHeight) return;
          img.style.transform = `translateY(${((b.top + b.height / 2 - window.innerHeight / 2) / window.innerHeight) * -6}%)`;
        });
      }
      const [day, index] = key ? key.split(":").map(Number) : [null, null];
      setReading((prev) => (prev.day === day && prev.index === index ? prev : { day, index }));
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [localItinerary]);

  useEffect(() => {
    onReadingChange?.(reading);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading]);

  // Map marker clicked: bring that stop into view
  useEffect(() => {
    if (!focusStop) return;
    for (const day of localItinerary) {
      const i = day.activities.findIndex(
        (a) => a.title === focusStop.name && a.latitude === focusStop.latitude && a.longitude === focusStop.longitude
      );
      if (i >= 0) {
        document.getElementById(`stop-${day.day}-${i}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusStop?.nonce]);

  // Drag end
  const handleDragEnd = (result: DropResult) => {
    const { source, destination } = result;
    if (!destination) return;
    if (
      source.droppableId === destination.droppableId &&
      source.index === destination.index
    )
      return;

    const next = localItinerary.map((d) => ({ ...d, activities: [...d.activities] }));
    const srcDay = next.find((d) => `day-${d.day}` === source.droppableId);
    const dstDay = next.find((d) => `day-${d.day}` === destination.droppableId);
    if (!srcDay || !dstDay) return;

    const sameDay = srcDay === dstDay;
    const dstBefore = [...dstDay.activities];
    const [moved] = srcDay.activities.splice(source.index, 1);
    dstDay.activities.splice(destination.index, 0, moved);

    // Re-time the day the stop landed in: its original start times are the
    // slots, each stop keeps its duration (see lib/retime.ts)
    dstDay.activities = retimeDay(dstDay.activities, sameDay ? dstBefore : [...dstBefore, moved]);

    setLocalItinerary(next);
    setRetimedDay(dstDay.day);
  };

  // Brief "Times adjusted" note on the day that was re-timed
  const [retimedDay, setRetimedDay] = useState<number | null>(null);
  useEffect(() => {
    if (retimedDay === null) return;
    const t = setTimeout(() => setRetimedDay(null), 3200);
    return () => clearTimeout(t);
  }, [retimedDay]);

  const AI_STATUS_MESSAGES = ["Reading your itinerary…", "Checking real places nearby…", "Working out the details…"];

  const handleAiSubmit = useCallback(async (promptText: string) => {
    const text = promptText.trim();
    if (!text || aiBusy) return;

    setAiBusy(true);
    setAiError(null);
    let statusIdx = 0;
    setAiStatusText(AI_STATUS_MESSAGES[0]);
    const statusInterval = setInterval(() => {
      statusIdx = (statusIdx + 1) % AI_STATUS_MESSAGES.length;
      setAiStatusText(AI_STATUS_MESSAGES[statusIdx]);
    }, 1400);

    try {
      const response = await fetch("/api/modify-itinerary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          destination,
          currentItinerary: localItinerary,
          modificationRequest: text,
          userId,
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to modify itinerary.");
      }

      const data: { summary: string; operations: ModifyOperation[] } = await response.json();

      const nextItinerary = localItinerary.map((d) => ({ ...d, activities: [...d.activities] }));
      const nextTouched = new Map(touched);

      for (const op of data.operations) {
        const day = nextItinerary.find((d) => d.day === op.day);
        if (!day || !op.activity) continue;

        if (op.type === "replace" && typeof op.activityIndex === "number") {
          const old = day.activities[op.activityIndex];
          if (!old) continue;
          day.activities[op.activityIndex] = op.activity;
          nextTouched.set(`${op.day}:${op.activity.title}`, { wasActivity: old, addedByAI: false });
        } else if (op.type === "add") {
          day.activities.push(op.activity);
          nextTouched.set(`${op.day}:${op.activity.title}`, { wasActivity: null, addedByAI: true });
        }
      }

      setLocalItinerary(nextItinerary);
      setTouched(nextTouched);
      setAiInput("");

      // New or swapped-in stops arrive without a photo: find one on Unsplash
      for (const op of data.operations) {
        if (!op.activity || op.activity.imageUrl) continue;
        const { day, activity } = op;
        const enrichKey = `${day}:${activity.title}`;
        setEnrichingKeys((prev) => new Set(prev).add(enrichKey));
        fetch("/api/activity-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: activity.title, destination }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((img) => {
            if (!img?.imageUrl) return;
            setLocalItinerary((prev) =>
              prev.map((d) =>
                d.day !== day
                  ? d
                  : {
                      ...d,
                      activities: d.activities.map((a) =>
                        a.title === activity.title && !a.imageUrl
                          ? { ...a, imageUrl: img.imageUrl, imageAttribution: img.imageAttribution ?? undefined }
                          : a
                      ),
                    }
              )
            );
          })
          .catch(() => {})
          .finally(() =>
            setEnrichingKeys((prev) => {
              const next = new Set(prev);
              next.delete(enrichKey);
              return next;
            })
          );
      }
    } catch (error: any) {
      setAiError(error.message || "Something went wrong — try rephrasing your request.");
    } finally {
      clearInterval(statusInterval);
      setAiBusy(false);
      setAiStatusText("");
    }
  }, [aiBusy, destination, localItinerary, touched, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reverts just this one AI change (swap back, or remove an AI addition),
  // leaving every other AI edit and manual edit untouched.
  const handleUndoTouch = useCallback((key: string, dayNumber: number) => {
    const info = touched.get(key);
    if (!info) return;

    setLocalItinerary((prev) =>
      prev.map((d) => {
        if (d.day !== dayNumber) return d;
        if (info.addedByAI) {
          return { ...d, activities: d.activities.filter((a) => `${dayNumber}:${a.title}` !== key) };
        }
        return {
          ...d,
          activities: d.activities.map((a) =>
            `${dayNumber}:${a.title}` === key && info.wasActivity ? info.wasActivity : a
          ),
        };
      })
    );
    setTouched((prev) => {
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
  }, [touched]);

  const handleAddActivity = useCallback((dayNumber: number, activity: Activity, locationName: string) => {
    setLocalItinerary((prev) =>
      prev.map((d) =>
        d.day === dayNumber ? { ...d, activities: [...d.activities, activity] } : d
      )
    );
    setAddingDay(null);
    setEditingKey(null);

    // Background enrichment: image + description
    const enrichKey = `${dayNumber}:${activity.title}`;
    setEnrichingKeys((prev) => new Set(prev).add(enrichKey));
    const userHasDescription = !!activity.description?.trim();

    Promise.all([
      fetch("/api/activity-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: activity.title, destination, locationName }),
      })
        .then((r) => r.json())
        .catch(() => ({ imageUrl: null })),

      userHasDescription
        ? Promise.resolve({ description: null })
        : fetch("/api/generate-activity-description", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: activity.title, locationName }),
          })
            .then((r) => r.json())
            .catch(() => ({ description: null })),
    ])
      .then(([imgData, descData]) => {
        const imageUrl: string | null = imgData?.imageUrl ?? null;
        const imageAttribution = imgData?.imageAttribution ?? null;
        const description: string | null = descData?.description ?? null;

        if (imageUrl || (!userHasDescription && description)) {
          setLocalItinerary((prev) =>
            prev.map((d) => {
              if (d.day !== dayNumber) return d;
              return {
                ...d,
                activities: d.activities.map((a) =>
                  a.title === activity.title && a.time === activity.time
                    ? {
                        ...a,
                        ...(imageUrl ? { imageUrl, imageAttribution } : {}),
                        ...(!userHasDescription && description ? { description } : {}),
                      }
                    : a
                ),
              };
            })
          );
        }
      })
      .finally(() => {
        setEnrichingKeys((prev) => {
          const next = new Set(prev);
          next.delete(enrichKey);
          return next;
        });
      });
  }, [destination]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveActivity = useCallback((
    dayNumber: number,
    index: number,
    activity: Activity,
    locationName: string,
  ) => {
    setLocalItinerary((prev) =>
      prev.map((d) => {
        if (d.day !== dayNumber) return d;
        const acts = [...d.activities];
        acts[index] = activity;
        return { ...d, activities: acts };
      })
    );
    setEditingKey(null);

    if (!locationName) return;

    const enrichKey = `${dayNumber}:${activity.title}`;
    setEnrichingKeys((prev) => new Set(prev).add(enrichKey));
    const userHasDescription = !!activity.description?.trim();

    Promise.all([
      fetch("/api/activity-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: activity.title, destination, locationName }),
      })
        .then((r) => r.json())
        .catch(() => ({ imageUrl: null })),

      userHasDescription
        ? Promise.resolve({ description: null })
        : fetch("/api/generate-activity-description", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: activity.title, locationName }),
          })
            .then((r) => r.json())
            .catch(() => ({ description: null })),
    ])
      .then(([imgData, descData]) => {
        const imageUrl: string | null = imgData?.imageUrl ?? null;
        const description: string | null = descData?.description ?? null;

        if (imageUrl || (!userHasDescription && description)) {
          setLocalItinerary((prev) =>
            prev.map((d) => {
              if (d.day !== dayNumber) return d;
              return {
                ...d,
                activities: d.activities.map((a) =>
                  a.title === activity.title && a.time === activity.time
                    ? {
                        ...a,
                        ...(imageUrl ? { imageUrl } : {}),
                        ...(!userHasDescription && description ? { description } : {}),
                      }
                    : a
                ),
              };
            })
          );
        }
      })
      .finally(() => {
        setEnrichingKeys((prev) => {
          const next = new Set(prev);
          next.delete(enrichKey);
          return next;
        });
      });
  }, [destination]); // eslint-disable-line react-hooks/exhaustive-deps

  // Undo last deletion
  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const { dayNumber, index, activity } = undoStack[undoStack.length - 1];
    setLocalItinerary((prev) =>
      prev.map((d) => {
        if (d.day !== dayNumber) return d;
        const acts = [...d.activities];
        acts.splice(index, 0, activity);
        return { ...d, activities: acts };
      })
    );
    setUndoStack((prev) => prev.slice(0, -1));
  }, [undoStack]);

  // Detect whether localItinerary differs from the original itinerary prop.
  // Compares full content so edits to time/description/price also count.
  const hasChanges = useMemo(
    () => JSON.stringify(localItinerary) !== JSON.stringify(itinerary),
    [localItinerary, itinerary]
  );

  // Keep the session copy in step with every edit (drag, remove, edit, AI),
  // so leaving and coming back shows the edited trip even without "Done"
  useEffect(() => {
    if (hasChanges) onDraftChange?.(localItinerary);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localItinerary]);

  // The traveller's note on one stop
  const handleNoteChange = (dayNumber: number, activityIndex: number, note: string) => {
    setLocalItinerary((prev) =>
      prev.map((d) =>
        d.day === dayNumber
          ? {
              ...d,
              activities: d.activities.map((a, i) => {
                if (i !== activityIndex) return a;
                const next = { ...a };
                if (note) next.note = note;
                else delete next.note;
                return next;
              }),
            }
          : d
      )
    );
  };

  // Remove activity
  const handleRemoveActivity = (dayNumber: number, activityIndex: number) => {
    const day = localItinerary.find((d) => d.day === dayNumber);
    if (day) {
      setUndoStack((prev) => [
        ...prev,
        { dayNumber, index: activityIndex, activity: day.activities[activityIndex] },
      ]);
    }
    const key = `${dayNumber}-${activityIndex}`;
    setRemovingKeys((prev) => new Set(prev).add(key));
    setTimeout(() => {
      setLocalItinerary((prev) =>
        prev.map((d) =>
          d.day === dayNumber
            ? { ...d, activities: d.activities.filter((_, i) => i !== activityIndex) }
            : d
        )
      );
      setRemovingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 300);
  };


  const goTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const opened = details ? localItinerary.find((d) => d.day === details.day)?.activities[details.index] : undefined;
  const stopCount = localItinerary.reduce((n, d) => n + d.activities.length, 0);
  const activeKey = reading.day != null && reading.index != null ? `${reading.day}:${reading.index}` : null;

  const save = () => { if (hasChanges && onSave) onSave(localItinerary); };
  const discard = () => {
    setLocalItinerary(itinerary);
    setTouched(new Map());
    setUndoStack([]);
    setEditingKey(null);
    setAddingDay(null);
    setToast(null);
  };

  // Removing a stop says so for a moment, with a way back
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // The list follows the page: the row being read stays in view
  const listEl = useRef<HTMLDivElement | null>(null);
  const fadeRef = useScrollFade<HTMLDivElement>();
  const listRef = useCallback((el: HTMLDivElement | null) => { listEl.current = el; fadeRef(el); }, [fadeRef]);
  useEffect(() => {
    const box = listEl.current;
    if (!box || !activeKey || box.scrollHeight <= box.clientHeight) return;
    const row = box.querySelector<HTMLElement>(`[data-row="${activeKey}"]`);
    if (!row) return;
    const rb = row.getBoundingClientRect(), bb = box.getBoundingClientRect();
    if (rb.top < bb.top + 140 || rb.bottom > bb.bottom - 160) {
      box.scrollTo({ top: box.scrollTop + rb.top - bb.top - bb.height * 0.4, behavior: "smooth" });
    }
  }, [activeKey]);

  // Sections come into view: the photo is uncovered, the map and the words rise
  useEffect(() => {
    const root = panelRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }),
      { rootMargin: "0px 0px -12% 0px" }
    );
    root.querySelectorAll(".rv:not(.in)").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [localItinerary]);

  const aiBox = (
    <section aria-labelledby="ask-gaia-title" className="group/ask lg:flex-shrink-0 mt-16 lg:mt-0 border-t border-ink pt-3.5 pb-6 bg-white">
      <div className="flex items-baseline justify-between">
        <h2 id="ask-gaia-title" className="font-display text-[20px] text-ink">Ask Gaia</h2>
        <span className="eyebrow">Reshape this trip</span>
      </div>
      {/* The ideas open while the box has focus; they fill it, they don't send */}
      <div className="grid grid-rows-[0fr] group-focus-within/ask:grid-rows-[1fr] transition-[grid-template-rows] duration-500 ease-editorial">
        <div className="overflow-hidden flex flex-wrap gap-1.5 group-focus-within/ask:pt-2.5">
          {AI_SUGGESTIONS.map((s) => (
            <button
              key={s.label}
              type="button"
              disabled={aiBusy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { setAiInput(s.prompt); askInputRef.current?.focus(); }}
              className="px-2.5 py-1 text-[12px] text-ink-muted ring-1 ring-inset ring-line hover:text-ink hover:ring-ink transition-[color,box-shadow] duration-300 disabled:opacity-50"
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2.5 flex items-end gap-3 bg-brand-50 ring-1 ring-inset ring-[#e6e1d7] focus-within:ring-ink transition-[box-shadow] duration-300 px-3 py-2.5">
        <label htmlFor="ask-gaia-input" className="sr-only">Your request</label>
        <textarea
          ref={askInputRef}
          id="ask-gaia-input"
          value={aiInput}
          onChange={(e) => setAiInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (aiInput.trim()) handleAiSubmit(aiInput);
            }
          }}
          disabled={aiBusy}
          rows={2}
          placeholder="Make Day II’s afternoon slower…"
          name="ask-gaia"
          autoComplete="off"
          className="flex-1 bg-transparent border-none outline-none focus-visible:outline-none resize-none text-[14px] leading-[1.5] text-ink placeholder:text-[#8a8a8a] disabled:opacity-60"
        />
        <button
          type="button"
          disabled={aiBusy || !aiInput.trim()}
          onClick={() => handleAiSubmit(aiInput)}
          className="btn-ink !h-8 !px-4 disabled:!opacity-30 disabled:cursor-default"
        >
          Ask
        </button>
      </div>
      <p role="status" className="mt-2 min-h-[18px] flex items-center gap-2 text-[12px] text-ink-muted">
        {aiBusy && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
        {aiBusy ? aiStatusText : aiError ? <span className="text-red-700">{aiError}</span> : ""}
      </p>
    </section>
  );

  return (
    <div ref={panelRef} className="lg:grid lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)] lg:gap-14 xl:gap-[72px]">
      {/* ── The list: holds still on wide screens while the stops scroll by ── */}
      <aside aria-label="This trip" className="lg:sticky lg:top-0 lg:self-start lg:h-screen lg:flex lg:flex-col">
        <div ref={listRef} className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto scroll-fade pt-2 lg:pt-6 lg:pb-[30vh]">
          {intro && (
            <>
              <div className="flex justify-between text-[13px]">
                <button type="button" onClick={intro.onBack} className="link-quiet">All routes</button>
                {intro.onToggleFavorite && (
                  <button type="button" onClick={intro.onToggleFavorite} aria-pressed={intro.isFavorite} className="link-quiet">
                    {intro.isFavorite ? "Saved" : "Save"}
                  </button>
                )}
              </div>
              {intro.subtitle && <p className="eyebrow mt-8">{intro.subtitle}</p>}
              <h1 className="mt-2.5 font-display text-[34px] lg:text-[36px] leading-[1.06] tracking-[-0.012em] text-ink">{intro.title}</h1>
              <p className="mt-2.5 text-[13px] text-ink-muted">
                {localItinerary.length} {localItinerary.length === 1 ? "day" : "days"}, {stopCount} {stopCount === 1 ? "stop" : "stops"}
              </p>
            </>
          )}

          {hasChanges && (
            <div className="sticky top-0 z-10 mt-6 flex items-center gap-4 px-3.5 py-2.5 bg-brand-100 text-[13px] animate-card-enter">
              <span className="mr-auto text-ink">Changes not saved yet</span>
              <button type="button" onClick={discard} className="link-quiet">Discard</button>
              <button type="button" onClick={save} disabled={isSaving} className="btn-ink !h-8 !px-4">
                {isSaving ? "Saving…" : "Save"}
              </button>
            </div>
          )}

          <DragDropContext onDragEnd={handleDragEnd}>
            {localItinerary.map((d) => {
              const name = dayName(d);
              const dayOn = reading.day === d.day;
              return (
                <section key={d.day} className="mt-10">
                  <button
                    type="button"
                    onClick={() => goTo(`day-section-${d.day}`)}
                    className="w-full flex items-baseline justify-between gap-4 pb-2.5 border-b border-ink text-left"
                  >
                    <span className={`font-display text-[21px] leading-[1.15] transition-colors duration-500 ${dayOn ? "text-ink" : "text-ink-muted hover:text-ink"}`}>
                      {toRoman(d.day)}, {name ?? shortDay(d.date)}
                    </span>
                    <span className="eyebrow whitespace-nowrap">
                      {retimedDay === d.day ? <span role="status">Times adjusted</span> : shortDay(d.date)}
                    </span>
                  </button>
                  <Droppable droppableId={`day-${d.day}`}>
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`transition-colors duration-300 ${snapshot.isDraggingOver ? "bg-brand-50" : ""}`}
                      >
                        {d.activities.length === 0 && (
                          <div className="py-3.5 pl-[114px] text-[13px] text-ink-faint border-b border-line">Drop a stop here</div>
                        )}
                        {d.activities.map((a, i) => {
                          const editKey = `${d.day}:${i}`;
                          const touchKey = `${d.day}:${a.title}`;
                          const touchInfo = touched.get(touchKey);
                          return (
                            <React.Fragment key={`${d.day}-${a.title}-${i}`}>
                              <Draggable draggableId={`${d.day}-${a.title}-${i}`} index={i}>
                                {(p, s) => (
                                  <div ref={p.innerRef} {...p.draggableProps} {...p.dragHandleProps} aria-label={`${a.title}, ${startTime(a.time)}. Drag to move`}>
                                    <ListRow
                                      activity={a}
                                      rowKey={editKey}
                                      on={activeKey === editKey}
                                      enriching={enrichingKeys.has(touchKey)}
                                      isRemoving={removingKeys.has(`${d.day}-${i}`)}
                                      isDragging={s.isDragging}
                                      onGo={() => goTo(`stop-${d.day}-${i}`)}
                                      onEdit={() => { setEditingKey(editKey === editingKey ? null : editKey); setAddingDay(null); }}
                                      onRemove={() => { handleRemoveActivity(d.day, i); setToast(`Removed ${a.title}`); }}
                                      aiBadgeText={touchInfo ? (touchInfo.addedByAI ? "Added by Gaia" : "Changed by Gaia") : undefined}
                                      aiWasLine={touchInfo && !touchInfo.addedByAI && touchInfo.wasActivity ? `${touchInfo.wasActivity.title}, ${startTime(touchInfo.wasActivity.time)}` : undefined}
                                      onUndoAiChange={touchInfo ? () => handleUndoTouch(touchKey, d.day) : undefined}
                                    />
                                  </div>
                                )}
                              </Draggable>
                              {editingKey === editKey && (
                                <ActivityForm
                                  isEditing
                                  initialActivity={a}
                                  onSubmit={(updated, locName) => handleSaveActivity(d.day, i, updated, locName)}
                                  onCancel={() => setEditingKey(null)}
                                />
                              )}
                            </React.Fragment>
                          );
                        })}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                  {addingDay === d.day ? (
                    <ActivityForm
                      onSubmit={(activity, locationName) => handleAddActivity(d.day, activity, locationName)}
                      onCancel={() => setAddingDay(null)}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setAddingDay(d.day); setEditingKey(null); }}
                      className="mt-3 ml-[114px] font-display text-[16px] text-ink-faint hover:text-ink transition-colors duration-500"
                    >
                      Add a stop
                    </button>
                  )}
                </section>
              );
            })}
          </DragDropContext>
        </div>
        {aiBox}
      </aside>

      {/* ── The stops, read in full as the page scrolls ── */}
      <div className="min-w-0 mt-16 lg:mt-0 lg:pt-6 pb-[30vh]">
        {localItinerary.length === 0 ? (
          <p className="text-ink-muted py-8">Nothing planned here yet.</p>
        ) : (
          localItinerary.map((d, di) => {
            const name = dayName(d);
            return (
              <React.Fragment key={d.day}>
                <header
                  id={`day-section-${d.day}`}
                  data-day-section={d.day}
                  className={`rv scroll-mt-6 ${di === 0 ? "pb-[10vh]" : "pt-[14vh] pb-[10vh]"}`}
                >
                  <p data-r style={{ "--r": 0 } as React.CSSProperties} className="font-display text-[84px] lg:text-[120px] leading-[0.8] tracking-[-0.02em] text-ink">
                    {toRoman(d.day)}
                  </p>
                  <h2 data-r style={{ "--r": 1 } as React.CSSProperties} className="mt-5 font-display text-[32px] lg:text-[40px] leading-[1.1] text-ink">
                    {name ?? formatDayDate(d.date)}
                  </h2>
                  <p data-r style={{ "--r": 2 } as React.CSSProperties} className="mt-2.5 eyebrow">
                    {formatDayDate(d.date)}, {d.activities.length} {d.activities.length === 1 ? "stop" : "stops"}
                  </p>
                </header>
                {d.activities.map((a, i) => {
                  const next = d.activities[i + 1];
                  const line = next ? betweenStops(a, next, legs?.get(legKey(a, next))) : null;
                  return (
                    <React.Fragment key={`${a.title}-${i}`}>
                      <StopSection
                        day={d}
                        index={i}
                        enriching={enrichingKeys.has(`${d.day}:${a.title}`)}
                        legs={legs}
                        onOpen={() => setDetails({ day: d.day, index: i })}
                        onOpenMap={() => onOpenMap?.(d.day)}
                      />
                      {next && (
                        <p className="flex items-center gap-3.5 py-[8vh] text-[13px] text-ink-muted">
                          <span className="w-12 h-px bg-ink-faint" aria-hidden="true" />
                          {line ? (/\bmin\b/.test(line) ? `${line} to ${next.title}` : `${line}, then ${next.title}`) : `Then ${next.title}`}
                        </p>
                      )}
                    </React.Fragment>
                  );
                })}
              </React.Fragment>
            );
          })
        )}
      </div>

      {toast && (
        <div role="status" className="fixed right-5 lg:right-12 bottom-7 z-40 flex items-center gap-5 bg-ink text-white px-[18px] py-2.5 text-[13px] animate-card-enter">
          <span>{toast}</span>
          {undoStack.length > 0 && (
            <button type="button" onClick={() => { handleUndo(); setToast(null); }} className="underline underline-offset-[3px]">
              Undo
            </button>
          )}
        </div>
      )}

      {opened && details && (
        <StopDetails
          activity={opened}
          destination={destination}
          transit={transit}
          onNoteChange={(note) => handleNoteChange(details.day, details.index, note)}
          onClose={() => setDetails(null)}
        />
      )}
    </div>
  );
};

export default ItineraryPanel;
