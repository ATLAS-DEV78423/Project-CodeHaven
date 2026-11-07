# Studio Design System

<cite>
**Referenced Files in This Document**
- [design-system.md](file://docs/design/design-system.md)
- [styles.css](file://design/studio/src/styles.css)
- [compat.css](file://design/studio/src/system/compat.css)
- [motion.ts](file://design/studio/src/system/motion.ts)
- [Button.tsx](file://design/studio/src/ui/Button.tsx)
- [Field.tsx](file://design/studio/src/ui/Field.tsx)
- [Stepper.tsx](file://design/studio/src/ui/Stepper.tsx)
- [App.tsx](file://design/studio/src/App.tsx)
- [main.tsx](file://design/studio/src/main.tsx)
- [vite.config.ts](file://design/studio/vite.config.ts)
- [routes.ts](file://design/studio/src/lib/routes.ts)
- [CollaborativeWorkspace.tsx](file://design/studio/src/pages/CollaborativeWorkspace.tsx)
- [agent-connection-map.tsx](file://design/studio/src/components/kokonut/agent-connection-map.tsx)
- [shared-resource-card.tsx](file://design/studio/src/components/kokonut/shared-resource-card.tsx)
- [agent-workspace-card.tsx](file://design/studio/src/components/kokonut/agent-workspace-card.tsx)
</cite>

## Update Summary
**Changes Made**
- Added new Collaborative Workspace route under Editor group
- Updated routing architecture to include collaborative workspace surface
- Documented new kokonut components: AgentConnectionMap, SharedResourceCard, AgentWorkspaceCard
- Added animation and responsive design patterns for collaborative surfaces
- Extended design system with spatial layout patterns for agent collaboration

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Collaborative Workspace Surface](#collaborative-workspace-surface)
7. [Dependency Analysis](#dependency-analysis)
8. [Performance Considerations](#performance-considerations)
9. [Troubleshooting Guide](#troubleshooting-guide)
10. [Conclusion](#conclusion)

## Introduction
This document describes the standalone design system implemented by the `design/studio` application. It is separate from the existing W023 extension internals and from the `apps/web` design contract documented at `docs/design/design-system.md`. The studio's visual contract is still informed by that reference, but its implementation lives under `design/studio/src`, with tokens, layout shells, pages, vendored component adapters, and reusable UI components.

The system is a dark-only React + Vite + Tailwind v4 application. Its core principles are:
- One accent colour (violet).
- Inverse primary buttons as the brightest element on form surfaces.
- Quiet chrome and loud content.
- Designed empty, error, and loading states.
- No light theme.
- Tokens over inline values.

**Section sources**
- [design-system.md:1-20](file://docs/design/design-system.md#L1-L20)

## Project Structure
The studio is an independent Vite application. Its entry point mounts React into `#root` and imports the global stylesheet, which also loads the compatibility layer for vendored components.

```mermaid
graph TB
  main["main.tsx<br/>React root mount"] --> app["App.tsx<br/>Route table"]
  app --> pages["pages/*<br/>Screen components"]
  pages --> layouts["layouts/*<br/>Auth/Ide/Settings shells"]
  pages --> ui["ui/*<br/>Design-system primitives"]
  pages --> components["components/*<br/>Kokonut / MagicUI / React Bits / Shadcn"]
  app --> router["lib/router.ts<br/>lib/routes.ts"]
  main --> styles["styles.css<br/>Tailwind + tokens + globals"]
  styles --> compat["system/compat.css<br/>Vendored adapter"]
  styles --> motion["system/motion.ts<br/>Animation tokens"]
```

**Diagram sources**
- [main.tsx:1-15](file://design/studio/src/main.tsx#L1-L15)
- [App.tsx:1-85](file://design/studio/src/App.tsx#L1-L85)
- [styles.css:1-254](file://design/studio/src/styles.css#L1-L254)
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)
- [motion.ts:1-6](file://design/studio/src/system/motion.ts#L1-L6)

### Entry Points and Build Configuration
- `main.tsx` creates the React root and renders `<App />`.
- `App.tsx` holds a typed route-to-component map; unmatched routes render `NotFound`.
- `vite.config.ts` enables the React and Tailwind plugins and sets the base to `/` so history routing resolves assets correctly.

**Section sources**
- [main.tsx:1-15](file://design/studio/src/main.tsx#L1-L15)
- [App.tsx:1-85](file://design/studio/src/App.tsx#L1-L85)
- [vite.config.ts:1-12](file://design/studio/vite.config.ts#L1-L12)

## Core Components
The design system exposes three primary primitives under `ui/`:

| Primitive | Purpose | Key Behaviors |
|---|---|---|
| Button | Primary, secondary, and destructive actions | Inverse primary variant; focus ring with gap; disabled opacity; accessible attributes forwarded |
| Field | Labelled input with hint or error state | Always has a label; placeholder is never the label; error replaces hint with danger styling |
| Stepper | Three-step onboarding progress | Active/done/todo states; `aria-current`; badge communicates state without relying on colour alone |

These primitives follow the token contract defined in the design system documentation and styled through Tailwind utility classes plus shared CSS classes such as `ring-focus`.

```mermaid
classDiagram
    class Button {
        +variant
        +size
        +block
        +icon
    }

    class Field {
        +label
        +hint
        +error
    }

    class PasswordField {
        +shown
        +toggle()
    }

    class Stepper {
        +current
        +STEPS
    }

    PasswordField --> Field : "uses"
    Stepper --> Button : "visual contrast pattern"
```

**Diagram sources**
- [Button.tsx:1-53](file://design/studio/src/ui/Button.tsx#L1-L53)
- [Field.tsx:1-96](file://design/studio/src/ui/Field.tsx#L1-L96)
- [Stepper.tsx:1-54](file://design/studio/src/ui/Stepper.tsx#L1-L54)

**Section sources**
- [Button.tsx:1-53](file://design/studio/src/ui/Button.tsx#L1-L53)
- [Field.tsx:1-96](file://design/studio/src/ui/Field.tsx#L1-L96)
- [Stepper.tsx:1-54](file://design/studio/src/ui/Stepper.tsx#L1-L54)

## Architecture Overview
The studio separates concerns across layers:

- **Application shell**: `main.tsx` mounts React.
- **Routing**: `App.tsx` maps URL paths to page components.
- **Pages**: Each screen composes layout shells and UI primitives.
- **Layouts**: Reusable containers such as Auth, IDE, and Settings shells.
- **Design primitives**: `ui/` components implement the documented tokens.
- **Vendored components**: Third-party or internal libraries under `components/kokonut`, `components/magicui`, `components/reactbits`, and `components/shadcn`.
- **Compatibility layer**: `system/compat.css` remaps vendored variables to studio tokens.
- **Global styles**: `styles.css` declares Tailwind theme tokens, gradients, shadows, scrollbars, and reduced-motion rules.

```mermaid
graph TB
  subgraph "Shell"
    M["main.tsx"]
    A["App.tsx"]
  end

  subgraph "Surface"
    P["pages/*"]
    L["layouts/*"]
  end

  subgraph "Primitives"
    U["ui/*"]
  end

  subgraph "Vendored"
    K["kokonut/*"]
    MG["magicui/*"]
    RB["reactbits/*"]
    SC["shadcn/*"]
  end

  subgraph "System"
    S["styles.css"]
    C["system/compat.css"]
    MT["system/motion.ts"]
  end

  M --> A --> P --> L
  P --> U
  P --> K
  P --> MG
  P --> RB
  P --> SC
  S --> C
  S --> MT
```

**Diagram sources**
- [main.tsx:1-15](file://design/studio/src/main.tsx#L1-L15)
- [App.tsx:1-85](file://design/studio/src/App.tsx#L1-L85)
- [styles.css:1-254](file://design/studio/src/styles.css#L1-L254)
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)

## Detailed Component Analysis

### Token Layer
Tokens are declared in Tailwind's theme block inside `styles.css`. They include:
- Font stacks for sans and mono.
- Ink surface colours (`ink-950` through `ink-800`).
- Line and foreground scales.
- Semantic colours: danger, success, warning.
- Radius tokens up to `xl`.

The file also defines:
- Brand gradient panel with bloom and grain.
- Focus rings with a visible gap.
- Card and pop shadows.
- Thin dark scrollbars.
- Global reduced-motion suppression.

**Updated** Additional animation and responsive styles were added for collaborative workspace surfaces including agent graph layouts and connection animations.

**Section sources**
- [styles.css:1-254](file://design/studio/src/styles.css#L1-L254)

### Vendored Compatibility Layer
`system/compat.css` is the only place allowed to redefine vendored component variables. It maps:
- React Bits stepper variables to studio ink, line, and foreground tokens.
- Kokonut/MagicUI background/foreground/muted/border/ring variables to studio tokens.
- A default radius that respects the design system's maximum radius.
- A clamp rule ensuring vendored elements do not exceed the system's maximum border radius or font weight.
- Reduced-motion handling scoped to `[data-vendored]` elements.

```mermaid
flowchart TD
  Start(["Vendored component renders"]) --> MapVars["compat.css maps library variables<br/>to studio tokens"]
  MapVars --> ClampRadius["Clamp border-radius to 24px maximum"]
  ClampRadius --> ClampWeight["Clamp font-weight to 600 maximum"]
  ClampWeight --> ReducedMotion["Disable animations when preferred"]
  ReducedMotion --> Render(["Component renders with design-system appearance"])
```

**Diagram sources**
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)

**Section sources**
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)

### Motion Tokens
`system/motion.ts` centralizes animation timing:
- Hover duration.
- State-change duration.
- Panel transition duration.
- Shared easing curve.
- Reduced-motion detection helper.

This file should be the source of truth for durations used by animated components rather than ad hoc numbers.

**Section sources**
- [motion.ts:1-6](file://design/studio/src/system/motion.ts#L1-L6)

### Button Component
The `Button` primitive implements the documented button contract:
- Primary variant uses inverse colour semantics.
- Secondary variant is outlined and muted.
- Danger variant uses semantic danger colour with low-opacity hover.
- Sizes encode height, padding, and text scale.
- Disabled state reduces opacity and prevents pointer interaction.
- Focus behaviour relies on the shared `ring-focus` class.

Complexity is O(1); rendering depends only on props and Tailwind classes.

**Section sources**
- [Button.tsx:1-53](file://design/studio/src/ui/Button.tsx#L1-L53)

### Field and PasswordField Components
`Field` enforces several accessibility and UX rules:
- Every input receives a generated `id` and a matching label.
- Placeholder is never treated as the label.
- Hint and error share one help paragraph.
- Error state changes border colour and adds an alert icon.
- `aria-invalid` and `aria-describedby` connect assistive technology to the control and note.

`PasswordField` extends this with a visibility toggle:
- Toggle button has an explicit `aria-label`.
- Input type switches between text and password.
- Visual feedback uses the same field styling and accessibility attributes.

**Section sources**
- [Field.tsx:1-96](file://design/studio/src/ui/Field.tsx#L1-L96)

### Stepper Component
The stepper models the three-step onboarding flow:
- Steps are constant and typed.
- State is derived from `current`.
- Active step carries `aria-current="step"`.
- Done step shows a check mark instead of a number.
- Screen-reader-only text clarifies each step's status.

```mermaid
flowchart TD
  Enter(["Render Stepper(current)"]) --> Compute["Compute state per step"]
  Compute --> Active{"index === current?"}
  Active -->|Yes| MarkActive["Mark active<br/>bg-fg, text-ink-950, aria-current=step"]
  Active -->|No| CheckDone{"index < current?"}
  CheckDone -->|Yes| MarkDone["Mark done<br/>bordered pill, check badge"]
  CheckDone -->|No| MarkTodo["Mark todo<br/>faint pill, numbered badge"]
  MarkActive --> RenderList["Render ordered list items"]
  MarkDone --> RenderList
  MarkTodo --> RenderList
```

**Diagram sources**
- [Stepper.tsx:1-54](file://design/studio/src/ui/Stepper.tsx#L1-L54)

**Section sources**
- [Stepper.tsx:1-54](file://design/studio/src/ui/Stepper.tsx#L1-L54)

### Routing and Application Shell
`App.tsx` maintains a typed mapping from route paths to page components. This prevents unregistered routes from silently rendering fallback screens. Unknown routes resolve to `NotFound`.

**Updated** The routing now includes the new collaborative workspace route at `/collaborative-workspace` under the Editor group, enabling spatial visualization of agent collaboration workflows.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Router as "router.ts"
  participant App as "App.tsx"
  participant Page as "Page component"

  User->>Router: Change URL
  Router-->>App: useRoute() value
  App->>App: Find route in ROUTES
  alt Route exists
    App->>Page: Render matched page
  else Route missing
    App->>App: Render NotFound(attempted)
  end
```

**Diagram sources**
- [App.tsx:1-85](file://design/studio/src/App.tsx#L1-L85)

**Section sources**
- [App.tsx:1-85](file://design/studio/src/App.tsx#L1-L85)

## Collaborative Workspace Surface

**New Section** The collaborative workspace represents a significant expansion of the design system, introducing spatial layout patterns for multi-agent collaboration visualization.

### Route Integration
The collaborative workspace is registered in the routing system:
- **Path**: `/collaborative-workspace`
- **Group**: Editor
- **Label**: Collaborative workspace
- **Purpose**: Multi-agent session visualization and coordination

### Core Components
The collaborative workspace composes three specialized kokonut components:

| Component | Purpose | Key Features |
|---|---|---|
| AgentConnectionMap | SVG-based communication pathways | Animated connections, active state highlighting, spatial positioning |
| SharedResourceCard | Resource status indicators | Memory/browser/skills tracking, agent activity badges |
| AgentWorkspaceCard | Individual agent workspaces | Task management, file diff display, activity status |

### Spatial Layout Patterns
The design introduces grid-based positioning for complex collaborative interfaces:

```mermaid
graph TB
  subgraph "Collaborative Workspace Layout"
    Grid["agent-graph-grid<br/>Spatial canvas"]
    Resources["Shared Resources<br/>Memory/Browser/Skills"]
    Agents["Agent Workspaces<br/>Alex & Sarah"]
    Connections["SVG Connection Paths<br/>Animated pathways"]
  end
  
  Grid --> Resources
  Grid --> Agents
  Grid --> Connections
```

**Diagram sources**
- [CollaborativeWorkspace.tsx:1-183](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L183)
- [agent-connection-map.tsx:1-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L1-L52)

### Animation System
The collaborative workspace introduces sophisticated animation patterns:

- **Connection Flow**: Animated dashed lines showing data flow between agents
- **Active State Highlighting**: Glowing effects for selected pathways
- **Responsive Behavior**: Mobile-friendly stacked layout for smaller screens
- **Reduced Motion Support**: Respects user preferences for motion sensitivity

### Responsive Design
The collaborative workspace adapts to different screen sizes:
- Desktop: Full spatial layout with SVG connections
- Mobile (< 800px): Stacked card layout with simplified navigation
- Tablet: Adaptive sizing with maintained functionality

**Section sources**
- [CollaborativeWorkspace.tsx:1-183](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L183)
- [routes.ts:1-49](file://design/studio/src/lib/routes.ts#L1-L49)
- [agent-connection-map.tsx:1-52](file://design/studio/src/components/kokonut/agent-connection-map.tsx#L1-L52)
- [shared-resource-card.tsx:1-76](file://design/studio/src/components/kokonut/shared-resource-card.tsx#L1-L76)

## Dependency Analysis
The design system's dependency graph is intentionally shallow:
- Pages depend on primitives, layouts, and selected vendored components.
- Primitives depend on shared utilities and global CSS classes.
- Vendored components depend on the compatibility layer through CSS variable overrides.
- Global styles depend on Tailwind and import the compatibility layer before other rules.

**Updated** The collaborative workspace introduces additional dependencies between kokonut components and spatial layout patterns.

```mermaid
graph LR
  Pages["pages/*"] --> Primitives["ui/*"]
  Pages --> Layouts["layouts/*"]
  Pages --> Vendored["components/*"]
  Vendored --> Compat["system/compat.css"]
  Styles["styles.css"] --> Compat
  Styles --> Globals["global classes<br/>gradient/shadow/scrollbar/reduced-motion"]
  Primitives --> Styles
  Collaborative["CollaborativeWorkspace"] --> Kokonut["kokonut components"]
  Kokonut --> Styles
```

**Diagram sources**
- [styles.css:1-254](file://design/studio/src/styles.css#L1-L254)
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)
- [CollaborativeWorkspace.tsx:1-183](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L183)

**Section sources**
- [styles.css:1-254](file://design/studio/src/styles.css#L1-L254)
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)

## Performance Considerations
- Animations are restricted to properties that avoid layout thrashing: opacity, transform, and background-color.
- Durations are centralized in `motion.ts` and should be reused rather than duplicated.
- Reduced-motion media queries disable animations globally and additionally for vendored components.
- The brand gradient panel uses layered CSS gradients and an inline SVG noise filter rather than external image requests.
- Scrollbars are styled globally but remain thin and non-blocking.
- Button transitions animate only color, background-color, border-color, and transform, avoiding expensive repaints.

**Updated** The collaborative workspace optimizes performance through:
- SVG-based connection rendering for efficient spatial graphics
- CSS transforms for smooth animations without layout recalculations
- Conditional rendering of heavy components based on viewport size
- Efficient state management for multiple agent interactions

## Troubleshooting Guide

### Vendored Components Ignore Theme Colors
If a vendored component renders with unexpected colors or radii:
1. Verify the component receives the expected `data-vendored` context if required by its CSS.
2. Confirm the relevant CSS variables are present in `compat.css`.
3. Ensure no inline style or higher-precedence stylesheet overrides the mapped variable.
4. Check that the variable points to a studio token rather than a hard-coded hex value.

**Section sources**
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)

### Focus Ring Is Not Visible
Focus visibility is provided by the shared `ring-focus` class. If it is missing:
- Confirm the component applies `ring-focus` or `ring-focus-light` where appropriate.
- Avoid overriding `outline` without restoring a visible focus indicator.
- Check custom CSS that may hide outlines globally.

**Section sources**
- [styles.css:1-254](file://design/studio/src/styles.css#L1-L254)

### Stepper State Does Not Communicate Clearly
The stepper must not rely on colour alone:
- Active steps carry `aria-current="step"`.
- Done steps replace the number with a check mark.
- Screen-reader-only text clarifies completion status.
- Validate the computed state logic against the current index.

**Section sources**
- [Stepper.tsx:1-54](file://design/studio/src/ui/Stepper.tsx#L1-L54)

### Field Accessibility Is Missing
For every input:
- Ensure a label with a matching `htmlFor` attribute.
- Provide `aria-invalid` when there is an error.
- Connect help text using `aria-describedby`.
- Never treat the placeholder as the label.

**Section sources**
- [Field.tsx:1-96](file://design/studio/src/ui/Field.tsx#L1-L96)

### Animation Violates Reduced-Motion Preference
Check both global and vendored scopes:
- Global reduced-motion is handled in `styles.css`.
- Vendored components are additionally constrained in `compat.css`.
- Custom animations should use durations from `motion.ts` and respect `prefers-reduced-motion`.

**Section sources**
- [styles.css:1-254](file://design/studio/src/styles.css#L1-L254)
- [compat.css:1-56](file://design/studio/src/system/compat.css#L1-L56)
- [motion.ts:1-6](file://design/studio/src/system/motion.ts#L1-L6)

### Collaborative Workspace Layout Issues
For collaborative workspace problems:
- Verify the `agent-graph-grid` container has sufficient dimensions for desktop layout.
- Check that SVG connection paths are properly positioned within the viewBox.
- Ensure responsive breakpoints are respected for mobile layouts.
- Validate that active link states are properly managed in component state.

**Section sources**
- [CollaborativeWorkspace.tsx:1-183](file://design/studio/src/pages/CollaborativeWorkspace.tsx#L1-L183)
- [styles.css:150-254](file://design/studio/src/styles.css#L150-L254)

## Conclusion
The studio design system is a small, disciplined layer built around Tailwind tokens, a few focused React primitives, and a compatibility shim for vendored components. Its strength lies in enforcing a single accent, dark-only surface hierarchy, accessible form patterns, and consistent motion behavior.

**Updated** The addition of the collaborative workspace surface demonstrates the system's scalability, introducing spatial layout patterns and complex animation systems while maintaining design consistency. When adding new UI, prefer extending `ui/` primitives or composing existing pages rather than introducing inline tokens or duplicating styles.