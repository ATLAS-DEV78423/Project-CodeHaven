# UI for every surface — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the UI for all 31 surfaces — 27 web routes and 4 editor surfaces — in `design/studio`, using the six component libraries and the design skills the owner supplied, without letting six libraries produce six visual dialects.

**Architecture:** The studio stays a Vite + React + Tailwind app outside the pnpm workspace. Each of the six libraries gets **one narrow job** (§3) so they cannot compete: Kokonut UI carries the product-domain surfaces, Magic UI the motion and emphasis primitives, React Bits the interactive set pieces, Bklit UI every chart, Motion every transition, GSAP two timelines. A single `system/compat.css` maps each library's CSS variables onto the tokens in `docs/design/design-system.md`, so a vendored component inherits our palette rather than shipping its own.

**Tech Stack:** React 19, Vite 8, Tailwind 4 (`@theme` tokens), Motion 14, GSAP 3, lucide-react, plus vendored source from Magic UI, Kokonut UI, React Bits and Bklit UI. Tests: `vitest` + `renderToStaticMarkup` (no jsdom, no testing-library).

**Spec:** `docs/superpowers/specs/2026-10-31-web-front-door-design.md` (the 27 routes and their backend status) and `docs/design/design-system.md` (every token, the stepper's three states, the editor frame's measurements).

---

## Global Constraints

- **No inline hex.** Every colour is a token from `design-system.md`. A vendored component's hardcoded colours are replaced with `var(--color-*)` in `system/compat.css`, never in the page.
- **One accent.** `violet-500` marks the active region and nothing else. A page with two accents has no accent.
- **Weight ceiling is 600.** No `font-weight: 700` anywhere, including vendored components.
- **Radius range is 6–24px.** A vendored component asking for `rounded-3xl` (24px) is at the ceiling; anything larger is clamped.
- **Every interactive element is keyboard reachable, has a visible focus ring** (`.ring-focus`, gap ring), and an accessible name. Icon-only controls need `aria-label`.
- **State is never colour alone.** A step has `aria-current`, an error has text and an icon, a lane badge has a word.
- **`prefers-reduced-motion: reduce` sets every duration to 1ms**, including GSAP timelines (`gsap.globalTimeline.timeScale()` is not enough — pass `duration: 0` when `matchMedia` reports reduce).
- **Auth copy may not be more helpful than the API.** `register` answers `201 {registered:true}` for a taken email exactly as for a fresh one; sign-in collapses every failure into one 401. A page that says "that email is already registered" is a defect, not a nicety.
- **Vendored components keep their MIT attribution header** and record `source: <repo>/<path>@<sha>` in the header comment.
- **A component file is at most 200 lines.** Past that it is doing two jobs.
- **No page reports done on a render test alone.** The gate is `vitest run` green **and** a headless-Chrome screenshot read back and corrected (§8).

---

## 0. Preconditions

The four copy-paste libraries must be on disk before Task 1, because every vendoring step copies out of them. Clone them once, shallow, into a gitignored directory beside the studio:

```bash
cd design/studio
mkdir -p .vendor-src && cd .vendor-src
git clone --depth 1 --quiet https://github.com/magicuidesign/magicui.git
git clone --depth 1 --quiet https://github.com/DavidHDev/react-bits.git
git clone --depth 1 --quiet https://github.com/kokonut-labs/kokonutui.git
git clone --depth 1 --quiet https://github.com/bklit/bklit-ui.git
cd ../..
printf '\n# Vendored library sources: cloned on demand, never committed.\ndesign/studio/.vendor-src/\n' >> ../../.gitignore
```

Verify each landed: `ls .vendor-src` lists four directories. `motion` and `gsap` need no clone — they are npm packages and already installed.

Every `cp` below reads from `.vendor-src/`. If a path inside a repository differs from the one written here, locate the file rather than guessing:

```bash
find .vendor-src/magicui -name "border-beam.tsx" -not -path "*/node_modules/*"
```

---

## 1. What the libraries actually are

Verified by cloning each repository on 2026-10-31. This is not what their READMEs claim; it is what is in the tree.

| Library | What it is | How it installs | Its real deps | Risk |
|---|---|---|---|---|
| **Kokonut UI** | ~90 copy-paste `.tsx` components, many AI-native | Copy the file | `lucide-react`, `motion/react`, `cn` | **Low** — nothing else |
| **Magic UI** | ~95 registry components | Copy the file (or `shadcn add`) | `cva`, `clsx`, `tailwind-merge`, `motion`, some `@radix-ui/*`, `cmdk` | Low–medium |
| **React Bits** | ~49 `.jsx` + `.css` animated components | Copy both files | `@hugeicons/react`, `@hugeicons/core-free-icons`, some `gsap` | Medium — second CSS dialect |
| **Bklit UI** | Charts as a **workspace package**, not copy-paste | **Vendor the package source** | `@base-ui/react`, `@bklitui/icons`, `@number-flow/react`, `d3-array`, `d3-geo`, `d3-sankey`, `d3-scale`, `d3-shape`, `topojson-client`, `motion` | **High** — `@bklitui/ui` returns 404 on npm (`0.0.0`) |
| **Motion** | Animation engine | `npm i motion` — **already installed** | none | None |
| **GSAP** | Animation engine | `npm i gsap` — **already installed** | none | None |

**Skills.** `taste-skill` (installed at `~/.workbuddy-ai/skills/taste-skill`) supplies the app-screen rules: type set larger, whole fields of colour, no ornament without substance. `impeccable` (installed) supplies `critique` and `audit` — run `impeccable audit` on a page before calling it done. `ui-ux-pro-max` has **no `SKILL.md`** (only `skill.json`), so it cannot load as a skill; its palette and font-pairing data are read directly from `src/ui-ux-pro-max/data/` when a token decision is unclear.

---

## 2. File structure

```
design/studio/
  src/
    components/
      kokonut/            vendored; attribution header kept
        ai-agent-lanes.tsx          lane board (session surface)
        ai-diff-review.tsx          incoming changes (CP6.9)
        ai-tool-approval.tsx        the launch approval gate
        ai-memory.tsx               memory review queue (CP7)
        ai-context-meter.tsx        context preview budget
        ai-model-selector.tsx       provider picker per lane
        ai-message-queue.tsx        queued lane events
        ai-prompt.tsx               lane prompt composer
        status-island.tsx           status bar
        notification-stack.tsx      notifications (CP7)
        search-dialog.tsx           ⌘K palette
        metric-card.tsx             dashboard stats
        team-selector.tsx           workspace + member picker
        slide-to-confirm.tsx        destructive confirm
        copy-toast.tsx              invitation link copy
        avatar-picker.tsx           profile step
      magicui/
        border-beam.tsx  shimmer-button.tsx  number-ticker.tsx
        animated-list.tsx  file-tree.tsx  blur-fade.tsx
        animated-circular-progress-bar.tsx
      reactbits/
        Stepper.tsx + Stepper.css   onboarding progress (replaces ui/Stepper)
        SpotlightCard.tsx + .css    stat cards
        GlassIcons.tsx + .css       activity bar
      bklit/
        charts/{line-chart,area-chart,sparkline,gauge-chart,heatmap-chart,sankey-chart,stat-card-line,stat-card-area}.tsx
        lib/{utils,series}.ts
    system/
      compat.css          library variables → our tokens
      motion.ts           shared durations, easings, reduced-motion guard
      library.ts          re-exports with our defaults (radius, weight, tone)
    ui/                   our primitives (existing: Button, Field, Alert, Badge, CodeInput, Stepper, Wordmark)
    layouts/              AuthShell, IdeShell (existing)
    pages/                31 surfaces
  test/
    render.tsx            renderToStaticMarkup helper
    pages.test.tsx        one describe per surface
    components.test.tsx   vendored-component contract tests
```

**Why `components/<lib>/` and not `components/`:** a vendored file is a dependency, not our code. Keeping the folder name is how a reviewer knows it may be replaced wholesale by a newer upstream file without reading it. `system/library.ts` is the only place a page imports from, so a library swap is one file.

---

