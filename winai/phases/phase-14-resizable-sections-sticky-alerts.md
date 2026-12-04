# Phase 14: Resizable Section Heights & Sticky Bottom Alerts Panel

- **Status:** Completed
- **Prerequisites:** Phase 12, Phase 13

## Overview & Goals

Give users direct vertical control over the two scrollable telemetry/content cards (`ACTIVITY & THINKS` and `MD PREVIEWER`) and keep `ALERTS & SOUND` permanently accessible at the bottom of the sidebar without consuming vertical space by default.

**Goals:**
1. Add a custom bottom-edge drag resize handle to `ActivityThinksCard` (feed viewport) and `MdPreviewCard` (preview viewport) with smooth pointer-captured dragging, min/max clamping, double-click to reset to default height, keyboard adjustment support (`ArrowUp` / `ArrowDown` / `Home` / `End`), and persistence across VS Code reloads via webview state.
2. Convert the sidebar root container in `App.tsx` to a viewport-locked flex column (`height: 100vh`) where the primary dashboard cards scroll independently above a bottom-docked, sticky `ALERTS & SOUND` footer region.
3. Default `AlertsSoundCard` to **collapsed** when docked at the bottom and persist its expanded/collapsed state across reloads via webview state.

**Non-Goals:**
- Resizing `LIMITS`, `ACTIVE CHAT`, or `ALERTS & SOUND` card heights.
- Persisting section heights to VS Code `settings.json` (heights and dock collapse state are per-webview UI layout state persisted via `vscodeApi.getState()` / `setState()`).
- Showing `ALERTS & SOUND` in the disconnected or settings views (preserve existing visibility: shown only in the connected dashboard view).

## Reference Images

- `../ref-image/ui-dark-reference.png` — Dark-only charcoal palette (`#131316` surface, `#1F1F22` cards, `rgba(255, 255, 255, 0.08)` subtle borders, `#8ED5FF` / `#38BDF8` Sky Cyan accents). New resize handles and the sticky bottom dock divider must blend seamlessly with this tonal dark hierarchy.

## Technical Specification

### Architecture & Design

#### 1. Persisted Webview Layout State (`src/webview/utils/layoutPersistence.ts`)
Centralize reading/writing persisted webview UI layout state using `getVsCodeApi().getState()` / `setState()`, preserving existing keys (such as `selectedProvider`):
- Shape merged into the existing persisted state record:
  ```ts
  export interface PersistedLayoutState {
    activityFeedHeight?: number;
    mdPreviewHeight?: number;
    alertsCollapsed?: boolean;
  }
  ```
- Constants & clamping bounds:
  - `ACTIVITY_HEIGHT_DEFAULT = 220`, `ACTIVITY_HEIGHT_MIN = 100`, `ACTIVITY_HEIGHT_MAX = 600`
  - `MD_PREVIEW_HEIGHT_DEFAULT = 320`, `MD_PREVIEW_HEIGHT_MIN = 120`, `MD_PREVIEW_HEIGHT_MAX = 720`
  - `ALERTS_COLLAPSED_DEFAULT = true`
- Helper functions (pure & unit-testable):
  - `clampSectionHeight(value: unknown, min: number, max: number, fallback: number): number`
  - `readPersistedLayoutState(): Required<PersistedLayoutState>`
  - `patchPersistedWebviewState(patch: Record<string, unknown>): void` — merges `patch` into existing `getVsCodeApi().getState()` without clobbering `selectedProvider` or other persisted fields.

#### 2. Reusable `ResizeHandle` UI Primitive (`src/webview/components/ui/ResizeHandle.tsx`)
A slim, unobtrusive horizontal drag handle anchored at the bottom of a resizable container, aligned with `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md`:
- **Props:**
  ```ts
  export interface ResizeHandleProps {
    ariaLabel: string;
    currentHeight: number;
    minHeight: number;
    maxHeight: number;
    defaultHeight: number;
    onResize: (nextHeight: number) => void;
    onResizeEnd?: (finalHeight: number) => void;
    onReset?: () => void;
  }
  ```
