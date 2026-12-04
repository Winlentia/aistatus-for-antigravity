# Phase 15: Workspace-Scoped Activity Filtering & Quick Toggle

- **Status:** Completed
- **Prerequisites:** Phase 13, Phase 14

## Overview & Goals

Allow users to scope `ACTIVITY & THINKS`, Subagents, `ACTIVE CHAT`, and task-finish / needs-input alerts strictly to the currently open VS Code project (workspace), or switch to showing activity from all Antigravity projects — controlled from both the plugin's Settings (`SettingsView` + VS Code configuration) and a quick inline toggle inside `ACTIVITY & THINKS`.

**Goals:**
1. Add the `antigravityHelper.activityCurrentWorkspaceOnly` boolean setting (default `true`) across shared types, protocol validation, `package.json` manifest, `SettingsService`, and `SidebarViewProvider`.
2. Enforce strict workspace filtering in `ActivityListener` when `activityCurrentWorkspaceOnly` is enabled (and at least one workspace folder is open):
   - Only trajectories matching the open workspace (`candidateMatchesWorkspace(candidate, workspaceUris) === true`) are eligible for `ACTIVE CHAT`, `ACTIVITY & THINKS`, Subagents, and task-completed / waiting-for-input alert callbacks.
   - When no trajectory matches the open workspace, emit a clean workspace-scoped empty state (`agentStatus: 'idle'`, `activeChat: null`, `activities: []`, `subagents: []`) rather than leaking another project's activity or firing cross-project alerts.
   - When **no workspace folder is open** in VS Code (`workspaceUris.length === 0`), gracefully fall back to showing all projects so the panel remains useful in empty windows.
3. Expose the toggle in **two synchronized places**:
   - **Settings View (`SettingsView.tsx`):** `"Only this project"` toggle (with concise helper description explaining that it filters Activity, Active Chat, Subagents, and task alerts to the open workspace).
   - **Activity & Thinks Card (`ActivityThinksCard.tsx`):** A compact inline `"Only this project"` toggle switch directly inside the card so the user can flip between current-project and all-projects without leaving the main dashboard.
4. Immediately re-evaluate / re-poll activity when the user toggles the setting or when VS Code workspace folders change.

**Non-Goals:**
- Filtering `LIMITS` (Daily/Weekly quota is account-level, not per-project).
- Multi-project picker dropdown (only binary "Current project only" vs. "All projects / Everywhere").

## Reference Images

- `../ref-image/ui-dark-reference.png` — Maintain the compact 340px dark-only card density, subtle `rgba(255, 255, 255, 0.08)` borders, and Sky Cyan (`#38BDF8` / `#8ED5FF`) active toggle accent.

## Technical Specification

### Architecture & Design

#### 1. Settings Schema & Protocol
- **`src/shared/types.ts`:**
  - Add `activityCurrentWorkspaceOnly: boolean` to `AlertSettings`.
  - Default in `createDefaultAlertSettings`: `activityCurrentWorkspaceOnly: true`.
- **`src/shared/protocol.ts`:**
  - Accept optional `activityCurrentWorkspaceOnly?: boolean` in `isSettingsPatch` / `settings:update` payload validation and `isAlertSettings` / `ExtensionState` validation.
- **`package.json`:**
  - Add `antigravityHelper.activityCurrentWorkspaceOnly`:
    ```json
    "antigravityHelper.activityCurrentWorkspaceOnly": {
      "type": "boolean",
      "default": true,
      "description": "When enabled, only show Activity & Thinks, Active Chat, Subagents, and task alerts for the currently open workspace folder."
    }
    ```
- **`src/extension/services/settingsService.ts`:**
  - Add `'activityCurrentWorkspaceOnly'` to `SETTING_KEYS`.
  - Normalize with `normalizeBoolean(..., defaults.activityCurrentWorkspaceOnly)` in `normalizeBaseSettings`, `readSettingsFromConfig`, and `updateSettings`.
- **`src/extension/sidebarProvider.ts`:**
  - Include `a.activityCurrentWorkspaceOnly === b.activityCurrentWorkspaceOnly` in `areSettingsEqual`.

#### 2. Strict Workspace Filtering in `ActivityListener` (`src/extension/services/activityListener.ts`)
- **Options & Runtime Setter:**
  - Add `currentWorkspaceOnly?: boolean` (default `true`) to `ActivityListenerOptions`.
  - Add `private currentWorkspaceOnly: boolean;` field initialized from `options.currentWorkspaceOnly ?? true`.
  - Add `public setCurrentWorkspaceOnly(enabled: boolean): void` method:
    - If value changed, update `this.currentWorkspaceOnly`, clear stale cross-project state (`this.activities`, `this.activeChat`, `this.subagents`, active tracking refs) when switching to `true` (or trigger an immediate poll so the UI updates right away without waiting for the next 3s interval).
  - Add `public handleWorkspaceFoldersChanged(): void` (or call `triggerPoll()`) so adding/removing workspace folders immediately re-evaluates filtering.