## 3. Library roles — the decision that prevents incoherence

Six libraries with default styling produce six dialects: Kokonut's `rounded-2xl` glass, Magic UI's gradients, React Bits' `--stepper-tile` variables, Bklit's chart chrome. The rule below is what makes them one product.

| Library | Owns | May not be used for |
|---|---|---|
| **Kokonut UI** | Product-domain surfaces: lanes, diffs, approvals, memory, context, notifications, status, selectors, palettes | Decorative effects; charts |
| **Magic UI** | Motion and emphasis: beams, shimmer, tickers, reveal, file tree, progress rings | Layout; anything that carries state |
| **React Bits** | Interactive set pieces where the interaction *is* the feature: the onboarding stepper, card spotlight, activity icons | Anything repeated more than ~6 times on a page |
| **Bklit UI** | Every chart, without exception | Anything that is not a chart |
| **Motion** | All enter/exit, layout, and shared-element transitions | Scroll-driven timelines (GSAP's job) |
| **GSAP** | Exactly two things: the onboarding stepper's timeline, and FLIP reordering of the lane list | Everything else |

**Consequence to accept:** if a surface wants an effect that is not in its assigned library, it does not get the effect. That is the price of one dialect.

---

## 4. Phase 0 — foundation

Each phase ends with a running, reviewable app. Phase 0 produces no page but every later task depends on it.

### Task 1: Install the library dependencies and the test runner

**Files:**
- Modify: `design/studio/package.json`
- Create: `design/studio/vitest.config.ts`

**Interfaces:**
- Produces: `npm test` runs `vitest run`; `@hugeicons/react`, `cva`, `cmdk`, the `@radix-ui/*` subset, and the `d3-*` set resolve.

- [ ] **Step 1: Install the dependency set**

```bash
cd design/studio
npm install --no-audit --no-fund class-variance-authority cmdk \
  @hugeicons/react @hugeicons/core-free-icons \
  @radix-ui/react-dropdown-menu @radix-ui/react-dialog @radix-ui/react-tabs @radix-ui/react-tooltip \
  d3-array d3-scale d3-shape d3-geo d3-sankey topojson-client @number-flow/react @base-ui/react
npm install --no-audit --no-fund -D vitest
```

Expected: `added N packages`. If `@base-ui/react` fails, record the failure and continue — it is only needed by Bklit, and Task 4 decides Bklit's fate.

- [ ] **Step 2: Add the test script**

```json
{
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run"
  }
}
```

- [ ] **Step 3: Write the vitest config**

```ts
// design/studio/vitest.config.ts
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    // No jsdom: every test renders to a string with react-dom/server.
    environment: "node",
    include: ["test/**/*.test.tsx"],
  },
});
```

- [ ] **Step 4: Verify the runner starts**

Run: `npm test -- --passWithNoTests`
Expected: exits 0 with "No test files found".

- [ ] **Step 5: Commit**

```bash
git add design/studio/package.json design/studio/package-lock.json design/studio/vitest.config.ts
git commit -m "chore(studio): the library deps and a test runner that needs no DOM"
```

---

### Task 2: The compat layer — one dialect over six

**Files:**
- Create: `design/studio/src/system/compat.css`
- Create: `design/studio/src/system/motion.ts`
- Modify: `design/studio/src/styles.css` (import compat after tokens)

**Interfaces:**
- Produces: `durations` and `ease` from `motion.ts`; CSS variables `--lib-radius`, `--lib-border`, `--lib-surface` that vendored components read.

- [ ] **Step 1: Write the compat stylesheet**

```css
/* design/studio/src/system/compat.css
 * Vendored components ship their own variables. This file is the only place
 * they are allowed to be redefined, and every value points at a token from
 * docs/design/design-system.md.
 */

/* React Bits reads --stepper-*; map its frame/tile onto our surface + line. */
:root {
  --stepper-frame: var(--color-ink-850);
  --stepper-frame-edge: var(--color-line);
  --stepper-frame-highlight: rgba(255, 255, 255, 0.05);
  --stepper-frame-shadow: none;
  --stepper-tile: var(--color-ink-800);
  --stepper-tile-edge: var(--color-line);
  --stepper-tile-highlight: rgba(255, 255, 255, 0.08);
  --stepper-tile-shadow: none;
  --stepper-accent: var(--color-violet-500);
  --stepper-text: var(--color-fg-3);
  --stepper-text-active: var(--color-fg);
}

/* Kokonut and Magic UI both assume a `--background` / `--foreground` pair. */
:root {
  --background: var(--color-ink-900);
  --foreground: var(--color-fg);
  --muted: var(--color-ink-800);
  --muted-foreground: var(--color-fg-3);
  --border: var(--color-line);
  --ring: var(--color-violet-500);
  --radius: 10px;
}

/* Clamp any vendored radius that exceeds the system ceiling of 24px. */
[data-vendored] * {
  border-radius: min(var(--radius, 10px), 24px);
}

/* The weight ceiling. 700 never ships, including from a library. */
[data-vendored] * {
  font-weight: min(var(--fw, 600), 600);
}

@media (prefers-reduced-motion: reduce) {
  [data-vendored] *,
  [data-vendored] *::before,
  [data-vendored] *::after {
    animation-duration: 1ms !important;
    transition-duration: 1ms !important;
  }
}
```

- [ ] **Step 2: Write the shared motion presets**

```ts
// design/studio/src/system/motion.ts
export const ease = [0.2, 0.6, 0.2, 1] as const;

export const durations = {
  hover: 0.12,
  state: 0.18,
  panel: 0.24,
} as const;

/** True when the person asked for less motion. Guard GSAP with this. */
export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const fadeUp = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: durations.panel, ease },
} as const;
```

- [ ] **Step 3: Import it after the tokens**

In `src/styles.css`, after `@import "tailwindcss";` and the `@theme` block:

```css
@import "./system/compat.css";
```

- [ ] **Step 4: Verify the build still passes and the tokens survive**

Run: `npm run build`
Expected: `✓ built in …` with a CSS bundle within ~2 kB of the previous 27.75 kB.

- [ ] **Step 5: Commit**

```bash
git add design/studio/src/system design/studio/src/styles.css
git commit -m "feat(studio): one dialect — library variables mapped onto our tokens"
```

---

### Task 3: The vendoring helper and its contract test

**Files:**
- Create: `design/studio/src/system/library.ts`
- Create: `design/studio/test/render.tsx`
- Create: `design/studio/test/components.test.tsx`

**Interfaces:**
- Produces: `renderToHtml(node: ReactElement): string` for tests; `Library` namespace re-exporting the vendored components a page may use.

- [ ] **Step 1: Write the failing test**

```tsx
// design/studio/test/components.test.tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { Badge } from "../src/ui/Badge.tsx";

describe("the render helper", () => {
  it("returns markup with the component's text", () => {
    const html = renderToHtml(<Badge tone="violet">Live</Badge>);
    expect(html).toContain("Live");
    expect(html).toContain("uppercase");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npm test -- components`
Expected: FAIL — `Cannot find module './render.tsx'`.

- [ ] **Step 3: Write the helper**

```tsx
// design/studio/test/render.tsx
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** No DOM: every assertion is made against the string a server would send. */
export const renderToHtml = (node: ReactElement): string => renderToStaticMarkup(node);
```

- [ ] **Step 4: Write the library surface**

```ts
// design/studio/src/system/library.ts
/**
 * The only module a page imports components from. A library swap edits this
 * file and nothing else.
 *
 * Every vendored component is re-exported here with our defaults applied, so a
 * page cannot pass a radius above 24px or a weight above 600.
 */
export { Badge } from "../ui/Badge.tsx";
export { Button } from "../ui/Button.tsx";
export { Alert } from "../ui/Alert.tsx";
export { Field, PasswordField } from "../ui/Field.tsx";
export { CodeInput } from "../ui/CodeInput.tsx";
```

- [ ] **Step 5: Run the tests**

Run: `npm test`
Expected: PASS, 1 test.

- [ ] **Step 6: Commit**

```bash
git add design/studio/src/system/library.ts design/studio/test
git commit -m "test(studio): a render gate that needs no DOM, and the library surface"
```

---

### Task 4: Vendor Bklit, or record why not

Bklit is the only library that cannot be installed. This task is a **decision point with an exit**, not a hope.

**Files:**
- Create: `design/studio/src/components/bklit/` (vendored subset)
- Modify: `design/studio/src/system/library.ts`
- Create: `docs/evidence/2026-10-31-bklit-vendoring.md`

**Interfaces:**
- Produces: `Sparkline`, `StatCardLine`, `GaugeChart` usable from `library.ts` — or a recorded decision that charts are hand-drawn SVG, with the reason.

- [ ] **Step 1: Attempt the vendor**

```bash
cd design/studio
mkdir -p src/components/bklit
cp -r ../../.vendor-src/bklit-ui/packages/ui/src/charts src/components/bklit/charts
cp -r ../../.vendor-src/bklit-ui/packages/ui/src/lib src/components/bklit/lib
```

Expected: files copied. If the paths differ, locate them with
`find ../../.vendor-src/bklit-ui/packages/ui -name "line-chart.tsx"`.

- [ ] **Step 2: Rewrite the `@bklitui/ui/*` imports to relative paths**

For every file under `src/components/bklit/`, replace `@bklitui/ui/charts` with `./index`, and `@/lib/utils` with `../../lib/cn`. Then add to each file's header:

```
/* Vendored from bklit/bklit-ui packages/ui/src/charts/<file>@<sha>. MIT. */
```

- [ ] **Step 3: Build and record the result honestly**

Run: `npm run build`

- If it builds: add `Sparkline`, `StatCardLine`, `GaugeChart` to `library.ts`, and write the evidence file saying **what it proves** (the charts compile and render) and **what it does not** (no chart has been read against real data; no interactive tooltip tested).
- If it does not build: **stop attempting**, and write the evidence file recording the exact error, the dependency that failed, and the decision: **charts are hand-drawn SVG sparklines and bars in `src/ui/charts/`**, one 60-line file per chart. Bklit is then listed as "evaluated, not adopted" in the plan's §1 table.

- [ ] **Step 4: Commit**

```bash
git add design/studio/src/components/bklit design/studio/src/system/library.ts docs/evidence
git commit -m "feat(studio): vendor the chart library, or record why it is not adopted"
```

---

## 5. Phase 1 — the front door (12 routes)

Phase 1 ends when a person can walk sign up → verify → onboarding → dashboard in one browser session, with no dead end.

### Task 5: Sign up — the reference page, with the libraries

**Files:**
- Modify: `design/studio/src/pages/SignUp.tsx`
- Modify: `design/studio/src/layouts/AuthShell.tsx`
- Create: `design/studio/test/pages/sign-up.test.tsx`

**Interfaces:**
- Consumes: `renderToHtml` (Task 3), `BorderBeam`, `ShimmerButton` (vendored in this task).
- Produces: `AuthShell` gains an optional `beam?: boolean` prop; `ShimmerButton` used as the primary CTA on every auth page from here on.

- [ ] **Step 1: Vendor the two components**

```bash
cd design/studio
cp ../../.vendor-src/magicui/apps/www/registry/magicui/border-beam.tsx src/components/magicui/
cp ../../.vendor-src/magicui/apps/www/registry/magicui/shimmer-button.tsx src/components/magicui/
```

Then in each file: replace any hardcoded colour with `var(--color-*)`, add the attribution header, and wrap the root in `data-vendored`.

- [ ] **Step 2: Write the failing test**

```tsx
// design/studio/test/pages/sign-up.test.tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { SignUp } from "../../src/pages/SignUp.tsx";

describe("sign up", () => {
  const html = renderToHtml(<SignUp />);

  it("carries the reference's headline and promise", () => {
    expect(html).toContain("Get Started with Us");
    expect(html).toContain("Complete these easy steps to register your account.");
  });

  it("marks the first step as current and the others as not", () => {
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Sign up your account");
    expect(html).toContain("Set up your workspace");
  });

  it("labels every field, so no input is placeholder-only", () => {
    for (const label of ["First Name", "Last Name", "Email", "Password"]) {
      expect(html).toContain(`>${label}<`);
    }
  });

  it("says the password rule rather than leaving it to the browser", () => {
    expect(html).toContain("Must be at least 8 characters.");
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npm test -- sign-up`
Expected: FAIL — `aria-current="step"` is absent, because the stepper is not yet the vendored one.

- [ ] **Step 4: Replace our stepper with the React Bits one, adapted**

```bash
cd design/studio
cp ../../.vendor-src/react-bits/src/content/Components/Stepper/Stepper.jsx src/components/reactbits/Stepper.tsx
cp ../../.vendor-src/react-bits/src/content/Components/Stepper/Stepper.css src/components/reactbits/Stepper.css
```

Then in `Stepper.tsx`: delete the `@hugeicons/*` imports and use `Check`, `ChevronLeft`, `ChevronRight` from `lucide-react`; keep `data-vendored` on the root; keep its `aria-current` on the active step. In `AuthShell.tsx`, import the vendored `Stepper` in place of `ui/Stepper.tsx`, passing `current={step}` and `steps={STEPS}`.

- [ ] **Step 5: Add the beam and the shimmer CTA**

In `AuthShell.tsx`, wrap the card in `<BorderBeam />` when `beam` is true, and in `SignUp.tsx` replace `<Button type="submit" block>` with the vendored `ShimmerButton` carrying the same `type="submit"` and the label `Sign Up`.

- [ ] **Step 6: Run the tests**

Run: `npm test`
Expected: PASS, 5 tests.

- [ ] **Step 7: Look at it**

```bash
npm run build
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu \
  --hide-scrollbars --no-sandbox --virtual-time-budget=4000 --window-size=1440,960 \
  --screenshot=".shots/sign-up.png" "http://localhost:4310/#/sign-up"
```

Read the image back. Expected: headline on one line, card fills the height, the beam is visible on the card edge, the shimmer reads as the primary action. **Correct any defect before committing** — a wrapped headline is the defect that shipped once already.

- [ ] **Step 8: Commit**

```bash
git add design/studio/src/components design/studio/src/layouts design/studio/src/pages/SignUp.tsx design/studio/test
git commit -m "feat(studio): sign up on the reference layout, with the vendored stepper and CTA"
```

---

### Task 6: The remaining auth routes

Covers `/verify-email`, `/sign-in`, `/sign-in/code`, `/sign-in/code/verify`, `/forgot-password`, `/reset-password`, `/signed-out`, `/no-workspace`, `/invite/:token`.

**Files:**
- Modify: `design/studio/src/pages/{VerifyEmail,SignIn,ForgotPassword,ResetPassword,SignedOut,NoWorkspace,Invite}.tsx`
- Create: `design/studio/src/pages/SignInCode.tsx`, `design/studio/src/pages/SignInCodeVerify.tsx`
- Create: `design/studio/test/pages/auth.test.tsx`
- Modify: `design/studio/src/App.tsx` (register the two new routes)

**Interfaces:**
- Consumes: `AnimatedCircularProgressBar` (resend cooldown), `BlurFade` (alert reveal), `CodeInput`.
- Produces: `/sign-in/code` and `/sign-in/code/verify` exist in `PAGES`.

- [ ] **Step 1: Write the failing tests**

```tsx
// design/studio/test/pages/auth.test.tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { SignIn } from "../../src/pages/SignIn.tsx";
import { VerifyEmail } from "../../src/pages/VerifyEmail.tsx";
import { Invite } from "../../src/pages/Invite.tsx";
import { ForgotPassword } from "../../src/pages/ForgotPassword.tsx";

describe("the auth routes", () => {
  it("offers password reset from sign in", () => {
    expect(renderToHtml(<SignIn />)).toContain("#/forgot-password");
  });

  it("gives the code field six labelled digits", () => {
    const html = renderToHtml(<VerifyEmail />);
    expect(html.match(/Digit \d of 6/g)?.length).toBe(6);
  });

  it("does not name the workspace before sign in, because the API cannot", () => {
    const html = renderToHtml(<Invite />);
    expect(html).toContain("You have been invited");
    expect(html).not.toContain("Acme API");
  });

  it("never says whether an address has an account", () => {
    const html = renderToHtml(<ForgotPassword />);
    expect(html).not.toMatch(/no account|not registered|does not exist/i);
  });
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npm test -- auth`
Expected: FAIL — the two new routes do not exist; `Digit n of 6` count is 6 only if `CodeInput` is used on `VerifyEmail` (it is), so that case may already pass. Record which failed.

- [ ] **Step 3: Build the two OTP pages**

`SignInCode.tsx` is an email field plus "Send code", posting to `/v1/auth/otp/request` in production and navigating to `/sign-in/code/verify`. `SignInCodeVerify.tsx` is `CodeInput` plus "Verify", navigating to `/dashboard`. Both use `AuthShell` with **no `step`** — a passwordless sign-in is not one of the three onboarding steps.

- [ ] **Step 4: Add the resend cooldown ring**

In `VerifyEmail.tsx` and `SignInCodeVerify.tsx`, the "Send a new code" button is disabled for 30s and shows `AnimatedCircularProgressBar` at `value={100 - (elapsed / 30) * 100}`. The remaining seconds are also in the button's accessible name, so the ring is never the only signal.

- [ ] **Step 5: Run the tests**

Run: `npm test`
Expected: PASS, 9 tests.

- [ ] **Step 6: Screenshot the two new pages and the invite page**

Same command as Task 5, once per route. Read each back; check the six code boxes are evenly spaced and the invite page does not leak a workspace name.

- [ ] **Step 7: Commit**

```bash
git add design/studio/src/pages design/studio/src/App.tsx design/studio/test
git commit -m "feat(studio): the rest of the front door, including passwordless sign in"
```

---

## 6. Phase 2 — onboarding and settings (11 routes)

### Task 7: Onboarding steps 2 and 3

**Files:**
- Modify: `design/studio/src/pages/OnboardingWorkspace.tsx`, `OnboardingProfile.tsx`
- Create: `design/studio/test/pages/onboarding.test.tsx`

**Interfaces:**
- Consumes: `FileTree` (repo preview), `AvatarPicker`, `SpotlightCard`.
- Produces: both pages advance the vendored stepper to index 1 and 2.

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { OnboardingWorkspace } from "../../src/pages/OnboardingWorkspace.tsx";
import { OnboardingProfile } from "../../src/pages/OnboardingProfile.tsx";

describe("onboarding", () => {
  it("step 2 marks the workspace step current and step 1 done", () => {
    const html = renderToHtml(<OnboardingWorkspace />);
    expect(html).toContain('aria-current="step"');
    expect(html).toMatch(/Set up your workspace/);
    expect(html).toContain("complete");
  });

  it("step 3 marks the profile step current", () => {
    const html = renderToHtml(<OnboardingProfile />);
    expect(html).toContain("Finish setup");
    expect(html).toContain("Set up your profile");
  });

  it("warns that creating a workspace does not rebind the device", () => {
    expect(renderToHtml(<OnboardingWorkspace />)).toContain("does not switch this device");
  });
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `npm test -- onboarding`
Expected: FAIL — the vendored stepper's "complete" wording differs from ours.

- [ ] **Step 3: Implement**

`OnboardingWorkspace`: `FileTree` renders the parsed repository path as a preview beside the URL field, so the person sees what the canonicaliser will store. `OnboardingProfile`: replace the inline initials circle with `AvatarPicker` (initials only, no upload — the API has no avatar field), and keep the live initials preview.

- [ ] **Step 4: Run the tests, screenshot both, commit**

```bash
npm test && npm run build
git add design/studio/src/pages design/studio/test
git commit -m "feat(studio): onboarding steps 2 and 3 with the vendored stepper"
```

---

### Task 8: Workspace settings — members, invitations, repository, audit

**Files:**
- Create: `design/studio/src/pages/settings/{Settings,Members,Invitations,Repository,Audit}.tsx`
- Create: `design/studio/src/layouts/SettingsShell.tsx`
- Create: `design/studio/test/pages/settings.test.tsx`
- Modify: `design/studio/src/App.tsx`

**Interfaces:**
- Consumes: `TeamSelector`, `SlideToConfirm`, `CopyToast`, `AnimatedList`, `HeatmapChart`.
- Produces: a `SettingsShell` — the IDE frame with a settings sidebar instead of the explorer, so settings do not look like a different product.

- [ ] **Step 1: Write the failing tests**

```tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Members } from "../../src/pages/settings/Members.tsx";
import { Invitations } from "../../src/pages/settings/Invitations.tsx";
import { Audit } from "../../src/pages/settings/Audit.tsx";

describe("workspace settings", () => {
  it("removing a member needs a deliberate gesture, not a click", () => {
    const html = renderToHtml(<Members />);
    expect(html).toContain("Remove");
    expect(html).toContain("slide");
  });

  it("shows an invitation link once, and says so", () => {
    const html = renderToHtml(<Invitations />);
    expect(html).toContain("Copy link");
    expect(html).toMatch(/shown once|only once/i);
  });

  it("marks the audit log as unbuilt rather than inventing rows", () => {
    const html = renderToHtml(<Audit />);
    expect(html).toContain("no read route");
  });
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npm test -- settings`
Expected: FAIL — the pages do not exist.

- [ ] **Step 3: Implement each page against the real route status**

- `Members` — `TeamSelector` lists members with role; remove goes through `SlideToConfirm` because the API's remove is irreversible. **Role change is a disabled control with a tooltip** reading "needs `POST /v1/workspaces/:id/members/:userId/role`", because that route does not exist. Do not fake it.
- `Invitations` — `AnimatedList` of invitations; creating one shows the link in `CopyToast` with the sentence "This link is shown once." Revoke and regenerate are real buttons.
- `Repository` — `FileTree` preview of the canonical remote, and the field that re-links it.
- `Audit` — an empty state that says the log has **no read route**, with the table name (`audit_events`) and the migration that creates it (`0002`). This is the honest empty state the design system demands.
- `Settings` — overview linking to the four, plus the account section.

- [ ] **Step 4: Run, screenshot, commit**

```bash
npm test && npm run build
git add design/studio/src/pages/settings design/studio/src/layouts/SettingsShell.tsx design/studio/src/App.tsx design/studio/test
git commit -m "feat(studio): workspace settings, with the three gaps shown as gaps"
```

---

### Task 9: Account settings — profile, password, devices, notifications, revoke all

**Files:**
- Create: `design/studio/src/pages/account/{Account,Password,Devices,Notifications}.tsx`
- Create: `design/studio/test/pages/account.test.tsx`
- Modify: `design/studio/src/App.tsx`

**Interfaces:**
- Consumes: `AvatarPicker`, `NotificationStack`, `SlideToConfirm`, `AnimatedCircularProgressBar`.

- [ ] **Step 1: Write the failing tests**

```tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Devices } from "../../src/pages/account/Devices.tsx";
import { Notifications } from "../../src/pages/account/Notifications.tsx";
import { Password } from "../../src/pages/account/Password.tsx";

describe("account settings", () => {
  it("lists devices with a last-seen time and a revoke action", () => {
    const html = renderToHtml(<Devices />);
    expect(html).toContain("Revoke");
    expect(html).toMatch(/last seen/i);
  });

  it("says notification preferences have no route yet", () => {
    expect(renderToHtml(<Notifications />)).toContain("no route");
  });

  it("warns that a password change signs out every device", () => {
    expect(renderToHtml(<Password />)).toContain("every device");
  });
});
```

- [ ] **Step 2: Run and watch them fail.** `npm test -- account` → FAIL, pages missing.

- [ ] **Step 3: Implement**

`Password` uses `AnimatedCircularProgressBar` as a strength meter driven by length and character classes, with the same rule text as sign up. `Devices` lists devices with `Revoke` per row and `SlideToConfirm` for "Sign out everywhere". `Notifications` and `Account`'s profile-save are **disabled with an inline reason** naming the missing route — never a save button that cannot save.

- [ ] **Step 4: Run, screenshot, commit**

```bash
npm test && npm run build
git add design/studio/src/pages/account design/studio/src/App.tsx design/studio/test
git commit -m "feat(studio): account settings, with unsaveable forms disabled and explained"
```

---

## 7. Phase 3 — the editor surfaces (2 pages, 4 surfaces)

### Task 10: The dashboard

**Files:**
- Modify: `design/studio/src/pages/Dashboard.tsx`
- Create: `design/studio/test/pages/dashboard.test.tsx`

**Interfaces:**
- Consumes: `MetricCard`, `NumberTicker`, `StatCardLine`, `LiveLineChart`, `SpotlightCard`.
- Produces: `Dashboard` keeps the existing `IdeShell` frame; only the content region changes.

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Dashboard } from "../../src/pages/Dashboard.tsx";

describe("dashboard", () => {
  const html = renderToHtml(<Dashboard />);

  it("keeps the editor frame", () => {
    expect(html).toContain("codehaven");
    expect(html).toContain("acme-api");
  });

  it("shows four metrics, each with a label and a detail", () => {
    for (const label of ["Open sessions", "Active lanes", "Incoming changes", "Members"]) {
      expect(html).toContain(label);
    }
  });

  it("names the one thing that needs the person", () => {
    expect(html).toContain("Needs you");
  });
});
```

- [ ] **Step 2: Run and watch it fail.** `npm test -- dashboard` → FAIL on "Needs you" if the section is renamed.

- [ ] **Step 3: Implement**

Replace the hand-written `Stat` with `MetricCard` and let `NumberTicker` animate the value on mount. The four stat cards become `SpotlightCard` so hover is the same gesture as the rest of the app. Add one `StatCardLine` (events per hour, 24h) and one `LiveLineChart` (lanes over the session) — **with series passed as props, never hardcoded in the component**. The activity list becomes `AnimatedList`; the "Needs you" panel keeps its two real entries.

- [ ] **Step 4: Run, screenshot at 1440×960 and 1100×800, commit**

The narrower screenshot is the point: the sidebar collapses at `md`, and the stat grid must go 4 → 2 without clipping.

---

### Task 11: The lane surface — `ai-agent-lanes`

**Files:**
- Modify: `design/studio/src/pages/Session.tsx`
- Create: `design/studio/test/pages/session.test.tsx`

**Interfaces:**
- Consumes: `AiAgentLanes`, `AiMessageQueue`, `AiPrompt`, `AiModelSelector`, `AiToolApproval`.
- Produces: the timeline region is replaced by the lanes board; the approval gate becomes a real dialog.

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { Session } from "../../src/pages/Session.tsx";

describe("the lane surface", () => {
  const html = renderToHtml(<Session />);

  it("shows each lane with its provider", () => {
    expect(html).toContain("backend-api");
    expect(html).toContain("codex");
  });

  it("marks the running lane and the waiting one differently in words", () => {
    expect(html).toContain("Running");
    expect(html).toContain("waiting");
  });

  it("does not apply a snapshot without a review", () => {
    expect(html).toContain("Review diff");
    expect(html).not.toContain("Applied");
  });
});
```

- [ ] **Step 2: Run and watch it fail.** `npm test -- session` → FAIL.

- [ ] **Step 3: Implement**

Map our `Lane` shape onto Kokonut's `AgentLane`/`AgentStep` types (it exports them): a lane's events become steps with `start`/`end` seconds from the run's start, `tool` mapped from our event kind (`agent` → `write`, `event` → `think`, `human` → `read`). Keep the worktree path and commit sha in the lane's `result` string. `AiModelSelector` replaces the static provider badge and is wired to the `codehaven.provider` setting's four values. `AiToolApproval` is the launch gate: executable, argv one-per-line, cwd, and two choices only.

- [ ] **Step 4: Run, screenshot, commit**

```bash
npm test && npm run build
git add design/studio/src/pages/Session.tsx design/studio/test
git commit -m "feat(studio): the lane board, the model picker and the approval gate"
```

---

### Task 12: Incoming changes (CP6.9) and the memory queue (CP7)

**Files:**
- Create: `design/studio/src/pages/IncomingChanges.tsx`
- Create: `design/studio/src/pages/MemoryQueue.tsx`
- Create: `design/studio/test/pages/review.test.tsx`
- Modify: `design/studio/src/App.tsx`, `design/studio/src/layouts/IdeShell.tsx` (a fourth view entry)

**Interfaces:**
- Consumes: `AiDiffReview`, `AiMemory`, `AiCitations`, `AiContextMeter`, `AiRedact`.
- Produces: `codehaven.incomingChanges` exists as a tab in the editor frame.

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "../render.tsx";
import { IncomingChanges } from "../../src/pages/IncomingChanges.tsx";
import { MemoryQueue } from "../../src/pages/MemoryQueue.tsx";

describe("the two review surfaces", () => {
  it("shows a conflict as a conflict, with both sides named", () => {
    const html = renderToHtml(<IncomingChanges />);
    expect(html).toContain("conflict");
    expect(html).toContain("contracts/index.ts");
  });

  it("does not offer apply before review", () => {
    expect(renderToHtml(<IncomingChanges />)).not.toMatch(/Apply now/);
  });

  it("withholds a secret rather than redacting it", () => {
    const html = renderToHtml(<MemoryQueue />);
    expect(html).toMatch(/withheld/i);
    expect(html).not.toMatch(/sk-[a-z0-9]{8}/i);
  });
});
```

- [ ] **Step 2: Run and watch them fail.** `npm test -- review` → FAIL.

- [ ] **Step 3: Implement**

`IncomingChanges` composes `AiDiffReview` with our snapshot shape: publish body, target lane, conflict set, and a `Review` → `Apply` two-step where `Apply` is disabled until a reviewer has chosen a resolution. `MemoryQueue` composes `AiMemory` with `AiCitations` for anchors, and `AiRedact` renders a withheld chunk as **withheld with a reason**, matching ADR-0006 — never a partially-masked string.

- [ ] **Step 4: Run, screenshot, commit**

---

### Task 13: Command palette, status bar, notifications

**Files:**
- Create: `design/studio/src/ui/CommandPalette.tsx`
- Modify: `design/studio/src/layouts/IdeShell.tsx` (status bar → `StatusIsland`, ⌘K → palette)
- Create: `design/studio/src/ui/NotificationsPopover.tsx`
- Create: `design/studio/test/chrome.test.tsx`

**Interfaces:**
- Consumes: `SearchDialog`, `StatusIsland`, `NotificationStack`.
- Produces: `IdeShell` keeps its prop signature; the status bar's `statusLeft`/`statusRight` become children of `StatusIsland`.

- [ ] **Step 1: Write the failing test**

```tsx
import { describe, expect, it } from "vitest";
import { renderToHtml } from "./render.tsx";
import { Dashboard } from "../src/pages/Dashboard.tsx";

describe("editor chrome", () => {
  it("offers the command palette from the title bar", () => {
    expect(renderToHtml(<Dashboard />)).toContain("⌘K");
  });

  it("names the connection state in words, not only a dot", () => {
    const html = renderToHtml(<Dashboard />);
    expect(html).toContain("Connected");
  });
});
```

- [ ] **Step 2: Run and watch it fail.** `npm test -- chrome` → FAIL if the status text moved into an icon-only island.

- [ ] **Step 3: Implement.** `SearchDialog` is the palette; it lists the `PAGES` array as commands, so it is also the review aid that replaces the floating "All pages" tab. `StatusIsland` takes `left`/`right` nodes and must keep the connection state as **text**.

- [ ] **Step 4: Run, screenshot, commit**

---

## 8. The gate for every task

A task is not done because `npm test` is green. The gate is three commands and one read:

```bash
cd design/studio
npm test                                  # unit: the copy and the structure
npm run build                             # the bundle compiles
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu \
  --hide-scrollbars --no-sandbox --force-prefers-reduced-motion --virtual-time-budget=12000 \
  --window-size=1440,960 --screenshot=".shots/<route>.png" "http://localhost:4310/#/<route>"
```

**`--force-prefers-reduced-motion` is not optional.** Without it a screenshot of any page with an
entrance animation is a race: `/settings/invitations` photographed twice at the same budget showed
three rows once and one faint row the next time, because the reveal is a `setTimeout` chain driving
spring transitions and virtual time does not guarantee the spring settles. With the flag, three
consecutive shots of that page were byte-identical (`md5sum` → one hash). `AnimatedList` and
`AnimatedListItem` honour the preference, which is also the accessibility behaviour a person who asked
for reduced motion should get. A future animation that ignores the preference will reintroduce the
race, so a screenshot that disagrees with a re-run is this bug until proven otherwise.

**`--virtual-time-budget` must exceed the longest `AnimatedList` delay on the page, not the fill
time.** This said `4000`, which is exactly `Invitations.tsx`'s `delay={4000}` — so
`/settings/invitations` photographed as an empty list under a header reading "3 links, 2 still
usable", and the image was read back as a defect that was not there. 12000 clears every delay in the
tree today (the only two are `320` and `4000`). A page that adds a longer delay needs this number
raised again; a screenshot that shows a list header over blank space is this bug until proven
otherwise.

Then **read the screenshot back with the vision tool** and check, in this order:

1. Nothing wraps that should not (the headline wrapped once and shipped).
2. Nothing is clipped at 1440×960 or 1100×800.
3. No text is below 11px or below 4.5:1 contrast.
4. The focus ring is visible on the primary control (tab to it).
5. The page says what to do next in its empty state.

**Screenshots are scaled 0.75× by this Chrome invocation.** A measurement taken from the image must be divided by 0.75 before it is compared to a CSS value — 494 image px is 660 CSS px. Getting this wrong once nearly "fixed" a correct height.

Run `impeccable audit <route>` before a phase closes; its findings are ranked P0–P3 and P0 blocks the phase.

---

## 9. Self-review against the spec

**Coverage.** Every one of the 27 routes in `2026-10-31-web-front-door-design.md` §3 maps to a task: 1–12 front door → Tasks 5–6; 13–16 onboarding → Task 7; 17–22 workspace settings → Task 8; 23–27 account → Task 9. The four editor surfaces (incoming changes, memory queue, notifications, the CP7 accessibility pass) → Tasks 12–13, with the accessibility pass folded into the gate (§8) rather than left as a task — a page that fails the gate is not done, so a separate "do accessibility" task would be a task nobody runs.

**Placeholders.** No `TBD`. The one deliberate conditional is Task 4, which has two complete outcomes and an evidence file for each — that is a decision with an exit, not a placeholder.

**Type consistency.** `renderToHtml` is defined in Task 3 and used unchanged in every later test. `AuthShell`'s `beam?: boolean` is introduced in Task 5 and not contradicted. `library.ts` is the single import point from Task 3 onward, so no page imports a vendored path directly.

**One gap I am naming rather than hiding:** Task 4 may end with Bklit not adopted. If that happens, `StatCardLine`, `LiveLineChart` and `HeatmapChart` in Tasks 8 and 10 have no implementation, and the plan needs a follow-up task to hand-draw them. I have not written that task, because writing it now would be inventing detail for a path that may not be taken — but it is a known cost of the risk, not an omission.

---

## 10. Wiring: what changed when the pages became real

The plan above builds the design artefact. This section records what happened when the front
door was connected to a real identity provider, because three of its decisions did not survive
contact and one of them was wrong on purpose.

### 10.1 Hash routing was a preview convenience, and it had to go

The router used `#/sign-in` because a built page opened from the filesystem needs no server to
route. That property was only ever useful to the preview. A shipped app needs the opposite: an
invitation link, a Supabase confirmation redirect, and a reload on `/settings/members` all have to
reach the same page, and a server has no fallback for a fragment.

`lib/router.ts` now uses `pushState` plus **one delegated click listener**, so the 14 `<a href>`
sites became `/path` and no `Link` component had to be threaded through the pages or the vendored
blocks. `base` went `./` → `/`: a relative base resolves `./assets/x.js` against
`/settings/members`.

**The lesson is about the test, not the router.** Four tests pinned the hash form
(`href="#/settings/audit"`). They passed for as long as the wrong behaviour was the behaviour —
which is what a pinning test does. They were updated, not deleted, because what they assert
(settings nav reaches its sections) is still worth asserting.

### 10.2 The pages call a module, not a prop

Every auth page is a **module-level client call on submit**, with no props, no context and no
provider. Two reasons, and the second is the one that decided it:

1. `renderToStaticMarkup` is how the studio tests pages. A page that reads a context would need a
   provider in every test, and 81 tests would grow a wrapper.
2. The studio is still the design artefact. Without a provider its forms simply fail, which is an
   honest state for a preview — the alternative, a mock that "succeeds", is a preview that lies.

`lib/session.ts` is the whole client contract and it names no provider. The browser calls
`/bff/auth/*`; Supabase, its key and its token format stop at the BFF.

### 10.3 `apps/web` imports the studio; it does not copy it

One copy of each surface, so the screenshot in the review and the page in production cannot
drift. Three things make that work and each is load-bearing:

| Setting | Why |
|---|---|
| `resolve.dedupe: ["react", "react-dom"]` | the studio has its own npm tree; two Reacts means every hook throws |
| `server.fs.allow: [repoRoot]` | the studio source is a sibling, and Vite refuses to serve outside the root |
| `@source "../../../design/studio/src"` in `app.css` | Tailwind scans from the Vite root; without this it emits **no utilities at all** and the page renders unstyled |

`apps/web` is deliberately **outside the pnpm workspace** (`!apps/web`). Adding it would force a
`pnpm install`, and that install re-verifies and prunes the hand-made `node_modules` junctions this
repository depends on. It installs with npm, like the studio.

### 10.4 Two defects the live probes found

Neither was visible from the type system, and both were the API lying about what happened:

- **Wrong credentials answered `400`**, because that is what GoTrue says. A client branching on
  status reads 400 as "malformed form". Known codes now carry their real status — `invalid_credentials`
  and `email_not_confirmed` are 401, `user_already_exists` 409, `weak_password` 422 — and a rate
  limit stays 429, because the page has a state for it.
- **A down `apps/api` answered `500`**, which says this server is broken. It is `502 api_unreachable`.
  The thing that failed is named.

### 10.5 What was proven, and what was not

Proven against the live project, in a real browser, by driving the actual form over the DevTools
protocol (`apps/web/drive.mjs` — no Playwright, no dependency):

```
sign-up  → 201 verification_required → /verify-email?email=…
sign-in, unconfirmed     → "Confirm your address first — the link is in your inbox."
sign-in, unknown account → "That email and password do not match an account."
cookieVisible: true      → the page reads ch_csrf and the request carries it
```

**Not proven: the confirmation step itself.** `mailer_autoconfirm` is false on this project, so
completing it needs the token from the email, which is not readable from here.
`POST /bff/auth/verify-email` is tested against an injected port and calls GoTrue's OTP path — and
that has a consequence for configuration:

> The Supabase email template must carry **`{{ .Token }}`**, not only `{{ .ConfirmationURL }}`.
> The URL form lands on `SITE_URL` with the session in the fragment, which hands the browser the
> token this whole design exists to keep away from it.

**Still open, and it is architectural, not a task:** a Supabase identity is not an `apps/api` user
id. The BFF forwards the access token and `apps/api` answers 401 — the honest answer until a route
verifies it. Until that route exists, `/` can only resolve *signed in* vs *signed out*; it cannot
resolve *in a workspace*.

### 10.6 Gates at the time of writing

| Gate | Result |
|---|---|
| `apps/bff` tests | **31 / 31** |
| studio tests | **81 / 81** |
| `tsc --build` (root), `tsc -p tsconfig.test.json` | 0 errors |
| `apps/web` typecheck, both bundles | clean, both build |
| `biome check --formatter-enabled=false` | clean over the touched trees |
| repo suite (Windows) | **1999 tests — 1853 pass, 54 fail, 92 skip**; all 54 in `apps/local-agent-bridge` (37 `EACCES`, 5 `EPERM`, SIGKILL/mode), **0 in any tree this work touched** |

### 10.7 Running it

```bash
cd apps/web && npm install && npm run build     # the product bundle, into apps/web/dist
cp apps/bff/.env.example apps/bff/.env.local    # then fill in SUPABASE_URL and the publishable key
node --env-file=apps/bff/.env.local apps/bff/src/main.ts
# open http://127.0.0.1:4300
```

The BFF serves the bundle and the API from one origin, which is the whole reason it exists —
`apps/api` sends no CORS headers. `npm run dev` in `apps/web` gives a hot-reloading app on Vite's
port; point it at a running BFF and the cookies still work, because both are `127.0.0.1`.

To check the browser half without a human, with the BFF running:

```bash
node apps/bff/src/main.ts &                              # or in its own terminal
chrome --headless=new --remote-debugging-port=9222 about:blank &
cd apps/web && npm run drive -- http://127.0.0.1:4300/sign-in you@example.com a-password
```

It fills the form by `autocomplete` rather than by index — sign-up has four fields and sign-in has
two, and an index-based fill silently puts the password in the surname box. It was written that
way after it did exactly that.

### 10.8 One provider, and it had to be made real

The reference design carried two social buttons, Google and GitHub, and **neither had a handler** —
both were `type="button"` with no `onClick`. Google was removed on request; GitHub stayed, which
meant it had to work, because a button that only looks like a sign-in method is worse than no button.

**PKCE, not the implicit flow.** Implicit returns the session in the URL fragment, which the page can
read — the exact token this design keeps in httpOnly cookies. With PKCE the browser receives a code
it cannot spend; the verifier is a `ch_pkce` cookie (httpOnly, 10 minutes) that never leaves the
server, and `/bff/auth/oauth/callback` exchanges it for a session and then clears it on **every** exit
path, including failures.

**`data-native` is load-bearing.** The start URL answers with a 302 to the provider, so the client
router must not intercept it. `lib/router.ts` now skips any `a[data-native]`; without that the router
calls `pushState`, the SPA renders *not found*, and nothing ever leaves the page. There is a test for
it, because the failure is silent.

Removed with Google: `Button`'s `social` variant, whose only consumer was that row. An unused variant
is a claim that something uses it.

**Proven** (Chrome, real clicks): `/sign-in` → `/bff/auth/oauth/start?provider=github` → 302 with
`code_challenge_method=s256` → Supabase `/auth/v1/authorize` → `github.com/login/oauth/authorize`.
The click test's own failure is the evidence: the DevTools call never resolved, because a real
navigation destroyed the JS context.

**Not proven — the return leg.** After GitHub authorizes, Supabase redirects to `redirect_to`, which
means `http://127.0.0.1:4300/bff/auth/oauth/callback` must be in **Auth → URL Configuration →
Redirect URLs**. It is not there yet, and that cannot be verified without a GitHub account. Until it
is added, the flow ends at GitHub. The GitHub provider itself *is* already enabled on the project —
Supabase answers with a real client id and `scope=user:email`.

## 11. The accounts moved: `apps/api` owns identity

The user asked for the sign-up and sign-in forms to reach a real backend, and for the
six-digit verification to happen on **first account creation**. Two architectures could
have delivered that, and they pull in opposite directions:

- **A hosted provider's mailer** (Supabase GoTrue) can send a code, but it only mails
  users *it* created. It has no "send this message to my user" API.
- **`apps/api`** already implements register → six-digit challenge → verify → session,
  with argon2, single-use challenges, per-address rate limits and a `EmailDeliveryPort`.
  Its mailer was a stub.

Chosen: **`apps/api` owns identity.** §10.8's provider work is therefore parked, not
extended — see §11.4.

### 11.1 What the BFF became

It is now a client of `apps/api`'s own auth routes (`apps/bff/src/identity.ts`), and it
adds no rule of its own beyond the two the browser forces: a CSRF check on every state
change, and a cookie it alone can read.

| browser calls | BFF calls |
| --- | --- |
| `POST /bff/auth/sign-up` | `POST /v1/auth/register` |
| `POST /bff/auth/verify-email` | `POST /v1/auth/email/verify` |
| `POST /bff/auth/sign-in` | `POST /v1/auth/sign-in` |
| `POST /bff/auth/resend` | `POST /v1/auth/otp/request` (`purpose: email_verification`) |
| `GET /bff/auth/session` | `GET /v1/me`, falling back to `POST /v1/auth/refresh` |
| `POST /bff/auth/sign-out` | `POST /v1/auth/sign-out` |

Three things this bought, each of which removes a lie:

1. **`sign-up` can never return a session.** The API creates the account *unverified* and
   refuses to mint a device until the address is proved. So the answer is always
   "check your inbox" — including for an address that already has an account, which is
   why the form cannot be used to find out who is registered.
2. **`currentUser()` validates instead of trusting.** A token whose lifetime is up looks
   identical in a cookie jar; the API is the only authority, so `/bff/auth/session` asks
   it. One round trip at boot.
3. **A refusal reads as the thing the person was doing.** The API answers one flat
   `unauthorized` for a wrong password, a spent code and an expired refresh token — and
   it is right to. The *route* knows which it asked for, so `identity.ts` turns it into
   `invalid_credentials` or `invalid_code` once, per route, instead of a page guessing.

`SessionUser` is now `{ id }`. The API's session body carries a user id and no address,
and inventing one in the BFF — a cookie it writes, a copy of what the form typed — would
be a second place the identity is stored and a second place it can be wrong.

### 11.2 Three defects found by running it, not by reading it

**The static root was compared unnormalized.** `resolveInside` built the candidate with
`resolve()` (backslashes on Windows) and compared it to `root` as given. A `WEB_DIST`
written `C:/app/dist` therefore never prefixed the candidate, and *every* path 404'd —
the whole bundle, on Windows only, and only for the deployment that configured a root.
Fixed by resolving the root first; pinned by a test that passes a forward-slash root.

**The six-digit row never reported a complete code.** `CodeInput` joined the boxes and
then tested `!joined.includes("")` — and every string includes the empty string, so the
condition was always false and `onComplete` never fired. The verify page could therefore
never submit: six digits typed correctly produced *"Enter all six digits."* Nothing static
could see it; a click could. The rule is now `completedCode` in `ui/code.ts`, a module of
its own so it can be asserted without a DOM, and `vitest.config.ts` includes `.ts` as well
as `.tsx` so the test actually runs.

**The recorder was the only mailer.** A code that lands in an array is a code nobody can
read. `credentials/email.ts` now carries three adapters behind one port:

| adapter | reaches | production |
| --- | --- | --- |
| `createResendEmailPort` | a real inbox | **allowed** — the only one |
| `createFileEmailPort` | `CODEHAVEN_MAIL_DIR/0001.txt` | refused |
| `createRecordingEmailPort` | nobody | refused |

The production gate is unchanged and it is why the file adapter keeps a `sent` array:
`identityPortsOf` refuses any port that has one. A file on the server's disk is not an
inbox, and an adapter that dodged that check would be the failure the check exists for.

### 11.3 Proven, in a browser, end to end

`apps/api` against live Postgres (a fresh schema), the BFF serving the built SPA, and
`apps/web/drive-signup.mjs` driving real Chrome over CDP:

```
sign-up: {"filled":["given-name","family-name","email","new-password"],
          "csrfVisibleToPage":true,"alert":null,
          "path":"/verify-email?email=drive-…%40example.test","heading":"Check your inbox"}
mail:    a six-digit code arrived for drive-…@example.test
verify:  {"how":"paste","typed":"576923","alert":null,
          "path":"/onboarding/workspace","heading":"Get Started with Us"}
reload:  {"path":"/dashboard","heading":"Acme API"}
```

The reload is the part that matters: nothing in the page knows the identity, so landing on
`/dashboard` means `GET /bff/auth/session` answered from an httpOnly cookie alone.

Also proven over HTTP, with `curl` against the same two processes: sign-up → 201
`verification_required`; the mail file carrying the code; verify → 200 with a user id and
both session cookies; `/bff/api/me` → `{"userId":…,"workspaceId":null,"workspaces":[]}`
with the bearer taken from the cookie; sign-out → 200 and the next session read → 401.

And in `apps/api/test/adapters/postgres-identity-live.test.ts`, against real Postgres:
register → read the code the delivery port carried → verify → `/v1/me` → replay refused →
sign-in mints a *second* device → refresh rotates the pair and the old token is refused →
sign-out revokes and the access token stops working. Plus: a second registration for the
same address answers identically and mails nothing; a re-sent code supersedes the first; a
re-send for an unknown address mails nothing.

### 11.4 What this cost, stated plainly

**GitHub sign-in is gone, and the button with it.** *(Superseded by §12: it is back, through
a federated assertion. The reasoning below is why it took a route and an ADR rather than a
restore.)* `apps/api` has no GitHub route, and
the callback minted a *Supabase* session — which the BFF no longer reads. A button whose
link cannot complete is the same lie as the Google button that had no handler. `supabase.ts`,
the two `/bff/auth/oauth/*` routes, the PKCE cookie, `OAUTH_START` and `oauthError` are
deleted; §10.8's working PKCE implementation is in `a9fe02f3` if it is wanted back.

Bringing it back is a real design, not a restore: either `apps/api` grows a GitHub
exchange of its own (its client secret lives there), or the BFF gets a federated-identity
endpoint that swaps a provider-verified address for an `apps/api` session. The second is a
"trust me, this email is verified" route, which is where bugs become account takeovers — it
needs an ADR, not an afternoon.

**Passwords are now at least twelve characters**, because the API's rule is twelve and a
form that accepts ten and is then refused wastes the person's typing. The BFF mirrors the
length only; the API's trivially-weak list stays the API's, and a refusal from it arrives
as `invalid_request` — one message for "too short" and "too common", which is the most the
route can honestly say.

### 11.5 Still not solved

- **No provider is configured**, so in a default checkout a code reaches a file or an
  array. `RESEND_API_KEY` + `CODEHAVEN_MAIL_FROM` is the switch; nothing else changes.
- **`apps/api` still sends no CORS headers.** The BFF proxy is the only way in, which is
  the design — but it means a browser cannot call the API directly, ever.
- **The Supabase project is now unused at runtime.** The MCP stays read-only; the
  `mcp.json` entry is unchanged.
- **The 54 Windows test failures** are unchanged and are not from this work: 37 in
  `apps/local-agent-bridge` and 17 in `apps/desktop-extension`, all `EACCES`/`EPERM` on
  Unix sockets and POSIX modes. `apps/api` and `apps/bff` are at **0**.

## 12. GitHub sign-in came back, and it is not the old one

The user asked for the button to be connected to the GitHub method enabled on Supabase. §11
had deleted that button for a reason — the callback minted a *Supabase* session, and after §11
the BFF reads `apps/api` sessions — so the work was a bridge, not a restore.

### 12.1 The two halves, and why they do not meet on their own

GitHub's client secret and the OAuth handshake live in Supabase's GoTrue; it is the only party
here that speaks GitHub's protocol, and it finishes by handing the BFF an address GitHub has
confirmed. That address is a fact about the *provider*. `apps/api` cannot verify it and must
not trust a caller who asserts it.

`docs/adr/ADR-0010-a-federated-session-is-a-peers-assertion.md` decides how they meet:
`POST /v1/auth/federated` mints a user-scoped session for an email on the assertion of a peer
holding `CODEHAVEN_FEDERATION_KEY` (≥32 chars, `timingSafeEqual`, key travels as the bearer).
Absent key ⇒ `unsupported`, the same convention as the OTP HMAC key.

| the account | what happens | why |
| --- | --- | --- |
| does not exist | create it **verified**, with no credential, mint a session | the provider proved the address |
| exists, no credential | mint a session | only this route creates such an account |
| exists, **has a credential** | refuse `409 conflict` | otherwise this route is account takeover |

The third row is the whole design. Without it an attacker registers `victim@example.com` with a
password, the victim later clicks "Continue with GitHub", and the session they receive is the
attacker's account — which the attacker still holds a password for. The refusal is actionable
("that address already has a password; sign in with it"), and it is tested against real
Postgres, not only against memory ports.

### 12.2 What the browser does

```
click → /bff/auth/oauth/start?provider=github
      → 302 GoTrue /auth/v1/authorize (PKCE s256, ch_pkce = "github.<verifier>", httpOnly, 600s)
      → 302 github.com/login/oauth/authorize?scope=user:email
      → … the person signs in …
      → /bff/auth/oauth/callback?code=…
      → GoTrue /auth/v1/token?grant_type=pkce  (code + verifier)
      → POST /v1/auth/federated {email, provider}  (the peer's key)
      → 302 /  + ch_at, ch_rt, ch_pkce cleared
```

Three details are load-bearing:

1. **The Supabase session is discarded.** The exchange returns an access token and a refresh
   token; neither is kept. The browser would have to carry them and `apps/api` would not accept
   them, so the only thing that crosses the boundary is the address.
2. **The provider travels in the PKCE cookie**, not in the callback URL. The callback has to
   name a provider to `apps/api`, and a query parameter it trusted would be a provider the
   caller chose. Base64url has no `.`, so `provider.verifier` splits unambiguously, and the
   closed set is checked again on the way back.
3. **`data-native` on the link.** The answer to the start URL is a 302; without the router
   opt-out the client would `pushState` and nothing would leave the page — silently.

### 12.3 Proven, and what is not

Live, against a running `apps/api` (real Postgres) and a running BFF with the real Supabase
project configured:

```
GET /bff/auth/oauth/start?provider=github
  302 → https://<project>.supabase.co/auth/v1/authorize?provider=github
        &redirect_to=http%3A%2F%2F127.0.0.1%3A4300%2Fbff%2Fauth%2Foauth%2Fcallback
        &code_challenge=<43 chars>&code_challenge_method=s256
  set-cookie: ch_pkce=github.<43 chars>; HttpOnly; Max-Age=600
that URL → 302 https://github.com/login/oauth/authorize?client_id=Ov23…&scope=user:email
click in Chrome (apps/web/drive-github.mjs)
  link: {"path":"/sign-in","found":true,"native":true,
         "href":"/bff/auth/oauth/start?provider=github"}
  after click: https://github.com/login?client_id=Ov23…&return_to=%2Flogin%2Foauth%2Fauthorize…
callback refusals, over HTTP: ?error=access_denied → /sign-in?error=oauth_denied
                               ?code=… with no cookie → /sign-in?error=oauth_incomplete
                               ch_pkce=google.abc    → /sign-in?error=oauth_incomplete
```

The bridge itself, with only GoTrue stubbed (the exchange is the one step a script cannot do —
it needs a GitHub account) and everything else real: a temporary handler against the live
`apps/api` produced `callback → 302 /` with both session cookies, `GET /bff/auth/session` →
`{"user":{"id":"a6bb52eb-…"}}`, and `GET /bff/api/me` through the proxy →
`{"userId":"a6bb52eb-…","workspaceId":null,"workspaces":[]}`. The address it asserted was
`bridge-1793523020969@example.test`, created in Postgres by that call.

**Not proven: the return leg from GitHub.** Supabase redirects to `redirect_to`, so
`http://127.0.0.1:4300/bff/auth/oauth/callback` has to be in Supabase → Auth → URL
Configuration → Redirect URLs, and completing the round trip needs a GitHub account. That is a
dashboard action, and it is the one thing left between this code and a person signed in.

### 12.4 Gates

`apps/api` 579 tests (3 new federated route tests over memory ports, 3 live over Postgres,
plus `federationKeyOf`), `apps/bff` 69 (7 provider hand-off, 9 GoTrue client, 4 federated
bridge), studio 87, both typechecks clean, `biome check` clean. The 14 `tests/integration/bridge`
failures are unchanged and unrelated: those tests spawn `apps/local-agent-bridge`, which binds a
Unix socket and `chmod`s a directory — POSIX-only, on a Windows machine.

