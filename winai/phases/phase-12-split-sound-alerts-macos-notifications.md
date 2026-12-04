# Phase 12: Split Sound Alerts (Finished vs. Question/Approval) & macOS Native Notifications

- **Status:** Completed
- **Prerequisites:** Phase 11

## Overview & Goals

Give users fine-grained control over audio and desktop alerts:
1. **Separate Sound Alerts** for **Task Finished** (`idle`) vs. **Question / Approval** (`waiting_for_input`) with two compact sound-preset dropdown + `Test` rows right inside `ALERTS & SOUND`.
2. **macOS Native Desktop Notifications** alongside VS Code notifications, with user-selectable delivery channel (`VS Code` / `macOS Native` / `Both`) and a configurable **"Native notifications only when unfocused"** toggle (`!vscode.window.state.focused`).

### Non-Goals
- Do not bundle heavy native binaries or `node-notifier` into the `.vsix`.
- Do not play duplicate macOS system notification sounds when Web Audio sound alerts are already active.

## Reference Images

- `../ref-image/ui-dark-reference.png` — Dark-only visual baseline for `ALERTS & SOUND` dropdowns, Sky Cyan `Test` button `Play` icon, and `ToggleSwitch` rows.

## Technical Specification

### Architecture & Design

1. **Settings Schema & Protocol (`package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`):**
   - Add `NOTIFICATION_CHANNELS = ['vscode', 'native', 'both'] as const` and `NotificationChannel` type in `src/shared/types.ts`.
   - Extend `AlertSettings` (and `package.json` `contributes.configuration.properties` + `SettingsService`):
     - `soundPreset`: existing `SoundPreset` (default `'chime-subtle'`) — used for **Task Finished** (`idle`).
     - `soundPresetInput`: `SoundPreset` (default `'ping-crisp'`) — used for **Question / Approval** (`waiting_for_input`).
     - `notificationChannel`: `NotificationChannel` (default `'both'` on macOS / `'vscode'` fallback on non-macOS, stored as `'vscode' | 'native' | 'both'`, schema default `'both'`).
     - `nativeNotificationsOnlyWhenUnfocused`: `boolean` (default `true`) — when `true`, native OS notifications fire only when the VS Code/Antigravity window is unfocused (`!vscode.window.state.focused`).
   - Extend `SOUND_PLAY_REASONS` in `src/shared/protocol.ts` to include `'needs-input'` alongside `'test'`, `'task-complete'`, `'quota-warning'`, `'quota-critical'`.
   - Update `isValidPartialAlertSettings` in `src/shared/protocol.ts` to validate `soundPresetInput`, `notificationChannel`, and `nativeNotificationsOnlyWhenUnfocused`.

2. **Accurate `waiting_for_input` Detection (`src/extension/services/activityListener.ts`):**
   - Ensure `parseCascadeActivityPayload` and `ActivityListener` detect both:
     - `CASCADE_RUN_STATUS_WAITING_FOR_USER` / `WAITING_FOR_INPUT` / `CORTEX_STEP_STATUS_WAITING` / approval-pending step states → `agentState: 'waiting_for_input'`.
     - `CASCADE_RUN_STATUS_IDLE` / completed transitions → `agentState: 'idle'`.
   - Emit `TaskCompletedEvent` with accurate `nextState: 'waiting_for_input'` vs. `nextState: 'idle'` so `AlertDispatcher` can distinguish them reliably.

3. **macOS Native Notification Service (`src/extension/services/nativeNotificationService.ts`):**
   - Zero-dependency service using `node:child_process.execFile` (never `exec` or string-interpolated shell commands):
     - No-op cleanly on non-`darwin` platforms (`process.platform !== 'darwin'`).
     - Sanitizes and caps `title`, `subtitle`, and `message` (strips control chars/newlines, max 200 chars).
     - Prefers `terminal-notifier` if available in `PATH` (passing `-title`, `-subtitle`, `-message`, and `-activate` bundle ID so clicking the banner focuses Antigravity IDE / VS Code); omits `-sound` when `silent: true` (default when Web Audio sound alerts are enabled).
     - Falls back automatically to `/usr/bin/osascript` using `argv` parameters:
       ```applescript
       on run argv
         display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)
       end run
       ```
     - Injects `execFile` runner and `platform` for deterministic unit testing without spawning real macOS banners during tests.

