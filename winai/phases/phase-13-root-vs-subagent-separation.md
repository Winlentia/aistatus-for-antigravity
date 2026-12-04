# Phase 13: Root Chat vs. Subagent Separation, Subagents Dropdown & Subagent Alert Gating

- **Status:** Completed
- **Prerequisites:** Phase 12

## Overview & Goals

Separate Antigravity subagent activity from the root chat so users always see accurate root-chat telemetry while gaining clear visibility and alert control over active and recently finished subagents:

1. **Root Chat vs. Subagent Separation:** Prevent subagent trajectories from hijacking `ACTIVE CHAT` (context window, title, model) or mixing into the root chat's primary `ACTIVITY & THINKS` feed.
2. **Collapsible Subagents Dropdown inside `ACTIVITY & THINKS`:** Add a dark-themed collapsible **Subagents** section inside `ActivityThinksCard` that **auto-opens** whenever ≥1 subagent exists for the current root chat, lists up to **5 subagents** (running/waiting prioritized at the top, recently finished with checkmarks below), shows each subagent's role/name, status, and current step, and lets the user **click a subagent to inspect its steps** inline (and switch back to the root chat feed).
3. **"Disable finish alert on subagents" Setting:** Add a persisted boolean setting (`antigravityHelper.disableFinishAlertOnSubagents`, default `false`) exposed as a toggle inside `SettingsView` (`ALERT TRIGGERS` section only, keeping `ALERTS & SOUND` compact). When enabled, suppress both finish sound alerts and desktop notifications when a subagent completes (`idle`), while still alerting on root chat completions and subagent `waiting_for_input` prompts.

### Non-Goals

- Do not add a separate top-level `SUBAGENTS` card outside `ACTIVITY & THINKS`.
- Do not add the subagent finish-alert toggle to `AlertsSoundCard` (it lives exclusively in `SettingsView` → `ALERT TRIGGERS` and VS Code Settings).
- Do not allow sending messages, cancelling, or managing subagents from the sidebar (read-only telemetry + click-to-inspect/open chat only).

## Reference Images

- `../ref-image/ui-dark-reference.png` — Dark-only visual baseline for `ACTIVITY & THINKS` row density, translucent status pills, hairline dividers (`--color-divider-subtle`), tinted active row (`--color-row-active-bg`), and `SettingsView` `ToggleSwitch` rows.

## Technical Specification

### Architecture & Design

1. **Shared Domain Types & Protocol (`src/shared/types.ts`, `src/shared/protocol.ts`, `package.json`):**
   - Add `MAX_SUBAGENTS = 5` constant and `SubagentActivitySummary` interface in `src/shared/types.ts`:
     ```ts
     export interface SubagentActivitySummary {
       id: string;
       cascadeId: string;
       parentCascadeId?: string;
       role: string;
       status: AgentActivityState;
       currentStep?: string;
       updatedAt: number;
       matchesWorkspace?: boolean;
       activities: ActivityItem[];
     }
     ```
   - Extend `ExtensionState` in `src/shared/types.ts`:
     - Add `subagents: SubagentActivitySummary[]` (initialized to `[]` in `createInitialExtensionState`).
   - Extend `TaskCompletedEvent` in `src/shared/types.ts`:
     - Add optional `isSubagent?: boolean`, `cascadeId?: string`, and `subagentRole?: string`.
   - Extend `AlertSettings` and `createDefaultAlertSettings` in `src/shared/types.ts`:
     - Add `disableFinishAlertOnSubagents: boolean` (default `false`).
   - Update `package.json` `contributes.configuration.properties`:
     - Add `antigravityHelper.disableFinishAlertOnSubagents` (`type: "boolean"`, `default: false`, description: `"Disable task-finished sound alerts and desktop notifications when a subagent completes its task."`).
   - Update `src/shared/protocol.ts`:
     - Validate `disableFinishAlertOnSubagents` (boolean) in `isValidPartialAlertSettings`.
     - Validate `subagents` in `isHostToWebviewMessage` (`state:update`: `payload.subagents === undefined || Array.isArray(payload.subagents)` for forward/backward safety, or require `Array.isArray(payload.subagents)` once host always sends it).

