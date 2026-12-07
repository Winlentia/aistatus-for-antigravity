# Light Feature & Task Tracker

> Tracked with monotonic IDs (`TASK-001`, `TASK-002`, ...) for lightweight features, small UI edits, and quick enhancements that do not require a full `/winai-spec` phase. Completed `[x]` entries are skipped during routine reads unless explicitly requested.

## [x] TASK-001: Fix Phase 16 High & Medium Review Findings

- **Created:** 2026-12-04
- **Related Pages:** `[Main Dashboard – Populated]`
- **Target Files:** `src/extension/services/activityListener.ts`, `src/shared/protocol.ts`, `tests/activeChatSelection.test.ts`, `winai/suggestions.md`
- **Reference Images:** `None`
- **Summary:** Resolve all 6 High and Medium findings from the Phase 16 review in `winai/suggestions.md`—fixing pre-epoch timestamp handling, stale `activeChat` retention across chat switches, `forceRefresh()` transition-state resets, `probeLocalRpc()` auto-unpin mutation, malformed `%` URI decoding, and `chat:select` `cascadeId` validation—then add regression tests and check off the addressed items in `winai/suggestions.md`.
- **Tasks:**
  - [x] Reject pre-epoch/negative timestamps (`parsed <= 0`) in `parseTimestampMs()` and defensively clamp `RecentChatSummary.updatedAt` to `>= 0` in `src/extension/services/activityListener.ts` so Go zero timestamps (`"0001-01-01T00:00:00Z"`) never cause `state:update` payloads to be dropped.
  - [x] Clear stale `this.activeChat = null` in `ActivityListener.selectChat()` and in `applySignal()` whenever the active root `cascadeId` changes and `signal.activeChat === undefined` so switching to a chat without token metadata never retains the previous chat's details.
  - [x] Fix `ActivityListener.forceRefresh()` transition tracking so the full chat-switch reset (`agentState = 'idle'`, `finalizeActiveThinkingItems('info')`, `seenCompletedSteps.clear()`, `hasSeededCompletedSteps = false`, `activeChat = null`, `thinkingStartedAt = null`, `subagentTrackers.clear()`) runs only when `options?.clearPin === true && prevPin !== null`, while `clearPin: false` (or `prevPin === null`) invalidates trajectory caches without clearing `thinkingStartedAt` or `subagentTrackers`.
  - [x] Stop mutating `this.pinnedCascadeId` directly inside `probeLocalRpc()` (use a local `resolvedPinnedCascadeId` for `fetchKey` and `rootSnapshot.pinnedCascadeId`) so `applySignal()` remains the sole mutator and reliably detects auto-unpin transitions to emit updates.
  - [x] Wrap `decodeURIComponent(uri)` in a `try/catch` inside `normalizeWorkspaceUri()` in `src/extension/services/activityListener.ts`, falling back to the raw `uri` before trimming trailing slashes and lowercasing, so paths with literal `%` do not break RPC polling.
  - [x] Validate `cascadeId` in `src/shared/protocol.ts` (`chat:select` and `chat:open`: trimmed length `<= 256`, no ASCII/Unicode control characters) and validate `nextPin` against `this.recentChats` (requiring `matchesWorkspace === true` when workspace filtering is active) in `ActivityListener.selectChat()` before mutating state.
  - [x] Add regression tests covering all 6 fixes in `tests/activeChatSelection.test.ts`.
  - [x] Mark all 6 addressed Phase 16 High and Medium findings as `[x]` in `winai/suggestions.md`.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Outcome:**
  - **Summary:** Fixed all 6 Phase 16 High and Medium review findings (pre-epoch timestamp clamping, stale `activeChat` clearing on chat switches, `forceRefresh()` transition-state isolation, non-mutating `probeLocalRpc()` auto-unpin propagation, `try/catch` URI decoding in `normalizeWorkspaceUri()`, and `cascadeId` length/control-char/workspace-scope validation), added 6 regression tests in `tests/activeChatSelection.test.ts`, and checked off all 6 items in `winai/suggestions.md`.
  - **Modified Files:** `src/extension/services/activityListener.ts`, `src/shared/protocol.ts`, `tests/activeChatSelection.test.ts`, `winai/suggestions.md`
  - **Verification:** `npm run typecheck` (passed), `npm run lint` (passed), `npm test` (26/26 test files, 448/448 tests passed), `npm run build` (passed)

