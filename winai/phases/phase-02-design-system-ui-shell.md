# Phase 02: Design System & Core UI Shell

- **Status:** Completed
- **Prerequisites:** Phase 01

## Overview & Goals

Translate `winai/DESIGN.md` (**antigravity-helper Playful**) into a complete, reusable CSS token system and component foundation for the 340px VS Code sidebar, plus the persistent Header Bar and Disconnected / Loading / Empty states.

**Non-Goals:**
- Do not wire real Antigravity RPC data yet (Phase 03).
- Do not implement the full `LIMITS`, `ACTIVE CHAT`, `ACTIVITY & THINKS`, or `ALERTS & SOUND` interactive cards yet (Phases 04–06); render clean placeholder slots or skeleton states only where needed for layout verification.

## Reference Images

- `../ref-image/project.png` — Match the compact 340px vertical sidebar layout, top header bar (`ag` badge + `antigravity-helper` title + live status pill + refresh icon button + settings gear button), stacked rounded section cards, and clear visual hierarchy — styled strictly with the **antigravity-helper Playful** palette and typography from `winai/DESIGN.md` (NOT the dark neon colors in the wireframe screenshot).

## Technical Specification

### Architecture & Design

- **Theme Tokens (`src/webview/styles/tokens.css`):**
  - Implement every Light and Dark color token from `winai/DESIGN.md` as semantic CSS custom properties (`--color-primary`, `--color-primary-container`, `--color-secondary`, `--color-secondary-container`, `--color-tertiary`, `--color-tertiary-container`, `--color-error`, `--color-surface`, `--color-surface-container`, `--color-surface-container-low`, `--color-surface-container-high`, `--color-surface-container-lowest`, `--color-surface-dim`, `--color-on-surface`, `--color-on-surface-variant`, `--color-outline`, `--color-outline-variant`, etc.).
  - Support three theme modes via `data-theme="light" | "dark"`:
    - `auto`: automatically tracks VS Code's `body.vscode-dark` / `body.vscode-high-contrast` vs `body.vscode-light` class using a `MutationObserver`.
    - `light` / `dark`: explicit user override from settings.
- **Typography (`src/webview/styles/typography.css`):**
  - Bundle or load `Nunito Sans` (weights 400, 500, 600, 700) and `Red Hat Mono` (weight 500) cleanly for offline VS Code webviews (prefer `@fontsource/nunito-sans` and `@fontsource/red-hat-mono` so CSP never needs external font CDNs).
  - Apply `font-variant-numeric: tabular-nums` to all `.mono-sm` / numeric telemetry classes so quota counts, percentages, and timestamps never jitter.
- **Layout, Shapes & Motion (`src/webview/styles/base.css`):**
  - 4px base spacing tokens (`--space-xs: 4px`, `--space-sm: 8px`, `--space-md: 12px`, `--space-lg: 16px`, `--space-xl: 24px`).
  - Radius tokens (`--radius-sm: 6px`, `--radius-default: 12px`, `--radius-md: 16px`, `--radius-lg: 20px`, `--radius-full: 9999px`).
  - Motion tokens (`--motion-state: 150ms cubic-bezier(0.2, 0, 0, 1)`, `--motion-meter: 300ms cubic-bezier(0.2, 0, 0, 1)`, `--motion-enter: 220ms cubic-bezier(0.2, 0, 0, 1)`) with `@media (prefers-reduced-motion: reduce)` disabling transitions/spin animations.
- **Shared UI Primitives (`src/webview/components/ui/`):**
  - `SectionCard.tsx` — tonal `surface-container` card with `1px solid var(--color-outline-variant)`, `16px` radius, `12px` padding, uppercase tracked `title-sm` header, optional right-side badge/action slot, and optional collapsible chevron.
  - `StatusPill.tsx` — pill badge (`full` radius) for connection & thinking states (`Listening` in tertiary/mint container, `Thinking...` in secondary/sky container, `Disconnected` in error container, `Connecting...` in primary/butter-yellow container).
  - `ProgressBar.tsx` — pill track (`surface-container-lowest` / `surface-dim`) with animated 300ms fill supporting `primary` (butter yellow), `secondary` (sky blue), `tertiary` (mint green), and `error` (low-quota warning) variants.
  - `IconButton.tsx` — accessible 28×28px rounded button with tooltip, focus ring, and optional spin state (for manual refresh).