4. **Split Sound & Notification Dispatch (`src/extension/services/alertDispatcher.ts`, `src/extension/extension.ts`):**
   - Update `AlertDispatcherDeps`:
     - Add optional `showNativeNotification?: (payload: { title: string; subtitle?: string; message: string; silent: boolean }) => Promise<void> | void`.
     - Add optional `isWindowFocused?: () => boolean` (wired to `() => vscode.window.state.focused` in `extension.ts`).
   - In `handleTaskCompleted(event: TaskCompletedEvent)`:
     - Branch on `const isNeedsInput = event.nextState === 'waiting_for_input'`:
       - **Sound:** if `settings.soundAlerts`, play `settings.soundPresetInput` with reason `'needs-input'` when `isNeedsInput`, else `settings.soundPreset` with reason `'task-complete'`.
       - **Notification copy:**
         - `isNeedsInput`: `"Antigravity is waiting for your input or approval."` (subtitle: `"Question / Approval"`).
         - Finished (`idle`): `"Antigravity finished and is ready for your input."` (subtitle: `"Task Finished"`).
     - **Delivery channel logic** (shared for task and quota alerts when `settings.desktopNotifications` is `true`):
       - VS Code toast fires when `notificationChannel === 'vscode' || notificationChannel === 'both'`.
       - Native macOS notification fires when `(notificationChannel === 'native' || notificationChannel === 'both')` AND `(!settings.nativeNotificationsOnlyWhenUnfocused || !isWindowFocused())`.
       - Pass `silent: settings.soundAlerts` so macOS doesn't double-chime when Web Audio is playing.

5. **Compact Split Sound UI & Notification Controls (`src/webview/components/AlertsSoundCard.tsx`, `src/webview/components/SettingsView.tsx`):**
   - **`AlertsSoundCard.tsx`:**
     - Keep `Desktop Notifications` and `Sound Alerts` `ToggleSwitch` rows.
     - Replace the single preset dropdown row with **two compact labeled rows** matching the dark-only reference styling (`--color-surface-container-lowest`, `--color-border-subtle`, `--radius-sm`, Sky Cyan `Play` icon):
       1. `Finished` — `<select aria-label="Task finished sound preset">` (`settings.soundPreset`) + compact `Test` button.
       2. `Needs Input` — `<select aria-label="Question or approval sound preset">` (`settings.soundPresetInput`) + compact `Test` button.
   - **`SettingsView.tsx`:**
     - Add a compact **DESKTOP NOTIFICATIONS** section (or controls inside `ALERT TRIGGERS`) exposing:
       1. **Notification Channel** `<select>` (`VS Code Only` / `macOS Native` / `Both`).
       2. **Native Only When Unfocused** `ToggleSwitch` (disabled/dimmed cleanly when channel is `vscode`).

### Files to Create / Modify