## [x] TASK-002: Fix Live RPC Active Chat/Context Discovery & Waiting-for-User-Action State

- **Created:** 2026-12-04
- **Related Pages:** `[Main Dashboard – Populated]`
- **Target Files:** `src/extension/services/activityListener.ts`, `src/extension/services/antigravityClient.ts`, `src/extension/services/alertDispatcher.ts`, `src/extension/extension.ts`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/components/ActiveChatCard.tsx`, `src/webview/components/ui/StatusPill.tsx`, `tests/activeChatSelection.test.ts`, `tests/activityListener.test.ts`
- **Reference Images:** `None`
- **Summary:** Diagnose and fix why `ActivityListener.probeLocalRpc()` (`GetAllCascadeTrajectories`) is failing/falling back to `readBrainFallback()` (leaving `ACTIVE CHAT`, context usage, recent chat switcher, and `Only this project` filtering empty), and add reliable **Waiting for User Action / Needs Input** detection and UI state so `ask_question` / pending user-action prompts show a dedicated waiting state and trigger Needs Input alerts instead of falsely firing Finished.
- **Tasks:**
  - [x] Add structured diagnostic logging (VS Code Output Channel / optional debug logger) to `ActivityListener.probeLocalRpc()` and `AntigravityClient.callRpc()` so RPC failures, timeouts, HTTP errors, or unexpected payload shapes on `GetAllCascadeTrajectories` and `GetCascadeTrajectory` are surfaced instead of silently returning `null`.
  - [x] Inspect and fix the live `GetAllCascadeTrajectories` / `GetCascadeTrajectory` request & parsing path (request body, timeout, payload envelope keys, workspace URI matching, and `extractActiveChatFromRecord` / `extractActiveChatFromGeneratorMetadata` fallbacks) so `ACTIVE CHAT` title, model, context token bar, `recentChats` switcher, and `Only this project` filtering populate reliably without falling back to `readBrainFallback()`.
  - [x] Ensure `ACTIVE CHAT` still renders basic active chat info (title / status / open-chat target) even when token/context window metadata is not yet present on a newly started trajectory, instead of showing `"No active chat session"`.
  - [x] Detect pending user-action / `ask_question` states (`waiting_for_input`) accurately across Antigravity trajectory status enums and active steps (e.g., `WAITING_FOR_USER`, `PENDING_USER_INPUT`, `ask_question` / confirmation tool steps) in `ActivityListener`, and prevent `thinking -> waiting_for_input` or `readBrainFallback()` pauses from falsely firing a `Finished` completion alert.
  - [x] Ensure the `waiting_for_input` state is clearly surfaced in the UI (`HeaderBar` and `ActivityThinksCard` status pill showing `Needs Input` / `Waiting` with waiting tokens from `winai/design/DesignSystem.md`, plus a clear waiting indicator row in the activity feed) and routes to the `Needs Input` sound/notification channel in `AlertDispatcher`.
  - [x] Add/update unit tests in `tests/activeChatSelection.test.ts` and `tests/activityListener.test.ts` covering `ACTIVE CHAT` context extraction/fallback, `waiting_for_input` detection and alert routing, and non-silent RPC diagnostics.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Outcome:**
  - **Summary:** Added structured `Antigravity Helper` Output Channel diagnostic logging to `AntigravityClient` and `ActivityListener` (plus `timeoutMs: 10_000` and `{}` retry fallback on `GetAllCascadeTrajectories`), built a summary-only `ActiveChatContext` fallback when a trajectory lacks token metadata yet (rendered cleanly without `0.0%` in `ActiveChatCard`), fixed `waiting_for_input` detection to override `thinking` for active `ask_question`/`notify_user`/waiting steps and prevent false `Finished` alerts on root chat auto-switches, updated `StatusPill` (`Needs Input`) and `ActivityThinksCard` (waiting banner), and added/updated unit tests.
  - **Modified Files:** `src/extension/services/antigravityClient.ts`, `src/extension/services/activityListener.ts`, `src/extension/extension.ts`, `src/webview/components/ui/StatusPill.tsx`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/components/ActiveChatCard.tsx`, `tests/activeChatSelection.test.ts`, `tests/activityThinksCard.test.ts`, `tests/uiPrimitives.test.ts`
  - **Verification:** `npm run typecheck` (passed), `npm run lint` (passed), `npm test` (26/26 test files, 455/455 tests passed), `npm run build` (passed)

