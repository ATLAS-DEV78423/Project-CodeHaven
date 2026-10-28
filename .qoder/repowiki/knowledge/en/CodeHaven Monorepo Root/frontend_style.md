# Frontend Style in the VS Code Workbench

This repository is primarily the Visual Studio Code source tree (with a small `apps/` and `packages/` backend). The frontend styling system lives entirely under `vscode/src/vs` and follows VS Code's established workbench conventions.

## Approach and Tools

- **Plain CSS** — all UI styles are written as `.css` files; no Tailwind, PostCSS, Sass/SCSS preprocessing for the app itself (the repo only ships SCSS syntax support as an extension).
- **No component library or design-system framework** — components are hand-written DOM widgets under `src/vs/base/browser/ui`, `src/vs/editor/browser`, and `src/vs/workbench/contrib`; each owns its own stylesheet colocated next to its JS module.
- **Design tokens via CSS custom properties** — the workbench exposes theme variables such as `--monaco-monospace-font`, `--vs-*`, `--workbench-*`, and `--monaco-*` which components consume rather than hard-coding colors, fonts, spacing, radii, stroke widths, etc.
- **Stylelint-based lint pipeline** (`vscode/build/stylelint.ts`) replaces plain stylelint with a custom Node stream that enforces VS Code-specific rules.

## Key Files

| File | Role |
|---|---|
| `vscode/src/vs/platform/theme/common/theme.ts` | Defines `ColorScheme` (`dark`, `light`, `hcDark`, `hcLight`) and `ThemeTypeSelector` (`vs`, `vs-dark`, `hc-black`, `hc-light`) — the four selector classes applied to the document root |
| `vscode/src/vs/workbench/services/themes/common/themeExtensionPoints.ts` | Registers the `themes`, `iconThemes`, `productIconThemes` extension points and their JSON schemas for color/icon/product-icon themes |
| `vscode/build/stylelint.ts` | Custom Gulp-stylelint task enforcing variable-name, layer-scoping, selector-performance, and design-token rules |
| `vscode/src/vs/sessions/browser/parts/media/titlebarpart.css` | Representative of the new `sessions` design-system area under `src/vs/sessions` |
| `vscode/src/vs/base/browser/ui/*/style.css` | Core widget styles (buttons, dialogs, lists, dropdowns, etc.) |

## Architecture and Conventions

1. **Four root selectors drive themes.** `theme.ts` exports `ThemeTypeSelector.VS = 'vs'`, `VS_DARK = 'vs-dark'`, `HC_BLACK = 'hc-black'`, `HC_LIGHT = 'hc-light'`. Themes register against these via the `uiTheme` property in `themeExtensionPoints.ts`.
2. **Layer scoping via `.monaco-workbench`.** The class `.monaco-workbench` is intentionally scoped: it may only appear in selectors under `src/vs/workbench`; files under `src/vs/{base,platform,editor}` are forbidden from using it (enforced by the stylelint layer checker).
3. **Design-system area `src/vs/sessions`.** Styles under this path are where new cross-cutting visual tokens live. The stylelint runs design-token suggestion checks on this subtree by default and can be widened via the `designTokensEverywhere` flag.
4. **Component-owned stylesheets.** Each browser widget directory (`actionbar`, `button`, `dialog`, `dropdown`, `list`, `tree`, …) ships a sibling `.css` file consumed by the corresponding TS module.
5. **CSS custom properties over magic values.** Components reference `var(--monaco-*/*, --vs-*/*, --workbench-*)` tokens instead of literal hex values; token names are validated against `build/lib/stylelint/vscode-known-variables.json`.
6. **Performance guards baked into the linter:**
   - Root-anchored `:has()` selectors on `body/html/:root/.monaco-workbench` are rejected because they cause workbench-wide style invalidation on every DOM mutation (see microsoft/vscode#324985); the rule says "Toggle a class from code instead".
   - Class attribute substring selectors (e.g. `[class*="foo"]`) in production CSS are rejected for the same reason — use a stable marker class.
7. **Extension-scoped isolation.** CSS under `extensions/` is treated differently: unknown-variable checks are skipped there since extensions define their own tokens.

## Enforced Rules (from `vscode/build/stylelint.ts`)

- Unknown CSS custom-property variables in `src/vs/**` are reported as errors; valid names must be added to `build/lib/stylelint/vscode-known-variables.json`.
- `.monaco-workbench` may not be used in `src/vs/{base,platform,editor}/**` — only `src/vs/workbench/**` owns it.
- Root-anchored `:has()` on `body/html/:root/.monaco-workbench` is an error.
- Class attribute substring selectors in production CSS (patterned by `^(?:src[\/\\]vs|extensions)[\/\\]`) are errors; tests under `test|test-data|testData` are exempt.
- Design-token suggestions (codicon font sizes, `font-size`/`weight`/`radius`/`spacing`/`stroke` tokens, deprecated tokens) run advisory-only and do not fail the build.

## Constraints and Observations

- No Tailwind, PostCSS, Sass, or other preprocessor is configured for the workbench; CSS is authored directly.
- There is no shared `tailwind.config.*`, `postcss.config.*`, or `*.scss` processing pipeline for the app code.
- Responsive behavior is achieved through standard CSS media queries inside the per-component CSS files rather than a breakpoint utility system.
- Dark/light/high-contrast variants are expressed by applying one of the four root selector classes defined in `ThemeTypeSelector`; component CSS toggles are typically driven by `prefers-color-scheme` or by runtime class changes rather than separate theme files.