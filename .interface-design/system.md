# Gaia design system

Decisions are made; hold to them. Source of truth for values: `src/styles/palette.js`,
`tailwind.config.js` and the component classes in `src/app/globals.css`.

## Direction and feel

Editorial travel magazine (inspired by Kinfolk): white paper, black ink, the
destination photography carries all the colour. Calm, slow, confident. The UI
never competes with the photos.

- Serif display for questions, titles and option labels; compact grotesk for UI text.
- No UI colour except two warm tints: **sand** (selected backgrounds) and
  **terracotta** (map route, AI changes, the one accent), plus one
  **destination field**: a pale tone taken from the route's cover photo behind
  the itinerary title (see below).
- States are expressed by **lightness**, not coloured borders: resting 60% →
  hover 100% → selected 100% plus a marker or sand fill.
- No checkmarks, no text arrows (← › etc.), no emoji, no gradients (except a
  dark scrim behind text on photos, and the edge fade on inner scroll areas), no drop shadows.
- No visible scrollbars anywhere; inner scroll areas use `.scroll-fade` + `useScrollFade`
  (top/bottom edge fades only while there's more content that way).
- Square corners everywhere, pills and chips included. Nothing is round except loading spinners.

## Tokens

| Role | Value |
|---|---|
| Paper | `#ffffff` |
| Ink (text, primary actions, rules) | `#111111` (`brand-900`, `ink`) |
| Ink soft / muted / faint | `#333333` / `#6b6b6b` / `#bdbdbd` |
| Hairline | `#e8e8e8` (`line`), strong `#d9d9d9` |
| Surface (hover, skeletons) | `#f7f6f3` / dim `#f2f0ec` |
| Sand (selected) | `#e9e2d4`; lighter `#f3eee4` (`brand-100`), `#faf8f4` (`brand-50`) |
| Terracotta (accent) | `#a65a3a` (`brand-500`, `gold-500`) |

Fonts: `--font-display` Newsreader (weight 400 only, tracking -0.01em);
`--font-sans` Inter Tight.

## Type scale

- Question / page title: serif 44–48px, uppercase, line-height 1.04
- Section title: serif 22–30px, sentence case, black 1px rule underneath
- Card title: serif 20–22px (moving to 20px sentence case, see Pending)
- Option labels: serif 17–32px depending on prominence
- Body: sans 14–15px, line-height ~1.6
- Eyebrow (`.eyebrow`): sans 11px, uppercase, tracking 0.08em, `#6b6b6b`

## Depth and spacing

- Depth strategy: **flat**. Hierarchy from rules (1px ink for sections, hairline
  for rows), whitespace and type size. Floating layers (menus, popovers) get a
  hairline ring `0 0 0 1px #e8e8e8`, never a shadow.
- Spacing base 4px; generous vertical rhythm (24–40px between groups).

## Motion

- Easing: `cubic-bezier(0.25, 1, 0.5, 1)` (`ease-editorial`) for all UI motion.
- Durations: 0.35–0.6s for state changes, 0.55s for wizard slides, 0.7s for
  photo zoom (scale 1.04 max).
- Lozenge marker wipes in once (`clip-path`) on hover; static when selected; never loops.
- Respect `prefers-reduced-motion` (global rule in globals.css).

## Accessibility and polish (house rules)

- Keyboard focus: global `:focus-visible` outline, 1px ink, 3px offset. Underline
  fields use their ink underline instead. Never remove focus without a replacement.
- Transitions list their properties; never `transition: all`. Prefer
  `transform`/`opacity`; progress bars use `scaleX`, not `width`.
- Text actions instead of glyphs: "Previous", "Next", "Close", "Dismiss" in
  11px uppercase; no ‹ › × arrows or icon-only buttons without labels.
- Toasts: ink bar with a lozenge (errors: white with red text and "Error"), in a
  polite live region. No check or cross icons.
- Dates through `src/lib/format.ts` (Intl), not hand-typed month names.
- Placeholders show an example and end with "…".

## Component patterns

- **Primary button** (`.btn-ink`): black block, 48px h (40px compact), 0 32px pad,
  0 radius, sans 12px uppercase tracking 0.1em; hover opacity 0.75.
- **Quiet action** (`.link-quiet`): ink at 60% → 100% on hover. Back, Edit, Cancel.
- **Text field** (`.field-line`): underline only, 1px `rgba(17,17,17,.2)`,
  darker on hover, ink on focus. Hero fields use serif 26px centred.
- **Option** (`.pill-sand`): square, serif, no fill at rest, 6% ink on hover, sand when
  `aria-pressed`/`aria-checked`.
- **Chip** (`.chip-line`): square, serif, white with hairline ring `#e6e1d7`, sand on hover.
- **Press feedback**: `.btn-ink`, `.pill-sand`, `.chip-line` shrink to `scale(0.97)` on
  `:active`, 160ms `cubic-bezier(0.23, 1, 0.32, 1)`.
- **Lozenge option** (`.loz-opt` + `.loz-mk` + `.loz-tx`): the selected/current
  marker is a small filled diamond (`<Lozenge />`), 0.38em, wipes in from the left.
  Outline lozenge = "Save", filled = "Saved".
- **Photo gallery tile**: portrait 3:4, hover dims siblings to 40% and zooms the
  hovered photo; city serif uppercase + country eyebrow below; Unsplash credit on hover.
- **Interest tile**: square photo, greyscale at rest, colour returns on hover,
  full colour when selected (`src/data/interestPhotos.ts`).
- **Route card**: portrait 4:5 photo; meta "I · Classic · 5 days" (eyebrow);
  serif 20px sentence-case title, max 2 lines. Description (3 lines) and the
  Unsplash credit appear on the photo on hover/focus over a dark scrim; Save is a
  32px white square with a lozenge on the photo's top-left. AI titles are asked
  to be 2–5 words, sentence case, no city name (single_route_prompt.txt).
- **Composer** (Ask Gaia): sand-50 box, hairline ring `#e6e1d7` (ink on focus),
  2-row textarea, Ask button inside bottom-right (35% opacity when empty), hint
  "Enter to send · Shift + Enter for a new line". Suggestion chips above it are
  square outlined chips (`.chip-line`) that fill the box on click (they never send directly).
- **Missing photos**: stop photos search name + city → name → city + kind
  (`src/lib/stopPhotoSearch.ts`). If all miss: the stop shows a sand-100 panel with its
  name in serif. Route covers fall back to the theme's
  backup set (`src/data/routeCoverFallbacks.ts`), then a sand-100 panel with title.
- **Modal**: white panel, 40% black scrim, no radius, eyebrow + serif uppercase title.

## Voice

- A touch poetic, still plain: "Where will you wander?", "When do you set out?", "Unfolding the map", "Kept with your trips." One image per line at most; functional labels (Edit, Next, Email, Pace options) stay literal.

## Itinerary page (option C, trimmed)

Mockups: `.interface-design/mockups/route-page-clean.html` (the trimmed level is the built one; `route-page-c*.html` and `route-page-options.html` are the earlier rounds). One page scroll, phones included; the site header scrolls away.

- **Header** (`RouteHeader`): All routes / Save on top, then the title (68px uppercase, 42px phones) with "Lisbon, December 10 to 12" on the right, on the destination field (`lib/photoTone.ts`, sand `#f3eee4` fallback). The cover runs underneath as a full-width band (38vh, 34vh phones). No lede, no highlights.
- **Columns**: xl+ index 200px | story | map 320px (gap 56px); md–xl story | map 280px with day tabs over the story; phones the story alone with day tabs.
- **Index** (xl, sticky top 28px): "I, Thu 10" per day; only the day being read opens to its stops, the stop being read marked with a 7px lozenge. "Edit trip" and "Ask Gaia" below. **Day tabs** (below xl, sticky top 0, white): days plus Edit; the current day ink with a lozenge.
- **Day**: numeral 62px + the day's name (34px serif, from the AI, e.g. "The old town") over the date in 14px muted. Old trips whose titles look like "Arrival Day in Lisbon" show the date as the name. No rule under the heading; 128px between days.
- **Stop**: start time (14px muted), name (32px lead / 28px others, serif), the AI's one-sentence description (18px serif), the traveller's note in italic when there is one. The day's first stop has a 16:9 photo above; the rest sit photo-left (46%) / text-right. Missing photo: sand-100 panel with the name. Rating, price, the longer description, more photos and Directions live in the stop's details.
- **Between stops**: one 14px muted line, no rule: the way there ("6 min walk", "about 20 min by transit"), and with at least 30 minutes free, "Lunch, then a 6 min walk" (gap overlapping 13:00–13:30) or "Time to yourself, then …".
- **Stop details** (`StopDetails`, full screen, white): photo left (thumbnails and credit under it), right: full time, name 40px, the longer description, "Rated 4.8, €10", the note field ("Add a note…", italic), Directions (Google Maps, transit when chosen). Close / Esc; arrow keys change photo. Opened from the photo or the name.
- **Map** (sticky top 28px, min(420px, 56vh)), Mapbox `quiet` mode: shop, transit and road-name labels hidden, zoom buttons only; stops are small ink lozenges, the stop being read a 16px terracotta lozenge with its name on a white tag that opens toward the map's middle. Shows the whole trip above day I, then the day being read with its terracotta route line. "Larger map" opens it full screen (`MapOverlay`, with Directions for the day). Clicking a stop scrolls the page to it. Phones: a fixed bar at the bottom ("Day I, 3 stops" · Open map) opens the full-screen map.
- **Editing**: the stops fold into rows (time, 84px photo, name, Edit / Remove), so a drag is short; a sand bar sticks at the top ("Drag a stop to move it, even into another day" · Undo · Discard · Done). Dropping re-times the day ("Times adjusted"). Add a stop sits under each day's rows. The day being read stays in view when switching modes.
- **Ask Gaia** at the end of the story (28–32px title, chips, composer).
- **Photo hovers**: normal hand cursor; the photo drifts ~4% closer (1.1s); nothing is ever written over a photo.
- **Stop photos** (`lib/stopPhotoSearch.ts`): accents are folded before searching ("São Jorge" → "sao jorge"); results whose slug or description hold the name's first word (or its kind, e.g. castle) come first; three candidates per stop so stops in one route never share a photo; only the photo used gets Unsplash's download ping.
- **Travel times** (`lib/travelTimes.ts`, Mapbox Directions, every day at once via `useTripRoutes`): walk ≤ 20 min → "N min walk"; self-drive → "N min drive"; else "about N min by transit" (drive × 1.3 + 8, rounded to 5). Transit is an estimate; Mapbox has no transit routing.

## Phones

- Route list fills the screen (no preferences sidebar); under the title, "Paris, Dec 10 — Dec 11" with a Change trip link back to the planner.
- Itinerary: the page scrolls as a whole under sticky day tabs; the map is a fixed bar at the bottom that opens full screen.
- Header: Log in only for guests (the log-in page links to sign up); tighter gaps, never wraps.

## Sidebar

- Expandable rows (sidebar "Change place or dates", "Getting around, arrival times"): ink-soft text with a faint underline and a thin 11px plus that turns into a minus when open.