## [x] TASK-003: Multi-Instance Workspace-Aware Antigravity Server Discovery

- **Created:** 2026-12-04
- **Related Pages:** `[Main Dashboard – Populated]`
- **Target Files:** `src/extension/services/processDiscovery.ts`, `src/extension/services/antigravityClient.ts`, `src/extension/services/activityListener.ts`, `src/extension/extension.ts`, `tests/processDiscovery.test.ts`, `tests/antigravityClient.test.ts`, `tests/activeChatSelection.test.ts`
- **Reference Images:** `None`
- **Summary:** Support multiple concurrent Antigravity `language_server` instances (e.g., Antigravity desktop app open in the background alongside the IDE, or multiple IDE windows) by discovering all healthy servers and selecting the instance whose trajectories match the active VS Code workspace instead of locking onto the first process or daemon file found.
- **Tasks:**
  - [x] Add `discoverAllLanguageServers(options?: DiscoverServerOptions)` in `src/extension/services/processDiscovery.ts` that collects and deduplicates all healthy `ServerConnectionInfo` instances across daemon discovery files (`~/.gemini/antigravity/daemon/*.json`), env vars, and legacy process scanning (`ps` / Windows process list), while preserving `discoverLanguageServer()` backward compatibility.
  - [x] Add optional `discoverAll?: () => Promise<ServerConnectionInfo[]>` and `getWorkspaceUris?: () => readonly string[]` support to `AntigravityClient` (wired in `src/extension/extension.ts`) so when multiple healthy `language_server` instances exist, `AntigravityClient` ranks them by probing `GetAllCascadeTrajectories` and preferring the server that has trajectories matching the current workspace (falling back to the server with non-empty / most recently updated trajectories, then the first healthy server).
  - [x] Add multi-instance failover in `ActivityListener.probeLocalRpc()` (or `AntigravityClient.selectBestConnection()`) so if the currently cached `language_server` returns no workspace-matched trajectories (or empty trajectories) while multiple servers are running, it re-evaluates sibling `language_server` instances (throttled/cached to avoid unnecessary churn) and switches cleanly to the active IDE's server, logging selection decisions via `onDebugLog`.
  - [x] Add unit tests in `tests/processDiscovery.test.ts`, `tests/antigravityClient.test.ts`, and `tests/activeChatSelection.test.ts` covering multi-daemon / multi-process discovery, workspace-matched server selection when a background Antigravity app server is also alive, fallback ranking when no workspace matches, and re-selection when the active server lacks workspace trajectories.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Outcome:**
  - **Summary:** Added `discoverAllLanguageServers()` in `processDiscovery.ts` to collect and deduplicate all healthy servers across daemon files, env vars, and process scans; added workspace-aware multi-instance ranking (`selectBestConnection()`, `discoverAll`, `getWorkspaceUris`) in `AntigravityClient` and wired `getWorkspaceUris` in `extension.ts`; added throttled multi-instance failover in `ActivityListener.probeLocalRpc()` when the cached server returns empty or non-workspace-matched trajectories; and added 16 new unit tests across `processDiscovery.test.ts`, `antigravityClient.test.ts`, and `activeChatSelection.test.ts`.
  - **Modified Files:** `src/extension/services/processDiscovery.ts`, `src/extension/services/antigravityClient.ts`, `src/extension/services/activityListener.ts`, `src/extension/extension.ts`, `tests/processDiscovery.test.ts`, `tests/antigravityClient.test.ts`, `tests/activeChatSelection.test.ts`
  - **Verification:** `npm run typecheck` (passed), `npm run lint` (passed), `npm test` (26/26 test files, 478/478 tests passed), `npm run build` (passed)