- **Visual design:**
  - Full-width interactive hit area (`height: 12px`, `cursor: ns-resize`, `touch-action: none`, `user-select: none`) centered with a subtle `28px × 3px` rounded pill grip (`border-radius: var(--radius-full)`).
  - Resting color: `var(--color-outline-variant)` at low opacity (`0.45`); hover color: `var(--color-on-surface-variant)`; active dragging color: `var(--color-primary-container)` (`#38BDF8` Sky Cyan).
  - Respects `prefers-reduced-motion` via `var(--motion-state)`.
- **Interaction behavior:**
  - `onPointerDown`: captures pointer (`setPointerCapture`), records `startY = event.clientY` and `startHeight = currentHeight`, sets `document.body.style.userSelect = 'none'` and `cursor = 'ns-resize'` while dragging.
  - `onPointerMove`: computes `clampSectionHeight(startHeight + (event.clientY - startY), minHeight, maxHeight, defaultHeight)` and calls `onResize(nextHeight)` smoothly.
  - `onPointerUp` / `onPointerCancel`: releases pointer capture, restores body styles, and calls `onResizeEnd(finalHeight)` so persistence happens once on release (avoiding excessive `setState` calls during drag).
  - `onDoubleClick`: resets height to `defaultHeight` (calls `onReset?.()` or `onResize(defaultHeight)` + `onResizeEnd?.(defaultHeight)`).
  - **Keyboard accessibility (`role="separator"`, `aria-orientation="horizontal"`, `aria-valuenow`, `aria-valuemin`, `aria-valuemax`, `tabIndex={0}`):**
    - `ArrowDown`: `+20px` (clamped), calls `onResize` + `onResizeEnd`.
    - `ArrowUp`: `-20px` (clamped), calls `onResize` + `onResizeEnd`.
    - `Home`: reset to `defaultHeight`.
    - `Enter` / `Space` (optional or `0` reset): keep `Home` as reset and `ArrowUp`/`ArrowDown` for step resizing.

#### 3. Resizable `ActivityThinksCard` (`src/webview/components/ActivityThinksCard.tsx`)
- Accept optional props:
  - `feedHeight?: number` (defaults to `220`)
  - `onFeedHeightChange?: (height: number) => void`
  - `onFeedHeightCommit?: (height: number) => void`
- Apply `height: `${feedHeight}px`` (or `maxHeight`? Use explicit `height: `${feedHeight}px`` when items are present, or keep `height` on the scrollable feed container so dragging visually stretches/shrinks the section even when the list has fewer items—ensuring intuitive direct manipulation!).
  - Specifically, wrap the feed region (whether empty or populated, root feed or inspected subagent feed) so the user can always grab the bottom `ResizeHandle` inside `ActivityThinksCard` and visually see the section grow/shrink smoothly.
  - Place `<ResizeHandle>` at the bottom of `ActivityThinksCard`'s body (inside `SectionCard`, below the feed list) with `ariaLabel="Resize Activity and Thinks section"`.

#### 4. Resizable `MdPreviewCard` (`src/webview/components/MdPreviewCard.tsx` & `src/webview/styles/mdPreview.css`)
- Accept optional props:
  - `viewportHeight?: number` (defaults to `320`)
  - `onViewportHeightChange?: (height: number) => void`
  - `onViewportHeightCommit?: (height: number) => void`
- When `isExpanded && preview.status === 'ready'`:
  - Apply inline `style={{ height: `${viewportHeight}px` }}` to `.md-preview-viewport` (and update `.md-preview-viewport` in `mdPreview.css` to remove the fixed `max-height: 320px` cap or set `min-height: 120px` so the dynamic inline height takes full effect while preserving `overflow-y: auto` and scroll-position restoration).
  - Render `<ResizeHandle>` directly below `.md-preview-viewport` inside `.md-preview-body` with `ariaLabel="Resize MD Previewer section"`.
  - When collapsed or in empty/missing/error states, do not render the resize handle.
  - Ensure scroll position restoration (`clampScrollTop`) continues to work cleanly when the viewport height changes.

