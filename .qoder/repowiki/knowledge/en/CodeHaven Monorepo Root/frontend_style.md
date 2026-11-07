# Frontend Style System

## What is used

The Codehaven frontend (the `design/studio` app and the `apps/web` wrapper) is styled with **Tailwind CSS v4** (`tailwindcss@4.3.3`, `@tailwindcss/vite@4.3.3`) running under Vite, plus `clsx` + `tailwind-merge` for class composition. The visual language is a **dark-only IDE-style theme** built on CSS custom properties (tokens) declared in `design/studio/src/styles.css` inside a Tailwind `@theme` block. A small set of shadcn/ui primitives lives under `design/studio/src/components/shadcn/`.

There is no light theme, no CSS-in-JS library, no Sass/Less pipeline, and no responsive breakpoint framework — breakpoints are expressed directly through Tailwind utilities.

## Key files

- `docs/design/design-system.md` — the authoritative design contract: every colour, radius, spacing value, type scale, component spec and contrast rationale.
- `design/studio/src/styles.css` — root stylesheet; declares all `@theme` tokens (`--color-ink-*`, `--color-fg*`, `--color-line*`, `--color-danger/success/warning`, `--radius-*`, fonts), imports the compatibility layer, and defines global chrome (brand gradient panel, focus rings, scrollbars, reduced-motion).
- `design/studio/src/system/compat.css` — loaded before any Tailwind rules so unlayered CSS outranks Tailwind utilities (documented in the file's comment).
- `design/studio/src/lib/cn.ts` — single `cn(...)` helper that wraps `clsx` + `tailwind-merge`; this is the only place components compose className props.
- `design/studio/vite.config.ts` — registers `@tailwindcss/vite` plugin; also aliases `"@studio"` to the sibling `design/studio/src` so `apps/web` can import the studio source directly.
- `apps/web/vite.config.ts` — re-enables `tailwindcss()` for the product entry, dedupes `react`/`react-dom` against the studio's own copy, and allows serving files from outside its root.
- `design/studio/src/components/shadcn/` — shadcn/ui primitives (e.g. `tooltip.tsx`) adapted to the token system via `cn`.

## Architecture and conventions

### Token-first, no inline hex

The design system document states explicitly: *"Every colour, size and radius below is a token that exists in `apps/web/src/styles/app.css`. If a page needs a value that is not here, the value is wrong or the token is missing — do not inline a hex."* The same rule is enforced at the code level by declaring every token in `@theme` in `styles.css`: colors are exposed as `--color-ink-*`, `--color-fg*`, `--color-line*`, `--color-danger/success/warning`, `--color-violet-*`, and radii as `--radius-xs/sm/md/lg/xl`. Components use them as Tailwind utilities like `bg-ink-850`, `text-fg-4`, `border-line`, `rounded-[16px]`.

### Dark-only palette

The design system codifies five principles, the most visible being **dark only**: there is no light theme, no theme toggle, and no conditional theme switch. All surfaces (`--color-ink-950` through `--color-ink-770`) and text scales (`--color-fg` → `--color-fg-4`) are dark. The only accent is violet (`#8b5f6` / `--color-violet-500`), which appears in gradients, focus rings, active states and status dots — nowhere else.

### Class composition pattern

Every component accepts an optional `className` prop and composes it through `cn(...)`. This lets callers override default utilities while keeping Tailwind's conflict resolution via `tailwind-merge`. Examples:

- `Button.tsx`, `Field.tsx`, `Stepper.tsx`, `Badge.tsx`, `Alert.tsx`, `FlowButton.tsx` all follow this shape.
- Layouts (`IdeShell.tsx`, `SettingsShell.tsx`) and pages (`Dashboard.tsx`, `Members.tsx`, `IncomingChanges.tsx`) compose their own base classes and accept overrides.

### Component structure

Reusable UI pieces live in `design/studio/src/ui/` (Button, Field, Badge, Alert, Wordmark, Stepper, notification-card, CodeInput, charts). Shared shadcn primitives live in `design/studio/src/components/shadcn/` and are re-exported through `src/ui`. Pages live in `design/studio/src/pages/`, layouts in `design/studio/src/layouts/`.

### Global chrome

`styles.css` defines non-component chrome once:

- `.brand-panel` — the split-screen gradient with bloom + SVG noise grain (`feTurbulence` at `opacity: 0.16`, `mix-blend-mode: overlay`).
- `.ring-focus` / `.ring-focus-light` — focus-visible ring with a gap (2px card-colour stroke + 4px violet stroke) so it is visible on any surface.
- `.card-shadow` / `.pop-shadow` — the two elevation tokens from the design system.
- Global thin dark scrollbars (`scrollbar-width: thin`, `-webkit-scrollbar-thumb` with transparent border).
- `prefers-reduced-motion` kills all animations/transitions to 1ms.

### Responsive strategy

No media-query breakpoints are defined in the style system. Responsiveness is done via Tailwind utility prefixes (e.g. `md:`, `lg:`) applied inline in JSX. The only layout-specific minimum width is the collaboration graph canvas (`min-width: 980px`, `min-height: 920px`) which switches between an SVG spatial view and a stacked node list on narrow screens (documented in the comment).

### Build plumbing

The studio is an npm project sitting outside the pnpm workspace (`design/studio/package.json`); `apps/web` imports it via the `@studio` alias. Both projects run Tailwind through `@tailwindcss/vite` (no PostCSS config file is needed in v4). `tailwind-merge@3.7.0` is a dependency of the studio lockfile and is consumed exclusively through `cn.ts`.

## Conventions and constraints

| Rule | Evidence |
|------|----------|
| Do not inline hex values for colours, spacing or radii — go through tokens declared in the design system and exposed via `@theme`. | `docs/design/design-system.md`: "If a page needs a value that is not here, the value is wrong or the token is missing — do not inline a hex." Tokens are declared in `design/studio/src/styles.css` `@theme`. |
| Use only the dark palette defined in the design system; there is no light theme. | `docs/design/design-system.md` principle 5: "Dark only. There is no light theme." No `prefers-color-scheme` overrides exist in the style tree. |
| Violet is the sole accent colour. | `docs/design/design-system.md` principle 1: "One accent. Violet appears in the gradient and in focus/active states. Nowhere else." |
| Compose component classNames through `cn(...)` from `src/lib/cn.ts`. | Every component in `src/ui/*` and `src/pages/*` calls `cn(...)`; `cn.ts` is the only definition. |
| Focus-visible uses the gap-ring pattern (`2px` card-colour stroke + `4px` violet stroke). | `styles.css` `.ring-focus` / `.ring-focus-light`; design system specifies the same ring formula. |
| Minimum font size is 11px; maximum weight is 600 (never 700). | `docs/design/design-system.md` Type section: "Never go below 11px. Never use `font-weight: 700` — 600 is the heaviest weight in the system." |
| Only two elevation shadows are allowed: card and pop. | Design system section 5 defines exactly `--shadow-card` and `--shadow-pop`; CSS classes mirror these names. |
| Brand gradient + SVG noise grain is implemented as one element with three layers (radial bloom, linear gradient, `::after` noise). | `styles.css` `.brand-panel` and its `::after`; design system describes the same three-layer approach. |
| The studio source is the single source of truth; `apps/web` imports it rather than duplicating assets. | `apps/web/vite.config.ts` comments: "One copy of each surface means the screenshot in the design review and the page in production cannot drift apart." |