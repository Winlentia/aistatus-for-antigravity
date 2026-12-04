# Phase 10: Dashboard Cards, Activity Feed & Secondary Views Visual Polish

- **Status:** Completed
- **Prerequisites:** Phase 09

## Overview & Goals

Bring every dashboard card and secondary view in the `antigravity-helper` sidebar into close visual alignment with `../ref-image/ui-dark-reference.png` and the dark-only `antigravity-helper Dark` design system (`winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md`), while preserving all existing functionality (`Gemini | Claude` provider tabs, `MD PREVIEWER`, `SettingsView`, and `DisconnectedState`).

### Non-Goals
- Do not alter backend quota polling, activity listener parsing, alert dispatch logic, or Markdown preview file-watching behavior.
- Do not remove or hide `Gemini | Claude` tabs, `MD PREVIEWER`, or `SettingsView`.

## Reference Images

- `../ref-image/ui-dark-reference.png` — Primary visual target for the header bar, `LIMITS` card, `ACTIVE CHAT` card, `ACTIVITY & THINKS` card, and `ALERTS & SOUND` card.

## Technical Specification

### Architecture & Design

1. **Header Bar (`src/webview/components/HeaderBar.tsx`):**
   - `ag` monogram badge: neutral dark charcoal square (`24×24px`, `backgroundColor: var(--color-surface-container-high)`, `color: var(--color-on-surface)`, `border: 1px solid var(--color-border-subtle)`, `borderRadius: var(--radius-sm)`, monospace bold) instead of solid cyan `primary-container`.
   - Title `antigravity-helper`: crisp `var(--color-on-surface)` (`#E4E1E6`), clean monospace or semibold sans matching the header balance.
   - Header container: `backgroundColor: var(--color-surface)` (seamless with sidebar base) with subtle `1px solid var(--color-border-subtle)` bottom divider.
   - Right cluster: translucent `StatusPill` (`Listening` in emerald-teal when connected/idle) + subtle monochrome `RefreshCw` and `Settings` `IconButton`s.

2. **Limits Card (`src/webview/components/LimitsCard.tsx`):**
   - **Swap meter & percentage accents to match the reference screenshot and `DesignSystem.md`:**
     - **Daily Limit:** `accentVariant="primary"` (Sky Cyan `#38BDF8` progress bar) + Sky Cyan (`var(--color-primary-container)` / `#38BDF8`) bold `%` value (`71%`), unless in warning state (`var(--color-error)`).
     - **Weekly Limit:** `accentVariant="secondary"` (Soft Indigo `#BDC2FF` / `#818CF8` progress bar) + Soft Indigo (`var(--color-secondary)`) bold `%` value (`70%`), unless in warning state (`var(--color-error)`).
   - Muted secondary count (`142 / 200`, `840 / 1,200`) and reset countdown (`Resets in 4h 12m`) in `var(--color-on-surface-variant)` with `type-mono-sm tabular-nums`.
   - Internal horizontal divider between Daily & Weekly: `1px solid var(--color-divider-subtle)` instead of harsh `var(--color-outline-variant)`.
   - `Gemini | Claude` provider switcher pill: recessed dark track (`var(--color-surface-container-lowest)`, `1px solid var(--color-border-subtle)`) with sleek active tab highlight (`var(--color-pill-thinking-bg)` + `var(--color-primary)` for Gemini, `var(--color-pill-waiting-bg)` + `var(--color-secondary)` for Claude) so it harmonizes with the dark header without overpowering the card.

3. **Active Chat Card (`src/webview/components/ActiveChatCard.tsx`):**
   - `Context` label in `var(--color-on-surface)`, muted compact token ratio (`32.9k/512k`) + bright Mint Teal (`var(--color-tertiary)` / `#45E3CE`) percentage (`6.4%`), and Mint Teal `ProgressBar` (`variant="tertiary"`).