#### 5. Sticky Bottom `ALERTS & SOUND` Dock (`src/webview/App.tsx` & `src/webview/components/AlertsSoundCard.tsx`)
- **Viewport-locked flex shell in `App.tsx`:**
  - Change the root container from `minHeight: '100vh'` to `height: '100vh'`, `display: 'flex'`, `flexDirection: 'column'`, `overflow: 'hidden'`.
  - `HeaderBar` remains fixed at the top (`flexShrink: 0`).
  - `<main>` becomes the independently scrollable area (`flex: 1`, `minHeight: 0`, `overflowY: 'auto'`, `overflowX: 'hidden'`).
  - When connected and not in `showSettings`, render a dedicated sticky bottom dock container directly below `<main>` (as a `flexShrink: 0` footer wrapper inside the `100vh` flex column):
    - Styled with `backgroundColor: 'var(--color-surface)'`, `borderTop: '1px solid var(--color-border-subtle)'`, `padding: 'var(--space-sm) var(--space-md) var(--space-md)'`, `flexShrink: 0`, `zIndex: 10`.
    - Contains `<AlertsSoundCard>` with controlled collapse state (`collapsed={alertsCollapsed}`, `onToggleCollapse={handleToggleAlertsCollapse}`).
    - When `alertsCollapsed` is `true` (default), the dock occupies only the compact single-line `ALERTS & SOUND` header bar at the bottom of the sidebar.
    - When expanded, ensure the dock caps height safely on very short sidebars (`maxHeight: '50vh'`, `overflowY: 'auto'`) so the scrollable dashboard above never becomes completely inaccessible.
- **`AlertsSoundCard.tsx` updates:**
  - Add optional `collapsed?: boolean` and `onToggleCollapse?: (collapsed: boolean) => void` props, forwarding them to `SectionCard` with `defaultCollapsed={true}` (changed from `false`).

### Files to Create / Modify

- `src/webview/utils/layoutPersistence.ts` — Create persisted layout state helpers (`clampSectionHeight`, `readPersistedLayoutState`, `patchPersistedWebviewState`) and height/collapse constants.
- `src/webview/components/ui/ResizeHandle.tsx` — Create reusable accessible bottom-edge drag resize handle component.
- `src/webview/components/ui/index.ts` — Export `ResizeHandle` and `ResizeHandleProps`.
- `src/webview/components/ActivityThinksCard.tsx` — Accept `feedHeight` / resize callbacks and render `ResizeHandle` at the bottom of the feed area.
- `src/webview/components/MdPreviewCard.tsx` — Accept `viewportHeight` / resize callbacks and render `ResizeHandle` below `.md-preview-viewport` when expanded & ready.
- `src/webview/styles/mdPreview.css` — Allow `.md-preview-viewport` to follow dynamic height instead of hardcoded `max-height: 320px`.
- `src/webview/components/AlertsSoundCard.tsx` — Default `SectionCard` to `defaultCollapsed={true}` and support controlled `collapsed` / `onToggleCollapse` props.
- `src/webview/App.tsx` — Refactor root shell to `height: '100vh'` flex layout with scrollable `<main>` and bottom-docked `AlertsSoundCard`; wire persisted heights and collapse state via `layoutPersistence.ts`.
- `tests/layoutResizeAndDock.test.ts` — Unit tests for `clampSectionHeight`, persisted state merging (preserving `selectedProvider`), `ResizeHandle` bounds/reset/keyboard behavior, and `AlertsSoundCard` default collapsed state.

### Edge Cases & Constraints

