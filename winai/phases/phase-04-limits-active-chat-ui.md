# Phase 04: Limits & Active Chat Telemetry UI

- **Status:** Completed
- **Prerequisites:** Phase 02, Phase 03

## Overview & Goals

Implement the primary telemetry cards at the top of the sidebar (`LIMITS` with `Gemini | Claude` provider tabs and `ACTIVE CHAT` context window meter) plus an optional compact VS Code Status Bar item summarizing remaining Gemini & Claude quota at a glance.

**Non-Goals:**
- Do not build the live `ACTIVITY & THINKS` feed yet (Phase 05).
- Do not build the `ALERTS & SOUND` controls or Settings overlay yet (Phase 06).

## Reference Images

- `../ref-image/project.png` — Match the `LIMITS` card hierarchy (`Daily Limit` row with tabular count + percentage, rounded progress bar, subtitle `Remaining requests` + `⏱ Resets in Xh Ym`; divider; `Weekly Limit` row with `Rolling 7-day pool` + `⏱ Resets in Xd Yh`) and the `ACTIVE CHAT` card (`Context`, `32.9k/512k`, `6.4%`, mint progress bar) — enhanced with a compact `Gemini | Claude` pill tab switcher inside the `LIMITS` header and styled strictly with `winai/DESIGN.md` tokens.

## Technical Specification

### Architecture & Design

- **`LIMITS` Card (`src/webview/components/LimitsCard.tsx`):**
  - Header: uppercase tracked `LIMITS` title on the left, segmented pill tab switcher (`Gemini` | `Claude`) on the right (styled with `surface-container-lowest` recessed track and `primary-container` / `secondary-container` active pill per `winai/DESIGN.md`, smooth 150ms transition).
  - Persists the user's last selected provider tab in webview state (`vscode.setState`) so reopening the sidebar restores their choice.
  - Displays two stacked meters separated by a subtle `1px solid var(--color-outline-variant)` hairline:
    - **Daily Limit** — progress fill using secondary/sky accent (`--color-secondary` / `--color-secondary-container`, shifting to `--color-error` when remaining drops below configured warning threshold), tabular count (`142 / 200` when available, or remaining percentage only), subtitle `Remaining quota` / `Remaining requests`, and clock icon + `Resets in 4h 12m`.
    - **Weekly Limit** — progress fill using primary/butter-yellow accent (shifting to `--color-error` below threshold), tabular count, subtitle `Rolling 7-day pool`, and clock icon + `Resets in 3d 14h`.
  - **Live Countdown Ticker:** Client-side 1-minute interval recomputes `Resets in ...` from ISO `resetAt` timestamps so countdowns stay accurate between host polls.
  - **Unavailable Bucket State:** If a provider or pool is unavailable for the user's plan, show a clean muted `Unavailable` row rather than broken zeros.
- **`ACTIVE CHAT` Card (`src/webview/components/ActiveChatCard.tsx`):**
  - Header: uppercase tracked `ACTIVE CHAT`.
  - Row: `Context` label on the left; tabular `32.9k/512k` + `6.4%` in `Red Hat Mono` on the right; mint-green (`tertiary`) progress bar underneath.
  - Shows a quiet `No active chat session` state when no conversation context is currently reported.
- **VS Code Status Bar Summary (`src/extension/services/statusBarController.ts`):**
  - Right-aligned status bar item showing compact remaining percentages (e.g., `$(sparkle) AG: G 71% · C 84%`) with a rich Markdown tooltip showing Gemini & Claude Daily/Weekly breakdown and reset times.
  - Clicking the status bar item focuses the `antigravity-helper` sidebar view.

### Files to Create / Modify

- `src/webview/utils/formatters.ts` — pure formatting utilities: `formatResetCountdown(resetAtIso, now)`, `formatCompactTokens(used, max)` (`32.9k/512k`), `formatQuotaCount(used, limit)`, `formatPercent(fraction)`.
- `src/webview/components/LimitsCard.tsx` — `LIMITS` card with `Gemini | Claude` segmented switcher, Daily & Weekly meters, warning state coloring, and unavailable fallbacks.
- `src/webview/components/ActiveChatCard.tsx` — `ACTIVE CHAT` context meter card.
- `src/extension/services/statusBarController.ts` — VS Code `StatusBarItem` controller synced to `QuotaSnapshot`.
- `src/extension/extension.ts` — register `StatusBarController` and dispose cleanly on `deactivate()`.
- `src/webview/App.tsx` — mount `LimitsCard` and `ActiveChatCard` inside the main dashboard stack.
- `tests/formatters.test.ts` — unit tests for reset countdowns (minutes, hours, days, expired/past timestamps), compact token formatting, and percentage clamping.

### Edge Cases & Constraints

- Tabular alignment (`font-variant-numeric: tabular-nums`) on all counts, percentages, and reset timers.
- Keyboard accessibility: `Gemini | Claude` switcher uses `role="tablist"` / `role="tab"` with `aria-selected` and Left/Right arrow navigation.
- Low-quota visual warning: automatically highlight the meter percentage & bar with `--color-error` when remaining percentage ≤ user's configured warning threshold (default `20%`).
- Zero horizontal overflow at 260px sidebar width.

## Tasks

- [x] Implement pure telemetry formatters (`formatResetCountdown`, `formatCompactTokens`, `formatQuotaCount`, `formatPercent`) in `src/webview/utils/formatters.ts`.
- [x] Build `src/webview/components/LimitsCard.tsx` with accessible `Gemini | Claude` tabs, persisted tab selection, Daily & Weekly progress meters, low-quota warning styling, and live countdown updates.
- [x] Build `src/webview/components/ActiveChatCard.tsx` for active chat context usage with empty/no-session fallback.
- [x] Implement `src/extension/services/statusBarController.ts` and wire it into `src/extension/extension.ts` to show compact Gemini/Claude remaining quota and focus the sidebar on click.
- [x] Integrate `LimitsCard` and `ActiveChatCard` into `src/webview/App.tsx`.
- [x] Add unit tests in `tests/formatters.test.ts` and run `typecheck`, `lint`, `test`, and `build`.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - Switching between `Gemini` and `Claude` tabs smoothly updates Daily and Weekly meters and preserves selection across sidebar hide/show.
  - `ACTIVE CHAT` renders formatted token counts (`32.9k/512k`, `6.4%`) and handles missing session data cleanly.
  - VS Code Status Bar displays compact Gemini/Claude remaining quota and opens the sidebar when clicked.

## Verification Results

- `npm run typecheck` — Passed (0 errors across `tsconfig.json` and `tsconfig.webview.json`)
- `npm run lint` — Passed (0 errors/warnings)
- `npm test` — Passed (`8` test files, `156/156` tests including `12/12` in `tests/formatters.test.ts`)
- `npm run build` — Passed (`dist/extension.js` + `dist/webview/` built cleanly)