## [x] TASK-004: Add Sound Alert Volume Slider with 300% Boost Option

- **Created:** 2026-12-04
- **Related Pages:** `[Main Dashboard – Populated, Settings View]`
- **Target Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/webview/utils/soundEngine.ts`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/App.tsx`, `tests/soundEngine.test.ts`, `tests/alertsSettingsUi.test.ts`
- **Reference Images:** `None`
- **Summary:** Add a persisted master sound volume slider (`0–100%`, default `100%`) and a **Boost** toggle that unlocks volume up to **`300%`** in `ALERTS & SOUND`, applying the master gain (with soft limiting above `100%` to prevent harsh clipping) to all Web Audio alert chimes and Test playback.
- **Tasks:**
  - [x] Add `soundVolumePct` (`number`, default `100`, range `0..300`) and `soundVolumeBoost` (`boolean`, default `false`) to `package.json` configuration schema, `AlertSettings` / `ExtensionSettings` in `src/shared/types.ts`, protocol validation in `src/shared/protocol.ts`, and `SettingsService` normalization/clamping in `src/extension/services/settingsService.ts` (clamping `soundVolumePct` to `<= 100` when `soundVolumeBoost` is `false`).
  - [x] Update `SoundEngine` in `src/webview/utils/soundEngine.ts` to accept a master volume percentage (`0..300`, default `100`), mute cleanly at `0%`, scale output gain linearly up to `3.0x` at `300%`, and insert a soft `DynamicsCompressorNode` limiter when available and `volumePct > 100` to keep boosted chimes loud without harsh distortion.
  - [x] Add a compact **Volume** slider (`0–100%` when boost is off, `0–300%` when boost is on) with tabular `%` readout (`Red Hat Mono`) and a **Boost (300%)** toggle inside `src/webview/components/AlertsSoundCard.tsx` using dark-only design tokens from `winai/design/DesignSystem.md` (clamping back to `100%` if boost is turned off while > `100%`), and pass effective `soundVolumePct` from `src/webview/App.tsx` on both `sound:play` host messages and Test button clicks.
  - [x] Add unit tests in `tests/soundEngine.test.ts` and `tests/alertsSettingsUi.test.ts` covering `0%` mute, `100%` unity gain, `300%` boost gain/limiter behavior, settings validation/clamping, and `AlertsSoundCard` volume slider + boost toggle rendering.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Outcome:**
  - **Summary:** Added persisted `soundVolumePct` (`0..300`, default `100`) and `soundVolumeBoost` (`boolean`, default `false`) across `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts` (clamping `soundVolumePct <= 100` when boost is off), and `src/extension/sidebarProvider.ts`; updated `SoundEngine` (`src/webview/utils/soundEngine.ts`) to mute cleanly at `0%`, scale gain linearly up to `3.0x` at `300%`, and insert a soft `DynamicsCompressorNode` limiter above `100%`; added a compact Volume slider (`0–100%` / `0–300%`) with tabular `%` readout and **Boost (300%)** toggle in `AlertsSoundCard.tsx` wired to `App.tsx` for both `sound:play` and Test playback; and added unit tests in `tests/soundEngine.test.ts`, `tests/alertsSettingsUi.test.ts`, and `tests/protocol.test.ts`.
  - **Modified Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/sidebarProvider.ts`, `src/webview/utils/soundEngine.ts`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/App.tsx`, `tests/soundEngine.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/protocol.test.ts`
  - **Verification:** `npm run typecheck` (passed), `npm run lint` (passed), `npm test` (26/26 test files, 506/506 tests passed), `npm run build` (passed)