- **Persisted state preservation:** `patchPersistedWebviewState` must merge with existing `vscodeApi.getState()` so `selectedProvider` (and any future keys) are never overwritten when heights or collapse state change.
- **Corrupted or out-of-range persisted values:** Non-numeric, `NaN`, `Infinity`, or out-of-bounds heights from old state must safely clamp or fall back to defaults.
- **Short sidebar viewports:** When the VS Code sidebar panel is vertically short and `ALERTS & SOUND` is expanded, `maxHeight: '50vh'` + `overflowY: 'auto'` on the bottom dock guarantees the top cards remain reachable.
- **Pointer cancel / lost capture:** Always clean up `document.body.style.userSelect` and `cursor` on `pointerup`, `pointercancel`, and component unmount so the webview never gets stuck in `ns-resize` cursor mode.
- **MD Previewer scroll preservation:** Changing `.md-preview-viewport` height must not break `MdPreviewCard`'s scroll restoration or emit spurious scroll-reset loops.
- **Disconnected & Settings views:** In disconnected state, `<main>` scrolls `DisconnectedState` + `MdPreviewCard` cleanly without an empty footer gap; in Settings view, `SettingsView` scrolls cleanly inside `<main>`.

## Tasks

- [x] Create `src/webview/utils/layoutPersistence.ts` with height constants, `clampSectionHeight`, `readPersistedLayoutState`, and `patchPersistedWebviewState` (preserving `selectedProvider`).
- [x] Create `src/webview/components/ui/ResizeHandle.tsx` with pointer-captured vertical drag, double-click reset, keyboard `ArrowUp`/`ArrowDown`/`Home` support, and dark design-system styling; export it from `src/webview/components/ui/index.ts`.
- [x] Update `src/webview/components/ActivityThinksCard.tsx` to accept `feedHeight`, `onFeedHeightChange`, and `onFeedHeightCommit` props, apply dynamic height to the scrollable activity feed container, and render `ResizeHandle`.
- [x] Update `src/webview/components/MdPreviewCard.tsx` and `src/webview/styles/mdPreview.css` to support dynamic `viewportHeight` and render `ResizeHandle` below `.md-preview-viewport` when expanded and ready.
- [x] Update `src/webview/components/AlertsSoundCard.tsx` to default to `defaultCollapsed={true}` and accept controlled `collapsed` and `onToggleCollapse` props.
- [x] Refactor `src/webview/App.tsx` to use a `100vh` flex column layout with independently scrollable `<main>`, bottom-docked sticky `AlertsSoundCard`, and persisted section heights / collapse state wired to `layoutPersistence.ts`.
- [x] Add unit tests in `tests/layoutResizeAndDock.test.ts` (and update any existing UI tests affected by `AlertsSoundCard`'s new default collapsed state).

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck` passes with zero errors.
  - `npm run lint` passes with zero errors.
  - `npm test` passes with all existing and new tests green.
  - `npm run build` succeeds for both extension host and webview bundles.
- **Acceptance Checks:**
  - Dragging the bottom handle of `ACTIVITY & THINKS` smoothly resizes the feed between `100px` and `600px`, double-clicking resets to `220px`, and the resized height persists after reloading the sidebar webview.
  - Dragging the bottom handle of `MD PREVIEWER` (when expanded with a pinned file) smoothly resizes the preview viewport between `120px` and `720px`, double-clicking resets to `320px`, and the resized height persists after reload without losing scroll position.
  - `ALERTS & SOUND` stays pinned at the bottom of the sidebar while scrolling the cards above, starts collapsed by default, and remembers its expanded/collapsed state across reloads.

## Verification Results

- `npm run typecheck`: Passed (0 errors)
- `npm run lint`: Passed (0 errors)
- `npm test`: Passed (23/23 test files, 404/404 tests — 22/23 sandboxed + `tests/antigravityClient.test.ts` 33/33 loopback transport)
- `npm run build`: Passed (`dist/extension.js` 196.4kb + `dist/webview/` built cleanly)
