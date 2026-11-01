# CodeHaven design system

**Source:** the signup reference screenshot (`onlypipe.com/register`), captured 2026-10-31.
**Applies to:** every page in `apps/web` and the surfaces that follow it.

This is a build contract, not a mood board. Every colour, size and radius below is a token that
exists in `apps/web/src/styles/app.css`. If a page needs a value that is not here, the value is wrong
or the token is missing — do not inline a hex.

---

## 1. What the reference actually is

Reading the screenshot literally, before interpreting it:

- A **split screen**. Left panel roughly 55% of the width, right panel 45%.
- The left panel is a **single gradient**: bright lavender at the top, through vivid violet, to
  near-black at the bottom, with a soft white bloom at the top edge and a fine **grain** over all of
  it. It has large rounded corners and sits inset from the page edge.
- The left panel carries **brand, promise and progress**: a small mark plus wordmark, a large
  headline, one sentence of promise, and a **three-step vertical stepper**. The active step is a
  white pill; the others are dark translucent pills.
- The right panel is **near-black and quiet**: a centred heading, one line of supporting text, then
  the form, then a footer link.
- There is **one accent colour** (violet) and it lives only in the gradient. Everything on the form
  side is monochrome: white text, grey labels, near-black fields.
- The form is **two columns only for the name pair**; everything else is full width.
- The primary button is **white on black text** — the inverse of the page, which makes it the
  brightest thing on the form side.

What I deliberately do **not** copy: the macOS browser chrome and the grey desktop backdrop. That is
the capture frame, not the product. The inset card, its radius and its shadow are kept, because they
are what makes the two panels read as one object.

---

## 2. Principles

1. **One accent.** Violet appears in the gradient and in focus/active states. Nowhere else. A page
   with two accent colours has no accent.
2. **The inverse button is the only bright thing.** Primary actions are white-on-black. Secondary
   actions are outlined and dim. Nothing competes with the primary.
3. **Quiet chrome, loud content.** Frames, dividers, labels and helper text are all low-contrast
   greys. Content earns contrast.
4. **Every state says what happened and what to do next.** Empty, error and loading states are
   designed, not defaulted. This is the repository's own rule (`AGENTS.md` §2) applied to pixels.
5. **Dark only.** There is no light theme. The product is an IDE-adjacent tool; a light mode would be
   a second design system, not a toggle.

---

## 3. Colour

### Surfaces

| Token | Value | Use |
|---|---|---|
| `--bg` | `#08080a` | Page backdrop behind the card |
| `--card` | `#0b0b0d` | The auth card, the IDE window |
| `--surface` | `#111113` | Sidebar, raised panel |
| `--surface-2` | `#17171a` | Social buttons, inactive step pills |
| `--field` | `#141417` | Input backgrounds |
| `--field-hover` | `#191920` | Input hover |
| `--line` | `#26262b` | Input and card borders |
| `--line-strong` | `#33333a` | Hover borders, active dividers |

### Text

| Token | Value | Use |
|---|---|---|
| `--text` | `#f4f4f6` | Headings, primary button text, active step |
| `--text-2` | `#c9c9d1` | Field labels |
| `--text-3` | `#8a8a94` | Body, helper text, inactive step label |
| `--text-4` | `#63636d` | Placeholders, disabled, divider text |
| `--text-inverse` | `#0a0a0b` | Text on white surfaces |

### Accent

| Token | Value | Use |
|---|---|---|
| `--violet-100` | `#d6bcff` | Gradient top |
| `--violet-300` | `#b57bff` | Gradient upper |
| `--violet-500` | `#8b5cf6` | Focus ring, active icon, status dot |
| `--violet-700` | `#6d28d9` | Gradient middle |
| `--violet-900` | `#2e1065` | Gradient lower |
| `--violet-950` | `#12061f` | Gradient bottom, near the card colour |

### Semantic

| Token | Value | Use |
|---|---|---|
| `--danger` | `#f87171` | Errors, destructive action text |
| `--danger-bg` | `rgba(248,113,113,0.08)` | Error alert background |
| `--success` | `#4ade80` | Confirmation, "done" step badge |
| `--warning` | `#fbbf24` | Attention, never "wrong" |

**Contrast:** `--text` on `--card` is 17.9:1, `--text-3` on `--card` is 5.1:1, `--text-4` is used only
for placeholders and never for text a person must read. `--text` on `--violet-500` is 4.6:1 — white on
violet passes; grey on violet does not, so gradient panels use white text only.

### The gradient

```css
--brand-gradient:
  radial-gradient(120% 78% at 50% -8%, rgba(255,255,255,0.42) 0%, rgba(255,255,255,0) 58%),
  linear-gradient(180deg,
    #d6bcff 0%,
    #b57bff 12%,
    #8b5cf6 30%,
    #6d28d9 50%,
    #2e1065 72%,
    #12061f 90%,
    #08080a 100%);
```

Grain is a single inline SVG `feTurbulence` at `opacity: .16`, `mix-blend-mode: overlay`. It is a
`::after` layer, never a background image request.