- `package.json` — add `antigravityHelper.soundPresetInput`, `antigravityHelper.notificationChannel`, `antigravityHelper.nativeNotificationsOnlyWhenUnfocused` settings
- `src/shared/types.ts` — add `NOTIFICATION_CHANNELS`, `NotificationChannel`, and new `AlertSettings` fields + defaults
- `src/shared/protocol.ts` — add `'needs-input'` to `SOUND_PLAY_REASONS` and validate new settings keys
- `src/extension/services/settingsService.ts` — read/write/clamp the 3 new settings keys
- `src/extension/services/activityListener.ts` — verify/strengthen `waiting_for_input` step/run status mapping
- `src/extension/services/nativeNotificationService.ts` — new macOS native notification dispatcher (`terminal-notifier` with `osascript` `argv` fallback)
- `src/extension/services/alertDispatcher.ts` — route `'needs-input'` vs `'task-complete'` sound presets & copy, and enforce `notificationChannel` + `nativeNotificationsOnlyWhenUnfocused`
- `src/extension/extension.ts` — wire `NativeNotificationService` and `() => vscode.window.state.focused` into `AlertDispatcher`
- `src/webview/components/AlertsSoundCard.tsx` — render two compact dropdown + `Test` rows (`Finished` and `Needs Input`)
- `src/webview/components/SettingsView.tsx` — render Notification Channel selector and Native Only When Unfocused toggle
- `tests/nativeNotificationService.test.ts` — unit tests for `osascript` argv safety, `terminal-notifier` preference/fallback, sanitization, and non-macOS no-op
- `tests/alertDispatcher.test.ts` — update/add tests for split `task-complete` vs `needs-input` sound presets, channel modes (`vscode`/`native`/`both`), and focused vs unfocused suppression
- `tests/alertsSettingsUi.test.ts` — update/add tests for two sound preset pickers + `Test` buttons in `AlertsSoundCard` and notification channel/unfocused toggle in `SettingsView`

### Edge Cases & Constraints

- **Injection safety:** Never pass user/step strings through a shell; always use `execFile` with explicit `argv` arrays for both `terminal-notifier` and `osascript`.
- **No double-chime:** Pass `silent: settings.soundAlerts` to native notifications so macOS does not play its own alert sound on top of the Web Audio chime.
- **Narrow sidebar (`260px`):** The two compact sound rows in `AlertsSoundCard` must fit cleanly at `260px` without clipping labels or `Test` buttons (`minWidth: 0`, concise labels `Finished` and `Needs Input`).
- **Backwards compatibility:** Existing users with `antigravityHelper.soundPreset` keep their chosen Finished sound, while `soundPresetInput` defaults cleanly to `'ping-crisp'`.

## Tasks

- [x] Add `NotificationChannel`, `soundPresetInput`, `notificationChannel`, and `nativeNotificationsOnlyWhenUnfocused` across `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, and `src/extension/services/settingsService.ts`, plus `'needs-input'` in `SOUND_PLAY_REASONS`.
- [x] Create `src/extension/services/nativeNotificationService.ts` supporting macOS native notifications via `terminal-notifier` (when available) with zero-dependency `/usr/bin/osascript` `argv` fallback and safe non-darwin no-op.
- [x] Update `src/extension/services/alertDispatcher.ts`, `src/extension/services/activityListener.ts`, and `src/extension/extension.ts` to separate `task-complete` vs `needs-input` sound presets/copy and apply `notificationChannel` + `nativeNotificationsOnlyWhenUnfocused` (`!vscode.window.state.focused`).
- [x] Update `src/webview/components/AlertsSoundCard.tsx` with two compact sound preset dropdown + `Test` rows (`Finished` and `Needs Input`) and update `src/webview/components/SettingsView.tsx` with Notification Channel and Native Only When Unfocused controls.
- [x] Add and update unit tests in `tests/nativeNotificationService.test.ts`, `tests/alertDispatcher.test.ts`, and `tests/alertsSettingsUi.test.ts` covering split sounds, macOS native notifications, channel modes, unfocused gating, and UI controls.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - `ALERTS & SOUND` renders two compact dark-styled sound preset dropdown + `Test` rows (`Finished` and `Needs Input`) that play distinct chimes on `idle` vs `waiting_for_input` transitions.
  - `SettingsView` allows selecting `VS Code Only` / `macOS Native` / `Both` and toggling `Native Only When Unfocused`; native macOS banners fire via `terminal-notifier` or `osascript` according to those settings.

## Verification Results

- `npm run typecheck` — PASS
- `npm run lint` — PASS (0 errors, 0 warnings)
- `npm test` — PASS (22/22 test files, 370/370 tests; `tests/antigravityClient.test.ts` 33/33 verified with loopback port access)
- `npm run build` — PASS (`dist/extension.js` + `dist/webview/` bundled cleanly)
