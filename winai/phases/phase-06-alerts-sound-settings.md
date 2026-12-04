# Phase 06: Alerts, Sound Engine & In-Panel Settings

- **Status:** Completed
- **Prerequisites:** Phase 02, Phase 04, Phase 05

## Overview & Goals

Complete the extension with:
1. The collapsible `ALERTS & SOUND` card (Desktop Notifications toggle, Sound Alerts toggle, sound preset picker, and `▶ Test` button).
2. The **Alert Dispatcher** & **Web Audio Sound Engine** triggered by:
   - Antigravity finishing a task / becoming idle or waiting for input.
   - Gemini or Claude remaining quota dropping below configurable thresholds (e.g., `20%` warning, `10%` critical).
3. The **In-Panel Settings View** opened via the header gear icon (`⚙`), persisted to VS Code configuration (`antigravityHelper.*`), with a direct button to open native VS Code Settings.

**Non-Goals:**
- No external cloud push notifications or OS-specific native binary dependencies (use VS Code's native notification API + in-webview Web Audio API synthesis).

## Reference Images

- `../ref-image/project.png` — Match the collapsible `ALERTS & SOUND` card at the bottom of the sidebar: uppercase header with collapse/expand chevron (`^`), `Desktop Notifications` row with bell icon and pill toggle switch, `Sound Alerts` row with speaker icon and pill toggle switch, and bottom control row containing the sound preset select dropdown (`Chime (Subtle)`) alongside the `▶ Test` button — styled with `winai/DESIGN.md` tokens.

## Technical Specification

### Architecture & Design

- **Settings Store (`src/extension/services/settingsService.ts`):**
  - Reads/writes VS Code workspace/global configuration under `antigravityHelper.*`:
    - `desktopNotifications: boolean` (default `true`)
    - `soundAlerts: boolean` (default `true`)
    - `soundPreset: 'chime-subtle' | 'bell-soft' | 'pop-playful' | 'ping-crisp'` (default `'chime-subtle'`)
    - `notifyOnTaskComplete: boolean` (default `true`)
    - `notifyOnLowQuota: boolean` (default `true`)
    - `quotaWarningThreshold: number` (default `20`, range `5..50`)
    - `quotaCriticalThreshold: number` (default `10`, range `1..30`)
    - `pollingIntervalSeconds: number` (default `30`, range `10..300`)
    - `themeMode: 'auto' | 'light' | 'dark'` (default `'auto'`)
  - Listens to `vscode.workspace.onDidChangeConfiguration` so edits made in native VS Code Settings immediately sync back to the webview and active pollers.
- **Alert Dispatcher (`src/extension/services/alertDispatcher.ts`):**
  - Subscribes to `ActivityListener` (`taskCompleted`) and `QuotaPoller` (`quotaUpdated`).
  - **Task Completion Trigger:** When `notifyOnTaskComplete` is enabled and `taskCompleted` fires:
    - If `desktopNotifications` is enabled: calls `vscode.window.showInformationMessage('Antigravity finished and is ready for your input.', 'Open Panel')`.
    - If `soundAlerts` is enabled: posts `{ type: 'sound:play', preset }` to the webview.
  - **Quota Threshold Trigger:** Tracks per-provider, per-bucket (`gemini.daily`, `gemini.weekly`, `claude.daily`, `claude.weekly`) alert cooldowns so crossing below `quotaWarningThreshold` (20%) or `quotaCriticalThreshold` (10%) fires **once per reset window** (resets automatically when quota recovers above threshold or `resetAt` changes).
    - If `desktopNotifications` is enabled: calls `vscode.window.showWarningMessage(...)` with provider, pool, remaining %, and reset countdown.
    - If `soundAlerts` is enabled: posts `{ type: 'sound:play', preset }` to the webview.
- **Web Audio Sound Engine (`src/webview/utils/soundEngine.ts`):**
  - Zero-dependency Web Audio API synthesizer generating pleasant, non-jarring developer chimes matching the playful design system:
    - `Chime (Subtle)` — warm two-note major-third sine/triangle chime.
    - `Bell (Soft)` — gentle harmonic bell decay.
    - `Pop (Playful)` — crisp ascending bubble pop.
    - `Ping (Crisp)` — short high-clarity notification ping.
  - Handles `AudioContext` lazy creation and `.resume()` safely when triggered by user interaction (`▶ Test` button) or host `sound:play` message.
- **UI Components:**
  - `src/webview/components/AlertsSoundCard.tsx` — collapsible `SectionCard` with `ToggleSwitch` controls for `Desktop Notifications` and `Sound Alerts`, preset `<select>` dropdown, and `▶ Test` button (which plays the selected preset immediately and optionally triggers a test desktop notification if invoked via command).
  - `src/webview/components/SettingsView.tsx` — compact in-panel view toggled by the header gear icon (`← Back` header, Polling Interval input/select, Quota Warning & Critical Threshold controls, Trigger checkboxes for Task Complete & Low Quota, Theme Mode segmented picker `Auto | Light | Dark`, and `Open VS Code Settings` secondary button sending `action:openVscodeSettings`).
  - `src/webview/components/ui/ToggleSwitch.tsx` — accessible `role="switch"` pill toggle with 150ms spring transition.

### Files to Create / Modify

- `package.json` — ensure all `antigravityHelper.*` configuration properties have descriptions, types, enums, and defaults matching `SettingsService`.
- `src/shared/types.ts` & `src/shared/protocol.ts` — add `ExtensionSettings`, `SoundPreset`, `settings:update`, `sound:play`, and `action:openVscodeSettings` message types.
- `src/extension/services/settingsService.ts` — VS Code configuration wrapper with change notifications.
- `src/extension/services/alertDispatcher.ts` — task-completion and threshold-crossing alert logic with per-reset-window deduplication.
- `src/extension/extension.ts` & `src/extension/sidebarProvider.ts` — wire `SettingsService`, `AlertDispatcher`, `antigravityHelper.openSettings`, and `antigravityHelper.testSound`.
- `src/webview/utils/soundEngine.ts` — Web Audio API preset synthesizer.
- `src/webview/components/ui/ToggleSwitch.tsx` — accessible toggle switch primitive.
- `src/webview/components/AlertsSoundCard.tsx` — collapsible `ALERTS & SOUND` card.
- `src/webview/components/SettingsView.tsx` — in-panel settings screen.
- `src/webview/App.tsx` — integrate `AlertsSoundCard`, `SettingsView` toggle from `HeaderBar`, and `sound:play` message listener.
- `tests/alertDispatcher.test.ts` — unit tests for task-completion alerts, quota threshold crossing, once-per-reset-window deduplication, and alert reset when quota refreshes.

### Edge Cases & Constraints

- **No Alert Spam:** Never re-alert on every poll while remaining quota stays below 20%; only alert on threshold crossing or after the quota window resets.
- **AudioContext Autoplay:** If the browser/webview suspends `AudioContext` before any click, catch and surface a subtle non-blocking hint or auto-unlock on the first click anywhere in the sidebar.
- **Two-Way Settings Sync:** Toggling `Desktop Notifications` or `Sound Alerts` in the sidebar immediately updates `antigravityHelper.*` in VS Code Settings, and editing VS Code Settings updates the sidebar UI without reload.
- **Design System Sync:** If `ToggleSwitch`, `<select>`, or `SettingsView` introduce any new component patterns or tokens, document them in `winai/DESIGN.md`.

## Tasks

- [x] Finalize `antigravityHelper.*` configuration schema in `package.json` and shared settings types/messages in `src/shared/types.ts` and `src/shared/protocol.ts`.
- [x] Implement `src/extension/services/settingsService.ts` with two-way VS Code configuration sync.
- [x] Implement `src/extension/services/alertDispatcher.ts` with task-completion and per-reset-window quota threshold deduplication, and wire it into `src/extension/extension.ts` and `src/extension/sidebarProvider.ts`.
- [x] Implement `src/webview/utils/soundEngine.ts` with 4 procedural Web Audio presets (`Chime (Subtle)`, `Bell (Soft)`, `Pop (Playful)`, `Ping (Crisp)`).
- [x] Build `src/webview/components/ui/ToggleSwitch.tsx`, `src/webview/components/AlertsSoundCard.tsx` (collapsible card + toggles + preset picker + `▶ Test` button), and `src/webview/components/SettingsView.tsx`.
- [x] Integrate `AlertsSoundCard`, `SettingsView`, and `sound:play` handling into `src/webview/App.tsx`.
- [x] Document any new UI patterns (`ToggleSwitch`, select controls, Settings view) in `winai/DESIGN.md` if needed.
- [x] Add unit tests in `tests/alertDispatcher.test.ts` and run `typecheck`, `lint`, `test`, and `build`.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - Clicking `▶ Test` plays the selected sound preset cleanly; toggling `Desktop Notifications` or `Sound Alerts` persists to VS Code Settings.
  - Task completion (`thinking → idle/waiting`) and quota threshold crossings (≤20% / ≤10%) dispatch desktop notifications and sound alerts without duplicate spam.
  - Clicking the header gear icon opens the in-panel Settings view, persists edits (polling interval, thresholds, triggers, theme mode), and provides a working shortcut to native VS Code Settings.

## Verification Results

- `npm run typecheck` — Passed (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`)
- `npm run lint` — Passed (`eslint .`, 0 errors)
- `npm test` — Passed (`13` test files, `220` tests passed, including `17` new tests in `tests/alertDispatcher.test.ts`)
- `npm run build` — Passed (`dist/extension.js` + `dist/webview/` built cleanly)