- **Candidate Filtering Rules:**
  - Determine `const enforceWorkspaceFilter = this.currentWorkspaceOnly && workspaceUris.length > 0;`.
  - In `selectPrimaryCandidate(payload, workspaceUris, referencedSubagentIds, currentWorkspaceOnly)`:
    - When `enforceWorkspaceFilter` is `true`, filter `pool` to `pool.filter((candidate) => candidateMatchesWorkspace(candidate, workspaceUris))`.
    - If no candidates match, return `undefined` (do **not** fall back to a non-matching project's trajectory).
  - In `parseCascadeActivityPayload(..., currentWorkspaceOnly)`:
    - Pass `currentWorkspaceOnly` to `selectPrimaryCandidate`.
    - When `enforceWorkspaceFilter` is `true` and `primary` is `undefined`, return a sentinel / empty workspace-scoped snapshot (`{ agentState: 'idle', activeChat: null, subagents: [], matchesWorkspace: false }`) so `ActivityListener` clears any previously shown cross-project chat/feed rather than keeping stale state.
    - Also filter extracted `subagents` to those where `sub.matchesWorkspace === true` (or whose `parentCascadeId` matches the workspace-matched primary root `cascadeId`) when `enforceWorkspaceFilter` is `true`.
  - **Local Brain Fallback (`readLocalBrainActivity`):**
    - When `enforceWorkspaceFilter` is `true`, if local brain files cannot be matched to the open workspace (no workspace metadata), do not surface unmatched trajectories as active workspace activity.
  - **Alert Gating (`onTaskCompleted`):**
    - When `enforceWorkspaceFilter` is `true`, only emit `onTaskCompleted` for root or subagent transitions whose trajectory matches the open workspace (`matchesWorkspace === true`).
    - When transitioning from `currentWorkspaceOnly: false` to `true` (or vice versa), reset transition tracking cleanly so switching the toggle does not accidentally fire a spurious completion alert.

#### 3. Extension Wiring (`src/extension/extension.ts`)
- Pass `currentWorkspaceOnly: initialSettings.activityCurrentWorkspaceOnly` when constructing `ActivityListener`.
- In `settingsService.onDidChange((settings) => { ... })`:
  - Call `activityListener.setCurrentWorkspaceOnly(settings.activityCurrentWorkspaceOnly)`.
- In `vscode.workspace.onDidChangeWorkspaceFolders(() => { ... })`:
  - Call `activityListener.handleWorkspaceFoldersChanged()` alongside `sidebarProvider.updateWorkspaceFolders()`.

#### 4. UI Controls (Synchronized in `ActivityThinksCard` and `SettingsView`)
- **`ActivityThinksCard.tsx`:**
  - Accept new props:
    - `currentWorkspaceOnly: boolean`
    - `onToggleCurrentWorkspaceOnly: (enabled: boolean) => void`
  - Render a compact sub-header bar directly inside `ActivityThinksCard` (above the Subagents dropdown / activity feed) with a subtle bottom hairline (`1px solid var(--color-divider-subtle)`):
    - Left label: `Only this project` (`className="type-label-md"`, `color: var(--color-on-surface-variant)`).
    - Right control: `<ToggleSwitch>` (compact size, `checked={currentWorkspaceOnly}`, `ariaLabel="Only show activity for this project"`, `onChange={onToggleCurrentWorkspaceOnly}`).
  - Update the empty-feed copy when `activities.length === 0`:
    - If `currentWorkspaceOnly` is `true`: `"No activity for this project yet..."`
    - If `currentWorkspaceOnly` is `false`: `"Listening for Antigravity activity..."`
- **`SettingsView.tsx`:**
  - Add a `"Current project only"` toggle row (in `ALERT TRIGGERS` or a concise `ACTIVITY SCOPE` card) bound to `settings.activityCurrentWorkspaceOnly` via `onUpdateSettings({ activityCurrentWorkspaceOnly: checked })`, with a 1-line helper caption (`"Filter Activity & Thinks, Active Chat, Subagents, and task alerts to the open workspace"`).
- **`App.tsx`:**
  - Pass `currentWorkspaceOnly={state.settings.activityCurrentWorkspaceOnly}` and `onToggleCurrentWorkspaceOnly={(enabled) => handleUpdateSettings({ activityCurrentWorkspaceOnly: enabled })}` to `ActivityThinksCard`.

### Files to Create / Modify

- `package.json` — Add `antigravityHelper.activityCurrentWorkspaceOnly` configuration property (default `true`).
- `src/shared/types.ts` — Add `activityCurrentWorkspaceOnly: boolean` to `AlertSettings` and `createDefaultAlertSettings`.
- `src/shared/protocol.ts` — Validate `activityCurrentWorkspaceOnly` in settings patch and state guards.
- `src/extension/services/settingsService.ts` — Read, normalize, and persist `activityCurrentWorkspaceOnly`.
- `src/extension/sidebarProvider.ts` — Include `activityCurrentWorkspaceOnly` in `areSettingsEqual`.
- `src/extension/services/activityListener.ts` — Enforce strict workspace filtering on primary candidate selection, subagents, empty-state clearing, and `onTaskCompleted` alerts; add `setCurrentWorkspaceOnly` and `handleWorkspaceFoldersChanged`.
- `src/extension/extension.ts` — Wire `activityCurrentWorkspaceOnly` initial value, live settings updates, and workspace folder change listener to `ActivityListener`.
- `src/webview/components/ActivityThinksCard.tsx` — Add inline `"Only this project"` `ToggleSwitch` sub-bar and workspace-aware empty state message.
- `src/webview/components/SettingsView.tsx` — Add `"Current project only"` toggle bound to `activityCurrentWorkspaceOnly`.
- `src/webview/App.tsx` — Pass `currentWorkspaceOnly` and toggle handler to `ActivityThinksCard`.
- `tests/workspaceActivityScope.test.ts` — Unit tests covering strict workspace filtering, empty-workspace fallback, alert suppression for other projects, runtime toggling without spurious alerts, and `SettingsService` / `protocol` handling.

### Edge Cases & Constraints

- **No open workspace folder (`workspaceUris.length === 0`):** Even when `activityCurrentWorkspaceOnly` is `true`, gracefully fall back to showing all projects so a standalone window without a folder still displays telemetry.
- **Multi-root workspaces:** `workspaceUris` contains all open workspace folder URIs; matching **any** open folder counts as `matchesWorkspace === true`.
- **URI normalization:** Preserve existing `normalizeWorkspaceUri` logic (case/trailing-slash/URL-encoding normalization) so macOS/Windows paths match reliably.
- **Toggling during active thinking:** Flipping `"Only this project"` ON while another project is thinking must immediately clear the other project's feed/active chat and must **not** trigger a false "Task finished" sound/notification.
- **Two-way sync:** Toggling `"Only this project"` in `ActivityThinksCard`, toggling in `SettingsView`, or editing `antigravityHelper.activityCurrentWorkspaceOnly` in VS Code's native Settings UI must stay immediately synchronized.

## Tasks

- [x] Add `activityCurrentWorkspaceOnly` (default `true`) to `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, and `src/extension/sidebarProvider.ts`.
- [x] Update `src/extension/services/activityListener.ts` to support `currentWorkspaceOnly` option, `setCurrentWorkspaceOnly()`, and `handleWorkspaceFoldersChanged()`, strictly filtering primary trajectories, subagents, active chat, and `onTaskCompleted` alerts when enabled and workspace folders are open.
- [x] Wire `activityCurrentWorkspaceOnly` and workspace folder changes in `src/extension/extension.ts`.
- [x] Add the inline `"Only this project"` toggle switch and workspace-scoped empty state message to `src/webview/components/ActivityThinksCard.tsx`, and wire it from `src/webview/App.tsx`.
- [x] Add the `"Current project only"` toggle with helper text to `src/webview/components/SettingsView.tsx`.
- [x] Add comprehensive unit tests in `tests/workspaceActivityScope.test.ts` and update existing settings/protocol/activity tests as needed.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck` passes with zero errors.
  - `npm run lint` passes with zero errors.
  - `npm test` passes with all existing and new tests green.
  - `npm run build` succeeds for both extension host and webview bundles.
- **Acceptance Checks:**
  - With `"Only this project"` ON and an active chat running in a *different* workspace, `ACTIVE CHAT`, `ACTIVITY & THINKS`, and Subagents show the empty workspace state (`"No activity for this project yet..."`) and no finish/input alerts fire for that other project.
  - Flipping `"Only this project"` OFF in `ActivityThinksCard` immediately shows all projects' activity and reflects the change in `SettingsView` and VS Code Settings (`antigravityHelper.activityCurrentWorkspaceOnly`).
  - Flipping `"Current project only"` in `SettingsView` immediately updates the inline switch in `ActivityThinksCard` and re-filters the feed without firing spurious completion alerts.
  - Opening a window with no workspace folder gracefully falls back to showing all projects.

## Verification Results

- `npm run typecheck`: Passed (zero errors across `tsconfig.json` and `tsconfig.webview.json`).
- `npm run lint`: Passed (zero errors via `eslint .`).
- `npm test`: Passed (24/24 test files, 422/422 tests green, including 15 new tests in `tests/workspaceActivityScope.test.ts`).
- `npm run build`: Passed (`dist/extension.js` 203.4kb + `dist/webview/` production bundle).