4. **Activity & Thinks Card (`src/webview/components/ActivityThinksCard.tsx`):**
   - Header right slot: translucent Sky Cyan `Thinking...` `StatusPill` when thinking/working (via updated `StatusPill`).
   - **Bare colored icons (remove the 20×20 solid filled circle backing):**
     - `thinking`: spinning `Loader2` (`14px`) in Sky Cyan (`var(--color-primary-container)` / `#38BDF8`)
     - `completed`: `CheckCircle2` (`14px`) in Mint Teal (`var(--color-tertiary)` / `#45E3CE`)
     - `warning`: `Zap` (`14px`) in Amber (`var(--color-warning)` / `#F59E0B`)
     - `connection` / `info`: `Radio` (`14px`) in muted ink (`var(--color-on-surface-variant)`)
     - `error`: `AlertCircle` (`14px`) in `var(--color-error)` (`#FFB4AB`)
   - **Row styling:**
     - Active `thinking` row: subtle cyan-tinted background (`var(--color-row-active-bg)`), full-width padded row with bold bright primary ink (`var(--color-on-surface)`, `fontWeight: 600`).
     - Non-active rows: transparent background, soft secondary ink (`var(--color-on-surface-variant)`), subtle `1px solid var(--color-divider-subtle)` bottom divider, right-aligned muted `HH:MM:SS` monospace timestamp.

5. **Alerts & Sound Card (`src/webview/components/AlertsSoundCard.tsx`):**
   - `Desktop Notifications` and `Sound Alerts` rows with muted `Bell` / `Volume2` icons, crisp primary ink labels, and Sky Cyan `ToggleSwitch`es.
   - Sound preset `<select>`: recessed dark `var(--color-surface-container-lowest)` background, `1px solid var(--color-border-subtle)` border, subtle `var(--radius-sm)` / `8px` corners, dark `<option>` background (`#1F1F22`) so native dropdowns don't flash light where supported.
   - `Test` button: dark elevated button (`var(--color-surface-container-high)` with `1px solid var(--color-border-subtle)`), **Sky Cyan** (`var(--color-primary-container)` / `#38BDF8`) filled `Play` icon (replacing `--color-secondary`), crisp white `Test` label.

6. **Secondary Views Harmonization (`MdPreviewCard.tsx`, `mdPreview.css`, `DisconnectedState.tsx`, `SettingsView.tsx`):**
   - `mdPreview.css` & `MdPreviewCard.tsx`: swap harsh `--color-outline-variant` card/divider borders to `--color-border-subtle` / `--color-divider-subtle`, ensure code blocks, links, blockquotes, tables, and action buttons use the charcoal + Sky Cyan / Mint Teal dark tokens cleanly.
   - `DisconnectedState.tsx`: update card border to `var(--color-border-subtle)`, refine status icon badges to translucent tinted circles (`var(--color-pill-*-bg)` + `var(--color-pill-*-fg)`), and style `Retry Connection` button in crisp dark-friendly Sky Cyan (`var(--color-primary-container)` / `var(--color-on-primary)` or translucent cyan pill) and `Open Extension Settings` link in `var(--color-primary)`.
   - `SettingsView.tsx`: harmonize card/input borders (`var(--color-border-subtle)`), dark `<select>`/`<input>` backgrounds (`var(--color-surface-container-lowest)`), and action button hover/accent states with the new dark palette.

### Files to Create / Modify

- `src/webview/components/HeaderBar.tsx` — neutral charcoal `ag` badge, seamless dark header surface, subtle bottom border
- `src/webview/components/LimitsCard.tsx` — swap Daily to Sky Cyan (`primary`) & Weekly to Soft Indigo (`secondary`), accent-colored `%` values, subtle internal divider, dark-harmonized `Gemini | Claude` tabs
- `src/webview/components/ActiveChatCard.tsx` — verify/polish Mint Teal `%` and spacing consistency
- `src/webview/components/ActivityThinksCard.tsx` — bare colored icons (no filled circles), amber `Zap` warning, cyan-tinted active thinking row, subtle row dividers
- `src/webview/components/AlertsSoundCard.tsx` — Sky Cyan `Play` icon on `Test` button, refined dark `<select>` and button borders/radii
- `src/webview/styles/mdPreview.css` — harmonize card borders, dividers, links, code blocks, and pill accents with dark-only tokens
- `src/webview/components/MdPreviewCard.tsx` — align any inline border/accent styles with dark-only tokens
- `src/webview/components/DisconnectedState.tsx` — translucent status icon badges, subtle card border, Sky Cyan retry/settings actions
- `src/webview/components/SettingsView.tsx` — harmonize inputs, borders, and button accents with dark-only tokens
- `tests/telemetryCards.test.ts` — update/add assertions for Daily = Sky Cyan (`primary`) & Weekly = Soft Indigo (`secondary`) and accent-colored `%`
- `tests/activityThinksCard.test.ts` — update/add assertions for bare colored icons, amber warning icon, and tinted active thinking row
- `tests/alertsSettingsUi.test.ts` — update/add assertions for Sky Cyan `Test` play icon and dark-harmonized controls