---

## 4. Type

System stack, because the reference is San Francisco and because the repository ships no webfont:

```
-ui-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, "Helvetica Neue", Arial, sans-serif;
-ui-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
```

| Token | Size / line / weight / tracking | Use |
|---|---|---|
| `--t-display` | 40px / 1.1 / 600 / -0.025em | Brand headline in the gradient panel |
| `--t-h1` | 27px / 1.2 / 600 / -0.02em | Page heading ("Sign Up Account") |
| `--t-h2` | 17px / 1.3 / 600 / -0.01em | Section headings, card titles |
| `--t-body` | 14px / 1.55 / 400 | Body copy |
| `--t-small` | 13px / 1.5 / 400 | Supporting text, footers |
| `--t-label` | 12px / 1.4 / 500 | Field labels |
| `--t-micro` | 11px / 1.4 / 500 / 0.06em uppercase | IDE section headers, status bar |

Never go below 11px. Never use `font-weight: 700` — 600 is the heaviest weight in the system, because
600 against 400 is already a strong contrast at these sizes.

---

## 5. Space, radius, elevation

**Space scale:** `4 8 12 16 20 24 32 40 48 64` — only these.
Panel padding is `40px`, form gap is `20px`, label-to-input gap is `8px`.

**Radius**

| Token | Value | Use |
|---|---|---|
| `--r-xs` | 6px | Badges, small chips |
| `--r-sm` | 8px | Inputs, primary button |
| `--r-md` | 10px | Social buttons, step pills, IDE rows |
| `--r-lg` | 16px | Cards inside the IDE |
| `--r-xl` | 24px | The auth card, the IDE window |
| `--r-full` | 999px | Avatars, dots, count pills |

**Elevation** — two shadows only:

```css
--shadow-card: 0 1px 0 rgba(255,255,255,0.04) inset, 0 24px 60px rgba(0,0,0,0.55);
--shadow-pop:  0 12px 32px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.06);
```

The inset top highlight is what stops a black card from looking like a hole.

---

## 6. Components

### Button

| Variant | Height | Radius | Background | Text | Border |
|---|---|---|---|---|---|
| Primary | 48px | 8px | `--text` | `--text-inverse` | none |
| Social | 46px | 10px | `--surface-2` | `--text` | `--line` |
| Secondary | 40px | 8px | transparent | `--text-2` | `--line` |
| Danger | 40px | 8px | transparent | `--danger` | `rgba(248,113,113,0.3)` |

Hover: primary goes `#ffffff` and lifts 1px. Focus is always `0 0 0 2px var(--card), 0 0 0 4px
var(--violet-500)` — a ring with a gap, so it is visible on any background. Disabled is
`opacity: .45` and `cursor: not-allowed`.

### Field

Label 12px `--text-2` above the input, `8px` gap. Input 46px tall, `--field`, `1px solid --line`,
`--r-sm`, `12px 14px` padding, `--t-body`. Placeholder `--text-4`. Focus: border `--violet-500` plus
the ring. A hint sits `8px` below at `--t-small`/`--text-4`. An error replaces the hint, in `--danger`,
and the input border turns `--danger`.

**Never** put the label inside the input as a placeholder — the reference does not, and a placeholder
disappears exactly when a person needs it.

### Step pill (the stepper)

200px wide, 44px tall, `--r-md`, `8px` gap. Three states:

- **active** — background `--text`, text `--text-inverse`, badge is a filled black circle with white
  number.
- **done** — background `--surface-2`, text `--text-2`, badge is a green check.
- **todo** — background `rgba(255,255,255,0.05)`, text `--text-3`, badge is `rgba(255,255,255,0.08)`
  with a `--text-4` number.

The badge is 20px, `--r-full`, `--t-micro`. The pill is a `<li>`, and the active one carries
`aria-current="step"`.

### Divider with a word

A hairline on both sides, the word centred, `--t-small`, `--text-4`. Implemented with flex and two
`flex: 1` rules, never with a background image.

### Alert

`--r-sm`, `12px 14px`, `--t-small`, a 1px border in the semantic colour at 30% alpha, background at
8% alpha, and a leading icon. Errors are never red text on a black background without the container —
the container is what makes it read as a message rather than a label.

### Card (inside the IDE)

`--surface`, `--r-lg`, `1px solid --line`, `20px` padding, `--t-h2` title, `--t-small`/`--text-3` body.

### Badge

`--r-full`, `4px 8px`, `--t-micro`, background at 12% of its colour, text at full. Used for lane
state, role, and counts.

---

## 7. The auth shell

```
┌──────────────────────────────────────────────────────────┐
│  ┌────────────────────────┬─────────────────────────────┐│
│  │  gradient panel 55%    │   form panel 45%            ││
│  │  mark + wordmark       │   h1 + one line             ││
│  │  display headline      │   GitHub link (sign-in/up)  ││
│  │  one sentence          │   — or divider —            ││
│  │  stepper (3)           │   fields                    ││
│  │                        │   primary button            ││
│  │                        │   footer link               ││
│  └────────────────────────┴─────────────────────────────┘│
└──────────────────────────────────────────────────────────┘
```

