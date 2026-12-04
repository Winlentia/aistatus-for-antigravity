# Phase 09: Dark-Only Design Tokens & UI Primitives Overhaul

- **Status:** Completed
- **Prerequisites:** Phase 02, Phase 06

## Overview & Goals

Replace the legacy `antigravity-helper Playful` light/dark gold-and-slate palette with the updated dark-only `antigravity-helper Dark` design system defined in `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md`, lock the webview to dark mode (removing Light/Auto theme switching from the UI), and overhaul the shared UI primitives (`SectionCard`, `ProgressBar`, `StatusPill`, `ToggleSwitch`, `IconButton`) so their surfaces, hairlines, pill treatments, and accent fills match the dark reference screenshot.

### Non-Goals
- Do not change Antigravity backend RPC discovery, quota normalization, or activity stream logic.
- Do not remove existing sidebar features (`Gemini | Claude` tabs, `MD PREVIEWER`, `SettingsView`, `DisconnectedState`)—card-level visual polish is handled in Phase 10.
- Do not break existing VS Code user settings that may still have `antigravityHelper.themeMode` saved in `settings.json`.

## Reference Images

- `../ref-image/ui-dark-reference.png` — Dark-only sidebar reference showing deep charcoal surfaces (`#131316` base, `#1F1F22` cards, `#0E0E11` recessed tracks/inputs), subtle low-contrast hairlines, translucent dark-tinted status pills (`Listening` emerald-teal, `Thinking...` sky-cyan), borderless rounded progress tracks with Sky Cyan / Soft Indigo / Mint Teal fills, and Sky Cyan toggle switches with crisp white circular thumbs.

## Technical Specification

### Architecture & Design

1. **Dark-Only Token System (`src/webview/styles/tokens.css`, `winai/design/DesignSystem.md`, `winai/design/StyleGuideDarkTheme.md`):**
   - Remove the `:root[data-theme='light']` palette block and make `:root` / `:root[data-theme='dark']` emit `color-scheme: dark` with all 36 `colors.dark` tokens from `winai/design/DesignSystem.md` / `winai/design/StyleGuideDarkTheme.md`:
     - Accents: `--color-primary: #8ED5FF`, `--color-primary-container: #38BDF8`, `--color-secondary: #BDC2FF`, `--color-secondary-container: #2F3AA3`, `--color-tertiary: #45E3CE`, `--color-tertiary-container: #07C7B2`, `--color-error: #FFB4AB`, `--color-error-container: #93000A`.
     - Neutrals: `--color-background: #131316`, `--color-surface: #131316`, `--color-surface-dim: #131316`, `--color-surface-bright: #39393C`, `--color-surface-container-lowest: #0E0E11`, `--color-surface-container-low: #1B1B1E`, `--color-surface-container: #1F1F22`, `--color-surface-container-high: #2A2A2D`, `--color-surface-container-highest: #353438`, `--color-on-surface: #E4E1E6`, `--color-on-surface-variant: #BDC8D1`, `--color-outline: #87929A`, `--color-outline-variant: #3E484F`.
   - Add semantic dark surface & status helper tokens (and document them in `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md`):
     - Subtle card/row hairlines: `--color-border-subtle: rgba(255, 255, 255, 0.08)` and `--color-divider-subtle: rgba(255, 255, 255, 0.06)` (preventing harsh `#3E484F` borders on cards, dividers, and tracks while keeping `--color-outline-variant` available for inputs/controls).
     - Translucent status pill tokens matching the screenshot:
       - Listening (emerald-teal): `--color-pill-listening-bg: rgba(16, 185, 129, 0.14)`, `--color-pill-listening-border: rgba(52, 211, 153, 0.32)`, `--color-pill-listening-fg: #34D399`
       - Thinking (sky-cyan): `--color-pill-thinking-bg: rgba(56, 189, 248, 0.14)`, `--color-pill-thinking-border: rgba(56, 189, 248, 0.35)`, `--color-pill-thinking-fg: #38BDF8`
       - Waiting / Connecting (indigo/cyan subtle tint): `--color-pill-waiting-bg: rgba(189, 194, 255, 0.14)`, `--color-pill-waiting-border: rgba(189, 194, 255, 0.32)`, `--color-pill-waiting-fg: #BDC2FF`
       - Error / Disconnected (red subtle tint): `--color-pill-error-bg: rgba(255, 180, 171, 0.14)`, `--color-pill-error-border: rgba(255, 180, 171, 0.32)`, `--color-pill-error-fg: #FFB4AB`
     - Active thinking row & warning icon tokens:
       - `--color-row-active-bg: rgba(56, 189, 248, 0.08)`
       - `--color-warning: #F59E0B` (for the amber `Zap` warning icon in `ACTIVITY & THINKS`)
       - `--color-toggle-thumb-active: #FFFFFF`
   - Preserve existing 4px spacing scale, corner radii, motion timings (`150ms` / `300ms` / `220ms`), `Nunito Sans` + `Red Hat Mono` offline `@fontsource` fonts, `tabular-nums`, and `prefers-reduced-motion`.

