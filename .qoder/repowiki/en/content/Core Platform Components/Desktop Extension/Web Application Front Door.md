# Web Application Front Door

<cite>
**Referenced Files in This Document**
- [apps/web/package.json](file://apps/web/package.json)
- [apps/web/vite.config.ts](file://apps/web/vite.config.ts)
- [apps/web/index.html](file://apps/web/index.html)
- [apps/web/src/main.tsx](file://apps/web/src/main.tsx)
- [apps/web/src/app.css](file://apps/web/src/app.css)
- [apps/web/tsconfig.json](file://apps/web/tsconfig.json)
- [apps/web/drive.mjs](file://apps/web/drive.mjs)
- [apps/web/drive-github.mjs](file://apps/web/drive-github.mjs)
- [apps/web/drive-signup.mjs](file://apps/web/drive-signup.mjs)
- [design/studio/src/App.tsx](file://design/studio/src/App.tsx)
- [design/studio/src/lib/router.ts](file://design/studio/src/lib/router.ts)
- [design/studio/src/lib/routes.ts](file://design/studio/src/lib/routes.ts)
- [design/studio/src/components/baseui/navigation-menu.tsx](file://design/studio/src/components/baseui/navigation-menu.tsx)
- [design/studio/src/pages/Entry.tsx](file://design/studio/src/pages/Entry.tsx)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)

## Introduction
`apps/web` is the real product entry point for CodeHaven’s web application. It is a Vite-built React SPA that mounts the studio design artifact, uses history-based routing, and renders authenticated pages through the studio’s `App`. The previous static front door has been replaced by this SPA, which resolves identity from server cookies rather than client-side tokens.

This document explains how the web app bootstraps the studio, how navigation works without hash fragments, how Base UI and shadcn components are used, and what testing and deployment implications follow — especially because W023 (Desktop Extension) does not cover this new front door.

## Project Structure
`apps/web` is intentionally small: it owns only the build configuration, HTML shell, CSS source discovery, and the single React bootstrap. All pages, layouts, routes, and UI components live under `design/studio/src`, which this package imports directly.

```mermaid
graph TB
  Browser["Browser"] --> IndexHTML["index.html<br/>loads /src/main.tsx"]
  IndexHTML --> MainTSX["main.tsx<br/>mounts <App />"]
  MainTSX --> StudioApp["@studio/App.tsx"]
  StudioApp --> Router["lib/router.ts<br/>history routing"]
  StudioApp --> Routes["lib/routes.ts<br/>route table"]
  StudioApp --> Pages["Studio pages<br/>Entry, SignIn, Dashboard, Settings, Account..."]
  Pages --> NavMenu["Base UI navigation menu"]
  Pages --> Shadcn["shadcn Tooltip and Skeleton"]
```

**Diagram sources**
- [apps/web/index.html:1-13](file://apps/web/index.html#L1-L13)
- [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21)
- [design/studio/src/App.tsx:1-83](file://design/studio/src/App.tsx#L1-L83)
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)
- [design/studio/src/lib/routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48)
- [design/studio/src/components/baseui/navigation-menu.tsx:1-235](file://design/studio/src/components/baseui/navigation-menu.tsx#L1-L235)

Key observations:

| Area | Responsibility | Evidence |
|---|---|---|
| Build tooling | Vite with React and Tailwind plugins | [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26), [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38) |
| HTML shell | Renders `#root` and loads the module entry | [apps/web/index.html:1-13](file://apps/web/index.html#L1-L13) |
| App bootstrap | Creates the React root and mounts `<App>` | [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21) |
| Styling | Imports studio styles and declares studio as a Tailwind source | [apps/web/src/app.css:1-8](file://apps/web/src/app.css#L1-L8) |
| TypeScript | Maps `@studio/*` to the sibling studio source | [apps/web/tsconfig.json:1-22](file://apps/web/tsconfig.json#L1-L22) |
| Routing | History routing with a centralized route table | [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83), [design/studio/src/lib/routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48) |
| Entry resolver | Decides between sign-in and dashboard using server session state | [design/studio/src/pages/Entry.tsx:1-98](file://design/studio/src/pages/Entry.tsx#L1-L98) |

**Section sources**
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)
- [apps/web/index.html:1-13](file://apps/web/index.html#L1-L13)
- [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21)
- [apps/web/src/app.css:1-8](file://apps/web/src/app.css#L1-L8)
- [apps/web/tsconfig.json:1-22](file://apps/web/tsconfig.json#L1-L22)

## Core Components

### Web Package Bootstrap
The web package contains no application logic beyond mounting the studio. Its responsibilities are:

- Load `index.html`, which defines the `#root` container and imports `/src/main.tsx`.
- Create a React 19 root in strict mode.
- Mount `@studio/App`.
- Import studio styles through `app.css`.

There is no token hydration or client-side store initialization. Identity comes from `httpOnly` cookies, so the page can mount immediately and fetch session state on demand.

**Section sources**
- [apps/web/index.html:1-13](file://apps/web/index.html#L1-L13)
- [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21)
- [apps/web/src/app.css:1-8](file://apps/web/src/app.css#L1-L8)

### Studio Route Registry and App Shell
`design/studio/src/App.tsx` is the SPA’s route registry. Each route path maps to a component factory. The `useRoute` hook returns the current URL path, and `App` looks up the matching route in `ROUTES`. If no route matches, it renders `NotFound` with the attempted path instead of falling back to an unrelated page.

This design makes missing pages a compile-time safety problem: adding a route to the table without registering its component breaks the type-checked render map.

**Section sources**
- [design/studio/src/App.tsx:1-83](file://design/studio/src/App.tsx#L1-L83)
- [design/studio/src/lib/routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48)

### History Router
The router implements browser history routing, not hash routing. It:

- Normalizes paths by removing trailing slashes.
- Uses `window.location.pathname` as the current route.
- Updates history via `pushState` or `replaceState`.
- Dispatches a custom `codehaven:navigate` event after programmatic navigation.
- Listens to `popstate`, the custom navigate event, and global click events.
- Intercepts same-origin anchor clicks and prevents default behavior unless the link opts out with `data-native`.
- Scrolls to the top on navigation.

This allows ordinary `<a href="/settings/members">` links to behave like SPA navigation while still supporting OAuth redirects that require a real browser navigation.

```mermaid
flowchart TD
  Start["User navigates"] --> Type{"Navigation type"}
  Type -->|"Click <a>"| Intercept["Intercept click"]
  Type -->|"Programmatic"|"Use pushState or replaceState"
  Intercept --> CheckAnchor["Find closest anchor"]
  CheckAnchor --> Valid{"Same-origin path?"}
  Valid -->|"No"| Allow["Allow normal browser behavior"]
  Valid -->|"Yes"| Native{"Has data-native?"}
  Native -->|"Yes"| Allow
  Native -->|"No"| Prevent["Prevent default"]
  Prevent --> Push["Push history state"]
  Push --> Event["Dispatch codehaven:navigate"]
  Event --> Update["useRoute updates route and scrolls"]
```

**Diagram sources**
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)

**Section sources**
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)

### Base UI Navigation Menu
The studio ships a navigation menu component adapted from shadcn’s ReUI implementation but rebuilt on `@base-ui/react`. It provides:

- A root, list, item, trigger, content, portal, positioner, popup, and viewport model.
- Consistent motion variables for opening and closing panels.
- Trigger styling aligned with the project’s design tokens.
- A mounted-but-hidden popup strategy so exit animations play correctly.
- Integration with plain anchors instead of Next.js-specific link components.

This is the primary chrome component used by authenticated surfaces such as settings, account, and workspace shells.

**Section sources**
- [design/studio/src/components/baseui/navigation-menu.tsx:1-235](file://design/studio/src/components/baseui/navigation-menu.tsx#L1-L235)

### shadcn Components
The web package depends on React and React DOM; styling and utility components come from the studio. The referenced shadcn-style components include tooltip and skeleton components used across studio surfaces. These are styled through Tailwind classes declared against the studio source directory.

**Section sources**
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [apps/web/src/app.css:1-8](file://apps/web/src/app.css#L1-L8)

### Entry Resolver
The entry page is the decision point at `/`. It calls the session lookup, then navigates to:

- `/sign-in` when no user is present.
- `/dashboard` when a user is present.
- An error branch when the session request fails, allowing retry or manual sign-in.

This means `/` is not itself a rendered surface; it resolves identity first. The fallback text explains that nothing is stored locally and that the decision comes from `GET /bff/auth/session`.

```mermaid
sequenceDiagram
  participant Browser as "Browser"
  participant Entry as "Entry page"
  participant Session as "Session lookup"
  participant Router as "Router"
  participant Page as "Target page"

  Browser->>Entry: Navigate to "/"
  Entry->>Session: currentUser()
  Session-->>Entry: User or null
  alt Signed in
    Entry->>Router: navigate("/dashboard")
    Router-->>Page: Render Dashboard
  else Not signed in
    Entry->>Router: navigate("/sign-in")
    Router-->>Page: Render SignIn
  end
```

**Diagram sources**
- [design/studio/src/pages/Entry.tsx:1-98](file://design/studio/src/pages/Entry.tsx#L1-L98)
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)

**Section sources**
- [design/studio/src/pages/Entry.tsx:1-98](file://design/studio/src/pages/Entry.tsx#L1-L98)

## Architecture Overview
At runtime, the browser loads the Vite-built SPA from `/`. The SPA mounts the studio’s `App`, which reads the current history path and renders the matched page. Authentication is cookie-based, so the SPA does not initialize a client token store. The entry resolver performs one network call to determine whether to show sign-in or dashboard.

```mermaid
graph TB
  subgraph "Browser"
    HTML["index.html"]
    JS["React SPA<br/>main.tsx + @studio/App"]
    Router["History router"]
    Pages["Authenticated pages"]
  end

  subgraph "Server"
    BFF["/bff/auth/session"]
    Auth["Authentication provider"]
  end

  HTML --> JS
  JS --> Router
  Router --> Pages
  Pages --> BFF
  BFF --> Auth
```

**Diagram sources**
- [apps/web/index.html:1-13](file://apps/web/index.html#L1-L13)
- [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21)
- [design/studio/src/App.tsx:1-83](file://design/studio/src/App.tsx#L1-L83)
- [design/studio/src/pages/Entry.tsx:1-98](file://design/studio/src/pages/Entry.tsx#L1-L98)

## Detailed Component Analysis

### Vite Configuration
The Vite config is load-bearing for two reasons:

1. **Deduplication**: The studio is an npm project outside the pnpm workspace with its own dependencies. Without deduplicating `react` and `react-dom`, Vite would bundle two copies of React, causing hooks to fail at runtime.
2. **Source access**: The studio source lives outside the Vite project root. `fs.allow` permits serving it during development, and the `@studio` alias points to it.

The base is set to `/` so history routes resolve from the origin root. Assets under nested routes such as `/settings/members` must resolve relative to `/`, not `/settings/members`.

**Section sources**
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)

### TypeScript Configuration
The web package’s TypeScript config:

- Targets ES2022 with DOM types.
- Uses bundler module resolution.
- Enables strict checks.
- Allows importing `.tsx` extensions.
- Maps `@studio/*` to `../../design/studio/src/*`.
- Includes both `src` and the studio source so type checking covers shared components.

**Section sources**
- [apps/web/tsconfig.json:1-22](file://apps/web/tsconfig.json#L1-L22)

### CSS and Tailwind Source Discovery
Tailwind scans sources from the Vite project root (`apps/web`). Because all class names are written inside the studio, `app.css` explicitly declares the studio directory as a Tailwind source. Without this declaration, the build emits no utilities and the SPA renders unstyled.

**Section sources**
- [apps/web/src/app.css:1-8](file://apps/web/src/app.css#L1-L8)

### Client Navigation and External Links
The router intercepts same-origin anchor clicks. This is important for SPA navigation, but it also creates a risk for OAuth providers: if a provider link lacks `data-native`, the router treats it as internal navigation and shows “not found” instead of leaving the page.

The drive script for GitHub explicitly checks whether the link has `data-native`, because HTTP tests alone cannot prove that the client router allows the provider redirect.

```mermaid
flowchart TD
  Click["User clicks anchor"] --> Origin{"Same-origin path?"}
  Origin -->|"No"| Browser["Normal browser navigation"]
  Origin -->|"Yes"| Meta{"Modifier key or non-left click?"}
  Meta -->|"Yes"| Browser
  Meta -->|"No"| Download{"Download attribute?"}
  Download -->|"Yes"| Browser
  Download -->|"No"| Native{"Has data-native?"}
  Native -->|"Yes"| Browser
  Native -->|"No"| SPA["Client router navigates"]
```

**Diagram sources**
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)
- [apps/web/drive-github.mjs:1-107](file://apps/web/drive-github.mjs#L1-L107)

**Section sources**
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)
- [apps/web/drive-github.mjs:1-107](file://apps/web/drive-github.mjs#L1-L107)

### CSRF and Cookie Behavior
The entry comment states that the CSRF cookie is fetched on demand by the first request that needs it. This avoids forcing every page view to pay a refresh round trip. The drive scripts verify observable cookie behavior:

- `drive.mjs` checks whether `ch_csrf=` appears in `document.cookie`.
- `drive-signup.mjs` checks whether the CSRF cookie is visible to the page after submission.

These scripts simulate a person typing into forms and submitting them through the DevTools protocol, covering behavior that pure HTTP tests cannot observe.

**Section sources**
- [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21)
- [apps/web/drive.mjs:1-106](file://apps/web/drive.mjs#L1-L106)
- [apps/web/drive-signup.mjs:1-196](file://apps/web/drive-signup.mjs#L1-L196)

### Sign-Up and Verification Flow
`drive-signup.mjs` drives the full sign-up and verification flow:

1. Navigates to `/sign-up`.
2. Fills form fields using autocomplete attributes.
3. Submits the form.
4. Reads the verification code from a mail directory.
5. Pastes or types the six-digit code into digit inputs.
6. Submits verification.
7. Reloads the root path to validate that the session survives a fresh navigation.

This is a realistic end-to-end test of cookie handling, form rendering, paste behavior, and authentication persistence.

**Section sources**
- [apps/web/drive-signup.mjs:1-196](file://apps/web/drive-signup.mjs#L1-L196)

## Dependency Analysis

```mermaid
graph LR
  WebPkg["apps/web/package.json"] --> Vite["Vite build"]
  WebPkg --> React["React 19"]
  WebPkg --> Tailwind["Tailwind v4"]
  Vite --> StudioSrc["design/studio/src"]
  MainTSX["apps/web/src/main.tsx"] --> StudioApp["design/studio/src/App.tsx"]
  StudioApp --> RouterMod["design/studio/src/lib/router.ts"]
  StudioApp --> RoutesMod["design/studio/src/lib/routes.ts"]
  StudioApp --> Pages["Studio pages"]
  Pages --> NavMenu["Base UI navigation menu"]
  Pages --> Shadcn["shadcn components"]
```

**Diagram sources**
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21)
- [design/studio/src/App.tsx:1-83](file://design/studio/src/App.tsx#L1-L83)
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)
- [design/studio/src/lib/routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48)
- [design/studio/src/components/baseui/navigation-menu.tsx:1-235](file://design/studio/src/components/baseui/navigation-menu.tsx#L1-L235)

Coupling and cohesion:

- `apps/web` has very low coupling: it depends only on the studio’s public entry and on the React runtime.
- The studio owns routing, pages, layout shells, and UI primitives.
- The router is cohesive around history navigation and link interception.
- The route table is separate from JSX to avoid circular imports and to support command palette consumption.
- The navigation menu is decoupled from Next.js routing and adapts to plain anchors.

External integration points:

- Server endpoints: `/bff/auth/session` and related authentication routes.
- OAuth provider: GitHub redirect handled through a native anchor.
- Mail delivery: local mail directory used by the signup drive script.
- DevTools protocol: used by drive scripts to control a real browser.

**Section sources**
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)
- [apps/web/src/main.tsx:1-21](file://apps/web/src/main.tsx#L1-L21)
- [design/studio/src/App.tsx:1-83](file://design/studio/src/App.tsx#L1-L83)
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)
- [design/studio/src/lib/routes.ts:1-48](file://design/studio/src/lib/routes.ts#L1-L48)
- [apps/web/drive-signup.mjs:1-196](file://apps/web/drive-signup.mjs#L1-L196)
- [apps/web/drive-github.mjs:1-107](file://apps/web/drive-github.mjs#L1-L107)

## Performance Considerations
- Single React copy: `dedupe` ensures only one React instance runs, avoiding duplicate context and hook errors.
- Minimal client state: No token hydration means faster initial render.
- On-demand CSRF: The CSRF cookie is requested only when needed, reducing unnecessary network traffic on first paint.
- History assets: Setting `base: "/"` avoids asset-path ambiguity for nested routes.
- Tailwind scanning: Explicitly declaring the studio as a Tailwind source avoids shipping unused utilities while ensuring all generated classes exist.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| SPA renders unstyled | Tailwind did not scan the studio source | Ensure `app.css` imports studio styles and declares the studio directory as a Tailwind source. |
| Hooks throw at runtime | Two copies of React were bundled | Verify Vite `dedupe` includes `react` and `react-dom`, and that the studio is not resolved from its own `node_modules`. |
| Nested routes cannot find assets | Vite base path is wrong | Keep `base: "/"` so assets resolve from the origin root. |
| OAuth link does not leave the page | Router intercepted a same-origin anchor | Add `data-native` to the provider anchor so the browser performs a real navigation. |
| Unknown path shows unexpected page | Route table mismatch or missing registration | Add the path to `routes.ts` and register it in `App.tsx`; otherwise the type-checked render map will fail to compile. |
| Session check fails offline | Network request to `/bff/auth/session` failed | Show retry and sign-in options; do not treat offline as signed-out. |
| Drive scripts cannot connect | DevTools target not available | Ensure Chrome is launched with debugging port 9222 and wait for a page target before navigating. |

**Section sources**
- [apps/web/src/app.css:1-8](file://apps/web/src/app.css#L1-L8)
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)
- [design/studio/src/App.tsx:1-83](file://design/studio/src/App.tsx#L1-L83)
- [design/studio/src/lib/router.ts:1-83](file://design/studio/src/lib/router.ts#L1-L83)
- [apps/web/drive-github.mjs:1-107](file://apps/web/drive-github.mjs#L1-L107)

## Conclusion
`apps/web` is now the real product front door. It delegates all UI to the studio, relies on history routing, uses Base UI for navigation chrome, and consumes shadcn components for reusable surfaces. Authentication is cookie-driven, so the SPA avoids client-side token management and instead resolves identity from the server on the entry page.

Because W023 (Desktop Extension) does not cover this SPA, any release process that previously relied on the old static front door must be updated. Testing should continue to combine:

- HTTP-level route coverage.
- Real-browser drive scripts for CSRF, form submission, OAuth navigation, and session persistence.
- Type-checked route registration to prevent blank screens.
- Build validation that Tailwind and React are correctly configured for the shared studio source.