2. **Root Chat vs. Subagent Classification & Tracking (`src/extension/services/activityListener.ts`):**
   - **Classification Helper (`isSubagentCandidate`):** Identify subagent trajectories from `GetAllCascadeTrajectories` / `GetCascadeTrajectory` payloads by checking:
     - Explicit parent/root link fields (`parentCascadeId`, `parentTrajectoryId`, `rootCascadeId`, `parentConversationId`, or nested `metadata` / `trajectoryMetadata` equivalents).
     - Explicit subagent/worker markers (`isSubagent === true`, `agentType` / `trajectoryType` / `kind` / `role` containing `subagent` or `worker`, or `spawnedBy` / `delegatedBy` metadata).
     - Correlation with active root-chat `invoke_subagent` / `swarm` step arguments/outputs when a child conversation ID is referenced in the root trajectory's steps.
   - **Root Chat Selection:**
     - Filter out identified subagent candidates when selecting the primary root chat candidate (`selectPrimaryCandidate`). Fall back to all candidates only if zero non-subagent candidates exist.
     - Keep `activeChat`, `agentState`, and root `activities` strictly anchored to the selected root chat trajectory so spawning or running a subagent never overwrites `ACTIVE CHAT` context usage or pollutes root chat rows.
   - **Subagent Collection & 5-Item Cap (`MAX_SUBAGENTS = 5`):**
     - Collect subagent candidates associated with the active root chat (matching `parentCascadeId === rootCascadeId`, referenced by the root chat's steps, or matching the current workspace while created/modified within the active root session).
     - Reset/prune stale finished subagents when the active root chat `cascadeId` changes.
     - Fetch trajectory details (`GetCascadeTrajectory` / `GetCascadeTrajectorySteps`) with per-subagent fetch-key caching (`${cascadeId}:${stepCount}:${lastMod}:${status}`) only for active/changed subagents (avoiding redundant RPCs on unchanged finished subagents).
     - Extract each subagent's `role` (from `role`, `subagentRole`, `agentName`, `title`, `summary`, or fallback `'Subagent'`), `status` (`thinking` | `waiting_for_input` | `idle`), `currentStep`, `updatedAt`, `matchesWorkspace`, and bounded recent `activities` (e.g., up to 15 items).
     - Sort subagents:
       1. Active/running first (`thinking`, then `waiting_for_input`), ordered by `updatedAt` descending.
       2. Finished (`idle`) next, ordered by `updatedAt` descending.
       3. Slice to **at most 5 subagents** (`MAX_SUBAGENTS`).
   - **Per-Subagent Completion Tracking:**
     - Maintain a lightweight `Map<string, { state: AgentActivityState; thinkingStartedAt: number | null; lastThinkingMessage?: string; lastCompletedEmittedAt: number | null }>` keyed by subagent `cascadeId`.
     - When a tracked subagent transitions from `thinking` → `idle` or `waiting_for_input` (respecting `minThinkingDurationMs` and `completionCooldownMs`), emit `TaskCompletedEvent` with `isSubagent: true`, `cascadeId`, and `subagentRole`.
     - Root chat completions emit `TaskCompletedEvent` with `isSubagent: false`.
   - **State & Workspace Matching:**
     - Extend `ActivityUpdate` with `subagents: SubagentActivitySummary[]`.
     - Include workspace-matched subagent `cascadeId`s in `getWorkspaceMatchedCascadeIds()` if routing to subagents is triggered, while preserving root chat matching.

3. **Settings Sync & Alert Gating (`src/extension/services/settingsService.ts`, `src/extension/sidebarProvider.ts`, `src/extension/services/alertDispatcher.ts`):**
   - **`SettingsService`:** Add `disableFinishAlertOnSubagents` to `SETTING_KEYS`, `normalizeBaseSettings`, `normalizeExtensionSettings`, and `readRawFromConfig` (default `false`).
   - **`SidebarViewProvider`:**
     - Include `disableFinishAlertOnSubagents` in `areSettingsEqual`.
     - Propagate `subagents: update.subagents` in `applyActivityUpdate`.
   - **`AlertDispatcher`:**
     - In `handleTaskCompleted(event: TaskCompletedEvent)`:
       - Check:
         ```ts
         const isSubagentFinish =
           event.isSubagent === true && event.nextState === 'idle';
         if (isSubagentFinish && settings.disableFinishAlertOnSubagents) {
           return;
         }
         ```
       - When `disableFinishAlertOnSubagents` is `true`:
         - Subagent `idle` (finish) transitions suppress **both** sound alerts and desktop notifications (VS Code + macOS native).
         - Subagent `waiting_for_input` transitions still alert normally (since user input/approval is required).
         - Root chat (`!event.isSubagent`) `idle` and `waiting_for_input` transitions are unaffected.
       - When `disableFinishAlertOnSubagents` is `false` (default): subagent completions alert normally.

4. **Collapsible Subagents Dropdown inside `ActivityThinksCard` (`src/webview/components/ActivityThinksCard.tsx`, `src/webview/App.tsx`):**
   - Pass `subagents={state.subagents}` from `App.tsx` to `ActivityThinksCard`.
   - **Auto-Open Behavior:**
     - Track `subagentsExpanded` state + a ref tracking whether the user manually toggled it for the current subagent presence:
       - Default collapsed when `subagents.length === 0` (hide the dropdown section completely when `subagents.length === 0` to keep the card clean).
       - Automatically open (`subagentsExpanded = true`) as soon as `subagents.length > 0` transitions from `0 → >0` (and default open on initial mount if `subagents.length > 0`).
       - Respect manual user collapse/expand while subagents remain present; reset manual override if subagents drop to `0` and later reappear.
   - **Dropdown Header:**
     - Compact interactive button row inside `ACTIVITY & THINKS` (separated by `1px solid var(--color-divider-subtle)`):
       - Left: `ChevronDown` / `ChevronRight` icon + label `Subagents` + compact count pill (e.g., `2 active` in Sky Cyan translucent pill when any subagent is `thinking`/`waiting_for_input`, or total count `N` in subtle neutral badge when all are finished).
       - Right: when inspecting a subagent, a compact `Root Chat` reset pill/button to return immediately to the root feed.
   - **Subagent List (max 5 rows):**
     - Each row displays:
       - Status icon: spinning `Loader2` (`--color-primary-container`) for `thinking`, `AlertCircle` / `HelpCircle` (`--color-secondary`) for `waiting_for_input`, `CheckCircle2` (`--color-tertiary`) for `idle` (finished).
       - Role/title (truncated single line, `fontWeight: 600` when active or selected) + muted current step preview beneath or inline.
       - Compact relative/clock timestamp (`HH:MM:SS`, `type-mono-sm tabular-nums`).
     - Clicking a subagent row selects/toggles it (`selectedSubagentId`):
       - Selected row gets `--color-row-active-bg` highlight and subtle Sky Cyan border/accent.
       - Below the dropdown (or in the main feed area of `ACTIVITY & THINKS`), display a concise filter bar (`Viewing: <Subagent Role>` + `Back to Root`) and render that subagent's `activities` list (using the same crisp row layout as root activities, with empty fallback `"No steps recorded yet"`).
       - Clicking the already-selected subagent again (or clicking `Back to Root`) returns the feed to the root chat's `activities`.
       - If the currently selected subagent disappears from `subagents` (e.g., root chat changed or evicted past the 5-item cap), automatically reset `selectedSubagentId` to `null` (Root Chat).

5. **Settings Toggle (`src/webview/components/SettingsView.tsx`):**
   - Inside `SectionCard id="settings-triggers" title="ALERT TRIGGERS"`, add a `ToggleSwitch` row:
     - Label: `Disable finish alert on subagents`
     - Subtitle: `Suppress sound & desktop alerts when a subagent finishes`
     - Bound to `settings.disableFinishAlertOnSubagents` → `onUpdateSettings({ disableFinishAlertOnSubagents: checked })`.
   - Do **not** add this toggle to `AlertsSoundCard.tsx`.

### Design System & Theme Alignment

- Follow `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md` (dark-only):
  - Surface layering: subagents dropdown container on `--color-surface-container-low` / recessed inset with `1px solid var(--color-border-subtle)` and `--radius-sm` (`6px`) or `--radius-default` (`12px`).
  - Active/selected subagent row: `--color-row-active-bg` (`rgba(56, 189, 248, 0.08)`).
  - Status icons: Sky Cyan (`--color-primary-container`) for running, Soft Indigo (`--color-secondary`) for waiting, Mint Teal (`--color-tertiary`) for finished.
  - Typography: `Nunito Sans` (`type-body-sm` / `type-label-md`) for labels and roles, `Red Hat Mono` (`type-mono-sm tabular-nums`) for timestamps and counts.
  - Motion: `150ms` (`var(--motion-state)`) transitions on chevron/row hover, honoring `prefers-reduced-motion`.
  - Narrow sidebar (`260px`–`340px`): enforce `minWidth: 0`, `overflow: hidden`, `textOverflow: 'ellipsis'`, and `whiteSpace: 'nowrap'` on all subagent role/step labels.

### Files to Create / Modify

- `package.json` — add `antigravityHelper.disableFinishAlertOnSubagents` configuration property (default `false`)
- `src/shared/types.ts` — add `MAX_SUBAGENTS`, `SubagentActivitySummary`, `ExtensionState.subagents`, `TaskCompletedEvent.isSubagent` / `cascadeId` / `subagentRole`, and `AlertSettings.disableFinishAlertOnSubagents`
- `src/shared/protocol.ts` — validate `disableFinishAlertOnSubagents` in `isValidPartialAlertSettings` and `subagents` in `state:update`
- `src/extension/services/settingsService.ts` — read/write/normalize `disableFinishAlertOnSubagents` (default `false`)
- `src/extension/services/activityListener.ts` — classify root vs. subagent trajectories, anchor `activeChat` & root `activities` to root chat, track up to 5 subagents (running first, then finished), emit `isSubagent` on `TaskCompletedEvent`
- `src/extension/services/alertDispatcher.ts` — suppress finish sound & desktop notifications when `event.isSubagent === true && event.nextState === 'idle' && settings.disableFinishAlertOnSubagents`
- `src/extension/sidebarProvider.ts` — sync `subagents` in `applyActivityUpdate` and include `disableFinishAlertOnSubagents` in `areSettingsEqual`
- `src/webview/App.tsx` — pass `state.subagents` to `ActivityThinksCard`
- `src/webview/components/ActivityThinksCard.tsx` — render auto-opening collapsible Subagents dropdown (capped at 5) with click-to-inspect subagent steps and quick return to root chat
- `src/webview/components/SettingsView.tsx` — add `"Disable finish alert on subagents"` toggle inside `ALERT TRIGGERS`
- `tests/activityListener.test.ts` — unit tests for root vs. subagent separation, `ACTIVE CHAT` isolation, 5-subagent cap & ordering (running above finished), and `isSubagent` completion events
- `tests/alertDispatcher.test.ts` — unit tests for `disableFinishAlertOnSubagents` (`false` default alerts normally, `true` suppresses subagent `idle` sound + desktop notification while allowing root chat `idle` and subagent `waiting_for_input`)
- `tests/alertsSettingsUi.test.ts` — unit tests for `"Disable finish alert on subagents"` toggle in `SettingsView` (and verifying `AlertsSoundCard` stays compact without it)
- `tests/activityThinksUi.test.ts` (or existing UI test file) — unit tests for auto-opening Subagents dropdown when subagents exist, hidden when empty, max-5 rendering, click-to-inspect subagent steps, and fallback to root chat

### Edge Cases & Constraints

- **No subagent metadata fallback:** If Antigravity returns only a single trajectory or trajectories without parent/subagent fields, treat it as the root chat so existing single-chat behavior never regresses.
- **Root chat switch:** When the user switches to a different root chat (`cascadeId` changes), clear finished subagents from the previous root chat and reset any selected subagent inspector back to Root Chat.
- **5-subagent limit under burst:** If >5 subagents exist (e.g., a large swarm), always keep all running/waiting subagents first (up to 5) and fill remaining slots with the most recently finished subagents.
- **Duplicate/noisy RPC polling:** Cache per-subagent trajectory detail fetches by `${cascadeId}:${stepCount}:${lastMod}:${status}` so polling stays fast and avoids redundant RPC calls for idle subagents.
- **Narrow sidebar width (`260px`):** Long subagent roles and tool descriptions must truncate cleanly with tooltips (`title` attribute) and zero horizontal overflow.

## Tasks

- [x] Add `MAX_SUBAGENTS`, `SubagentActivitySummary`, `ExtensionState.subagents`, `TaskCompletedEvent` subagent metadata (`isSubagent`, `cascadeId`, `subagentRole`), and `disableFinishAlertOnSubagents` (default `false`) across `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, and `src/extension/sidebarProvider.ts`.
- [x] Update `src/extension/services/activityListener.ts` to separate root chat vs. subagent trajectories, anchor `activeChat` and primary `activities` to the root chat, track up to 5 subagents per root chat (running/waiting first, then recently finished) with cached detail fetching, and emit `isSubagent` on `TaskCompletedEvent`.
- [x] Update `src/extension/services/alertDispatcher.ts` to check `settings.disableFinishAlertOnSubagents` on `handleTaskCompleted` and suppress both sound and desktop notifications when `event.isSubagent === true && event.nextState === 'idle'` (preserving root chat alerts and subagent `waiting_for_input` alerts).
- [x] Update `src/webview/components/ActivityThinksCard.tsx` and `src/webview/App.tsx` to render the collapsible Subagents dropdown inside `ACTIVITY & THINKS` (auto-opened when ≥1 subagent exists, hidden when empty, capped at 5 rows with running above finished, and click-to-inspect subagent steps with quick return to root chat).
- [x] Add the `"Disable finish alert on subagents"` toggle inside `src/webview/components/SettingsView.tsx` (`ALERT TRIGGERS` section).
- [x] Add and update Vitest unit tests in `tests/activityListener.test.ts`, `tests/alertDispatcher.test.ts`, `tests/alertsSettingsUi.test.ts`, and `tests/activityThinksUi.test.ts` covering root/subagent separation, 5-subagent cap, alert gating, SettingsView toggle, and ActivityThinksCard dropdown interactions.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - When a root chat spawns subagents, `ACTIVE CHAT` and the primary `ACTIVITY & THINKS` feed remain locked to the root chat without being hijacked by subagent trajectories.
  - Inside `ACTIVITY & THINKS`, the **Subagents** dropdown automatically opens when ≥1 subagent exists, lists up to 5 subagents (running at the top, finished with checkmarks below), and lets the user click any subagent to inspect its steps and switch back to the root chat.
  - `SettingsView` → `ALERT TRIGGERS` displays `"Disable finish alert on subagents"` (default OFF); when toggled ON, finishing a subagent suppresses both sound and desktop notifications while root chat finishes and subagent `waiting_for_input` prompts still alert.

## Verification Results

- `npm run typecheck` — Passed (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`)
- `npm run lint` — Passed (`eslint .`, 0 errors / 0 warnings)
- `npm test` — Passed (22/22 test files, 387/387 tests)
- `npm run build` — Passed (`dist/extension.js` 196.4kb, `dist/webview/assets/index.js` 462.87 kB)