2. **Dark-Only Theme Locking (`useThemeMode.ts`, `themeModeUtils.ts`, `SettingsView.tsx`, `settingsService.ts`, `package.json`):**
   - Lock `resolveThemeMode()` to always return `'dark'` and `useThemeMode()` to always set `document.documentElement.dataset.theme = 'dark'` (no `MutationObserver` flipping to light).
   - Remove the Theme Mode (`Auto | Light | Dark`) control from `SettingsView.tsx`.
   - Keep `themeMode` gracefully tolerated in `AlertSettings` / `settingsService.ts` / `shared/protocol.ts` (defaulting to `'dark'`, accepting legacy saved `'auto' | 'light' | 'dark'` in VS Code `settings.json` without throwing) and mark `antigravityHelper.themeMode` in `package.json` with a deprecation note or dark-only description so existing user configs remain backwards-compatible.

3. **Shared UI Primitives Overhaul (`src/webview/components/ui/`):**
   - **`SectionCard.tsx`:** Background `var(--color-surface-container)` (`#1F1F22`), border `1px solid var(--color-border-subtle)`, soft 12px–16px radius (`var(--radius-md)`), muted uppercase tracked title (`var(--color-on-surface-variant)`, `11px`–`12px`, `letter-spacing: 0.6px`), subtle hover on collapse chevron.
   - **`ProgressBar.tsx`:** Borderless recessed dark track (`var(--color-surface-container-lowest)`, `height: 6px`, `border-radius: var(--radius-full)`), crisp accent fills:
     - `primary` -> `var(--color-primary-container)` (`#38BDF8`, Sky Cyan for Daily Limit)
     - `secondary` -> `#818CF8` / `var(--color-secondary)` (Soft Indigo for Weekly Limit — ensure rich saturation matching screenshot while staying aligned with `secondary`)
     - `tertiary` -> `var(--color-tertiary)` (`#45E3CE`, Mint Teal for Active Chat Context)
     - `error` -> `var(--color-error)` (`#FFB4AB`)
   - **`StatusPill.tsx`:** Translucent tinted pill surfaces with 1px tinted border and crisp foreground text/indicator matching the screenshot (`listening` -> emerald-teal translucent pill with solid dot; `thinking` -> sky-cyan translucent pill with spinning loader; `waiting` / `connecting` -> soft indigo translucent pill; `idle` -> `var(--color-surface-container-high)` with muted dot; `disconnected` / `error` -> translucent error pill).
   - **`ToggleSwitch.tsx`:** Checked state uses Sky Cyan (`var(--color-primary-container)` / `#38BDF8`) track with crisp white thumb (`var(--color-toggle-thumb-active)` / `#FFFFFF`); unchecked state uses dark recessed track (`var(--color-surface-container-highest)`) with subtle border and muted thumb.
   - **`IconButton.tsx`:** Subtle monochrome hover (`var(--color-surface-container-high)`), muted icon ink brightening to `var(--color-on-surface)` on hover, and active state tinted with `var(--color-pill-thinking-bg)` + `var(--color-primary)` instead of heavy solid cyan fill.

### Files to Create / Modify