### Edge Cases & Constraints

- Keep all narrow-sidebar overflow protections (`minWidth: 0`, `textOverflow: 'ellipsis'`, `overflowX: 'hidden'`) intact down to `260px` sidebar widths.
- Preserve all keyboard navigation (`ArrowLeft`/`ArrowRight`/`Home`/`End` on `Gemini | Claude` tabs) and ARIA attributes (`role="progressbar"`, `role="tablist"`, `role="switch"`, `aria-live="polite"`).
- Quota warning threshold state (`isQuotaWarning`) must still override Daily/Weekly bar and percentage color to `var(--color-error)`.

## Tasks

- [x] Restyle `src/webview/components/HeaderBar.tsx` to match the dark reference screenshot (neutral charcoal `ag` badge, seamless `#131316` header with subtle bottom hairline, translucent status pill, monochrome icon buttons).
- [x] Restyle `src/webview/components/LimitsCard.tsx` and `src/webview/components/ActiveChatCard.tsx`: swap Daily Limit to Sky Cyan (`primary`) and Weekly Limit to Soft Indigo (`secondary`), color non-warning `%` values with their matching accent, soften the internal divider, and harmonize the `Gemini | Claude` tab switcher.
- [x] Restyle `src/webview/components/ActivityThinksCard.tsx`: remove solid filled circle icon backings in favor of bare colored icons (Sky Cyan spinning `Loader2`, Mint Teal `CheckCircle2`, Amber `Zap`, muted `Radio`, error `AlertCircle`), apply subtle cyan-tinted background to active thinking rows, and use subtle row dividers.
- [x] Restyle `src/webview/components/AlertsSoundCard.tsx`: switch the `Test` button `Play` icon to Sky Cyan (`var(--color-primary-container)`), refine the dark recessed `<select>` dropdown and `Test` button borders/surfaces.
- [x] Harmonize `src/webview/styles/mdPreview.css`, `src/webview/components/MdPreviewCard.tsx`, `src/webview/components/DisconnectedState.tsx`, and `src/webview/components/SettingsView.tsx` with the dark charcoal surfaces, subtle hairlines, and Sky Cyan / Mint Teal accents.
- [x] Update and expand tests in `tests/telemetryCards.test.ts`, `tests/activityThinksCard.test.ts`, and `tests/alertsSettingsUi.test.ts` to cover the updated accents, bare activity icons, active row styling, and dark-harmonized controls.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - Header bar, `LIMITS` (Daily Sky Cyan / Weekly Soft Indigo), `ACTIVE CHAT` (Mint Teal), `ACTIVITY & THINKS` (translucent `Thinking...` pill, bare colored icons, tinted active row), and `ALERTS & SOUND` (Sky Cyan toggles + Sky Cyan `Test` play icon) visually match `../ref-image/ui-dark-reference.png`.
  - `Gemini | Claude` tabs, `MD PREVIEWER`, `DisconnectedState`, and `SettingsView` remain fully functional and visually cohesive in the dark-only palette with zero horizontal overflow at narrow sidebar widths.

## Verification Results

- `npm run typecheck`: Passed (extension + webview TypeScript configs)
- `npm run lint`: Passed (`eslint .`)
- `npm test`: Passed (19/19 test files, 336/336 tests; `tests/antigravityClient.test.ts` verified with loopback port binding allowed)
- `npm run build`: Passed (`dist/extension.js` + `dist/webview/` production bundles)