- Card: `max-width: 1080px`, `min-height: 660px`, `--r-xl`, `--shadow-card`, `1px solid rgba(255,255,255,0.07)`,
  centred with `48px` page margin. Below `900px` it becomes one column and the gradient panel becomes a
  220px banner with the stepper moved into the form column.
- Gradient panel: `40px` padding, content vertically centred, `max-width: 300px` for the sentence.
- Form panel: `48px` horizontal padding, content centred in a `380px` column, `--card` background.
- The form panel scrolls independently when the viewport is short; the gradient panel does not.
- The provider row is one link, `46px`, full column width, `--ink-800` with a `1px --line` border and a
  16px mark; it sits above an `Or` divider and only on the two pages that are a way in (sign-in,
  sign-up). It is `data-native`: the answer to its `href` is a 302 to the provider, so the client
  router must let the browser leave.

---

## 8. The IDE shell (Cursor-like)

The reference is a web page; the product is an editor. The dashboards therefore borrow the **IDE
chrome** rather than the auth card, because a person who installs this already lives in one.

```
┌───────────────────────────────────────────────────────────────┐
│ ● ● ●   codehaven / acme-api            ⌘K   ⋯   ─  □  ×      │  title bar 38px
├────┬──────────────┬───────────────────────────────────────────┤
│    │              │  tab  tab  tab                            │  tabs 36px
│ ▣  │  sidebar     ├───────────────────────────────────────────┤
│ ⌕  │  260px       │                                           │
│ ⑂  │              │   editor / dashboard content              │
│ ◈  │              │                                           │
│ ⚙  │              │                                           │
├────┴──────────────┴───────────────────────────────────────────┤
│ ● Connected · 2 lanes · main            UTF-8   LF   TS   ✓   │  status bar 22px
└───────────────────────────────────────────────────────────────┘
```

| Part | Size | Colour |
|---|---|---|
| Window | `--r-xl`, `--shadow-card`, `1px solid --line` | `--card` |
| Title bar | 38px | `--surface` |
| Title bar left edge | — | **no traffic lights.** This is a web surface, not a native window; three fake dots implied window controls that do not exist. The bar starts with the breadcrumb. |
| Activity bar | 48px wide | `--surface`, icons `--text-4`, active `--text` + 2px `--violet-500` left rule |
| Sidebar | 260px | `--surface`, section header `--t-micro` uppercase `--text-4` |
| Tree row | 28px, `--r-xs` | hover `rgba(255,255,255,0.05)`, selected `rgba(255,255,255,0.08)` |
| Tabs | 36px | active `--card` with a 1px top `--violet-500`, inactive `--surface` `--text-3` |
| Editor | fills | `--card` |
| Status bar | 22px | `--surface`, `--t-micro` `--text-4`, one `--violet-500` dot |

**What is kept from Cursor:** the activity bar with a single active indicator, the dense 28px tree
rows, the tab strip that sits flush under the title bar, the 22px status bar with right-aligned
metadata, and the command-palette hint in the title bar.

**What is polished:** 8px gaps between regions instead of 1px hairlines everywhere, `--r-xs` on every
row so hover states read as pills, one accent used only for the active region, and no icon without a
label in its tooltip.

Icons are inline SVG at 16px, `stroke-width: 1.5`, `currentColor`. No icon font, no sprite request.

---

## 9. Motion

- Durations: `120ms` for hover, `180ms` for state change, `240ms` for a panel.
- Easing: `cubic-bezier(.2,.6,.2,1)`.
- Only `opacity`, `transform` and `background-color` animate. Never `height`, never `box-shadow`.
- `@media (prefers-reduced-motion: reduce)` sets every duration to `1ms`.
- A page never animates on load beyond a 180ms fade. A stepper that slides is fine; a page that flies
  in is not.

---

## 10. Accessibility rules that are not optional

- Every input has a `<label for>`. Every icon-only button has `aria-label`.
- Focus is visible on **every** interactive element, including the step pills and tree rows.
- State is never carried by colour alone: the active step also has `aria-current`, an error also has
  text and an icon, a lane badge also has a word.
- The gradient panel is decorative: `aria-hidden="true"` for the grain and bloom, and the headline
  inside it is real text for the reader.
- Body text is at least `--t-small` and `--text-3` on `--card`, which is 5.1:1.
- The page works at 200% zoom and at 320px width without horizontal scroll.

---

## 11. What not to do

- No second accent. No blue links, no green success buttons, no gradient buttons.
- No `700` weight, no letter-spacing on body text, no text below 11px.
- No border radius under 6px and none above 24px on a container.
- No icon-only action in a primary position.
- No inline hex in a page file. If a colour is needed, it is a token in this document first.
- No fake data in a component that will later be wired: a card that shows "3 lanes" must be passed
  three, or show its empty state.