## [x] TASK-005: Hide Completed Subagents & Show Running Model + Light Title Info

- **Created:** 2026-12-04
- **Related Pages:** `[Main Dashboard – Populated]`
- **Target Files:** `src/shared/types.ts`, `src/extension/services/activityListener.ts`, `src/webview/components/ActivityThinksCard.tsx`, `tests/activityThinksCard.test.ts`, `tests/activityListener.test.ts`
- **Reference Images:** `None`
- **Summary:** Hide completed (`idle` / `disconnected`) subagents from the `ACTIVITY & THINKS` Subagents list so only actively running (`thinking` / `waiting_for_input`) subagents remain visible (while preserving subagent completion event tracking), and display each active subagent's running model badge and light title info on its row.
- **Tasks:**
  - [x] Add optional `modelLabel?: string` and `title?: string` fields to `SubagentActivitySummary` in `src/shared/types.ts`.
  - [x] Populate `modelLabel` (via `extractModelLabelFromRecord()` and `generatorMetadata` model fallback) and light `title` (from `title` / `summary` / `annotations.title` when distinct from `role`) in `buildSubagentSummary()`, include both in `areSubagentsEqual()`, and ensure `updateSubagentTrackers()` still detects `thinking -> idle/waiting_for_input` completion transitions before completed subagents are excluded from the visible list in `src/extension/services/activityListener.ts`.
  - [x] Update `normalizeVisibleSubagents()` in `src/webview/components/ActivityThinksCard.tsx` to filter out completed/non-active subagents (`idle` / `disconnected`), keeping only `thinking` and `waiting_for_input` subagents (auto-hiding the Subagents container and clearing selection when none are active).
  - [x] Render each active subagent's running `modelLabel` as a compact dark-theme pill (`type-mono-sm`, `--color-surface-container-high`, `--color-border-subtle`, `--color-on-surface-variant`) alongside `role`, plus a subtle single-line `title` readout (`type-label-md`, `--color-on-surface-variant`, `fontWeight: 400`, truncated with `title` tooltip and `minWidth: 0`) in `src/webview/components/ActivityThinksCard.tsx`.
  - [x] Update and add unit tests in `tests/activityThinksCard.test.ts` and `tests/activityListener.test.ts` verifying that completed subagents are hidden, completion events still fire cleanly, and running model + light title info are extracted and rendered.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Outcome:**
  - **Summary:** Added optional `modelLabel` and `title` to `SubagentActivitySummary`, extracted running model labels (including `generatorMetadata` fallbacks) and distinct light titles in `ActivityListener` while preserving `thinking -> idle/waiting_for_input` completion tracking before filtering completed (`idle`/`disconnected`) subagents out of visible state, updated `ActivityThinksCard` to hide non-active subagents (auto-hiding the container and clearing selection) and render a compact dark-theme model pill plus subtle truncated title line, and updated/added unit tests.
  - **Modified Files:** `src/shared/types.ts`, `src/extension/services/activityListener.ts`, `src/webview/components/ActivityThinksCard.tsx`, `tests/activityListener.test.ts`, `tests/activityThinksCard.test.ts`
  - **Verification:** `npm run typecheck` (passed), `npm run lint` (passed), `npm test` (26/26 test files, 508/508 tests passed), `npm run build` (passed)


## [x] TASK-006: Display Active Project Name Next to AIStatus in Header Bar

