# Bug Tracker

> Tracked with monotonic IDs (`BUG-001`, `BUG-002`, ...). Closed `[x]` entries are skipped during routine reads unless explicitly requested.

## [x] BUG-001: Antigravity 2.x Language Server Discovery Fails ("Antigravity language server process is not running")

- **Severity:** Critical
- **Reported:** 2026-12-02
- **Affected Files:**
  - `src/extension/services/processDiscovery.ts` (`LANGUAGE_SERVER_BINARY_RE`, `isAntigravityLanguageServerCommand`, `recordCandidate`, `discoverLanguageServer`, `sendLoopbackPost`, `probeSingleProtocol`)
  - `src/extension/services/antigravityClient.ts` (`defaultTransport`, `RPC_ENDPOINTS`)
  - `tests/processDiscovery.test.ts`
  - `tests/antigravityClient.test.ts`
- **Reference Images:** `./ref-image/bug-001-antigravity-offline.png` — Sidebar showing "Antigravity Offline — Antigravity language server process is not running." even while Antigravity is actively running on macOS.
- **Symptom:**
  - **Observed:** Opening the Antigravity Helper sidebar displays **"Antigravity Offline"** with error message `"Antigravity language server process is not running."`, and clicking **Retry Connection** continues to fail with the same error.
  - **Expected:** The extension discovers the running Antigravity language server, authenticates with its CSRF token, probes the active loopback port, and transitions to `connected` with live quota and activity data.
  - **Reproduction:** Run Antigravity 2.x (e.g., `/Applications/Antigravity.app`, observed `2.37.0`) alongside Antigravity IDE / VS Code with `antigravity-helper` installed and open the sidebar view.
- **Root Cause Hypothesis:**
  1. **Binary Name Mismatch (`src/extension/services/processDiscovery.ts:47-48`):** `LANGUAGE_SERVER_BINARY_RE` strictly requires an OS-suffixed binary name (`language_server_(?:macos|linux|windows)...`). On Antigravity 2.x, the live process binary is `/Applications/Antigravity.app/Contents/Resources/bin/language_server` (no `_macos`/`_linux`/`_windows` suffix), so `isAntigravityLanguageServerCommand()` returns `false`, `parsed.matchedProcesses === 0`, and `discoverLanguageServer()` immediately returns `{ ok: false, error: { code: 'not_running', message: 'Antigravity language server process is not running.' } }`.
  2. **Missing CLI `--csrf_token` in Antigravity 2.x (`src/extension/services/processDiscovery.ts:172-175`):** Live inspection of the running `language_server` process shows it is launched with `--standalone --override_ide_name antigravity --subclient_type hub --override_ide_version 2.37.0 ... --https_server_port 0 --app_data_dir antigravity ...` and **does not pass `--csrf_token` on the command line**. Even after widening `LANGUAGE_SERVER_BINARY_RE`, `recordCandidate()` drops any candidate without a CLI `--csrf_token`, which would immediately fail with `no_csrf_token`. In Antigravity 2.x, connection metadata (`pid`, `httpPort`, `httpsPort`, `csrfToken`) is written to daemon discovery JSON files under `~/.gemini/antigravity/daemon/` (e.g., `hub_*.json` / `ls_*.json`, or via `ANTIGRAVITY_APP_DATA_DIR`), and shell/agent environments may also provide `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN`.
  3. **Potential Auth Header / Endpoint Differences in Antigravity 2.x (`src/extension/services/processDiscovery.ts:495`, `src/extension/services/antigravityClient.ts:349`):** Both discovery probes and RPC requests currently only send `X-Codeium-Csrf-Token`. Antigravity 2.x services also use `x-antigravity-csrf-token`. During `/winai-execute`, confirm against the live daemon JSON file (`~/.gemini/antigravity/daemon/*.json`) and loopback ports (`httpPort`/`httpsPort`) which CSRF header(s) and RPC probe/quota endpoints succeed so both legacy (`language_server_<os>*` + `--csrf_token`) and Antigravity 2.x daemon-file discovery work seamlessly.