- **Core Shell Components:**
  - `HeaderBar.tsx` — `ag` square rounded emblem, `antigravity-helper` label, live `StatusPill`, Refresh `IconButton`, and Settings gear `IconButton`.
  - `DisconnectedState.tsx` — friendly empty/offline card displayed when Antigravity is not running or unreachable, with last error detail, `Retry Connection` primary pill button, and brief troubleshooting copy.

### Files to Create / Modify

- `package.json` — add `@fontsource/nunito-sans`, `@fontsource/red-hat-mono`, and `lucide-react` (or lightweight inline SVG icons).
- `src/webview/styles/tokens.css` — Light & Dark CSS variables matching `winai/DESIGN.md`.
- `src/webview/styles/base.css` — reset, typography classes, spacing/radius/motion tokens, reduced-motion rules.
- `src/webview/hooks/useThemeMode.ts` — detects VS Code body theme class (`vscode-dark` / `vscode-light`) and applies `auto` / `light` / `dark`.
- `src/webview/components/ui/SectionCard.tsx` — reusable card container.
- `src/webview/components/ui/StatusPill.tsx` — status pill component.
- `src/webview/components/ui/ProgressBar.tsx` — smooth accessible progress meter (`role="progressbar"`).
- `src/webview/components/ui/IconButton.tsx` — accessible icon button.
- `src/webview/components/HeaderBar.tsx` — top bar matching `project.png` layout with `DESIGN.md` styling.
- `src/webview/components/DisconnectedState.tsx` — offline / reconnecting empty state card.
- `src/webview/App.tsx` — integrates `useThemeMode`, `HeaderBar`, and switches between `DisconnectedState` and main dashboard layout.
- `tests/uiPrimitives.test.ts` — unit tests for theme mode resolution and progress clamping/formatting helpers.

### Edge Cases & Constraints

- Zero external network requests for fonts (bundle `@fontsource/*` locally so CSP remains strict and offline mode works).
- Must look crisp at widths down to 260px and up to 440px (VS Code sidebar drag-resize) without horizontal scrollbars.
- Never inspect or copy UI or theme styles from `https://github.com/Winlentia/antigravity-panel`.
- If any new tokens or component rules are introduced beyond `winai/DESIGN.md`, document them in `winai/DESIGN.md`.

## Tasks

- [x] Install `@fontsource/nunito-sans` and `@fontsource/red-hat-mono` (and icon library if used) and configure Vite asset bundling for webview fonts.
- [x] Create `src/webview/styles/tokens.css` and `src/webview/styles/base.css` implementing all Light & Dark tokens, typography scales, spacing, radii, and motion rules from `winai/DESIGN.md`.
- [x] Implement `src/webview/hooks/useThemeMode.ts` to sync with VS Code's light/dark body classes and respect explicit theme overrides.
- [x] Build reusable UI primitives: `SectionCard`, `StatusPill`, `ProgressBar`, and `IconButton`.
- [x] Build `HeaderBar` (`ag` emblem, `antigravity-helper`, `StatusPill`, Refresh, Settings gear) and `DisconnectedState` fallback view, and wire them into `src/webview/App.tsx`.
- [x] Document any newly added semantic UI tokens or component conventions in `winai/DESIGN.md` (if extended beyond existing tokens).
- [x] Add unit tests in `tests/uiPrimitives.test.ts` and run `typecheck`, `lint`, `test`, and `build`.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - Light and Dark themes match every hex token in `winai/DESIGN.md` with legible contrast and zero external font requests.
  - `HeaderBar` and `DisconnectedState` render cleanly inside a 340px sidebar column with no horizontal overflow and respect `prefers-reduced-motion`.

## Verification Results

- `npm run typecheck`: Passed (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`)
- `npm run lint`: Passed (`eslint .`)
- `npm test`: Passed (2 test files, 19/19 tests passing including 11 new tests in `tests/uiPrimitives.test.ts`)
- `npm run build`: Passed (`dist/extension.js` + `dist/webview/assets/index.js`, `index.css`, and bundled local `@fontsource` `.woff2`/`.woff` font files)