- `winai/design/DesignSystem.md` — document the added semantic dark helper tokens (`border-subtle`, `divider-subtle`, translucent status pill tokens, `row-active-bg`, `warning`, `toggle-thumb-active`)
- `winai/design/StyleGuideDarkTheme.md` — mirror the documented semantic dark helper tokens so both design files remain in sync
- `src/webview/styles/tokens.css` — replace legacy Playful light/dark tokens with dark-only `antigravity-helper Dark` tokens + semantic helper tokens
- `src/webview/styles/base.css` — tune focus ring (`var(--color-primary)`), subtle scrollbar, and uppercase section title polish
- `src/webview/hooks/themeModeUtils.ts` — lock `resolveThemeMode` to always return `'dark'`
- `src/webview/hooks/useThemeMode.ts` — always set `data-theme="dark"` without light-mode switching
- `src/webview/components/SettingsView.tsx` — remove the Theme Mode (`Auto | Light | Dark`) selector section
- `package.json` — update `antigravityHelper.themeMode` description/deprecation metadata (or default `'dark'`) without breaking existing configs
- `src/webview/components/ui/SectionCard.tsx` — subtle dark hairline border, crisp uppercase section title styling
- `src/webview/components/ui/ProgressBar.tsx` — borderless recessed dark track and updated Sky Cyan / Soft Indigo / Mint Teal fills
- `src/webview/components/ui/StatusPill.tsx` — translucent dark-tinted pills with 1px tinted borders matching screenshot
- `src/webview/components/ui/ToggleSwitch.tsx` — Sky Cyan checked track + crisp white thumb
- `src/webview/components/ui/IconButton.tsx` — refined dark hover and active states
- `tests/designTokens.test.ts` — repoint from removed `winai/DESIGN.md` to `winai/design/DesignSystem.md` & `winai/design/StyleGuideDarkTheme.md`, assert dark-only 36 base tokens + semantic helper tokens
- `tests/uiPrimitives.test.ts` — update primitive & dark-only theme resolution assertions
- `tests/alertsSettingsUi.test.ts` — update `SettingsView` tests to reflect removal of the Theme Mode selector

### Edge Cases & Constraints

- Zero external CDN/network font requests (`@fontsource/nunito-sans` and `@fontsource/red-hat-mono` stay offline-bundled with Vite `assetsInlineLimit: 0`).
- All interactive elements preserve `:focus-visible` accessibility rings, ARIA roles/labels, and `prefers-reduced-motion: reduce`.
- Legacy `antigravityHelper.themeMode` values (`'auto'`, `'light'`, `'dark'`) stored in a user's VS Code `settings.json` must never cause protocol or settings validation failures.

## Tasks

- [x] Document the semantic dark helper tokens (`border-subtle`, `divider-subtle`, translucent status pill tokens, `row-active-bg`, `warning`, `toggle-thumb-active`) in `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md`.
- [x] Replace `src/webview/styles/tokens.css` with the dark-only `antigravity-helper Dark` palette (all 36 `colors.dark` tokens + semantic helper tokens, `color-scheme: dark`) and tune `src/webview/styles/base.css` (focus ring, scrollbar, `.type-title-sm` tracking).
- [x] Lock theme resolution to dark-only in `src/webview/hooks/themeModeUtils.ts` and `src/webview/hooks/useThemeMode.ts`, remove the Theme Mode selector from `src/webview/components/SettingsView.tsx`, and mark `antigravityHelper.themeMode` in `package.json` as deprecated/dark-only while preserving protocol backwards compatibility.
- [x] Overhaul `SectionCard.tsx`, `ProgressBar.tsx`, `StatusPill.tsx`, `ToggleSwitch.tsx`, and `IconButton.tsx` to match the dark reference screenshot (subtle hairlines, borderless recessed progress tracks, translucent bordered status pills, Sky Cyan toggle with white thumb, subtle monochrome icon buttons).
- [x] Update `tests/designTokens.test.ts`, `tests/uiPrimitives.test.ts`, and `tests/alertsSettingsUi.test.ts` to validate dark-only token parity against `winai/design/DesignSystem.md` & `winai/design/StyleGuideDarkTheme.md`, updated primitives, and the dark-only Settings view.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - `tests/designTokens.test.ts` passes with 100% parity against `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md` (zero references to removed `winai/DESIGN.md`).
  - Sidebar always renders in the dark charcoal palette (`#131316` surface, `#1F1F22` cards) regardless of VS Code light/dark host theme, and Settings no longer shows a Theme Mode picker.
  - `StatusPill`, `ProgressBar`, `ToggleSwitch`, `SectionCard`, and `IconButton` visually match `../ref-image/ui-dark-reference.png`.

## Verification Results

- `npm run typecheck` — Passed (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`)
- `npm run lint` — Passed (`eslint .`, 0 errors/warnings)
- `npm test` — Passed (19/19 test files, 331/331 tests passed; `tests/antigravityClient.test.ts` loopback suite verified unsandboxed)
- `npm run build` — Passed (`dist/extension.js` + `dist/webview/` built cleanly)