- **Created:** 2026-12-07
- **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Settings View]`
- **Target Files:** `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/App.tsx`, `src/webview/components/HeaderBar.tsx`, `tests/uiPrimitives.test.ts`, `tests/protocol.test.ts`, `tests/sidebarProviderMdPreview.test.ts`
- **Reference Images:** `None`
- **Summary:** Display the active workspace folder name next to `AIStatus` in the sidebar `HeaderBar` (`AIStatus - {project-name}`) whenever a workspace folder is open, keeping `AIStatus` bold primary and non-truncating while styling `- {project-name}` in muted secondary ink (`--color-on-surface-variant`, medium weight) with ellipsis truncation and a native full-name hover tooltip for narrow sidebars.
- **Tasks:**
  - [x] Add `workspaceName: string | null` to `ExtensionState` (default `null` in `createInitialExtensionState()`) in `src/shared/types.ts`, and accept optional `string | null` `workspaceName` in `isHostToWebviewMessage` (`state:update`) in `src/shared/protocol.ts`.
  - [x] Resolve the primary workspace folder name (`vscode.workspace.workspaceFolders?.[0]?.name || path.basename(folder.uri.fsPath)`, or `null` when no folder is open) in `SidebarViewProvider` (`src/extension/sidebarProvider.ts`), populating `state.workspaceName` on construction, `webview:ready`, and `updateWorkspaceFolders()` (pushing updated state when it changes), and keep it in sync with `WorkspaceInfoResolver` / `onDidChangeWorkspaceFolders` in `src/extension/extension.ts`.
  - [x] Normalize `workspaceName: message.payload.workspaceName ?? null` on `state:update` in `src/webview/App.tsx` and pass `workspaceName={state.workspaceName}` to `HeaderBar`.
  - [x] Update `HeaderBar` (`src/webview/components/HeaderBar.tsx`) to accept optional `workspaceName?: string | null`; keep `AIStatus` bold primary (`--color-on-surface`, `fontWeight: 700`, `flexShrink: 0`) so it never truncates, and when `workspaceName` is non-empty render `-` (`flexShrink: 0`) and `{workspaceName}` (`minWidth: 0`, `overflow: hidden`, `textOverflow: ellipsis`, `whiteSpace: nowrap`) in muted secondary text (`--color-on-surface-variant`, `fontWeight: 500`) with `title={workspaceName}` hover tooltip; omit `- {project-name}` cleanly when `workspaceName` is `null` or empty.
  - [x] Add/update Vitest unit and SSR tests in `tests/uiPrimitives.test.ts`, `tests/protocol.test.ts`, and `tests/sidebarProviderMdPreview.test.ts` covering `HeaderBar` rendering with and without `workspaceName`, non-truncating `AIStatus` + ellipsized project name with `title` tooltip, protocol validation, and `SidebarViewProvider` workspace folder updates.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Outcome:**
  - **Summary:** Added `workspaceName: string | null` to `ExtensionState` and `state:update` protocol validation, synced the primary workspace folder name in `SidebarViewProvider` and `extension.ts` (including live updates on workspace folder changes and floating windows), passed `workspaceName` from `App` to `HeaderBar`, rendered `- {project-name}` in muted secondary text (`--color-on-surface-variant`, medium weight) with ellipsis truncation and full-name hover `title` tooltip while keeping `AIStatus` bold and non-truncating, and added unit/SSR tests.
  - **Modified Files:** `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/App.tsx`, `src/webview/components/HeaderBar.tsx`, `tests/uiPrimitives.test.ts`, `tests/protocol.test.ts`, `tests/sidebarProviderMdPreview.test.ts`
  - **Verification:** `npm run typecheck` (passed), `npm run lint` (passed), `npm test` (32/32 test files, 580/580 tests passed), `npm run build` (passed)


## [ ] TASK-007: Collapsible LIMITS & ACTIVE CHAT Cards with Compact Collapsed Summaries

- **Created:** 2026-12-07
- **Related Pages:** `[Main Dashboard – Populated, Floating Window]`
- **Target Files:** `src/webview/utils/layoutPersistence.ts`, `src/webview/components/ui/SectionCard.tsx`, `src/webview/components/LimitsCard.tsx`, `src/webview/components/ActiveChatCard.tsx`, `src/webview/App.tsx`, `tests/telemetryCards.test.ts`, `tests/layoutResizeAndDock.test.ts`, `tests/uiPrimitives.test.ts`
- **Reference Images:** `None`
- **Summary:** Make both `LIMITS` and `ACTIVE CHAT` collapsible/expandable cards with persisted collapse state and clear visual separation from `ACTIVITY & THINKS`. When `LIMITS` is collapsed, hide the `Gemini | Claude` tabs and display a compact `D <pct>% - W <pct>%` summary in the header; when `ACTIVE CHAT` is collapsed, keep a distinct Recent Chats switcher icon separate from the collapse chevron and display the compact context readout (e.g. `194.8k/512k 38.1%`) with the active model label stacked directly beneath it near the `ACTIVE CHAT` header.
- **Tasks:**
  - [ ] Extend `PersistedLayoutState` in `src/webview/utils/layoutPersistence.ts` with `limitsCollapsed: boolean` (default `false`) and `activeChatCollapsed: boolean` (default `false`), reading/defaulting them safely in `readPersistedLayoutState()` while preserving sibling persisted keys.
  - [ ] Update `SectionCard` in `src/webview/components/ui/SectionCard.tsx` to include `flexShrink: 0` on the `<section>` root (preventing vertical compression or visual merging between sibling cards in `<main>`), and add an optional `headerMiddleSlot?: ReactNode` (or header summary slot) so collapsed cards can render compact metadata cleanly beside the uppercase section title without overflowing narrow 340px sidebars.
  - [ ] Make `LimitsCard` (`src/webview/components/LimitsCard.tsx`) collapsible via `SectionCard` (`collapsible`, controlled `collapsed` & `onToggleCollapse` props): when expanded, render the `Gemini | Claude` tab switcher in `rightSlot` and full Daily/Weekly meters; when collapsed, hide the `Gemini | Claude` tabs and render a compact tabular monospace (`type-mono-sm tabular-nums`) summary `D <daily>% - W <weekly>%` (using `--` when a pool is unavailable, with `--color-error` warning tint when below `warningThresholdPct`, `--color-primary-container` for Daily, `--color-secondary` for Weekly, and `--color-on-surface-variant` for labels/separator) in the header next to the expand chevron.
  - [ ] Make `ActiveChatCard` (`src/webview/components/ActiveChatCard.tsx`) collapsible via `SectionCard` (`collapsible`, controlled `collapsed` & `onToggleCollapse` props), add `flexShrink: 0` to the outer `<div ref={cardRef}>` wrapper so it stays clearly separated from `ACTIVITY & THINKS` by `<main>`'s `12px` (`--space-md`) gap in both expanded and collapsed states, replace the Recent Chats switcher's `ChevronDown` with a distinct icon (e.g. `History` or `List` from `lucide-react`) so it is visually distinct from the section collapse chevron, and auto-close the switcher menu when the card is collapsed.
  - [ ] Render the collapsed `ACTIVE CHAT` header summary near the `ACTIVE CHAT` title: show the compact context usage (`194.8k/512k` + `38.1%` in `type-mono-sm tabular-nums` with `var(--color-tertiary)` percentage, matching the expanded Context row) and stack the current model label (`activeChat.modelLabel` in `type-label-md`, `--color-on-surface-variant`, single-line ellipsis with `title` tooltip) directly beneath the context info; omit or render cleanly when `activeChat === null` or token metrics are unavailable (never showing `0.0%` without metrics).
  - [ ] Wire `limitsCollapsed` and `activeChatCollapsed` state + `patchPersistedWebviewState` handlers in `src/webview/App.tsx` and pass them to `LimitsCard` and `ActiveChatCard`.
  - [ ] Add/update unit and SSR tests in `tests/telemetryCards.test.ts`, `tests/layoutResizeAndDock.test.ts`, and `tests/uiPrimitives.test.ts` covering `LimitsCard` collapsed `D <pct>% - W <pct>%` vs. expanded `Gemini | Claude` tabs, `ActiveChatCard` collapsed context + model summary, distinct switcher vs. collapse controls, card separation (`flexShrink: 0`), and persisted layout defaults/overrides.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Outcome:** Pending