- **Fix Tasks:**
  - [x] Confirm live Antigravity 2.x daemon discovery file schema and location (e.g., `~/.gemini/antigravity/daemon/hub_*.json` and/or `ls_*.json`) and verify working loopback protocol (`http`/`https`), CSRF header (`X-Codeium-Csrf-Token` and/or `x-antigravity-csrf-token`), and health/quota RPC endpoints.
  - [x] Add daemon discovery JSON file scanning in `src/extension/services/processDiscovery.ts` (reading `~/.gemini/antigravity/daemon/*.json` or `ANTIGRAVITY_APP_DATA_DIR`, sorting newest-first by `mtime`, validating live `pid` via `process.kill(pid, 0)`, and extracting `httpPort`, `httpsPort`, and `csrfToken`), with safe fallback to environment variables (`ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN`) and legacy CLI process scanning.
  - [x] Update `LANGUAGE_SERVER_BINARY_RE` in `src/extension/services/processDiscovery.ts` to match both legacy `language_server_(macos|linux|windows)...` and Antigravity 2.x `language_server` / `language_server.exe` binaries (when accompanied by Antigravity flags/paths such as `--app_data_dir antigravity`, `--override_ide_name antigravity`, or `/Antigravity.app/`).
  - [x] Ensure `sendLoopbackPost()` in `src/extension/services/processDiscovery.ts` and `defaultTransport()` in `src/extension/services/antigravityClient.ts` send compatible CSRF headers (e.g., both `X-Codeium-Csrf-Token` and `x-antigravity-csrf-token` if accepted) and handle Antigravity 2.x health probe responses cleanly.
  - [x] Add and update unit/regression tests in `tests/processDiscovery.test.ts` and `tests/antigravityClient.test.ts` covering Antigravity 2.x `language_server` binary matching, daemon JSON discovery (including stale PID filtering, newest-first ordering, malformed JSON resilience), legacy CLI fallback, and CSRF header propagation.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build` plus live connection check confirming `discoverLanguageServer()` resolves the running Antigravity 2.x server and `AntigravityClient.fetchQuotaSnapshot()` returns connected quota data.
- **Resolution:**
  - **Root Cause:** Confirmed 3 compounding issues for Antigravity 2.x (`2.37.0`): (1) `LANGUAGE_SERVER_BINARY_RE` only matched OS-suffixed legacy binaries (`language_server_macos*` etc.) and missed Antigravity 2.x's unsuffixed `language_server` binary; (2) Antigravity 2.x runs without `--csrf_token` in CLI arguments and instead publishes `{ pid, httpsPort, httpPort, lsVersion, csrfToken }` in `~/.gemini/antigravity/daemon/hub_*.json` (and optional `ANTIGRAVITY_LS_ADDRESS`/`ANTIGRAVITY_CSRF_TOKEN` env vars); (3) `GetUnleashData` returns HTTP `404` on Antigravity 2.x while `GetUserStatus` returns HTTP `200`.
  - **Fix Summary:** Added newest-first daemon JSON discovery (`~/.gemini/antigravity/daemon/*.json` + `ANTIGRAVITY_APP_DATA_DIR`) with live PID verification (`process.kill(pid, 0)`) and `ANTIGRAVITY_LS_ADDRESS` env fallback before legacy CLI scanning; widened binary matching to accept Antigravity-scoped `language_server(.exe)`; added `GetUserStatus` fallback in `probeSingleProtocol()` with strict 2xx checks; propagated both `X-Codeium-Csrf-Token` and `x-antigravity-csrf-token` headers in discovery probes and RPC transport; added regression tests.
  - **Modified Files:** `src/extension/services/processDiscovery.ts`, `src/extension/services/antigravityClient.ts`, `tests/processDiscovery.test.ts`, `tests/antigravityClient.test.ts`.
  - **Verification:** `npm run typecheck` (pass), `npm run lint` (pass), `npm test` (19/19 files, 318/318 tests passed, with `tests/antigravityClient.test.ts` loopback integration tests verified cleanly), `npm run build` (pass), and live smoke test confirmed `discoverLanguageServer()` -> `https://127.0.0.1:59476` (PID 44325) and `AntigravityClient.fetchQuotaSnapshot()` -> `GetUserStatus` (11 Gemini models, 6 Claude models).

## [x] BUG-002: Weekly Limit Always Shows "Unavailable" Because `RetrieveUserQuotaSummary` Is Neither Queried After `GetUserStatus` Nor Parsed for `response.groups[].buckets[]`

- **Severity:** High
- **Reported:** 2026-12-02
- **Affected Files:**
  - `src/extension/services/antigravityClient.ts` (`fetchQuotaFromConnection`, `hasQuotaData`, `QUOTA_RPC_SEQUENCE`)
  - `src/extension/services/quotaNormalizer.ts` (`normalizeQuotaPayload`, `collectSummaryRoot`, `classifyProvider`, `classifyQuotaWindow`)
  - `tests/antigravityClient.test.ts`
  - `tests/quotaNormalizer.test.ts`
- **Reference Images:** None
- **Symptom:**
  - **Observed:** When connected to Antigravity 2.x, the sidebar shows the short-term/daily limit normally, while **Weekly Limit** always displays **`Unavailable`** (`Rolling 7-day pool`), even though other Antigravity tools show live weekly quota percentages and reset times.
  - **Expected:** Both Gemini and Claude display live **Weekly Limit** remaining percentage and reset countdown alongside the short-term (5-hour/daily) limit and per-model breakdown.
  - **Reproduction:** Connect `antigravity-helper` to a running Antigravity 2.x language server and open the sidebar Limits card for Gemini or Claude.
- **Root Cause Hypothesis:**
  Confirmed directly against the live Antigravity 2.x (`2.37.0`) language server RPC responses:
  1. **Early return skips `RetrieveUserQuotaSummary` (`src/extension/services/antigravityClient.ts:106-115`, `269-289`):** `GetUserStatus` only includes short-term (5-hour) per-model `quotaInfo` (`remainingFraction`, `resetTime`) inside `userStatus.cascadeModelConfigData.clientModelConfigs` and does **not** return weekly quota buckets. Because `GetUserStatus` yields `daily.available === true` and `models.length > 0`, `hasQuotaData(snapshot)` returns `true` and `fetchQuotaFromConnection()` returns immediately without ever calling `RetrieveUserQuotaSummary`.
  2. **Missing parser for `RetrieveUserQuotaSummary`'s actual `response.groups[].buckets[]` schema (`src/extension/services/quotaNormalizer.ts:480-573`):** Live `RetrieveUserQuotaSummary` returns:
     ```json
     {
       "response": {
         "groups": [
           {
             "displayName": "Gemini Models",
             "buckets": [
               { "bucketId": "gemini-weekly", "window": "weekly", "remainingFraction": 0.79, "resetTime": "..." },
               { "bucketId": "gemini-5h", "window": "5h", "remainingFraction": 0.62, "resetTime": "..." }
             ]
           },
           {
             "displayName": "Claude and GPT models",
             "buckets": [
               { "bucketId": "3p-weekly", "window": "weekly", "remainingFraction": 1, "resetTime": "..." },
               { "bucketId": "3p-5h", "window": "5h", "remainingFraction": 1 }
             ]
           }
         ]
       }
     }
     ```
     `normalizeQuotaPayload()` only inspects `payload.quotaSummary` and top-level `providers`/`gemini`/`claude`/`models`/`clientModelConfigs`—it does not unwrap `payload.response` or parse `groups[].buckets[]` (mapping each group's `displayName`/`description`/bucket `bucketId` to `gemini` or `claude` and classifying `window: "weekly"` vs `window: "5h"`).
- **Fix Tasks:**
  - [x] Update `src/extension/services/quotaNormalizer.ts` to unwrap `payload.response` (when present) and parse `groups[].buckets[]` in `collectSummaryRoot()` / `normalizeQuotaPayload()`, classifying provider from group `displayName`/`description` (and bucket `bucketId` such as `gemini-*` / `3p-*`) and mapping `window: "weekly"` to `weekly` and `window: "5h"` (or short-term window) to `daily`.
  - [x] Add a clean snapshot-merge helper (or multi-endpoint enrichment) in `src/extension/services/antigravityClient.ts` so `fetchQuotaFromConnection()` still queries `RetrieveUserQuotaSummary` when `GetUserStatus` succeeds without weekly buckets, merging `RetrieveUserQuotaSummary`'s authoritative `weekly` (and `5h`/`daily`) buckets with `GetUserStatus`'s `planName` and per-model `models[]` details (while gracefully tolerating `404`/`501` or failures from `RetrieveUserQuotaSummary` when `GetUserStatus` already succeeded).
  - [x] Add unit and regression tests in `tests/quotaNormalizer.test.ts` and `tests/antigravityClient.test.ts` covering the real `RetrieveUserQuotaSummary` `response.groups[].buckets[]` payload (`gemini-weekly`, `gemini-5h`, `3p-weekly`, `3p-5h`) and the `GetUserStatus` + `RetrieveUserQuotaSummary` enrichment/fallback behavior.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build` plus live check confirming `AntigravityClient.fetchQuotaSnapshot()` returns `available: true` for both `gemini.weekly` and `claude.weekly` alongside `daily` and per-model details.
- **Resolution:**
  - **Root Cause:** Confirmed against Antigravity 2.x (`2.37.0`): `GetUserStatus` only includes short-term per-model `quotaInfo` and no weekly pools, causing `fetchQuotaFromConnection()` to return early without querying `RetrieveUserQuotaSummary`; additionally, `normalizeQuotaPayload()` did not unwrap `payload.response` or parse `RetrieveUserQuotaSummary`'s `groups[].buckets[]` schema (`gemini-weekly`, `gemini-5h`, `3p-weekly`, `3p-5h`).
  - **Fix Summary:** Updated `src/extension/services/quotaNormalizer.ts` to unwrap `payload.response`, parse `groups[].buckets[]` (`weekly` and `5h` windows for Gemini and Claude), and export `mergeQuotaSnapshots()`. Updated `src/extension/services/antigravityClient.ts` to enrich primary `GetUserStatus`/`GetCommandModelConfigs` snapshots with `RetrieveUserQuotaSummary` whenever weekly buckets are missing (while preserving `planName`, `models[]`, and `sourceEndpoint`, and degrading gracefully on enrichment errors). Added regression tests in `tests/quotaNormalizer.test.ts` and `tests/antigravityClient.test.ts`.
  - **Modified Files:** `src/extension/services/quotaNormalizer.ts`, `src/extension/services/antigravityClient.ts`, `tests/quotaNormalizer.test.ts`, `tests/antigravityClient.test.ts`.
  - **Verification:** `npm run typecheck` (pass), `npm run lint` (pass), `npm run build` (pass), `tests/quotaNormalizer.test.ts` (19/19 pass), `tests/antigravityClient.test.ts` (33/33 pass), and live check confirmed `gemini.weekly` (79%, resets in `5d 17h`), `gemini.daily` (62%, `1h 4m`), `claude.weekly` (100%, `1d 2h`), `claude.daily` (100%, `4h 59m`), plus 11 Gemini and 6 Claude models.

## [x] BUG-003: Extension Stays Stuck on Stale `language_server` Hub and Cannot See Newly Running Agent (Even After Pressing Both Refresh Buttons)

- **Severity:** High
- **Reported:** 2026-12-04
- **Affected Files:**
  - `src/extension/extension.ts` (`onRefreshRequested` top header refresh handler)
  - `src/extension/services/activityListener.ts` (`forceRefresh`, `probeLocalRpc`, `handlePollerUpdate`)
  - `src/extension/services/quotaPoller.ts` (`executePoll`)
  - `src/extension/services/antigravityClient.ts` (`selectBestConnection`, `scoreCandidateServer`)
  - `tests/activeChatSelection.test.ts`
  - `tests/antigravityClient.test.ts`
  - `tests/quotaPoller.test.ts`
- **Reference Images:** `./ref-image/bug-003-stale-server-connection.jpg` — Sidebar shows `Listening` / `Idle` with `ACTIVE CHAT` stuck on old chats (`Winai Execute Task 003`, `Naming Winai Lightfeature Skill`) while `Winai Execute Task 005` is actively running in the same workspace (`Worked for 1m`, `Thinking for 11s`) and does not appear in the switcher even after clicking both Refresh buttons.
- **Symptom:**
  - **Observed:** When a newer Antigravity `language_server` instance spawns alongside an older still-running `language_server` instance that previously served the same workspace (confirmed live in `~/.gemini/antigravity/daemon/`: `hub_54194.json` from `15:14` and `hub_56661.json` from `15:45`), the extension stays permanently attached to the older server. `ACTIVITY & THINKS` shows `Idle`, `ACTIVE CHAT` only lists stale chats from the old server, and the actively running agent (`Winai Execute Task 005`) is completely missing—even after pressing both the top header Refresh button and the Active Chat Refresh button.
  - **Expected:** When a new `language_server` instance becomes active for the workspace—and especially whenever the user clicks either Refresh button—the extension re-discovers and re-ranks all healthy `language_server` instances and switches to the server hosting the active/newest workspace trajectory.
  - **Reproduction:** Run Antigravity with an existing `language_server` hub that has prior trajectories for the workspace, allow a second/newer `language_server` hub to start and run a new agent chat in the same workspace, then observe the sidebar and click both the header Refresh and Active Chat Refresh buttons.
- **Root Cause Hypothesis:**
  Confirmed against the codebase and live `~/.gemini/antigravity/daemon/` files (`hub_54194.json` at `15:14` vs `hub_56661.json` at `15:45`):
  1. **Multi-instance failover in `ActivityListener.probeLocalRpc()` only triggers on empty or zero-workspace-match responses (`src/extension/services/activityListener.ts:2854-2866`):** Failover checks `if (isEmpty || noWorkspaceMatch)`. Because the older `language_server` (`hub_54194`) is still alive and still returns old workspace-matched trajectories (`Winai Execute Task 003`, `Naming Winai Lightfeature Skill`), both `isEmpty` and `noWorkspaceMatch` are `false`, so `selectBestConnection({ forceRediscover: true })` is never called while polling.
  2. **Active Chat Refresh (`ActivityListener.forceRefresh()`) never re-discovers or re-selects the server (`src/extension/services/activityListener.ts:2272-2317`):** `forceRefresh()` clears `lastTrajectoryFetchKey`, `lastTrajectorySnapshot`, and `lastMultiInstanceFailoverAt`, but keeps `this.cachedConnection` locked onto the stale server and never invokes `this.client.selectBestConnection({ forceRediscover: true })`.
  3. **Header Refresh (`QuotaPoller.refresh()` -> `executePoll(true)`) never passes `forceRediscover: true` (`src/extension/services/quotaPoller.ts:183-185`):** `executePoll(isManual)` calls `this.client.fetchQuotaSnapshot({ signal })` without `forceRediscover: isManual`. Since the old server still responds to `GetUserStatus`, `AntigravityClient.ensureConnection()` (`src/extension/services/antigravityClient.ts:653-655`) returns the stale `cachedConnection` immediately.
  4. **Idle-server sibling check & active-trajectory ranking gap (`src/extension/services/activityListener.ts:2854-2921`, `src/extension/services/antigravityClient.ts:405-475`):** Even without manual refresh, when the current server has no actively running (`thinking` / `waiting_for_input`) workspace trajectory, `ActivityListener` never periodically re-evaluates sibling `language_server` instances to detect a newly spawned hub. Additionally, `AntigravityClient.scoreCandidateServer()` ranks by `latestWorkspaceMatchTs` without explicitly prioritizing a server that has an actively running (`thinking` / `waiting_for_input`) workspace trajectory.
- **Fix Tasks:**
  - [x] Wire the **top header Refresh button** (`onRefreshRequested` in `src/extension/extension.ts` and `QuotaPoller.executePoll(isManual)` in `src/extension/services/quotaPoller.ts`) to explicitly look for new/better `language_server` instances on manual refresh (passing `forceRediscover: isManual` to `fetchQuotaSnapshot()` and coordinating/deduplicating server rediscovery before or alongside `activityListener.forceRefresh()` so both quota and activity immediately switch to any newly spawned server without duplicate concurrent probes).
  - [x] Update `ActivityListener.forceRefresh()` in `src/extension/services/activityListener.ts` to also trigger server re-evaluation (e.g., via a `forceServerRediscover` flag consumed in `probeLocalRpc()` or direct `selectBestConnection({ forceRediscover: true })` call) so clicking the Active Chat Refresh button independently re-discovers all healthy `language_server` instances and switches `cachedConnection` to the best server.
  - [x] Extend `ActivityListener.probeLocalRpc()` in `src/extension/services/activityListener.ts` so throttled multi-instance failover (`multiInstanceFailoverCooldownMs`) also runs when the current server's workspace trajectories are all idle (no active `thinking` / `waiting_for_input` workspace trajectory), allowing automatic switchover when a newer `language_server` hub spawns and starts an agent in the same workspace.
  - [x] Enhance `AntigravityClient.scoreCandidateServer()` / `selectBestConnection()` in `src/extension/services/antigravityClient.ts` to prioritize servers with an actively running (`thinking` / `waiting_for_input`) workspace-matched trajectory ahead of idle servers with stale workspace trajectories (falling back to `latestWorkspaceMatchTs` and existing tie-breakers).
  - [x] Add unit/regression tests in `tests/activeChatSelection.test.ts`, `tests/antigravityClient.test.ts`, and `tests/quotaPoller.test.ts` covering: (a) `forceRefresh()` switching from a stale server that still has old workspace trajectories to a newer sibling server, (b) `QuotaPoller.refresh()` passing `forceRediscover: true` on manual refresh (and `false` on scheduled polls), (c) automatic throttled failover when the cached server is idle while a sibling server has an active workspace trajectory, and (d) `selectBestConnection()` preferring an active workspace trajectory server over an idle sibling server.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Resolution:**
  - **Root Cause:** Confirmed all 4 hypothesized causes: (1) `ActivityListener.probeLocalRpc()` only ran sibling failover on empty or zero-workspace-match responses, so a live stale hub returning old workspace trajectories never triggered failover; (2) `ActivityListener.forceRefresh()` never re-evaluated `language_server` instances; (3) `QuotaPoller.executePoll(isManual)` never passed `forceRediscover: isManual` to `fetchQuotaSnapshot()`; and (4) `AntigravityClient.scoreCandidateServer()` / `selectBestConnection()` did not prioritize actively running (`thinking` / `waiting_for_input`) workspace trajectories over idle stale ones, nor deduplicate concurrent `forceRediscover` calls.
  - **Fix Summary:** Passed `forceRediscover: isManual` from `QuotaPoller.executePoll()`, added `inFlightRediscovery` deduplication and active-trajectory ranking (`hasActiveWorkspaceTrajectory` / `latestActiveWorkspaceTs` / `hasActiveTrajectory`) to `AntigravityClient.selectBestConnection()`, added `pendingServerRediscover` to `ActivityListener.forceRefresh()` (consumed in `probeSignal()`), extended throttled `probeLocalRpc()` failover to trigger when all workspace trajectories are idle (`allWorkspaceIdle`), invalidated trajectory caches on server switch in `handlePollerUpdate()`, and added 9 regression tests.
  - **Modified Files:** `src/extension/services/antigravityClient.ts`, `src/extension/services/quotaPoller.ts`, `src/extension/services/activityListener.ts`, `tests/antigravityClient.test.ts`, `tests/quotaPoller.test.ts`, `tests/activeChatSelection.test.ts`
  - **Verification:** `npm run typecheck` (pass), `npm run lint` (pass), `npm run build` (pass), Vitest (`517/517` tests across 26 files passed).


## [x] BUG-004: Header Bar Project Name Clips to `a..` in Narrow Sidebar Widths

- **Severity:** Medium
- **Reported:** 2026-12-07
- **Affected Files:** `src/webview/components/HeaderBar.tsx` (`HeaderBar` lines 60–160), `tests/uiPrimitives.test.ts` (`HeaderBar workspace project name SSR contracts`)
- **Reference Images:** `[./ref-image/bug-004-header-project-name-clipped.png]` (screenshot showing `AIStatus - a..` clipped next to `Listening` pill and action icons in the narrow sidebar)
- **Symptom:** In a normal/narrow VS Code sidebar (~300–340px wide), the project name next to `AIStatus` in `HeaderBar` is squeezed by the right-hand status pill and action icons (`Listening`, Refresh, Pop-out, Settings) and truncated down to just 1–2 characters (`AIStatus - a..`). Expected: the full project name should always remain readable/visible and wrap cleanly onto the next line when horizontal space is tight instead of being truncated away.
- **Root Cause Hypothesis:** In `src/webview/components/HeaderBar.tsx`, the outer `<header>` is a single-row non-wrapping flex container (`display: 'flex'`, `justifyContent: 'space-between'`, no `flexWrap: 'wrap'`), the right-hand controls container has `flexShrink: 0`, and the `header-workspace-name` span enforces single-line ellipsis truncation (`overflow: 'hidden'`, `textOverflow: 'ellipsis'`, `whiteSpace: 'nowrap'`). Once the right controls (`StatusPill` + 3 `IconButton`s) and `[ai] AIStatus -` claim their fixed widths, almost zero horizontal width remains for `{workspaceName}`.
- **Fix Tasks:**
  - [x] Update `HeaderBar` in `src/webview/components/HeaderBar.tsx` to allow multi-line wrapping (`flexWrap: 'wrap'`, `rowGap: 'var(--space-xs)'`, `columnGap: 'var(--space-sm)'` on `<header>` and `marginLeft: 'auto'` on the right-hand controls container) so the full `AIStatus - {project-name}` title stays visible on one line when wide and wraps cleanly to a second line when narrow without colliding with the status pill/icons.
  - [x] Remove single-line `overflow: 'hidden'`, `textOverflow: 'ellipsis'`, and `whiteSpace: 'nowrap'` from `data-testid="header-workspace-name"` in `src/webview/components/HeaderBar.tsx`, replacing them with wrapping text styles (`whiteSpace: 'normal'`, `overflowWrap: 'anywhere'`) so long project names always remain fully visible and break gracefully onto the next line if needed.
  - [x] Update the `HeaderBar` SSR tests in `tests/uiPrimitives.test.ts` to assert wrapping layout (`flex-wrap:wrap`), visible non-truncated project name styles (`overflow-wrap:anywhere`, no `text-overflow:ellipsis`), and clean omission when `workspaceName` is empty/null.
- **Verification:** `npm run typecheck && npm run lint && npm test && npm run build`
- **Resolution:**
  - **Root Cause:** `HeaderBar` used a single-row non-wrapping flex `<header>` with `flex: 1` on the left brand container and single-line ellipsis truncation (`whiteSpace: 'nowrap'`, `textOverflow: 'ellipsis'`) on `header-workspace-name`, causing the right-hand controls (`flexShrink: 0`) to squeeze the project name down to `a..` in narrow sidebars.
  - **Fix Summary:** Enabled `flexWrap: 'wrap'` with `rowGap`/`columnGap` on `<header>`, changed the left brand container to `flex: '0 1 auto'` + `maxWidth: '100%'` with inner wrapping and `marginLeft: 'auto'` on the right controls, replaced ellipsis truncation on `header-workspace-name` with `whiteSpace: 'normal'` + `overflowWrap: 'anywhere'`, and updated SSR tests in `tests/uiPrimitives.test.ts`.
  - **Modified Files:** `src/webview/components/HeaderBar.tsx`, `tests/uiPrimitives.test.ts`
  - **Verification:** `npm run typecheck` (passed), `npm run lint` (passed), `npm test` (32/32 test files, 580/580 tests passed), `npm run build` (passed)
