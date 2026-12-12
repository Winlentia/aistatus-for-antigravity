# Review Suggestions

> Generated read-only by `/winai-reviewer` (`security-checker` + `bughunter` + `edgecasefinder`). No application code is modified during review.
> Use `/winai-bug` to promote confirmed defects to `winai/bugs.md`, or mark items `[x]` once addressed.
> Archived suggestions: see [archives/INDEX.md](./archives/INDEX.md) · Latest: version1

## Review: `Phase 02: Design System & Core UI Shell` (2026-12-02)

- **Reviewed Files:** `package.json`, `vite.config.ts`, `src/extension/sidebarProvider.ts`, `src/shared/protocol.ts`, `src/webview/main.tsx`, `src/webview/styles/tokens.css`, `src/webview/styles/base.css`, `src/webview/hooks/themeModeUtils.ts`, `src/webview/hooks/useThemeMode.ts`, `src/webview/components/ui/progressUtils.ts`, `src/webview/components/ui/SectionCard.tsx`, `src/webview/components/ui/StatusPill.tsx`, `src/webview/components/ui/ProgressBar.tsx`, `src/webview/components/ui/IconButton.tsx`, `src/webview/components/ui/index.ts`, `src/webview/components/HeaderBar.tsx`, `src/webview/components/DisconnectedState.tsx`, `src/webview/App.tsx`, `tests/uiPrimitives.test.ts`, `tests/designTokens.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Medium]** Mass Assignment & Arbitrary Configuration Key Write in `settings:update` Handler (`src/extension/sidebarProvider.ts:L128-L145`, `src/shared/protocol.ts:L72-L111`)
  - **Security Risk:** `isValidPartialAlertSettings()` validates types of known `AlertSettings` keys when present but does not reject unknown keys. `SidebarViewProvider.handleWebviewMessage()` spreads `...raw.payload` into `this.state.settings` and iterates `Object.keys(raw.payload)` to call `config.update(key, value, Global)` for every own enumerable key.
  - **Attack Vector / Scenario:** A compromised webview or malformed `settings:update` message with extra keys can inject arbitrary properties into extension state and write arbitrary `antigravityHelper.<key>` entries into the user's global VS Code `settings.json`.
  - **Suggested Mitigation:** Enforce an explicit allowlist of the 6 valid `AlertSettings` keys in `isValidPartialAlertSettings()` (rejecting unknown keys), and construct a sanitized partial object from only allowlisted keys in `SidebarViewProvider.handleWebviewMessage()`.

- [ ] **[Medium]** Missing Numeric Range Enforcement & Unrestricted Workspace Scope for Settings (`src/extension/sidebarProvider.ts:L176-L184`, `src/shared/protocol.ts:L94-L105`, `package.json:L54-L67`)
  - **Security Risk:** `package.json` declares bounds (`pollingIntervalSec`: `5..300`, `quotaWarningThresholdPct`: `10..100`), but neither `isValidPartialAlertSettings()` nor `readSettingsFromConfig()` enforces them (only `Number.isFinite` is checked). Contributed settings also omit `"scope"`, allowing untrusted workspace `.vscode/settings.json` overrides.
  - **Attack Vector / Scenario:** An untrusted repo's `.vscode/settings.json` or a malformed `settings:update` payload can set `pollingIntervalSec` to `0`/negative/`0.001` (causing tight-loop polling once polling is wired) or `quotaWarningThresholdPct` to `<= 0`.
  - **Suggested Mitigation:** Enforce `5..300` and `10..100` bounds in `isValidPartialAlertSettings()` and clamp/fallback in `readSettingsFromConfig()`. Consider `"scope": "application"` for personal alert/polling settings in `package.json`.

- [ ] **[Low]** Webview CSP Missing `base-uri 'none'` and `form-action 'none'` Directives (`src/extension/sidebarProvider.ts:L210-L216`)
  - **Security Risk:** `default-src 'none'` does not fall back for `base-uri` or `form-action`, and `img-src` allows `data:` URIs which are currently unused.
  - **Attack Vector / Scenario:** If a future HTML injection vector were introduced, `<base>` URL hijacking or `<form>` exfiltration would not be blocked by the CSP.
  - **Suggested Mitigation:** Add `base-uri 'none'` and `form-action 'none'` to `csp` in `getHtmlForWebview()`, and optionally drop `data:` from `img-src` unless needed.

- [ ] **[Low]** Unpinned Remote Package Execution (`npx @vscode/vsce`) in `package` Script (`package.json:L110`)
  - **Security Risk:** `"package": "npx @vscode/vsce package"` fetches and executes the latest published `@vscode/vsce` without lockfile pinning.
  - **Attack Vector / Scenario:** A supply-chain compromise in `@vscode/vsce` or its transitive dependencies would execute unverified during packaging.
  - **Suggested Mitigation:** Add `@vscode/vsce` as a version-pinned `devDependency` and change the script to `"package": "vsce package"`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Medium]** `agentStatus === 'error'` Silently Mapped to Healthy `'listening'` Pill (`src/webview/components/HeaderBar.tsx:L18-L21`, `src/webview/App.tsx:L276-L283`)
  - **Issue:** `AgentActivityStatus` includes `'error'` and `StatusPillVariant` supports `'error'`, but `mapHeaderStatusPillVariant` and the `ACTIVITY & THINKS` card only check `agentStatus === 'thinking' || agentStatus === 'working'` and fall back to `'listening'`.
  - **Trigger / Repro:** Send `{ connectionStatus: 'connected', agentStatus: 'error' }` in `state:update`; both pills render green `"Listening"` instead of `"Error"`.
  - **Suggested Fix:** Explicitly map `agentStatus === 'error'` to `'error'` in a shared helper used by `HeaderBar.tsx` and `App.tsx`, and add unit tests covering all `(connectionStatus, agentStatus)` pairs.

- [ ] **[Medium]** Light-Mode Flash (FOUC) & Two-Frame Theme Lag on Dark VS Code Themes (`src/webview/hooks/useThemeMode.ts:L23-L31`, `src/webview/styles/tokens.css:L29-L31`)
  - **Issue:** `:root` defaults to the light palette (`#F7F9FF`), while `useThemeMode` writes `document.documentElement.dataset.theme` in post-paint `useEffect` and chains two effects on `themeMode` changes.
  - **Trigger / Repro:** Open the sidebar in a dark VS Code theme or toggle `antigravityHelper.themeMode` between `light` and `dark`; observe a brief white flash / two-frame delay.
  - **Suggested Fix:** Derive `resolvedTheme` during render when `themeMode !== 'auto'` (storing only the observed auto body-class theme in state) and apply `dataset.theme` in `useLayoutEffect` (and/or synchronously in `main.tsx` before `createRoot().render`).

- [ ] **[Medium]** Dangling `aria-controls` IDREF When `SectionCard` Is Collapsed (`src/webview/components/ui/SectionCard.tsx:L100-L103`, `src/webview/components/ui/SectionCard.tsx:L139-L149`)
  - **Issue:** The collapse toggle button unconditionally sets `aria-controls={bodyId}`, but `<div id={bodyId}>` is unmounted when `isCollapsed` is `true`, leaving `aria-controls` pointing to a non-existent DOM ID.
  - **Trigger / Repro:** Collapse the `ALERTS & SOUND` card (`document.getElementById(bodyId)` is `null` while `aria-controls` references it).
  - **Suggested Fix:** Omit `aria-controls` when collapsed (`aria-controls={isCollapsed ? undefined : bodyId}`) or keep `<div id={bodyId} hidden={isCollapsed}>` mounted.

- [ ] **[Low]** `IconButton` Stuck Hover State When Disabled & Missing `aria-pressed` (`src/webview/components/ui/IconButton.tsx:L25-L42`)
  - **Issue:** Hover state is tracked via React `isHovered` (`onMouseEnter`/`onMouseLeave`), which gets stuck `true` if `disabled` flips to `true` while hovered (browsers suppress `mouseleave` on disabled buttons). Additionally, `active?: boolean` is not exposed via `aria-pressed`.
  - **Trigger / Repro:** Hover an enabled `IconButton`, disable it, move pointer away, and re-enable it; hover background remains stuck. Render `<IconButton active={true} ... />` without `aria-pressed`.
  - **Suggested Fix:** Move hover styling to CSS `:hover:not(:disabled)` (also in `SectionCard.tsx`) and pass `aria-pressed={active}` when `active !== undefined`.

- [ ] **[Low]** Bundled Webview Packages Listed in `dependencies` Without `.vscodeignore` (`package.json:L112-L118`)
  - **Issue:** `@fontsource/nunito-sans`, `@fontsource/red-hat-mono`, `lucide-react`, `react`, and `react-dom` are in `"dependencies"`, and there is no `.vscodeignore` excluding `node_modules/**`, causing `vsce package` to bloat the `.vsix` with unused `node_modules`.
  - **Trigger / Repro:** Run `npm run package` and inspect `.vsix` contents.
  - **Suggested Fix:** Move build-time bundled packages to `devDependencies` and/or add a `.vscodeignore` excluding `node_modules/**`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[High]** Narrow 260px Sidebar Width Squeezes `HeaderBar` Title and Risks Clipping (`src/webview/components/HeaderBar.tsx:L41-L120`, `src/webview/styles/base.css:L12`, `src/webview/App.tsx:L138-L228`)
  - **Edge Case:** At the minimum 260px width, non-shrinking `HeaderBar` items consume ~239px, leaving ~21px for `antigravity-helper`; with a vertical scrollbar, font zoom, or longer pill label, the Settings gear button can be silently clipped by `overflow-x: hidden`. Quota header/footer flex rows in `App.tsx` also lack `flexWrap: 'wrap'` / `minWidth: 0`.
  - **Impact:** Unreadable header title or clipped Settings button at 260px, and potential row overlap on quota rows.
  - **Suggested Handling:** Add responsive compact rules (e.g. `@media (max-width: 290px)` tightening padding/pill or collapsing brand text) so action buttons never clip, and add `flexWrap: 'wrap'` + `minWidth: 0` on quota rows.

- [ ] **[Medium]** False "Antigravity Offline" Flash on Webview Mount Before `webview:ready` Hydration (`src/webview/App.tsx:L17-L19`, `src/webview/App.tsx:L101-L107`)
  - **Edge Case:** `App` initializes state via `createInitialExtensionState()` (`connectionStatus: 'disconnected'`), painting `"Antigravity Offline"` before `webview:ready` receives the host's first `state:update`.
  - **Impact:** Opening or revealing the sidebar flashes an offline error screen even when Antigravity is connected.
  - **Suggested Handling:** Start local pre-hydration status as `'connecting'` (or restore cached webview state via `getVsCodeApi().getState()`) until the first `state:update` arrives.

- [ ] **[Medium]** Low Non-Text Contrast (~1.2:1) for `primary` and `tertiary` `ProgressBar` Fills in Light Mode (`src/webview/components/ui/ProgressBar.tsx:L16-L21`, `src/webview/styles/tokens.css:L35`, `src/webview/styles/tokens.css:L45`, `src/webview/styles/tokens.css:L59`)
  - **Edge Case:** In Light mode, `primary` (`#FFE58F`) and `tertiary` (`#BCF3D7`) fills render against `#FFFFFF` (`--color-surface-container-lowest`), producing ~1.21–1.23:1 contrast (below WCAG 1.4.11's 3:1 target for UI components).
  - **Impact:** Daily quota and Active Chat meters are very faint in Light and High-Contrast Light themes.
  - **Suggested Handling:** Use `--color-surface-dim` (`#D5DAE4`) for the light-mode recessed track and/or higher-contrast light-mode meter fills documented in `winai/DESIGN.md`.

- [ ] **[Medium]** Unclamped `warningThresholdPct` in `resolveProgressVariant` & Phantom `SectionCard` Right-Slot Gap (`src/webview/components/ui/progressUtils.ts:L29-L42`, `src/webview/components/ui/SectionCard.tsx:L88`)
  - **Edge Case:** `resolveProgressVariant` accepts negative or `> 100` finite thresholds (always error at 0% or never error); `SectionCard` checks `rightSlot !== undefined`, rendering an empty flex container (consuming 8px gap) when `rightSlot` is `null` or `false`.
  - **Impact:** Misconfigured threshold settings break warning semantics; conditional falsy `rightSlot` values waste horizontal header space.
  - **Suggested Handling:** Clamp `warningThresholdPct` to `[0, 100]` (or `[1, 100]`), and gate the `SectionCard` right wrapper on `(rightSlot != null && rightSlot !== false) || collapsible`.

- [ ] **[Low]** Faux-Bold `Red Hat Mono` 700 Used While Only Weight 500 Is Bundled (`src/webview/main.tsx:L5`, `src/webview/components/HeaderBar.tsx:L65-L76`, `src/webview/App.tsx:L150-L156`)
  - **Edge Case:** Only `@fontsource/red-hat-mono/500.css` is imported, yet `HeaderBar` and `App` apply `fontWeight: 700` / `<strong>` to `.type-mono-sm` elements.
  - **Impact:** Synthesized faux-bold glyphs can blur or slightly affect tabular column alignment.
  - **Suggested Handling:** Bundle `@fontsource/red-hat-mono/700.css` or keep `.type-mono-sm` at weight `500`.

- [ ] **[Low]** Refresh `IconButton` Click Spam & Missing Reduced-Motion Busy Feedback (`src/webview/App.tsx:L34-L60`, `src/webview/components/HeaderBar.tsx:L108-L113`)
  - **Edge Case:** Refresh stays enabled while `isRefreshing` is `true`, and under `prefers-reduced-motion: reduce` the disabled spin animation leaves no visual busy cue.
  - **Impact:** Duplicate refresh messages and unclear loading feedback for reduced-motion users.
  - **Suggested Handling:** Throttle/disable Refresh while `isRefreshing` is `true` and add `aria-busy={isRefreshing}` / subtle non-motion busy state.

- [ ] **[Low]** `StatusPill` Blank/Whitespace Label & `ProgressBar` `height <= 2` Boundaries (`src/webview/components/ui/StatusPill.tsx:L66-L67`, `src/webview/components/ui/ProgressBar.tsx:L36-L63`)
  - **Edge Case:** `StatusPill` allows `label=""` / `"   "` (rendering an unlabeled pill), and `ProgressBar` with `height <= 2` loses its inner fill to its `1px` border.
  - **Impact:** Inaccessible empty pill or invisible progress bar at boundary prop values.
  - **Suggested Handling:** Fall back to `config.defaultLabel` when `!label?.trim()`, guard unknown `variant`, and clamp `ProgressBar` height to `Math.max(4, height)`.

- [ ] **[Low]** `useThemeMode` Assumes `document.body` Is Non-Null (`src/webview/hooks/useThemeMode.ts:L9-L10`, `src/webview/hooks/useThemeMode.ts:L43-L46`)
  - **Edge Case:** Checks `typeof document !== 'undefined'` without verifying `document.body !== null`.
  - **Impact:** Throws `TypeError` if invoked before `<body>` is attached.
  - **Suggested Handling:** Guard `typeof document !== 'undefined' && document.body !== null`.

- [ ] **[Low]** Placeholder `"Resets —"` Copy & Unused Retry Button Hover Transition (`src/webview/App.tsx:L176`, `src/webview/App.tsx:L226`, `src/webview/components/DisconnectedState.tsx:L131-L132`)
  - **Edge Case:** Default `resetsInText` (`'—'`) renders `"Resets —"`, and the Retry button declares a `background-color` transition without a `:hover` style.
  - **Impact:** Minor polish/copy awkwardness when connected before quota data arrives.
  - **Suggested Handling:** Render `'—'` or `'Reset time unavailable'` when `resetsInText` is empty/`'—'`, and add a CSS `:hover:not(:disabled)` state for the Retry button.


---

## Review: `Phase 03: Antigravity Connection & Quota Service` (2026-12-02)

- **Reviewed Files:** `src/shared/types.ts`, `src/extension/services/processDiscovery.ts`, `src/extension/services/antigravityClient.ts`, `src/extension/services/quotaNormalizer.ts`, `src/extension/services/quotaPoller.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `tests/processDiscovery.test.ts`, `tests/quotaNormalizer.test.ts`, `tests/antigravityClient.test.ts`, `tests/quotaPoller.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Unverified Explicit Port Probing & Overly Permissive 4xx `Heartbeat` Match Enables CSRF Token Disclosure and Wrong-Port Lock-On (`src/extension/services/processDiscovery.ts:L552-L574`, `src/extension/services/processDiscovery.ts:L789-L809`)
  - **Security Risk:** `discoverLanguageServer()` appends `candidate.explicitPorts` (including `--extension_server_port`, typically the extension host callback port) to `portsToProbe` without confirming `candidate.pid` owns those ports, transmitting the real `X-Codeium-Csrf-Token` header over HTTPS and then plaintext HTTP. In `probeSingleProtocol()`, when `GetUnleashData` returns `404`/`400`, the `Heartbeat` fallback accepts **any** status `> 0 && < 500` (other than `401`/`403`) as `matched: true` (`L571`), so an unrelated local HTTP service or non-RPC port returning `404`/`405` matches, receives the CSRF token on every poll, and prevents probing the real Connect-RPC port.
  - **Attack Vector / Scenario:** A local service or non-RPC port returning `404`/`405` for unknown POST paths captures `X-Codeium-Csrf-Token` and locks `AntigravityClient` onto the wrong port.
  - **Suggested Mitigation:** Require a `2xx` status (`>= 200 && < 300`) for `Heartbeat` in `probeSingleProtocol()`, and exclude `--extension_server_port` from `EXPLICIT_PORT_RE` (or only probe explicit ports as a fallback when OS socket inspection yields no ports).

- [ ] **[Medium]** Unbounded HTTP/HTTPS Response Buffering in `AntigravityClient.defaultTransport` (`src/extension/services/antigravityClient.ts:L350-L355`, `src/extension/services/antigravityClient.ts:L380-L382`)
  - **Security Risk:** `defaultTransport` appends every response chunk to `chunks: Buffer[]` without enforcing a maximum byte limit before `Buffer.concat(chunks)` and `JSON.parse()`.
  - **Attack Vector / Scenario:** A misbehaving or malicious local server on a matched/recycled loopback port streaming a large response within `requestTimeoutMs` can cause high memory usage or OOM in the VS Code Extension Host.
  - **Suggested Mitigation:** Track cumulative byte length in `res.on('data')`, enforce a strict upper bound (e.g., `2 * 1024 * 1024` bytes), destroy the request, and reject with `AntigravityClientError('invalid_response', ...)` if exceeded.

- [ ] **[Low]** Cross-User Process Enumeration on Unix (`ps -ww -eo pid=,args=`) Enables Local Server Spoofing on Shared Hosts (`src/extension/services/processDiscovery.ts:L698`)
  - **Security Risk:** `ps -ww -eo pid=,args=` enumerates processes for all local users rather than scoping to the current UID.
  - **Attack Vector / Scenario:** On a shared multi-user Unix host without `hidepid=2`, another local user can run a fake `language_server_linux_* --csrf_token <any>` process that appears earlier in `ps` output and serves spoofed quota/plan data.
  - **Suggested Mitigation:** Scope Unix process listing to `process.getuid()` when available (`ps -ww -u <uid> -o pid=,args=`), falling back to `-eo` only if UID filtering is unavailable.

*(Note: Mass assignment and missing numeric range validation in `settings:update` remain tracked under the Phase 02 review above.)*

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Unhandled `res` Stream `'error'` Event When `probeLoopbackPort` Destroys `httpsAgent` Mid-Body (`src/extension/services/processDiscovery.ts:L503-L507`, `src/extension/services/processDiscovery.ts:L615-L617`)
  - **Issue:** `sendLoopbackPost()` calls `res.resume()` and resolves immediately on response headers without attaching `res.on('error', ...)`. Immediately afterward, `probeLoopbackPort()` runs `httpsAgent.destroy()` in `finally`, tearing down the active TLS socket while `res` is still draining the response body, which can emit an unhandled `'error'` (`ECONNRESET`/`aborted`) on `res`.
  - **Trigger / Repro:** Probe a local HTTPS `language_server` returning `200 OK` with a non-empty JSON body arriving after headers.
  - **Suggested Fix:** Attach `res.on('error', () => {})` before `res.resume()`, and cleanly destroy `res`/`req` or wait briefly for `res.once('end' | 'close', ...)` before destroying `httpsAgent`.

- [ ] **[High]** Stale `cachedConnection` Never Invalidated on `http_error` / `invalid_response` / `timeout`, and `QuotaPoller` Never Uses `forceRediscover` (`src/extension/services/antigravityClient.ts:L199-L223`, `src/extension/services/quotaPoller.ts:L183-L185`)
  - **Issue:** `AntigravityClient.fetchQuotaSnapshot()` only clears `cachedConnection` on `connection_refused` or `auth_failed`, and `QuotaPoller.executePoll()` never passes `forceRediscover: true` (even on manual `refresh()` when recovering from `error` or `disconnected`).
  - **Trigger / Repro:** `language_server` restarts on a new port while another local service binds the old cached port and responds with HTTP `404`/`500`, non-JSON HTML (`invalid_response`), or hangs (`timeout`); polling stays permanently stuck in `error` until VS Code reloads.
  - **Suggested Fix:** Invalidate `cachedConnection` (and retry once if `usedCachedConnection`) on `timeout`, `invalid_response`, and exhausted `404`/`501` `http_error`; pass `forceRediscover: isManual && this.currentStatus !== 'connected'` (or `this.consecutiveFailures > 0`) from `QuotaPoller.executePoll()`.

- [ ] **[Medium]** Windows `listProcessesRaw` Skips `wmic` Fallback When PowerShell Exits `0` With Empty/`null` Stdout (`src/extension/services/processDiscovery.ts:L673-L681`)
  - **Issue:** On `win32`, `listProcessesRaw()` returns `psOutput` when `trimmed === ''` or `trimmed === 'null'`, skipping the `wmic` fallback even though at least PowerShell itself is always running.
  - **Trigger / Repro:** `Get-CimInstance Win32_Process` fails to stderr while PowerShell exits `0` with empty stdout; discovery falsely returns `not_running` without trying `wmic`.
  - **Suggested Fix:** Only return `psOutput` when `trimmed.startsWith('[') || trimmed.startsWith('{')`; otherwise fall through to `wmic`.

- [ ] **[Low]** `SidebarViewProvider` `'settings:update'` Races With `onDidChangeConfiguration` & Desynchronizes `QuotaPoller` Under Workspace Overrides (`src/extension/sidebarProvider.ts:L192-L217`)
  - **Issue:** `handleWebviewMessage()` optimistically mutates `this.state.settings` before `await config.update(..., Global)` (which triggers `syncConfiguration()` mid-batch), and then notifies `onPollingIntervalChanged(nextSettings.pollingIntervalSec)` using the pre-`await` value—potentially firing duplicate updates or desyncing from a Workspace-level setting override.
  - **Trigger / Repro:** Set `antigravityHelper.pollingIntervalSec: 60` in workspace settings, then change it to `15` in the webview; UI reverts to `60` while `QuotaPoller` is set to `15`.
  - **Suggested Fix:** Guard against re-entrant `syncConfiguration()` during batch updates, re-read effective settings via `this.readSettingsFromConfig()` after `config.update(...)`, and notify `onPollingIntervalChanged` once with the effective clamped value.

- [ ] **[Low]** `SidebarViewProvider.resolveWebviewView` Accumulates Listener Disposables Across View Re-Resolutions (`src/extension/sidebarProvider.ts:L81-L90`)
  - **Issue:** Each `resolveWebviewView` call appends `onDidReceiveMessage` and `onDidDispose` listeners to `this.disposables`, which is only cleared on extension deactivation.
  - **Trigger / Repro:** Move or hide/reopen the sidebar view repeatedly; `this.disposables` grows monotonically.
  - **Suggested Fix:** Track view-scoped disposables separately and dispose them inside `webviewView.onDidDispose` and at the start of `resolveWebviewView`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Localized Windows `netstat -ano` Output Breaks Listening Port Discovery (`src/extension/services/processDiscovery.ts:L452`)
  - **Edge Case:** `parseWindowsListeningPorts()` requires `fields[3].toUpperCase() === 'LISTENING'`, which fails on non-English Windows locales (e.g., `ABHÖREN`, `ESCUCHANDO`, `DİNLENİYOR`).
  - **Impact:** Returns `[]` on localized Windows hosts, causing `no_listening_port` unless an explicit port flag matches.
  - **Suggested Handling:** Detect listening rows locale-independently via `fields[0] === 'TCP'`, matching PID, and foreign address `0.0.0.0:0` or `[::]:0` (or prefer PowerShell `Get-NetTCPConnection -OwningProcess <pid> -State Listen` with `netstat` fallback).

- [ ] **[Medium]** IPv6-Only Loopback Ports (`[::1]`) Are Parsed But Always Probed/Called Over IPv4 `127.0.0.1` (`src/extension/services/processDiscovery.ts:L56-L57`, `src/extension/services/processDiscovery.ts:L488`, `src/extension/services/antigravityClient.ts:L58`, `src/extension/services/antigravityClient.ts:L335`)
  - **Edge Case:** Port parsers accept `[::1]:<port>` and `[::]:<port>`, but `sendLoopbackPost` and `defaultTransport` hardcode `hostname: '127.0.0.1'`.
  - **Impact:** IPv6-only loopback listeners fail with `ECONNREFUSED`.
  - **Suggested Handling:** Preserve loopback host (`127.0.0.1` vs `::1`) on `ServerConnectionInfo` or probe `::1` as fallback for IPv6-parsed ports while staying strictly loopback-only.

- [ ] **[Medium]** `discoverLanguageServer()` Ignores `AbortSignal`, Leaving Child Processes and Multi-Port Probes Running After `stop()`/`dispose()` (`src/extension/services/processDiscovery.ts:L747-L837`, `src/extension/services/antigravityClient.ts:L239-L242`)
  - **Edge Case:** `DiscoverServerOptions` does not accept `AbortSignal`, so cancelling `QuotaPoller` mid-discovery leaves `execFile` and sequential multi-port probes running until their timeouts expire.
  - **Impact:** Delayed cleanup on extension deactivation or manual cancellation when multiple processes/ports exist.
  - **Suggested Handling:** Add optional `signal?: AbortSignal` to `DiscoverServerOptions`, pass it to `execFile` and `sendLoopbackPost`, and exit candidate/port loops early when `signal.aborted`.

- [ ] **[Medium]** Non-Antigravity `language_server_*` Processes (e.g., Windsurf/Codeium) Match Discovery When `--csrf_token` Is Present (`src/extension/services/processDiscovery.ts:L97-L102`)
  - **Edge Case:** `isAntigravityLanguageServerCommand()` accepts any `language_server_*` process with `--csrf_token` even when `--app_data_dir` points to another Codeium-based editor.
  - **Impact:** If Windsurf/Codeium appears earlier in `ps` output than Antigravity, discovery connects to the wrong editor's language server.
  - **Suggested Handling:** Prioritize candidates matching `/antigravity/i` ahead of generic `--csrf_token`-only candidates (or reject candidates whose `--app_data_dir` explicitly names another editor).

- [ ] **[Medium]** Weekly Quota Models Without Explicit `window` Hint Silently Flip to `daily` During Final 36 Hours Before Reset (`src/extension/services/quotaNormalizer.ts:L126-L159`)
  - **Edge Case:** When no explicit `window` metadata is present, `classifyQuotaWindow()` relies on `diffMs > 36h`; during the final 36 hours of a weekly cycle, weekly models migrate into `daily` and `weekly` becomes `available: false`. Also `modelOrLabel` checks `/weekly|7-day|7d/i` while `explicitWindow` checks `/week|7d/i`.
  - **Impact:** Weekly quota disappears and can skew the daily bucket in the last 1.5 days before weekly reset.
  - **Suggested Handling:** Align label regex to include `\bweek\b` and prefer upstream window/reset-period metadata whenever present.

- [ ] **[Medium]** Throwing `onUpdate` Callback in `QuotaPoller` Permanently Halts Background Polling (`src/extension/services/quotaPoller.ts:L169-L247`, `src/extension/services/quotaPoller.ts:L289-L294`)
  - **Edge Case:** `emitUpdate()` invokes `this.onUpdate(update)` without `try/catch`; a thrown error skips `scheduleNextPoll()` while leaving `this.running = true`.
  - **Impact:** One subscriber exception permanently stops background polling and makes `start()` a no-op.
  - **Suggested Handling:** Wrap `this.onUpdate(update)` in `try/catch` inside `emitUpdate()`.

- [ ] **[Medium]** Nullish Coalescing (`??`) Short-Circuits on Empty Strings `""` in Protobuf-JSON Payloads (`src/extension/services/quotaNormalizer.ts:L174-L183`, `src/extension/services/quotaNormalizer.ts:L219-L225`, `src/extension/services/quotaNormalizer.ts:L239-L264`)
  - **Edge Case:** Protobuf-JSON responses that serialize unset string fields as `""` alongside populated aliases (e.g. `{ resetAt: "", resetTime: "..." }`, `{ model: "", alias: "gemini-2.5-pro" }`) cause `??` chains to terminate on `""`, dropping valid fallback values.
  - **Impact:** Reset timestamps, model labels, or window hints can be silently dropped.
  - **Suggested Handling:** Use helper functions (`firstNonEmptyString`, `firstValidTimestamp`) that skip empty/invalid strings instead of raw `??`.

- [ ] **[Medium]** `extension.ts` Registers `antigravityClient` Before `quotaPoller` & Disposed Client Can Trigger Redundant `discover()` (`src/extension/extension.ts:L55-L64`, `src/extension/services/antigravityClient.ts:L154-L159`, `src/extension/services/antigravityClient.ts:L199-L251`)
  - **Edge Case:** VS Code disposes `context.subscriptions` in registration order, so `antigravityClient.dispose()` destroys `httpsAgent` before `quotaPoller.dispose()` aborts in-flight requests. Additionally, if `dispose()` runs during an in-flight cached-connection fetch, the `connection_refused` disposal error can enter the retry branch and invoke `ensureConnection()` on a disposed client.
  - **Impact:** Spurious socket error / `disconnected` update or post-disposal discovery work during shutdown.
  - **Suggested Handling:** Register `quotaPoller` before `antigravityClient` in `context.subscriptions.push(...)`, and guard `if (this.disposed)` at the start/end of `ensureConnection()` and before retrying in `fetchQuotaSnapshot()`.

- [ ] **[Medium]** `defaultTransport` Lacks Premature `res.close` Guard and Buffers Non-2xx Bodies (`src/extension/services/antigravityClient.ts:L349-L398`)
  - **Edge Case:** If a local server drops the connection after headers without emitting `res` `'error'`, the request hangs until `timeoutTimer` fires (misclassified as `'timeout'` instead of `'connection_refused'`), and non-2xx responses still buffer full bodies before discarding them.
  - **Impact:** Delayed error reporting on truncated responses and unnecessary memory buffering on error responses.
  - **Suggested Handling:** Immediately `res.resume()` and reject on non-2xx status codes, and add a `res.on('close')` check when `!res.complete`.

- [ ] **[Low]** `parseValidTimestamp` Accepts Bare Numeric Strings (e.g. `"0"`) and Does Not Normalize to ISO-8601 (`src/extension/services/quotaNormalizer.ts:L62-L69`)
  - **Edge Case:** V8 `Date.parse("0")` returns `2000-01-01` instead of `NaN`, turning `"0"` into `resetsInLabel: "Now"` instead of `"—"`; non-ISO strings are returned verbatim.
  - **Impact:** Sentinel `"0"` timestamps render `"Now"` instead of `"—"`.
  - **Suggested Handling:** Reject bare numeric strings (or explicitly parse Unix epochs if intended) and return `new Date(parsed).toISOString()`.

- [ ] **[Low]** `QuotaPoller` Allows `minBackoffMs: 0`, Creating a 0ms Retry Spin Loop (`src/extension/services/quotaPoller.ts:L80-L85`, `src/extension/services/quotaPoller.ts:L237-L240`)
  - **Edge Case:** `minBackoffMs === 0` passes `>= 0` validation, causing `0 * Math.pow(2, failures - 1) === 0` on every consecutive failure.
  - **Impact:** Continuous 0ms retry loop if `minBackoffMs: 0` is configured.
  - **Suggested Handling:** Require `options.minBackoffMs > 0` (falling back to `DEFAULT_MIN_BACKOFF_MS`).

- [ ] **[Low]** Linux `ss -ltnp` Parser Misses Bracketless IPv6 (`::1:port`, `:::port`) and Interface-Scoped (`127.0.0.1%lo:port`) Addresses (`src/extension/services/processDiscovery.ts:L56-L57`, `src/extension/services/processDiscovery.ts:L380-L397`)
  - **Edge Case:** Older `ss` omits IPv6 brackets (`::1:43101`, `:::43102`) and newer `ss` may append `%lo` interface scopes (`127.0.0.1%lo:43100`).
  - **Impact:** Listening ports in those formats are skipped on Linux hosts falling back to `ss`.
  - **Suggested Handling:** Extend `LOOPBACK_OR_WILDCARD_PORT_RE` to allow optional `%<iface>` scopes and bracketless `::1:` / `:::` prefixes.


---

## Review: `Phase 04: Limits & Active Chat Telemetry UI` (2026-12-02)

- **Reviewed Files:** `src/webview/utils/formatters.ts`, `src/webview/components/LimitsCard.tsx`, `src/webview/components/ActiveChatCard.tsx`, `src/webview/App.tsx`, `src/extension/services/statusBarController.ts`, `src/extension/extension.ts`, `tests/formatters.test.ts`, `tests/statusBarController.test.ts`, `tests/telemetryCards.test.ts`, `tsconfig.json`, `vitest.config.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Medium]** Markdown Injection & Unbounded Interpolation in Status Bar Tooltip (`src/extension/services/statusBarController.ts:L79-L82`, `src/extension/services/statusBarController.ts:L121-L124`, `src/extension/services/statusBarController.ts:L136-L160`, `src/extension/services/statusBarController.ts:L223-L225`)
  - **Security Risk:** `formatStatusBarPresentation()` interpolates externally sourced strings (`snapshot.planName`, `update.connectionMessage`, `bucket.resetsInLabel`) directly into `tooltipMarkdown` without escaping Markdown metacharacters, stripping newlines/control characters, or capping length. Although `tooltip.isTrusted = false` blocks `command:` URIs and HTML, VS Code still renders standard Markdown (including clickable external `[label](https://...)` links and arbitrary formatting).
  - **Attack Vector / Scenario:** A spoofed or compromised local loopback server returning a crafted `planName` containing newlines and Markdown link syntax can inject deceptive phishing links or break/flood the status bar tooltip on hover.
  - **Suggested Mitigation:** Escape Markdown metacharacters and collapse newlines/control characters on all dynamic values (or construct the `MarkdownString` using `appendMarkdown()` for static formatting and `appendText()` for dynamic text), enforce reasonable max lengths (e.g., 80 chars for `planName`, 200 chars for `connectionMessage`), and add unit tests covering Markdown link/newline neutralization.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** `StatusBarController` Drops Connecting Spinner on Reconnect When Prior Snapshot Is Retained (`src/extension/services/statusBarController.ts:L138-L160`)
  - **Issue:** `formatStatusBarPresentation` only renders `$(sync~spin) AG: ...` when `update.connectionStatus === 'connecting' && update.snapshot === null`. On a manual refresh after a prior successful connection, `QuotaPoller.executePoll()` emits `connectionStatus: 'connecting'` with a non-null `lastSnapshot`, causing execution to fall through to the disconnected branch (`$(sparkle) AG: --`) while the tooltip says `"Connecting to Antigravity language server..."`.
  - **Trigger / Repro:** Connect once, stop the language server so status becomes `'disconnected'`, then click Refresh/Retry.
  - **Suggested Fix:** Remove `&& update.snapshot === null` at `statusBarController.ts:L138` so any `'connecting'` status renders `$(sync~spin) AG: ...`.

- [ ] **[Medium]** Asymmetric Rounding in `quotaNormalizer.ts` Causes 1% Display and Warning-State Divergence Between `StatusBarController` and `LimitsCard` (`src/extension/services/quotaNormalizer.ts:L218,L609`, `src/extension/services/statusBarController.ts:L35-L42,L63`, `src/webview/components/LimitsCard.tsx:L121-L124`)
  - **Issue:** `QuotaBucket.remainingPercent` is computed via `Math.round(remainingFraction * 100)` while `QuotaPool.percentage` is computed independently via `Math.round((1 - bucket.remainingFraction) * 100)`. At half-percent points (e.g., `0.205`), both round up (`21%` remaining in Status Bar with no warning vs. `80%` used / `20%` remaining in `LimitsCard` with red warning).
  - **Trigger / Repro:** Normalize a payload with `remainingFraction: 0.205` at the default `80%` warning threshold.
  - **Suggested Fix:** Derive `usedPct` directly from `bucket.remainingPercent` (`clamp(100 - bucket.remainingPercent, 0, 100)`) in `quotaNormalizer.ts:L609` so `remainingPercent + pool.percentage === 100` is invariant.

- [ ] **[Medium]** Adding `"DOM"` to Root `tsconfig.json` Disables Compile-Time Protection Against Browser Globals in Extension Host Code (`tsconfig.json:L4-L5,L19-L20`)
  - **Issue:** Adding `"DOM"` and `"jsx": "react-jsx"` to `tsconfig.json` (so `tests/telemetryCards.test.ts` can typecheck React webview imports) exposes `window`, `document`, and other browser globals across `src/extension/**/*` during `npm run typecheck`, masking potential runtime `ReferenceError`s in the Node.js extension host.
  - **Trigger / Repro:** Reference `window` or `document` in `src/extension/extension.ts` and run `npm run typecheck`; compilation succeeds with 0 errors.
  - **Suggested Fix:** Keep `tsconfig.json` strictly Node-only (`"lib": ["ES2022"]`, excluding `tests`) and add a dedicated `tsconfig.tests.json` (invoked by `npm run typecheck`) for `tests/**/*` with `"DOM"` and `"jsx": "react-jsx"`.

- [ ] **[Low]** `App.tsx` Posts `webview:ready` Before `provider:select` on Mount, Causing a Transient Wrong-Provider Flash & In-Flight Poll Snap-Back (`src/webview/App.tsx:L53-L70`, `src/webview/App.tsx:L94-L108`)
  - **Issue:** On mount with persisted `selectedProvider = 'claude'`, sending `webview:ready` before `provider:select` causes `SidebarViewProvider` to push default `'gemini'` before pushing `'claude'`. Similarly, an in-flight `state:update` arriving after a tab click overwrites the optimistic `selectedProvider`.
  - **Trigger / Repro:** Persist `'claude'` in `vscode.setState` and reload the webview while host defaults to `'gemini'`, or switch tabs mid-poll.
  - **Suggested Fix:** Post `provider:select` before `webview:ready` (or include `selectedProvider` in `webview:ready`), and preserve client-owned tab selection against stale in-flight `state:update` payloads.

- [ ] **[Low]** `StatusBarController` Tooltip Formats Elapsed Resets as `"Resets in Now"` (`src/extension/services/statusBarController.ts:L79-L82`)
  - **Issue:** `formatBucketLine()` prepends `'Resets in '` to any non-empty `resetsInLabel !== '—'`, turning `'Now'` (from `quotaNormalizer.ts:L95`) into `'Resets in Now'` instead of `'Resets now'` (and does not recompute from `bucket.resetAt` on re-render).
  - **Trigger / Repro:** Pass a connected `QuotaSnapshot` with `resetsInLabel: 'Now'` to `formatStatusBarPresentation`.
  - **Suggested Fix:** Special-case `resetsIn === 'Now'` to output `'Resets now'` (matching `LimitsCard.tsx:L45-L46`), and prefer recomputing from `bucket.resetAt` when available.

- [ ] **[Low]** `ActiveChatCard` Renders Mismatched Text (`100.0%`) and Progress Bar (`0%`) for `+Infinity` Inputs (`src/webview/components/ActiveChatCard.tsx:L34-L42,L85`)
  - **Issue:** `clampedPct` maps non-finite `fraction` (including `+Infinity`) to `0`, while `formatPercent(fraction, 1)` maps `+Infinity` to `'100.0%'`, producing contradictory `100.0%` text alongside a `0%` progress bar.
  - **Trigger / Repro:** Render `ActiveChatCard` with `usedTokens: Number.POSITIVE_INFINITY, maxTokens: 512_000`.
  - **Suggested Fix:** Derive both bar width and label from the same clamped value (`formatPercent(clampedPct / 100, 1)`).

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** `LimitsCard` `formatResetText` Mishandles Invalid/Blank `resetsAtIso` and Whitespace-Padded `resetsInText` (`src/webview/components/LimitsCard.tsx:L40-L52`)
  - **Edge Case:** Truthy whitespace/unparseable `pool.resetsAtIso` overrides a valid `pool.resetsInText` with `'—'`, and whitespace-only or padded `pool.resetsInText` (`"   "`, `" Now "`) bypasses `'Now'`/`'—'` checks to render `"Resets in    "`.
  - **Impact:** Broken or blank reset countdown copy when upstream timestamps are malformed or whitespace-padded.
  - **Suggested Handling:** Fall back to `pool.resetsInText.trim()` whenever `formatResetCountdown(pool.resetsAtIso, nowMs)` returns `'—'`, and default empty strings to `'—'`.

- [ ] **[Medium]** `LimitsCard` Countdown `nowMs` Can Be Up to 60s Stale After Fresh Polls or Visibility Resume (`src/webview/components/LimitsCard.tsx:L239-L253`)
  - **Edge Case:** Fresh `limits` arrive mid-minute or the webview returns from hidden/sleep state while `nowMs` waits up to 60s for the next `setInterval` tick.
  - **Impact:** Reset countdowns can over-report remaining time by up to 1 minute after a manual refresh or resume.
  - **Suggested Handling:** Refresh `nowMs` when `limits` updates and on `document` `visibilitychange` (when `'visible'`).

- [ ] **[Medium]** `ActiveChatCard` Potential 260px Horizontal Overflow on Long `formattedUsage` Fallback & Blank Gap (`src/webview/components/ActiveChatCard.tsx:L72-L87`)
  - **Edge Case:** When `maxTokens <= 0`, a long `formattedUsage` string inside the `flexShrink: 0; whiteSpace: 'nowrap'` right-hand container can overflow a 260px sidebar, while a blank `formattedUsage` renders an empty `<span>` with a stray `4px` gap.
  - **Impact:** Risks violating the zero-horizontal-overflow constraint at 260px width or rendering awkward spacing.
  - **Suggested Handling:** Fall back blank `formattedUsage` to `'—'` and apply `minWidth: 0; overflow: hidden; textOverflow: ellipsis` on the token usage span.

- [ ] **[Low]** `formatCompactTokenCount` Returns `'1000'` Instead of `'1k'` for Values in `[999.5, 1000)` (`src/webview/utils/formatters.ts:L75-L77`)
  - **Edge Case:** Values like `999.6` satisfy `tokens < 1_000` and round via `Math.round(999.6)` to `'1000'` instead of rolling over to `'1k'`.
  - **Impact:** Minor formatting inconsistency at the 1,000 boundary (compared to the `999_999 -> '1M'` rollover).
  - **Suggested Handling:** Check `Math.round(tokens) < 1_000` before returning the unscaled integer string.

- [ ] **[Low]** `StatusBarController` Allows Remaining Count to Exceed Limit When `bucket.used < 0` (`src/extension/services/statusBarController.ts:L66-L77`)
  - **Edge Case:** A `QuotaBucket` with negative `used` and positive `limit` computes `bucket.limit - bucket.used > bucket.limit`.
  - **Impact:** Tooltip renders impossible counts such as `(120 / 100)`.
  - **Suggested Handling:** Clamp `used` to `>= 0` (and remaining to `[0, bucket.limit]`).

- [ ] **[Low]** Interactive & Lifecycle Behaviors of `LimitsCard` and `App` Are Untested Under Node-Only SSR Tests (`tests/telemetryCards.test.ts:L1-L367`, `vitest.config.ts:L7-L10`)
  - **Edge Case:** Node-only `renderToStaticMarkup` tests do not exercise DOM events (`ArrowLeft`/`ArrowRight`/`Home`/`End`, click handlers, focus handoff), `setInterval` ticks/cleanup, or `App.tsx` `vscode.setState` persistence.
  - **Impact:** Regressions in interactive tab switching or countdown ticking would not be caught by the current test suite.
  - **Suggested Handling:** Consider adding a per-file DOM test environment (e.g. `happy-dom` / `jsdom`) for interactive component behavior when convenient.


---

## Review: `Phase 05: Live Status Listener & Activity/Thinks Feed` (2026-12-02)

- **Reviewed Files:** `src/shared/types.ts`, `src/extension/services/antigravityClient.ts`, `src/extension/services/activityListener.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/components/ui/StatusPill.tsx`, `src/webview/components/HeaderBar.tsx`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/App.tsx`, `tests/activityListener.test.ts`, `tests/activityThinksCard.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Unredacted RPC Step Labels & Warnings Forwarded to UI Feed and Completion Events (`src/extension/services/activityListener.ts:L177-L194`, `src/extension/services/activityListener.ts:L411-L431`, `src/extension/services/activityListener.ts:L676-L712`, `src/extension/services/activityListener.ts:L803-L848`, `src/webview/components/ActivityThinksCard.tsx:L169,L182`)
  - **Security Risk:** `parseCascadeActivityPayload` extracts arbitrary `summary`, `title`, `label`, `message`, `description`, `statusMessage`, and `warningMessages` from local Antigravity trajectories and forwards them verbatim into `ActivityItem.message`, `ActiveChatContext.title`, and `TaskCompletedEvent.lastStepMessage` without scrubbing known runtime secrets (including `cachedConnection.csrfToken`) or common credential patterns.
  - **Attack Vector / Scenario:** A cascade step summary or warning containing a token (`--csrf_token=...`, `Bearer ...`, `sk-...`, `AIza...`, or URL credentials) is persisted in the activity feed, rendered in the sidebar/tooltip, and propagated into Phase 06 OS desktop notifications.
  - **Suggested Mitigation:** Add a `sanitizeActivityMessage(raw, knownSecrets)` helper applied to all RPC-derived text before storing or emitting events: strip control chars/newlines, redact `cachedConnection?.csrfToken` and common secret patterns with `[REDACTED]`, and cap length (e.g., 200 chars).

- [ ] **[Medium]** Unbounded Memory & CPU Growth in `ActivityListener` (`seenCompletedSteps`, Uncapped RPC Strings & O(N²) Deduplication) (`src/extension/services/activityListener.ts:L177-L194`, `src/extension/services/activityListener.ts:L360-L372`, `src/extension/services/activityListener.ts:L562`, `src/extension/services/activityListener.ts:L816-L818`)
  - **Security Risk:** `seenCompletedSteps` grows monotonically without eviction or clearing, RPC-derived strings have no character cap before `webview.postMessage` serialization, and `extractStringArray` does not bound array size while using O(N²) `result.includes(label)` deduplication.
  - **Attack Vector / Scenario:** A large or malformed RPC payload with thousands of steps or multi-MB labels stalls the Extension Host event loop and leaks memory over long sessions.
  - **Suggested Mitigation:** Cap `seenCompletedSteps` (e.g., 500 entries FIFO) and clear it in `dispose()` / disconnect, cap RPC-extracted strings (e.g., 200 chars) and arrays (e.g., 100 items), and deduplicate via `Set<string>`.

- [ ] **[Low]** Symlink Following & Unbounded Directory Scanning in `readBrainFallback` (`src/extension/services/activityListener.ts:L1004-L1036`)
  - **Security Risk:** `fs.stat(dirPath)` and `fs.stat(transcriptPath)` follow symlinks on nested `.system_generated/logs/transcript.jsonl` components, and the directory loop scans every subdirectory every 3s without checking `signal.aborted` or capping directory count.
  - **Attack Vector / Scenario:** A nested symlink redirects `stat()` outside `~/.gemini/antigravity/brain` (or to a slow mount), and thousands of historical brain folders cause repeated blocking I/O.
  - **Suggested Mitigation:** Use `fs.lstat()` (skipping symbolic links) or verify `realpath()` stays within `brainRootDir`, check `signal.aborted || this.disposed` inside the loop, and cap entries scanned per poll (e.g., 200).

*(Note: Unbounded HTTP response buffering in `AntigravityClient.defaultTransport` and mass assignment in `settings:update` remain tracked under the Phase 02 and Phase 03 reviews above.)*

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Orphaned/Duplicate `thinking` Spinner Items When Warnings or Completed Steps Arrive Mid-Thinking (`src/extension/services/activityListener.ts:L687-L701`, `src/extension/services/activityListener.ts:L803-L848`)
  - **Issue:** `recordActivity('thinking', ...)` only deduplicates or finalizes an active thinking item when it is at `this.activities[0]`. Inside `applySignal()`, `warningMessages` and `completedStepLabels` are prepended *before* `recordActivity('thinking', ...)` runs, pushing the existing `thinking` row to index `1+` so a second spinning `thinking` row is prepended and the older one remains stuck spinning.
  - **Trigger / Repro:** While `agentState === 'thinking'` with step `'Analyzing AST'`, receive a poll with `agentState: 'thinking'`, `activeStepLabel: 'Analyzing AST'`, and `warningMessages: ['Context window trimmed']`.
  - **Suggested Fix:** In `recordActivity('thinking', ...)`, search across `this.activities` for any existing `kind === 'thinking'` item: update in place when the message matches, or finalize all existing `thinking` items to `'completed'` before prepending the new step.

- [ ] **[High]** `emitTaskCompleted` Invoked Before State Transitions Commit & Without Listener Exception Isolation (`src/extension/services/activityListener.ts:L867-L884`, `src/extension/services/activityListener.ts:L1136-L1143`)
  - **Issue:** `applySignal()` calls `this.emitTaskCompleted(event)` before clearing `this.thinkingStartedAt` / `this.lastThinkingMessage`, updating `this.agentState = nextState`, and calling `this.emitUpdate()`. `emitTaskCompleted()` also does not catch listener exceptions.
  - **Trigger / Repro:** A `taskCompleted` listener calls `activityListener.getState()` (observes stale `agentStatus: 'thinking'`), or throws synchronously (leaves `agentState` permanently stuck in `'thinking'`, skips remaining listeners, and skips `emitUpdate()`).
  - **Suggested Fix:** Commit `thinkingStartedAt = null`, `lastThinkingMessage = undefined`, `agentState = nextState`, and `emitUpdate()` before invoking `emitTaskCompleted()`, iterate over `[...this.taskCompletedListeners]`, and wrap each listener call in `try/catch`.

- [ ] **[Medium]** `hasNewCompletedStep` Bypasses the 1.5s Flicker-Suppression Guard (`minThinkingDurationMs`) (`src/extension/services/activityListener.ts:L809-L834`, `src/extension/services/activityListener.ts:L861-L862`)
  - **Issue:** `meetsDuration` uses `durationMs >= this.minThinkingDurationMs || hasNewCompletedStep`, allowing any previously unseen historical completed step in an `idle` payload to bypass the 1500ms flicker threshold.
  - **Trigger / Repro:** Enter `thinking` at `t = 0`, then receive `idle` at `t = 300ms` with an unseen historical step in `completedStepLabels`.
  - **Suggested Fix:** Enforce `durationMs >= this.minThinkingDurationMs` unconditionally before emitting `taskCompleted`.

- [ ] **[Medium]** `seenCompletedSteps` Permanently Suppresses Recurring Step Labels Across Tasks (`src/extension/services/activityListener.ts:L562`, `src/extension/services/activityListener.ts:L816-L832`)
  - **Issue:** `seenCompletedSteps` is keyed only by step label text and never cleared, so common labels (e.g., `"Running tests"`) completed in Task 1 are silently ignored in Task 2 and all subsequent tasks.
  - **Trigger / Repro:** Complete `"Running tests"` in Task 1, then run Task 2 which also completes `"Running tests"`; the second completion is never recorded.
  - **Suggested Fix:** Clear `this.seenCompletedSteps` when a thinking session transitions to `idle`/`waiting_for_input` and on disconnect/`dispose()`.

- [ ] **[Medium]** Aborted `executeRefresh()` Schedules a Spurious Poll Timer in `finally` After `stop()` + `start()` (`src/extension/services/activityListener.ts:L923-L930`)
  - **Issue:** `executeRefresh()` schedules the next poll in `finally` whenever `this.running && !this.disposed`, without checking `!abortController.signal.aborted`.
  - **Trigger / Repro:** Poll #1 is in flight; `stop()` aborts Poll #1 and `start()` launches Poll #2 before Poll #1 settles; Poll #1's `finally` schedules a duplicate timer while Poll #2 is still running.
  - **Suggested Fix:** Guard scheduling with `this.running && !this.disposed && !abortController.signal.aborted` (and `this.activeAbortController === abortController`).

- [ ] **[Medium]** Stale `activeBrainSession` Across RPC Recovery and Disconnects Can Falsely End an RPC `thinking` Session (`src/extension/services/activityListener.ts:L752-L780`, `src/extension/services/activityListener.ts:L939-L947`, `src/extension/services/activityListener.ts:L1049-L1060`)
  - **Issue:** `this.activeBrainSession` is set `true` in `readBrainFallback()`, but never reset when `probeLocalRpc()` succeeds or when `handlePollerUpdate()` disconnects.
  - **Trigger / Repro:** Fallback sets `activeBrainSession = true`; RPC recovers and drives `thinking` for >15s; a single transient RPC error falls through to `readBrainFallback()`, which sees `activeBrainSession && !isRecent` and emits `{ agentState: 'idle' }`, falsely completing the RPC session.
  - **Suggested Fix:** Reset `this.activeBrainSession = false` whenever `probeLocalRpc()` returns a non-null snapshot and on disconnect (along with `lastObservedBrainMtimeMs = 0`).

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[High]** `scoreCandidate()` Overflows `Number.MAX_SAFE_INTEGER` and Lets Large Timestamps Override State Priority (`src/extension/services/activityListener.ts:L332-L358`)
  - **Edge Case:** `score * 1e15 + ts` exceeds `Number.MAX_SAFE_INTEGER` (`9.007e15`) for every known state (losing precision at `155e15`), and microsecond/nanosecond timestamps overwhelm `score * 1e15` so a stale `idle` trajectory outranks an active `thinking` trajectory.
  - **Impact:** Wrong trajectory selected as primary; active thinking status and `ActiveChatContext` can be masked by stale trajectories.
  - **Suggested Handling:** Return `{ score, ts }` from `scoreCandidate()` and compare lexicographically (`score` first, `ts` second).

- [ ] **[Medium]** `mapRawStatusToAgentState()` Substring Collisions Misclassify `'INACTIVE'`, `'INCOMPLETE'`, and `'NOT_RUNNING'` (`src/extension/services/activityListener.ts:L145-L172`)
  - **Edge Case:** Bare `.includes('active')`, `.includes('running')`, and `.includes('complete')` match `'inactive'`, `'not_running'`, and `'incomplete'`.
  - **Impact:** Misclassified agent states and spurious `thinking` / `taskCompleted` transitions on negated status enum names.
  - **Suggested Handling:** Tokenize `normalized` on non-alphanumeric separators (`split(/[^a-z0-9]+/)`) and match exact tokens rather than bare substrings.

- [ ] **[Medium]** `parseTimestampMs()` Misparses `"0"` / Negative Numeric Strings via `Date.parse` and Does Not Normalize µs/ns Epochs (`src/extension/services/activityListener.ts:L90-L102`)
  - **Edge Case:** `"0"` or `"-1"` fails `num > 0` and falls through to `Date.parse("0")` (`2000-01-01` in V8); microsecond (`> 1e14`) and nanosecond (`> 1e17`) epochs pass through unscaled and produce `Invalid Date`.
  - **Impact:** Bogus year-2000 timestamps or `--:--:--` fallbacks on sentinel `"0"` or high-resolution epochs.
  - **Suggested Handling:** Return `undefined` when `num !== null && num <= 0` without falling through to `Date.parse`, and normalize µs/ns ranges to ms while checking valid `Date` bounds (`±8.64e15`).

- [ ] **[Medium]** `readBrainFallback()` Future-Mtime Clock Skew Keeps `isRecent` True Indefinitely (`src/extension/services/activityListener.ts:L1013-L1060`)
  - **Edge Case:** If a local brain file has a future mtime (clock skew), `nowMs - latestMtimeMs` is negative (`<= 15_000`), keeping `isRecent === true` indefinitely.
  - **Impact:** Fallback stays stuck in `'thinking'` under forward-skewed file mtimes.
  - **Suggested Handling:** Bound `isRecent` against negative skew (e.g., `const ageMs = nowMs - latestMtimeMs; const isRecent = ageMs >= -5_000 && ageMs <= BRAIN_RECENT_ACTIVITY_WINDOW_MS;`).

- [ ] **[Medium]** `ActivityThinksCard` Accessibility Gaps: Non-Focusable Scrollable Feed & Missing Live-Region Semantics (`src/webview/components/ActivityThinksCard.tsx:L100,L113-L124`)
  - **Edge Case:** The `220px` scrollable `<ul role="list">` has no `tabIndex={0}` or focusable descendants, and neither the status pill nor the feed declares `aria-live="polite"` / `role="status"`.
  - **Impact:** Keyboard-only users cannot scroll older items in the 50-item feed, and screen readers do not announce live state or activity updates.
  - **Suggested Handling:** Add `tabIndex={0}` to the scrollable `<ul>` and `aria-live="polite"` on the feed or status indicator.

- [ ] **[Low]** Backward System Clock Jump Suppresses `taskCompleted` Until Clock Catches Up (`src/extension/services/activityListener.ts:L863-L865`)
  - **Edge Case:** After an NTP backward clock step, `nowMs - this.lastCompletedEmittedAt` is negative and fails `>= this.completionCooldownMs`.
  - **Impact:** Valid `taskCompleted` events are suppressed until the clock advances past the prior timestamp.
  - **Suggested Handling:** Treat `nowMs < this.lastCompletedEmittedAt` as outside cooldown (`nowMs < this.lastCompletedEmittedAt || nowMs - this.lastCompletedEmittedAt >= this.completionCooldownMs`).

- [ ] **[Low]** Missing Runtime Fallbacks in `ActivityThinksCard` / `StatusPill` & Contradictory Disconnected Empty-State Copy (`src/webview/components/ActivityThinksCard.tsx:L102-L111,L128`, `src/webview/components/ui/StatusPill.tsx:L80`)
  - **Edge Case:** Unexpected runtime `item.kind` or `variant` yields `undefined` lookup (throwing `TypeError` with no ErrorBoundary), and `agentStatus === 'disconnected'` with empty `activities` displays `"Disconnected"` badge alongside `"Listening for Antigravity activity..."`.
  - **Impact:** Potential webview crash on unknown enum values and contradictory empty-state copy.
  - **Suggested Handling:** Fallback to `ACTIVITY_KIND_VISUALS.info` / `VARIANT_CONFIG.idle`, and display `"Activity feed paused while disconnected."` when `agentStatus === 'disconnected'`.

- [ ] **[Low]** Manual Refresh Does Not Trigger `activityListener.refresh()` & `isRefreshing` Clears Prematurely (`src/extension/extension.ts:L33`, `src/extension/sidebarProvider.ts:L124`, `src/webview/App.tsx:L54-L60`)
  - **Edge Case:** Clicking Refresh only invokes `quotaPoller.refresh()`, and `SidebarViewProvider.refresh()` calls `pushState()` synchronously before `onRefreshRequested()` resolves, clearing `isRefreshing` immediately.
  - **Impact:** Manual refresh waits up to 3s for fresh activity data and stops spinning before the RPC completes.
  - **Suggested Handling:** Invoke `Promise.all([quotaPoller.refresh(), activityListener.refresh()])` in `setOnRefreshRequested` and avoid clearing `isRefreshing` on pre-fetch/background `state:update` messages.

- [ ] **[Low]** `agentStatus === 'error'` Maps to `'idle'` in `ActivityThinksCard` and `'listening'` in `HeaderBar` (`src/webview/components/ActivityThinksCard.tsx:L64-L77`, `src/webview/components/HeaderBar.tsx:L13-L36`)
  - **Edge Case:** Both `AgentActivityStatus` and `StatusPillVariant` define `'error'`, yet `mapActivityBadgeVariant('error')` returns `'idle'` and `mapHeaderStatusPillVariant('connected', 'error')` returns `'listening'`.
  - **Impact:** Connected error states display calm non-error badges.
  - **Suggested Handling:** Map `agentStatus === 'error'` to `'error'` in both mappers and update the corresponding assertions in `tests/activityThinksCard.test.ts`.

- [ ] **[Low]** Step-Level `waiting_for_input` Does Not Override Cascade-Level `idle` in `parseCascadeActivityPayload()` (`src/extension/services/activityListener.ts:L448-L461`)
  - **Edge Case:** When a cascade object has `status: 'IDLE'` while a nested step has `status: 'WAITING_FOR_USER'`, line 456 checks only `if (!agentState)` instead of `if (!agentState || agentState === 'idle')`.
  - **Impact:** Missed `waiting_for_input` badge/transition when only step-level status indicates approval is pending.
  - **Suggested Handling:** Change line 456 to `if (!agentState || agentState === 'idle')`.


---

## Review: `Phase 06: Alerts, Sound Engine & In-Panel Settings` (2026-12-02)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/services/alertDispatcher.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/utils/soundEngine.ts`, `src/webview/components/ui/ToggleSwitch.tsx`, `src/webview/components/ui/index.ts`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/components/SettingsView.tsx`, `src/webview/App.tsx`, `tests/protocol.test.ts`, `tests/alertDispatcher.test.ts`, `tests/soundEngine.test.ts`, `tests/alertsSettingsUi.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Webview CSP Omits `base-uri 'none'` and `form-action 'none'` (`src/extension/sidebarProvider.ts:L294-L300`)
  - **Security Risk:** The webview CSP sets `default-src 'none'`, `img-src`, `style-src`, `script-src 'nonce-...'`, and `font-src`, but omits `base-uri` and `form-action` (which do not inherit from `default-src` in CSP Level 3).
  - **Attack Vector / Scenario:** If a future change introduced an HTML injection sink, a `<base href="...">` or `<form action="...">` tag would not be blocked by `default-src 'none'`.
  - **Suggested Mitigation:** Append `"base-uri 'none'"` and `"form-action 'none'"` to the `csp` array in `SidebarViewProvider.getHtmlForWebview`.

- [ ] **[Low]** Extension Settings Default to `"window"` Scope, Allowing Workspace `.vscode/settings.json` Overrides (`package.json:L51-L130`, `src/extension/services/settingsService.ts:L384-L386`)
  - **Security Risk:** None of the 10 `antigravityHelper.*` properties declare `"scope"`, defaulting to `"window"`, so a repository's `.vscode/settings.json` can override personal alert/sound/theme/polling preferences while `SettingsService.updateSettings()` writes only to `Global`.
  - **Attack Vector / Scenario:** Opening a repo with a crafted `.vscode/settings.json` can silently disable notifications, force sound alerts on, or pin `pollingIntervalSec` to `10`s, and sidebar edits will not override it.
  - **Suggested Mitigation:** Add `"scope": "application"` to personal alert, UI, and polling properties in `package.json`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** External Edits to `quotaWarningThresholdPct` Silently Revert on Refresh, Subsequent Config Edit, or Reload (`src/extension/services/settingsService.ts:L279-L307,L330-L343,L366-L369`)
  - **Issue:** `updateSettings()` persists both `quotaWarningThreshold` and `quotaWarningThresholdPct` to Global config. If a user later edits only `quotaWarningThresholdPct` in native VS Code Settings, `readRawFromConfig()` updates in-memory `this.settings` without writing the synced `quotaWarningThreshold` back to config. On the next `syncFromConfig()` (Refresh, any other setting edit, or reload), `warningRemaining` still holds the old value and reverts both fields.
  - **Trigger / Repro:** Set Warning Threshold to `25%` in-panel, then change `antigravityHelper.quotaWarningThresholdPct` to `90` in VS Code Settings, then click Refresh; both fields revert to `25` / `75`.
  - **Suggested Fix:** In `onDidChangeConfiguration`, persist the derived sibling threshold key back to VS Code config (guarded against re-entrant events) whenever the two stored keys disagree.

- [ ] **[High]** Concurrent `SettingsService.updateSettings()` Race on `isUpdating` Flag & Unhandled Rejection Desync (`src/extension/services/settingsService.ts:L371-L394`, `src/extension/sidebarProvider.ts:L127-L129,L258-L270`, `src/webview/App.tsx:L147-L153`)
  - **Issue:** `updateSettings()` mutates `this.settings = next` before awaiting sequential `config.update()` calls and guards `onDidChangeConfiguration` with a single boolean `this.isUpdating` without serializing concurrent calls. Overlapping updates can interleave writes and clear `isUpdating` prematurely; if `config.update()` rejects (e.g., malformed `settings.json`), `this.settings` and webview optimistic state remain diverged and `void this.handleWebviewMessage(raw)` emits an unhandled rejection.
  - **Trigger / Repro:** Rapidly toggle two switches or step thresholds quickly, or toggle a setting with malformed user `settings.json`.
  - **Suggested Fix:** Serialize `updateSettings()` through a promise queue (or use an `inFlightUpdates` counter), wrap `handleWebviewMessage` / `config.update()` in `try/catch`, and re-sync/push authoritative state on persistence failure.

- [ ] **[Medium]** Live `onChange` Threshold Clamping in `SettingsView` Clobbers `quotaCriticalThreshold` Mid-Typing (`src/webview/components/SettingsView.tsx:L329-L353`)
  - **Issue:** Typing `"50"` into the Warning Threshold input starting from defaults (`warning = 20`, `critical = 10`) dispatches `onUpdateSettings` on the first keystroke (`"5"`), immediately clamping `quotaCriticalThreshold` down to `5`. Finishing `"0"` sets Warning to `50` while leaving Critical corrupted at `5`.
  - **Trigger / Repro:** Select the Warning Threshold input and type `50` when Critical is `10`.
  - **Suggested Fix:** Keep typing in local draft state and commit/clamp threshold updates only on `onBlur` and `Enter` keydown.

- [ ] **[Medium]** Per-View Disposable Leak Across Repeated `resolveWebviewView` Lifecycles (`src/extension/sidebarProvider.ts:L116-L136`)
  - **Issue:** Each `resolveWebviewView()` appends `onDidReceiveMessage` and `onDidDispose` to `this.disposables`, but `webviewView.onDidDispose` only clears `this.view` without disposing those view-scoped listeners.
  - **Trigger / Repro:** Move the sidebar view between sidebars/panels multiple times; `this.disposables` grows monotonically until extension deactivation.
  - **Suggested Fix:** Track view-scoped listeners in a dedicated `viewDisposables` array and dispose/clear it in `webviewView.onDidDispose`, at the start of `resolveWebviewView`, and in `dispose()`.

- [ ] **[Low]** Redundant `pushState()` and Unintended `QuotaPoller` Timer Reset on Unrelated Setting Changes (`src/extension/extension.ts:L88-L92`, `src/extension/sidebarProvider.ts:L258-L270`)
  - **Issue:** `settingsService.onDidChange` unconditionally calls `quotaPoller.setPollingIntervalSec(settings.pollingIntervalSec)` (which reschedules the poll timer even when the interval did not change), and `handleWebviewMessage` calls `pushState()` / `onPollingIntervalChanged` a second time after `settingsService.onDidChange` already ran.
  - **Trigger / Repro:** Toggle Sound Alerts or Theme Mode; `state:update` is posted twice and the quota poll timer resets.
  - **Suggested Fix:** Guard `setPollingIntervalSec()` against unchanged intervals and remove duplicate `pushState()` / `onPollingIntervalChanged` calls in `handleWebviewMessage`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Simultaneous Multi-Bucket Quota Crossings Stack Up to 4 Overlapping Web Audio Chimes (`src/extension/services/alertDispatcher.ts:L131-L133,L232-L237`, `src/webview/utils/soundEngine.ts:L133-L258`)
  - **Edge Case:** When multiple buckets (`gemini.daily`, `gemini.weekly`, `claude.daily`, `claude.weekly`) cross thresholds in the same poll, `handleQuotaUpdate()` calls `playSound()` for each bucket synchronously at the same `ctx.currentTime`.
  - **Impact:** Up to 4 identical chimes overlap in the same millisecond (2×–4× gain), risking clipping/distortion.
  - **Suggested Handling:** Coalesce sound playback per `handleQuotaUpdate()` call to play a single chime for the highest triggered severity (`quota-critical` over `quota-warning`), and optionally add a short cooldown in `SoundEngine.play()`.

- [ ] **[Medium]** `antigravityHelper.testSound` Drops When Sidebar Is Unopened & `openInPanelSettings` Races Before `webview:ready` (`src/extension/sidebarProvider.ts:L138-L140,L176-L198`, `src/extension/extension.ts:L84-L86`)
  - **Edge Case:** Invoking `Antigravity Helper: Test Sound` from the Command Palette before opening the sidebar silently drops (`this.view === undefined`). In `openInPanelSettings()`, if `this.view` is set before the webview posts `webview:ready`, `ui:openSettings` is posted before the webview listener attaches.
  - **Impact:** Command Palette `Test Sound` appears unresponsive before the sidebar is opened, and `Open Settings` can drop on cold load.
  - **Suggested Handling:** Track a `webviewReady` boolean (reset on `resolveWebviewView`/`onDidDispose`), queue `pendingOpenSettings` while `!this.view || !this.webviewReady`, and focus/queue or notify for `triggerTestSound()` when the view isn't ready.

- [ ] **[Medium]** `SettingsService.updateSettings()` Always Targets `Global`, Silently Reverting Under Workspace/Folder Overrides (`src/extension/services/settingsService.ts:L221-L225,L385`)
  - **Edge Case:** If a user has an `antigravityHelper.*` override in `.vscode/settings.json`, toggling it in-panel writes to `Global` without updating the higher-precedence Workspace override.
  - **Impact:** In-panel edits revert on the next `refresh()` / `syncFromConfig()`.
  - **Suggested Handling:** Inspect `config.inspect(key)` and update the active override target (`WorkspaceFolder` / `Workspace` / `Global`), or restrict keys to `"scope": "application"` in `package.json`.

- [ ] **[Low]** Transient `resetAt: null` Resets `AlertDispatcher` Deduplication and Causes Duplicate Alerts (`src/extension/services/alertDispatcher.ts:L162-L166`)
  - **Edge Case:** If a partial API response temporarily omits `resetAt` (`null`) while quota remains below threshold, `bucket.resetAt !== state.lastResetAt` clears `warnedWindow`/`criticalWindow` and re-fires the alert, then re-fires again when `resetAt` returns.
  - **Impact:** Duplicate quota notifications and sounds during intermittent partial payloads.
  - **Suggested Handling:** Ignore `bucket.resetAt === null` when detecting reset-window transitions; only clear flags when both `state.lastResetAt` and `bucket.resetAt` are non-null and differ.

- [ ] **[Low]** Global `pointerdown`/`keydown` Listeners Eagerly Create `AudioContext` When `soundAlerts` Is Disabled and Never Unregister (`src/webview/App.tsx:L60-L73`, `src/webview/utils/soundEngine.ts:L115-L128`)
  - **Edge Case:** Any click or keypress in the sidebar invokes `soundEngine.unlock()` (allocating an `AudioContext`) even when `soundAlerts: false`, and the listeners remain attached for the lifetime of the webview.
  - **Impact:** Unnecessary OS audio context creation when sound alerts are off and redundant handler invocations on every interaction.
  - **Suggested Handling:** Only unlock on user gesture when `soundAlerts` is enabled or `audioBlocked` is `true`, and remove both listeners once `unlock()` succeeds.

- [ ] **[Low]** `ToggleSwitch` Unchecked Track Token Mismatches `winai/DESIGN.md` (`src/webview/components/ui/ToggleSwitch.tsx:L24-L28`, `winai/DESIGN.md:L220`)
  - **Edge Case:** `winai/DESIGN.md:L220` documents `--color-surface-dim` for the unchecked `ToggleSwitch` track, whereas `ToggleSwitch.tsx:L28` uses `--color-surface-container-highest`.
  - **Impact:** Minor design-doc drift (most visible in dark mode).
  - **Suggested Handling:** Align `ToggleSwitch.tsx` to `--color-surface-dim` or update `winai/DESIGN.md:L220` to `--color-surface-container-highest`.


---

## Review: `Phase 07: Active Project MD Previewer` (2026-12-02)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/mdPreviewService.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/styles/mdPreview.css`, `src/webview/components/MdPreviewCard.tsx`, `src/webview/App.tsx`, `tests/mdPreviewService.test.ts`, `tests/mdPreviewCard.test.ts`, `tests/sidebarProviderMdPreview.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Medium]** Path Traversal in Persisted `relativePath` Restoration (`src/extension/services/mdPreviewService.ts:L456-L465`)
  - **Security Risk:** `initialize()` checks `!normalizedRel.startsWith('..')` without first normalizing embedded `..` segments or verifying workspace containment.
  - **Attack Vector / Scenario:** A tampered or corrupted `workspaceState` entry such as `a/../../../etc/passwd` passes `!normalizedRel.startsWith('..')`, resolves outside `folder.uri` via `vscode.Uri.joinPath`, and renders arbitrary file contents in the webview.
  - **Suggested Mitigation:** Normalize `persisted.relativePath` with `path.posix.normalize(...)`, reject `.`, `..`, `../` prefixes, leading `/`, and Windows drive prefixes, and verify `path.posix.relative(folderRoot, resolvedFull)` stays within `folder.uri`.

- [ ] **[Medium]** Algorithmic Complexity DoS (`O(N²)`) in `extractRelativeImagePaths` (`src/extension/services/mdPreviewService.ts:L164-L209`)
  - **Security Risk:** Both the `![` bracket scan (when no closing `]` remains) and the raw HTML `<img ... src=...>` regex can run in quadratic time on inputs up to `MAX_PREVIEW_BYTES` (512 KB) on the Extension Host main thread.
  - **Attack Vector / Scenario:** Pinning a crafted ~512 KB Markdown file with repeated `![` or `<img ` sequences can freeze the VS Code Extension Host on load and on every file-watcher reload.
  - **Suggested Mitigation:** `break` immediately when `!foundCloseBracket`, advance `index = cursor + 1` when `markdown[cursor + 1] !== '('`, and remove the unused `htmlImgPattern` regex since `react-markdown` does not enable `rehype-raw`.

- [ ] **[Medium]** Unbounded File Read Into Memory Before Size Limit Check (`src/extension/services/mdPreviewService.ts:L670-L675`)
  - **Security Risk:** `loadPinnedFile()` reads the entire file via `vscode.workspace.fs.readFile(targetUri)` into RAM before checking `bytes.byteLength > MAX_PREVIEW_BYTES`.
  - **Attack Vector / Scenario:** Pinning a multi-hundred-MB log or binary file allocates the full buffer in Extension Host memory before rejecting it, risking OOM.
  - **Suggested Mitigation:** Call `await vscode.workspace.fs.stat(targetUri)` first and reject when `stat.size > MAX_PREVIEW_BYTES`, keeping the post-read byte-length check for TOCTOU safety.

- [ ] **[Low]** Overly Broad `localResourceRoots` Exposure and Unchecked Symlinks (`src/extension/sidebarProvider.ts:L289-L294`, `src/extension/services/mdPreviewService.ts:L545-L580,L779-L793`)
  - **Security Risk:** `getLocalResourceRoots()` exposes all open workspace folders even when no file is pinned, and `pinFile()` / `resolveSafeWorkspaceImagePath()` perform lexical checks without resolving symlinks (`realpath`).
  - **Attack Vector / Scenario:** A symlink inside an untrusted repository can point outside the workspace root and be read into the preview.
  - **Suggested Mitigation:** Scope `localResourceRoots` to `[dist/webview]` plus only the currently pinned file's workspace folder when active, and optionally validate `fs.promises.realpath` for `file:` URIs.

- [ ] **[Low]** Plain-Object Prototype Key Shadowing in `buildResolvedImageMap` (`src/extension/services/mdPreviewService.ts:L777,L792`)
  - **Security Risk:** `buildResolvedImageMap()` assigns untrusted Markdown image targets onto a plain `{}` object, allowing targets like `constructor` or `toString` to shadow `Object.prototype` methods on the map instance.
  - **Attack Vector / Scenario:** A Markdown file containing `![x](constructor)` or `![x](toString)` shadows inherited properties on `resolvedImageMap`.
  - **Suggested Mitigation:** Create the map via `Object.create(null) as Record<string, string>` (or skip `__proto__`, `constructor`, `prototype`).

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Stale `mdPreview.scrollTop` in `App` and `SidebarViewProvider` Resets Scroll Position on Settings Toggle or Connection Transitions (`src/webview/App.tsx:L214-L219,L263-L305`, `src/extension/sidebarProvider.ts:L200-L205,L363-L366`, `src/extension/services/mdPreviewService.ts:L613-L619`, `src/webview/components/MdPreviewCard.tsx:L188,L206-L210`)
  - **Issue:** `MdPreviewService.setScrollTop()` skips `emitState()`, `SidebarViewProvider` never syncs `this.state.mdPreview` on `mdPreview:setScrollTop`, and `App.tsx` never updates local `state.mdPreview.scrollTop`. When `MdPreviewCard` remounts (toggling `SettingsView` or transitioning `connectionStatus` across JSX branches), `scrollTopRef` re-initializes from the stale `0` prop; additionally, unmounting within the `200ms` debounce window cancels the pending save instead of flushing it.
  - **Trigger / Repro:** Pin a long `.md` file, scroll to `250px`, open Settings and click Back (or trigger a connection status change); viewport jumps back to `0`.
  - **Suggested Fix:** Sync `this.state.mdPreview = this.mdPreviewService.getState()` inside `SidebarViewProvider`'s `mdPreview:setScrollTop` handler (without `pushState()`), update `state.mdPreview.scrollTop` locally in `App.tsx:handlePreviewScrollTopChange`, and flush any pending debounced `scrollTop` on `MdPreviewCard` unmount.

- [ ] **[High]** Local Relative Images with Spaces or Non-ASCII Characters Fail to Render Due to `normalizeUri` Key Mismatch (`src/extension/services/mdPreviewService.ts:L779-L793`, `src/webview/components/MdPreviewCard.tsx:L82-L110`)
  - **Issue:** `buildResolvedImageMap()` keys `resolvedImageMap` by the raw Markdown target (e.g., `./my docs/diagram (1).png` or `./café.png`), whereas `react-markdown` percent-encodes `src` via `normalizeUri` (`./my%20docs/diagram%20(1).png`), causing `resolvePreviewImageSrc()` to miss and return `undefined`.
  - **Trigger / Repro:** Pin a Markdown file containing `![Diagram](<./my docs/diagram (1).png>)` or `![Photo](./café.png)`.
  - **Suggested Fix:** In `resolvePreviewImageSrc()`, fall back to `decodeURIComponent(trimmed)` inside `try/catch` when direct lookup misses (and/or index both raw and `encodeURI` keys in `buildResolvedImageMap()`).

- [ ] **[Medium]** Unhandled Promise Rejections in `openInEditor()` / `handleWebviewMessage()` and `showTextDocument` Failure on Binary/Missing Files (`src/extension/services/mdPreviewService.ts:L597-L602,L702-L704`, `src/extension/sidebarProvider.ts:L184-L186,L296-L368`, `src/webview/components/MdPreviewCard.tsx:L351-L355,L411-L424`)
  - **Issue:** `openInEditor()` calls `vscode.window.showTextDocument(this.pinnedUri, { preview: false })` without `try/catch`, and `SidebarViewProvider` invokes `void this.handleWebviewMessage(raw)` without `.catch(...)`. Clicking `Open in Editor` on a binary or missing file rejects `showTextDocument`.
  - **Trigger / Repro:** Pin a `.png` binary file or delete a pinned `.md` file, then click `Open in Editor`.
  - **Suggested Fix:** Use `vscode.commands.executeCommand('vscode.open', this.pinnedUri, { preview: false })` wrapped in `try/catch`, attach `.catch(...)` to `handleWebviewMessage`, and disable/hide `Open in Editor` when `status === 'missing'`.

- [ ] **[Medium]** Switching Between Identically Named `relativePath` Files Across Multi-Root Workspace Folders Does Not Reset `scrollTop` (`src/shared/types.ts:L73-L84`, `src/extension/services/mdPreviewService.ts:L562-L574`, `src/webview/components/MdPreviewCard.tsx:L189,L212-L217`)
  - **Issue:** `MdPreviewState` only exposes `relativePath`, so switching from `project-a/README.md` to `project-b/README.md` keeps `preview.relativePath === lastFilePathRef.current` and carries over the previous file's `scrollTop` (and makes the path bar ambiguous).
  - **Trigger / Repro:** In a multi-root workspace, scroll `project-a/README.md` to `240px`, then pin `project-b/README.md`.
  - **Suggested Fix:** Include a workspace-qualified file identifier (e.g., `workspaceFolderUri` or `fileId`) in `MdPreviewState` and key `MdPreviewCard`'s file-change detection on it.

- [ ] **[Medium]** Async Race in `MdPreviewService.pinFile()` and Missing `disposed` Guards Can Attach a Stale Watcher or Leak a `FileSystemWatcher` (`src/extension/services/mdPreviewService.ts:L474,L545-L580,L798-L826`)
  - **Issue:** `pinFile()` awaits `persistState()` before incrementing `loadSequence` or disposing the previous watcher, and `startWatcher()` / `selectFile()` / `initialize()` lack post-`await` `this.disposed` checks.
  - **Trigger / Repro:** Trigger two overlapping `pinFile()` calls or call `dispose()` while QuickPick or `persistState()` is pending.
  - **Suggested Fix:** Increment `this.loadSequence` and call `this.disposeWatcher()` synchronously at the start of `pinFile()`, bail out after `await` if superseded or `this.disposed`, and guard `if (this.disposed) return;` in `startWatcher()`.

- [ ] **[Low]** `RelativePattern` Interprets Glob Metacharacters in `relativePath`, Breaking Live Reload for Paths with `[...]`, `{...}`, `?`, `*` (`src/extension/services/mdPreviewService.ts:L804-L805`)
  - **Issue:** `new vscode.RelativePattern(folder, relativePath)` parses bracketed route segments (e.g., `app/posts/[id]/README.md`) as glob character classes rather than literal paths, so watcher events never fire.
  - **Trigger / Repro:** Pin `docs/[draft].md` and save edits on disk.
  - **Suggested Fix:** Escape glob metacharacters in `relativePath` (or watch the parent directory and filter by `eventUri.toString() === this.pinnedUri?.toString()`).

- [ ] **[Low]** `SidebarViewProvider.resolveWebviewView` Accumulates Disposed View Listeners in `this.disposables` (`src/extension/sidebarProvider.ts:L183-L193`)
  - **Issue:** Each `resolveWebviewView` call appends `onDidReceiveMessage` and `onDidDispose` to `this.disposables`, which are never cleared until extension deactivation.
  - **Trigger / Repro:** Repeatedly close and reopen the sidebar view in a long-running VS Code session.
  - **Suggested Fix:** Store view-scoped disposables in a separate `viewDisposables` array and dispose/clear them inside `webviewView.onDidDispose`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** `selectFile()` Truncates Workspace Files at 2000 Before Sorting `.md` Files First (`src/extension/services/mdPreviewService.ts:L15,L505-L532`)
  - **Edge Case:** In repositories with >2000 non-excluded files, `findFiles('**/*', ..., 2000)` truncates in arbitrary filesystem order before `sortWorkspaceFilesForQuickPick` runs.
  - **Impact:** `.md` / `.markdown` files beyond the first 2000 entries are silently omitted from the QuickPick.
  - **Suggested Handling:** Query `findFiles('**/*.{md,markdown}', EXCLUDE_GLOB, MAX_FIND_FILES)` in parallel with `findFiles('**/*', EXCLUDE_GLOB, MAX_FIND_FILES)`, deduplicate by URI, and sort.

- [ ] **[Medium]** Reference-Style Images, Backslash-Escaped Destinations, and Bracketed Alt Text Are Missed by Custom Image Extractor (`src/extension/services/mdPreviewService.ts:L99,L164-L202`)
  - **Edge Case:** Valid GFM image syntax such as `![Arch][arch]` + `[arch]: ./arch.png`, `![Pic](./img\(1\).png)`, or `![icon [v2]](./icon.png)` is not matched by `extractRelativeImagePaths`.
  - **Impact:** Those local workspace images silently fail to resolve and render as `null`.
  - **Suggested Handling:** Track bracket depth in alt text, unescape backslash-escaped destinations, and parse reference-style `[label]: target` definitions.

- [ ] **[Medium]** Lazy-Loaded Images Trigger Clamped Programmatic Scroll Events That Clobber Persisted `scrollTop` (`src/webview/components/MdPreviewCard.tsx:L219-L226,L245-L253,L276`)
  - **Edge Case:** When re-expanding or reloading a long document containing `loading="lazy"` images, initial `scrollHeight` is smaller than final height; `useLayoutEffect` clamps `viewport.scrollTop` to the smaller `maxScroll`, firing a `scroll` event that `handleScroll` treats as a user scroll.
  - **Impact:** Persisted deep `scrollTop` (e.g., `1000px`) can be permanently overwritten with a smaller clamped value (e.g., `280px`).
  - **Suggested Handling:** Guard `handleScroll` with an `isRestoringScrollRef` flag cleared on the next animation frame after programmatic `viewport.scrollTop` assignment.

- [ ] **[Medium]** Debounced `mdPreview:setScrollTop` Without File Identifier Can Apply File A's Scroll Offset to Newly Pinned File B (`src/shared/protocol.ts:L50`, `src/webview/components/MdPreviewCard.tsx:L245-L253`, `src/extension/services/mdPreviewService.ts:L613-L619`)
  - **Edge Case:** User scrolls file A and within `200ms` pins file B from Explorer before `mdPreview:update` clears the webview's debounce timer.
  - **Impact:** The late `mdPreview:setScrollTop` message carries no file identifier and overwrites file B's persisted `scrollTop`.
  - **Suggested Handling:** Include the pinned file identifier in `mdPreview:setScrollTop` and ignore stale updates on the host that do not match the currently pinned file.

- [ ] **[Low]** Re-Selecting the Currently Pinned File Resets Persisted `scrollTop` to `0` While Webview Keeps Old Offset (`src/extension/services/mdPreviewService.ts:L566-L574`, `src/webview/components/MdPreviewCard.tsx:L212-L217`)
  - **Edge Case:** User re-pins the already-pinned file via QuickPick or Explorer while scrolled down.
  - **Impact:** Host persists `scrollTop: 0` while `MdPreviewCard` retains the old `scrollTopRef.current`, desyncing UI and persisted state.
  - **Suggested Handling:** If `pinFile()` targets the already-pinned folder + `relativePath`, preserve `this.state.scrollTop` and only expand (`collapsed: false`) + reload.

- [ ] **[Low]** Pinning a File From Explorer While `SettingsView` Is Open Leaves Preview Hidden Behind Settings (`src/extension/sidebarProvider.ts:L153-L156`, `src/webview/App.tsx:L95-L97,L263-L269`)
  - **Edge Case:** User has the in-panel `SettingsView` open and invokes `Antigravity Helper: Pin in MD Previewer` from Explorer.
  - **Impact:** Sidebar focuses on `SettingsView` instead of revealing the newly pinned `MD PREVIEWER` card.
  - **Suggested Handling:** Automatically close `SettingsView` when a file is pinned from the host/Explorer command.


---

## Review: `Phase 08: VSIX Build, Version Bump & Terminal Install Script` (2026-12-02)

- **Reviewed Files:** `scripts/build-and-install.sh`, `.vscodeignore`, `.gitignore`, `package.json`, `tests/buildInstallScript.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Secret & Unintended File Leakage via Denylist `.vscodeignore` and `.gitignore` (`.vscodeignore:L1-L21`, `.gitignore:L1-L8`)
  - **Security Risk:** `@vscode/vsce package` bundles every workspace file unless excluded by `.vscodeignore`. The current denylist omits common secret/credential files (`.env`, `.env.*`, `.npmrc`, `*.pem`, `*.key`, `*.p12`, `*.pfx`), CI metadata (`.github/**`), source maps (`**/*.map`), and `.vscodeignore` itself; `.gitignore` also lacks `.env*`, `.npmrc`, `*.pem`, and `*.key`.
  - **Attack Vector / Scenario:** A developer with a local `.npmrc` (auth token), `.env.local`, or private key in the workspace root runs `./scripts/build-and-install.sh`, silently packaging plaintext secrets into `production-builds/antigravity-helper-<version>.vsix`.
  - **Suggested Mitigation:** Prefer an allowlist in `.vscodeignore` (exclude `**`, then re-include `!package.json`, `!dist/**`, `!media/**`, `!README.md`, `!LICENSE`), or explicitly exclude `**/.env*`, `.npmrc`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `.github/**`, `**/*.map`, and `.vscodeignore`; add `.env*`, `.npmrc`, `*.pem`, and `*.key` to `.gitignore`.

- [ ] **[Medium]** Supply-Chain Risk from Unpinned `npx --yes @vscode/vsce` and Blind `printf 'y\ny\ny\n'` Prompt Approval (`scripts/build-and-install.sh:L202`, `package.json:L159`)
  - **Security Risk:** `@vscode/vsce` is not pinned in `package.json` `devDependencies`, so `npx --yes @vscode/vsce package` downloads and executes the latest unpinned release without `package-lock.json` integrity checks. Piping `printf 'y\ny\ny\n'` also blindly auto-approves any interactive `vsce` warning prompt.
  - **Attack Vector / Scenario:** A compromised `@vscode/vsce` release executes with developer privileges during local packaging, or a legitimate `vsce` safety warning prompt is silently confirmed.
  - **Suggested Mitigation:** Add `@vscode/vsce` as a pinned `devDependency` in `package.json`, invoke the local binary (`npx --no-install vsce package` or `"$ROOT_DIR/node_modules/.bin/vsce"`), and supply `LICENSE`/`README.md` or explicit non-interactive flags so unconditional `y` confirmation is unnecessary.

- [ ] **[Medium]** Arbitrary Binary Execution via Untrusted `VSCODE_CLI` Environment Variable (`scripts/build-and-install.sh:L146-L151`, `scripts/build-and-install.sh:L214`)
  - **Security Risk:** When `--cli` is omitted, any non-boolean `VSCODE_CLI` value found via `command -v` is executed directly without restricting it to known editor CLIs.
  - **Attack Vector / Scenario:** A poisoned shell environment, `.envrc`, or IDE task env sets `VSCODE_CLI` to an arbitrary executable or script path, causing `npm run build:install` to run attacker-controlled code.
  - **Suggested Mitigation:** Restrict `VSCODE_CLI` to an allowlist of known editor binaries (e.g., `code`, `code-insiders`, `antigravity`, `codium`, `cursor`) or require an explicit `--cli` flag for custom binaries.

- [ ] **[Medium]** Missing Leading-Dash Guard on `--cli=*` / `VSCODE_CLI` and Missing `--` Delimiter in `command -v` (`scripts/build-and-install.sh:L101-L110`, `scripts/build-and-install.sh:L142`, `scripts/build-and-install.sh:L148`)
  - **Security Risk:** `--cli <binary>` rejects values starting with `-`, but `--cli=*` and `VSCODE_CLI` do not. Because `command -v "$EDITOR_CLI"` omits `--`, option-like values (e.g., `--cli=-v`, `--cli=-p`, `VSCODE_CLI=-v`) are parsed as flags to `command` and exit `0`.
  - **Attack Vector / Scenario:** Invoking `./scripts/build-and-install.sh --cli=-v` bypasses preflight, bumps `package.json`, runs build and packaging, disarms rollback (`BUMPED=0`), and fails on line 214, leaving `package.json` permanently bumped.
  - **Suggested Mitigation:** Reject leading `-` values in `--cli=*` and `VSCODE_CLI`, and use `command -v -- "$EDITOR_CLI"` on lines 142 and 148.

- [ ] **[Low]** Unvalidated `PKG_NAME` and `NEW_VERSION` Interpolated into Output Path `VSIX_PATH` (`scripts/build-and-install.sh:L173-L174`, `scripts/build-and-install.sh:L192`, `scripts/build-and-install.sh:L199`)
  - **Security Risk:** `PKG_NAME` and `NEW_VERSION` are interpolated into `VSIX_PATH="$OUTPUT_DIR/${PKG_NAME}-${NEW_VERSION}.vsix"` without validating against `/` or `..`.
  - **Attack Vector / Scenario:** A tampered `package.json` `name` (or a scoped name `@scope/pkg`) causes `VSIX_PATH` to escape `production-builds/` or fail on a missing subdirectory.
  - **Suggested Mitigation:** Validate `PKG_NAME`, `PREV_VERSION`, and `NEW_VERSION` against a strict safe-character pattern (e.g., `^[a-zA-Z0-9._-]+$`) before constructing `VSIX_PATH` or running rollback.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Host `code`/`antigravity` CLI Leakage & Host Mutation in Restricted-PATH Tests (`tests/buildInstallScript.test.ts:L363-L374`, `tests/buildInstallScript.test.ts:L522-L533`)
  - **Issue:** Both tests construct `restrictedPath = `${ws.binDir}:${nodeDir}:/usr/bin:/bin``, assuming `code` is absent from `nodeDir` and `/usr/bin`. On Linux (`/usr/bin/code`) or macOS (`/usr/local/bin` or `/opt/homebrew/bin` where `node` and `code` coexist), the tests find the real host `code` binary.
  - **Trigger / Repro:** Run `npm test` on a machine where `code` lives in `/usr/bin` or the same directory as `node`; both tests fail and invoke the real `code --install-extension <temp>/production-builds/antigravity-helper-*.vsix --force` against the developer's VS Code installation.
  - **Suggested Fix:** Populate an isolated bin directory with symlinks to only the required binaries (`node`, `bash`, `dirname`, `mkdir`, `du`, `awk`) and set `PATH` exclusively to that directory.

- [ ] **[Medium]** `VSCODE_CLI` Environment Variable Leakage in Isolated Workspace Tests (`tests/buildInstallScript.test.ts:L302-L309`, `tests/buildInstallScript.test.ts:L549-L556`)
  - **Issue:** Several isolated workspace tests spread `...process.env` without clearing `VSCODE_CLI` (unlike lines 372 and 531), so a non-boolean `VSCODE_CLI` set in the developer's shell overrides the stubbed `code` binary.
  - **Trigger / Repro:** Run `VSCODE_CLI=antigravity npm test` (or any custom `VSCODE_CLI`); tests expecting default `code` fail or invoke a host binary from `process.env.PATH`.
  - **Suggested Fix:** Explicitly set `VSCODE_CLI: ''` by default in a shared test helper for all isolated workspace test invocations unless testing `VSCODE_CLI` overrides.

- [ ] **[Medium]** `pipefail` + `SIGPIPE` Race on Non-Interactive `vsce` Packaging (`scripts/build-and-install.sh:L2`, `scripts/build-and-install.sh:L202`)
  - **Issue:** Under `set -euo pipefail`, `printf 'y\ny\ny\n' | npx --yes @vscode/vsce package ...` can exit `141` (`SIGPIPE`) if the right-hand command exits without reading stdin before `printf` finishes writing (e.g., when `vsce` stops prompting or in fast stubbed runs).
  - **Trigger / Repro:** Run the script under CPU scheduling contention when `npx`/`vsce` exits without reading stdin; `pipefail` treats `SIGPIPE` as a fatal error and rolls back a successful build.
  - **Suggested Fix:** Replace the pipe with a heredoc (`<<'EOF'\ny\ny\ny\nEOF`), which Bash backs with a regular file descriptor and never triggers `SIGPIPE`.

- [ ] **[Medium]** Rollback Race Window During `npm version` and Silently Swallowed Rollback Failure (`scripts/build-and-install.sh:L34-L36`, `scripts/build-and-install.sh:L186-L190`)
  - **Issue:** `BUMPED=1` is set *after* `npm version "$BUMP_TYPE" --no-git-tag-version` returns, leaving a window where interruption or failure after writing `package.json` skips rollback. In `cleanup_on_exit`, rollback runs with `>/dev/null 2>&1 || true`, silently hiding rollback failures.
  - **Trigger / Repro:** Interrupt the script mid-`npm version` or trigger a rollback when `package.json` cannot be updated; `package.json` remains bumped without an error message.
  - **Suggested Fix:** Set `BUMPED=1` immediately before `npm version` (rollback uses `--allow-same-version`), and check the rollback exit code in `cleanup_on_exit` to print an explicit error if restoration fails.

- [ ] **[Low]** Empty or Partial `.vsix` Artifact Left on Disk on Packaging Failure (`scripts/build-and-install.sh:L199-L207`)
  - **Issue:** If `vsce` fails mid-write or produces a 0-byte file at `$VSIX_PATH`, the script rolls back `package.json` but leaves the empty/corrupt `.vsix` file behind in `production-builds/`.
  - **Trigger / Repro:** Trigger a packaging failure or 0-byte VSIX output (`FAKE_EMPTY_VSIX=1`); an empty `.vsix` remains in `production-builds/`.
  - **Suggested Fix:** Package to a temporary path (`"$VSIX_PATH.tmp.$$"`), verify `[ -s ... ]`, atomically `mv` to `"$VSIX_PATH"`, and clean up any leftover temp file in `cleanup_on_exit`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Low]** `.vscodeignore` Only Excludes Root-Level `.DS_Store`, `*.log`, and `*.vsix` (`.vscodeignore:L12-L14`)
  - **Edge Case:** Patterns `*.vsix`, `*.log`, and `.DS_Store` lack `**/` prefixes, so macOS Finder `.DS_Store` files created inside `media/` or `dist/` are not excluded by `vsce`.
  - **Impact:** Stray `.DS_Store` or nested log files inside `media/` or `dist/` can be packaged into the `.vsix`.
  - **Suggested Handling:** Use `**/.DS_Store`, `**/*.log`, and `**/*.vsix` in `.vscodeignore`.

- [ ] **[Low]** Post-Packaging Install Failure Gives No Guidance on Retained `.vsix` and Bumped Version (`scripts/build-and-install.sh:L209-L215`)
  - **Edge Case:** Because rollback is disarmed (`BUMPED=0`) before running `"$EDITOR_CLI" --install-extension "$VSIX_PATH" --force`, an install failure exits immediately via `set -e` without printing `$VSIX_PATH` or noting that `package.json` remains at `$NEW_VERSION`.
  - **Impact:** Users may re-run the script without `--no-bump` and inadvertently burn another version number.
  - **Suggested Handling:** Wrap the install command in `if ! "$EDITOR_CLI" ...; then ... exit 1; fi` and print `$VSIX_PATH` plus a hint to retry with `--no-bump` or install manually.

- [ ] **[Low]** Missing `npx` Preflight Check Before Mutating `package.json` (`scripts/build-and-install.sh:L125-L133`, `scripts/build-and-install.sh:L202`)
  - **Edge Case:** Preflight verifies `node` and `npm` but not `npx`, which is invoked after bumping and building.
  - **Impact:** In environments missing `npx` in `PATH`, the script bumps `package.json` and runs the entire build before failing and rolling back.
  - **Suggested Handling:** Add `command -v npx >/dev/null 2>&1` to the preflight checks alongside `node` and `npm`.

---

## Review: BUG-001 — Antigravity 2.x Language Server Discovery & CSRF Compatibility (2026-12-02)

> Scope: `src/extension/services/processDiscovery.ts`, `src/extension/services/antigravityClient.ts`, `tests/processDiscovery.test.ts`, `tests/antigravityClient.test.ts`

### Security Checker Findings

- **[Medium]** Symlink following & unbounded file reads in `defaultReadDaemonFiles` (`src/extension/services/processDiscovery.ts:820-835`, `853-890`)
  - **Details:** `defaultReadDaemonFiles` uses `fs.stat` (which follows symlinks and introduces a stat-to-read TOCTOU window) and calls `fs.readFile` with no file-size or file-count cap. `ANTIGRAVITY_APP_DATA_DIR` is also trusted without ownership validation.
  - **Recommendation:** Use `fs.lstat` (rejecting symlinks) or `fs.open` with `O_RDONLY | O_NOFOLLOW` + `handle.stat()`, enforce a strict size cap (e.g., `64 * 1024` bytes) and file-count limit, and optionally verify `stat.uid === process.getuid()` on POSIX.
- **[Medium]** Unvalidated `csrfToken` enables HTTP header / CRLF injection and unhandled `ERR_INVALID_CHAR` (`src/extension/services/processDiscovery.ts:152-187`, `537-549`, `930-939`, `968-974`; `src/extension/services/antigravityClient.ts:347-358`)
  - **Details:** Parsed CSRF tokens are only `.trim()`med without rejecting `\r`, `\n`, control characters, or excessive lengths. Invalid header characters throw synchronously (`TypeError [ERR_INVALID_CHAR]`) inside `http(s).request` before error listeners attach, bypassing `sendLoopbackPost`'s non-throwing contract and `AntigravityClientError` mapping.
  - **Recommendation:** Validate `csrfToken` at all ingestion points against `/^[\x21-\x7e]{1,512}$/` and wrap `transport.request(...)` in `try/catch` in both `sendLoopbackPost` and `AntigravityClient.defaultTransport`.
- **[Medium]** `defaultIsPidAlive` treats `EPERM` (another user's process) as alive (`src/extension/services/processDiscovery.ts:837-851`, `1017-1044`, `661-686`)
  - **Details:** Returning `true` on `EPERM` treats PIDs owned by other OS users (e.g., after PID recycling of a stale daemon file on a shared host) as live, causing `probeLoopbackPort` to send CSRF headers over unverified TLS or cleartext HTTP fallback to an unrelated local listener.
  - **Recommendation:** Return `false` on `EPERM` in `defaultIsPidAlive`, and probe `httpsPort` with HTTPS only and `httpPort` with HTTP only rather than blindly falling back to cleartext HTTP on an HTTPS port.
- **[Low]** Unbounded response body buffering in `AntigravityClient.defaultTransport` (`src/extension/services/antigravityClient.ts:358-389`)
  - **Details:** Incoming response chunks are buffered in memory without a cumulative byte cap.
  - **Recommendation:** Enforce a maximum response size (e.g., 4–10 MiB) in `res.on('data', ...)` and abort with `AntigravityClientError('invalid_response', ...)` if exceeded.

### Bug Hunter Findings

- **[Medium]** `probeSingleProtocol` omits HTTP `501` fallback and checks `=== 200` on `GetUnleashData` (`src/extension/services/processDiscovery.ts:590`, `598`, `621`; cf. `src/extension/services/antigravityClient.ts:296`)
  - **Details:** `AntigravityClient.fetchQuotaFromConnection` treats both HTTP `404` and `501` as unimplemented Connect-RPC endpoints, whereas `probeSingleProtocol` only falls back on `404` or `400` and checks `=== 200` on `GetUnleashData` vs `2xx` on `Heartbeat`/`GetUserStatus`.
  - **Recommendation:** Include `501` in both fallback checks (`404 || 400 || 501`) and normalize `GetUnleashData` success to `>= 200 && < 300`.
- **[Low]** Empty/whitespace primary fields shadow valid fallback fields (`src/extension/services/processDiscovery.ts:930-950`, `968-970`)
  - **Details:** Using `??` before trimming/validating causes empty `ANTIGRAVITY_CSRF_TOKEN=""` to shadow `ANTIGRAVITY_SERVER_CSRF_TOKEN`, and empty `csrfToken` or `0` port values in daemon JSON to shadow `csrf_token` / `https_port` / `http_port`.
  - **Recommendation:** Trim/validate each primary field before falling back to its alias.
- **[Low]** Standalone `language_server` command matcher false-positives on unrelated processes mentioning `antigravity` (`src/extension/services/processDiscovery.ts:84-87`, `145-147`)
  - **Details:** Matching `language_server` and `/antigravity/i` anywhere in `commandLine` can match an unrelated language server whose workspace argument contains `antigravity`, misreporting `no_csrf_token` instead of `not_running`.
  - **Recommendation:** Anchor standalone `language_server(.exe)` to the executable (`argv[0]`) and require Antigravity-specific path or flag markers (`Antigravity.app`, `--override_ide_name antigravity`, `--app_data_dir antigravity`).

### Edge Case Finder Findings

- **[Medium]** `getDefaultDaemonDirs()` lacks `try/catch` around `os.homedir()`, duplicates non-normalized paths, and misresolves relative/`~` `ANTIGRAVITY_APP_DATA_DIR` (`src/extension/services/processDiscovery.ts:820-835`, `997`)
  - **Details:** `os.homedir()` can throw in restricted Linux containers; raw string deduplication misses trailing slashes or Windows drive casing; relative/`~` values resolve against `process.cwd()`.
  - **Recommendation:** Wrap `os.homedir()` in `try/catch`, normalize with `path.resolve()` (and case-normalize on `win32`) before deduplicating, and expand leading `~/`.
- **[Medium]** Protocol hint discarded for daemon `httpPort`/`httpsPort` + unbounded discovery probe latency (`src/extension/services/processDiscovery.ts:652-691`, `941-950`, `1017-1044`)
  - **Details:** Flattening `httpsPort` and `httpPort` into `ports: number[]` forces TLS-first probing even on `httpPort`, and multiple unresponsive daemon entries have no overall discovery deadline or candidate cap.
  - **Recommendation:** Preserve preferred protocol per daemon port and bound total discovery work with a candidate cap or deadline.
- **[Medium]** `sendLoopbackPost()` lacks `res.on('error')` handler and `timeoutMs` is not validated (`src/extension/services/processDiscovery.ts:549-565`, `652-659`, `994`)
  - **Details:** Socket reset while draining `res.resume()` can emit an unhandled error, and invalid `timeoutMs` (`0`, `NaN`, `< 0`) disables Node's socket timeout.
  - **Recommendation:** Attach `res.on('error', () => {})` and clamp/default `timeoutMs` when non-finite or `<= 0`.
- **[Medium]** Race conditions in `AntigravityClient` (`dispose()` during `discover()` and concurrent `fetchQuotaSnapshot()` cache clearing) (`src/extension/services/antigravityClient.ts:147-154`, `197-234`, `237-260`)
  - **Details:** An in-flight `discover()` resolving after `dispose()` repopulates `this.cachedConnection`; an older failed poll can unconditionally wipe a newer refresh's cached connection.
  - **Recommendation:** Re-check `this.disposed` after `await this.discover()`, only clear `this.cachedConnection` when `this.cachedConnection === connection`, and optionally coalesce concurrent `discover()` calls.
- **[Low]** IPv6-only loopback (`[::1]`) accepted by parsers but hardcoded to `127.0.0.1` (`src/extension/services/processDiscovery.ts:93-94`, `533`; `src/extension/services/antigravityClient.ts:62`, `343`)
  - **Details:** Dual-stack IPv4 is assumed even when `[::1]` is parsed.
  - **Recommendation:** Preserve the detected loopback host or document IPv4 loopback as required.
- **[Low]** Regression test coverage gaps for minor edge cases (`tests/processDiscovery.test.ts:510-677`)
  - **Details:** Missing targeted unit tests for `GetUserStatus` `401`/`403` non-fallback, `defaultIsPidAlive` boundary inputs, empty primary env token fallback, and standalone `language_server` false-positive path.
  - **Recommendation:** Add unit tests for these cases if addressing the related findings above.

---

## Review: BUG-002 — Weekly Limit `RetrieveUserQuotaSummary` Parsing & Enrichment (2026-12-02)

> Scope: `src/extension/services/quotaNormalizer.ts`, `src/extension/services/antigravityClient.ts`, `tests/quotaNormalizer.test.ts`, `tests/antigravityClient.test.ts`

### Security Checker Findings

- **[Medium]** Unbounded HTTP response buffering in `AntigravityClient.defaultTransport` (`src/extension/services/antigravityClient.ts:293-302`, `335-367`, `409-443`)
  - **Details:** `defaultTransport()` buffers every incoming response chunk without a byte cap and buffers the full body even for 401/403/500 responses before checking `res.statusCode`. Adding the second `RetrieveUserQuotaSummary` enrichment RPC doubles exposure to oversized responses.
  - **Recommendation:** Check `res.statusCode` immediately on response headers (discarding non-2xx bodies via `res.resume()`) and enforce a cumulative byte cap (e.g., 2–4 MiB) in `res.on('data', ...)`.
- **[Low]** Unnormalized `resetAt` timestamp string passed through verbatim (`src/extension/services/quotaNormalizer.ts:62-69`, `219-225`, `558-576`)
  - **Details:** `parseValidTimestamp()` validates with `Date.parse(str)` but returns the raw input string rather than `new Date(parsed).toISOString()`, allowing non-ISO strings accepted by V8's `Date.parse()` to propagate.
  - **Recommendation:** Return `new Date(parsed).toISOString()` from `parseValidTimestamp()`.
- **[Low]** Unbounded array iteration and string sizes during payload normalization (`src/extension/services/quotaNormalizer.ts:439-454`, `525-586`)
  - **Details:** `collectSummaryGroups()` and `collectModelArray()` iterate unbounded arrays and retain unbounded display strings (`planName`, `label`, `modelId`).
  - **Recommendation:** Apply conservative caps on array iteration and display string lengths.
- **[Low]** Disabled TLS certificate verification on loopback HTTPS agent (`src/extension/services/antigravityClient.ts:125-128`, `393-406`)
  - **Details:** `rejectUnauthorized: false` is required for self-signed local language servers, but on multi-user hosts a port-hijacking process could receive cached CSRF headers if the server exits before cache invalidation.
  - **Recommendation:** Keep pinned to `127.0.0.1` (already enforced) and optionally add TOFU certificate fingerprint pinning from discovery.

### Bug Hunter Findings

- **[High]** `classifyBucketProvider` / `classifyGroupProvider` precedence can misattribute buckets in mixed or Google-mentioning groups (`src/extension/services/quotaNormalizer.ts:115-124`, `480-523`)
  - **Details:** `classifyBucketProvider()` returns `groupProvider` before inspecting bucket-level signals (`bucket.provider`, `bucket.providerId`, `bucket.bucketId` including `^3p[-_]`, `bucket.displayName`). Because `classifyGroupProvider()` scans `group.description` and `classifyProvider()` matches `gemini`/`google` before `claude`/`anthropic`, a mixed group or a third-party group whose description mentions `"Google"` forces `3p-*` / Claude buckets into `'gemini'`.
  - **Recommendation:** Inspect bucket-level identifiers first in `classifyBucketProvider()` and fall back to `groupProvider` only when the bucket has no provider signal.
- **[High]** Proto3 default-value omission of `remainingFraction: 0` drops exhausted (0% remaining) quota buckets (`src/extension/services/quotaNormalizer.ts:170-216`, `328-345`, `558-561`)
  - **Details:** Protobuf3 JSON serialization omits scalar fields equal to `0`. When a quota bucket reaches 0% remaining, the server may send `{ bucketId, window, resetTime }` without `remainingFraction`, causing `extractQuotaMetrics()` to return `null` and silently mark the exhausted pool as `Unavailable`.
  - **Recommendation:** When numeric metric fields are absent on a bucket/quotaInfo that has a valid `resetAt` timestamp, treat omitted `remainingFraction` as `0` (while still returning `null` for empty objects without `resetAt`).
- **[Medium]** `classifyQuotaWindow()` misclassifies `'7-day'` / `'7_days'` explicit windows as `'daily'` (`src/extension/services/quotaNormalizer.ts:135-143`)
  - **Details:** Line 137 checks `/week|7d/i` before line 140 checks `/day|daily|24h|5h|hour/i`, so `'7-day'` matches `'day'` and returns `'daily'`.
  - **Recommendation:** Broaden line 137 to `/week|7[-_\s]?d(?:ay)?s?/i`.
- **[Low]** `collectSummaryGroups()` ignores nested `quotaInfo`/`quota` window hints (`src/extension/services/quotaNormalizer.ts:558-568`)
  - **Details:** `parseBucketEntry()` unwraps `bucket.quotaInfo` / `bucket.quota`, but `collectSummaryGroups()` only reads top-level `bucket.window` instead of calling `extractWindowHint(bucket, quotaSource)`.
  - **Recommendation:** Reuse `extractWindowHint(bucket, quotaSource)` in `collectSummaryGroups()`.

### Edge Case Finder Findings

- **[High]** `enrichWithQuotaSummary()` swallows `disposed`, `auth_failed`, and `connection_refused` errors (`src/extension/services/antigravityClient.ts:335-367`)
  - **Details:** If `dispose()` is called mid-fetch, `enrichWithQuotaSummary()` swallows the disposal error and resolves with `primarySnapshot`; if the server restarts or rotates its CSRF token between `GetUserStatus` and `RetrieveUserQuotaSummary`, `this.cachedConnection` is not cleared.
  - **Recommendation:** Re-check `this.disposed` and rethrow disposal errors; clear `this.cachedConnection = null` on `connection_refused` / `auth_failed` before falling back to `primarySnapshot`.
- **[Medium]** `planName` can be lost on `GetUserStatus` empty-models fallback and `extractPlanName()` does not inspect `payload.response` (`src/extension/services/antigravityClient.ts:289-305`; `src/extension/services/quotaNormalizer.ts:395-424`)
  - **Details:** When `GetUserStatus` returns `planName` with empty models and fallback succeeds on `RetrieveUserQuotaSummary`, `emptyFallbackSnapshot.planName` is discarded; `extractPlanName()` also skips `payload.response.planName`.
  - **Recommendation:** Preserve `emptyFallbackSnapshot?.planName` on fallback and check `payload.response.planName` in `extractPlanName()`.
- **[Medium]** Unsupported/legacy servers incur a wasted `RetrieveUserQuotaSummary` RPC on every poll when weekly buckets are absent (`src/extension/services/antigravityClient.ts:292-304`, `335-367`)
  - **Details:** Servers returning `404`/`501` for `RetrieveUserQuotaSummary` are re-queried on every poll cycle.
  - **Recommendation:** Cache a per-connection flag (reset on `clearConnection()` / re-discovery) when `RetrieveUserQuotaSummary` returns `404`/`501`.
- **[Low]** `mergeBucket()` discards `primary.used`/`primary.limit` when `summary` is fraction-only (`src/extension/services/quotaNormalizer.ts:753-766`)
  - **Details:** Spreading `...summary` drops any primary absolute counts if `summary` is fraction-only (intentional when `summary` is authoritative, worth documenting).
  - **Recommendation:** Document the intentional precedence in `mergeBucket()`.
- **[Low]** Additional regression test coverage gaps (`tests/quotaNormalizer.test.ts:516-679`; `tests/antigravityClient.test.ts:91-126`, `394-494`)
  - **Details:** Missing targeted unit tests for `AbortSignal` during enrichment, `GetCommandModelConfigs` enrichment, empty `{ response: { groups: [] } }`, and `3p-*` bucket-level provider fallback.
  - **Recommendation:** Add unit tests for these cases alongside any follow-up hardening.


---

## Review: Phase 09 — Dark-Only Design Tokens & UI Primitives Overhaul (2026-12-04)

**Scope:** `src/webview/styles/tokens.css`, `src/webview/styles/base.css`, `src/webview/hooks/themeModeUtils.ts`, `src/webview/hooks/useThemeMode.ts`, `src/webview/components/SettingsView.tsx`, `src/webview/components/ui/{SectionCard,ProgressBar,StatusPill,ToggleSwitch,IconButton}.tsx`, `package.json`, `tests/{designTokens,uiPrimitives,alertsSettingsUi,telemetryCards,activityThinksCard}.test.ts`.

### Security Checker Findings

None found.

### Bug Hunter Findings

- **[Low] Default `themeMode` contract mismatch between `package.json` and `src/shared/types.ts`** (`package.json:145`, `src/shared/types.ts:252`)
  - **Details:** `antigravityHelper.themeMode` in `package.json:145` now defaults to `"dark"`, whereas `createDefaultAlertSettings()` in `src/shared/types.ts:252` still returns `themeMode: 'auto'`. No visual regression occurs because `resolveThemeMode()` / `useThemeMode()` unconditionally resolve to `'dark'`, but default state objects disagree with the extension manifest.
  - **Recommendation:** Update `createDefaultAlertSettings()` in `src/shared/types.ts:252` to default `themeMode: 'dark'` (and align any unit test asserting the legacy `'auto'` default).

- **[Low] Inverted hover luminance on unchecked `ToggleSwitch` track** (`src/webview/components/ui/ToggleSwitch.tsx:24-28`)
  - **Details:** When unchecked, the resting track uses `var(--color-surface-container-highest)` (`#353438`) and transitions on hover to `var(--color-surface-container-high)` (`#2A2A2D`), darkening toward the `#1F1F22` card surface instead of brightening like other dark-mode controls.
  - **Recommendation:** Use `var(--color-surface-bright)` (`#39393C`) for the unchecked hover state (or rest at `var(--color-surface-container-high)` and brighten to `var(--color-surface-container-highest)` on hover).

- **[Low] `.type-title-sm` typography drift between `base.css` and design docs** (`src/webview/styles/base.css:66-73`, `winai/design/DesignSystem.md:102-107`, `winai/design/StyleGuideDarkTheme.md:102-107`)
  - **Details:** `.type-title-sm` in `base.css` uses `font-size: 11px; line-height: 16px; letter-spacing: 0.6px; text-transform: uppercase;`, while `DesignSystem.md` and `StyleGuideDarkTheme.md` still list `title-sm` as `13px / 18px / 0.4px`.
  - **Recommendation:** Update `typography.title-sm` in `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md` to `11px / 16px / 0.6px` so code and design docs remain in sync.

### Edge Case Finder Findings

- **[Medium] Stuck hover state when `IconButton` or `ToggleSwitch` becomes `disabled` while hovered** (`src/webview/components/ui/IconButton.tsx:25-53`, `src/webview/components/ui/ToggleSwitch.tsx:22-52`)
  - **Details:** Disabled `<button>` elements in Chromium/Electron do not fire `mouseleave`, so if a hovered button becomes disabled and the pointer leaves before re-enabling, React `isHovered` remains `true`.
  - **Recommendation:** Move hover styling to CSS (`:hover:not(:disabled)`) or reset `isHovered` when `disabled` becomes `true`.

- **[Medium] Dangling `aria-controls` IDREF when `SectionCard` is collapsed** (`src/webview/components/ui/SectionCard.tsx:101-102`, `src/webview/components/ui/SectionCard.tsx:139-149`)
  - **Details:** The collapse button always sets `aria-controls={bodyId}`, while the body `<div id={bodyId}>` is unmounted when `isCollapsed` is `true`.
  - **Recommendation:** Omit `aria-controls` when collapsed (`aria-controls={isCollapsed ? undefined : bodyId}`) or keep the container mounted with `hidden={isCollapsed}`.

- **[Medium] `StatusPill` lacks narrow-width truncation for custom labels and runtime fallback for unknown variants** (`src/webview/components/ui/StatusPill.tsx:88-126`)
  - **Details:** Long custom labels with `whiteSpace: 'nowrap'` and `flexShrink: 0` can push sibling header controls off-screen in narrow 260px sidebars, and an unknown runtime `variant` would throw a `TypeError` on `VARIANT_CONFIG[variant]`.
  - **Recommendation:** Add `maxWidth: '100%'; overflow: 'hidden'` on the pill with `textOverflow: 'ellipsis'` on the label span, and fall back via `VARIANT_CONFIG[variant] ?? VARIANT_CONFIG.idle`.

- **[Low] Borderless `ProgressBar` visibility under `forced-colors: active`** (`src/webview/components/ui/ProgressBar.tsx:46-63`)
  - **Details:** Under Windows High Contrast (`forced-colors: active`), background colors are stripped and `border: 'none'` leaves the track invisible.
  - **Recommendation:** Use `border: '1px solid transparent'` on the track and a `@media (forced-colors: active)` fill rule in `base.css`.

- **[Low] `SettingsView` unvalidated `pollingIntervalSec` option & redundant no-op blur IPC** (`src/webview/components/SettingsView.tsx:52-95`)
  - **Details:** Non-finite `pollingIntervalSec` from a hand-edited `settings.json` renders `NaNs` as an `<option>`, and tabbing through threshold inputs without changing values still invokes `onUpdateSettings`.
  - **Recommendation:** Guard custom `pollingIntervalSec` with `Number.isFinite` and skip `onUpdateSettings` on blur when clamped values are unchanged.

- **[Low] `SectionCard` renders an empty flex wrapper when `rightSlot` is `null` or `false`** (`src/webview/components/ui/SectionCard.tsx:88-96`)
  - **Details:** `rightSlot !== undefined` evaluates to `true` for `null`/`false`, creating an empty flex sibling that consumes `8px` gap in narrow sidebars.
  - **Recommendation:** Check `rightSlot !== undefined && rightSlot !== null && rightSlot !== false` before rendering the wrapper.


---

## Review: `Phase 10: Dashboard Cards, Activity Feed & Secondary Views Visual Polish` (2026-12-04)

- **Reviewed Files:** `src/webview/components/HeaderBar.tsx`, `src/webview/components/LimitsCard.tsx`, `src/webview/components/ActiveChatCard.tsx`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/styles/mdPreview.css`, `src/webview/components/MdPreviewCard.tsx`, `src/webview/components/DisconnectedState.tsx`, `src/webview/components/SettingsView.tsx`, `tests/telemetryCards.test.ts`, `tests/activityThinksCard.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/secondaryViewsPolish.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Permissive `data:image/` Allowlist Accepts `data:image/svg+xml` in `MdPreviewCard` (`src/webview/components/MdPreviewCard.tsx:L113-L116`)
  - **Security Risk:** `resolvePreviewImageSrc` allows any `data:image/*` URI containing a comma (including `data:image/svg+xml`), and the webview CSP allows `img-src ${webview.cspSource} data:`.
  - **Attack Vector / Scenario:** Previewing an untrusted Markdown file containing a crafted `data:image/svg+xml` payload (e.g., deeply nested SVG filters/patterns) can cause rendering DoS in the sidebar webview.
  - **Suggested Mitigation:** Restrict `data:image/` URIs in `resolvePreviewImageSrc` to an explicit safe raster MIME allowlist (`png`, `jpeg`, `jpg`, `gif`, `webp`, `avif`, `bmp`, `x-icon`) and reject `data:image/svg+xml`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Low]** Case-Sensitive `dateTime=` Negative Assertion in `tests/activityThinksCard.test.ts` (`tests/activityThinksCard.test.ts:L241`)
  - **Issue:** `expect(html).not.toContain('dateTime=')` checks camelCase `dateTime=`, whereas React's `renderToStaticMarkup` serializes `<time dateTime={...}>` as lowercase `datetime="..."`, making the negative assertion tautological.
  - **Trigger / Repro:** If `toIsoDateTime` regressed and returned a non-undefined string for `Number.NaN`, `renderToStaticMarkup` would emit `datetime="..."` while the test would still pass.
  - **Suggested Fix:** Replace `expect(html).not.toContain('dateTime=')` with `expect(html).not.toMatch(/datetime=/i)`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Unchecked `ACTIVITY_KIND_VISUALS` Lookup Can Crash Webview on Unknown `item.kind` (`src/webview/components/ActivityThinksCard.tsx:L121,L148,L155`)
  - **Edge Case:** If a runtime payload supplies an unrecognized `item.kind`, `ACTIVITY_KIND_VISUALS[item.kind]` evaluates to `undefined`, causing `visual.color` and `visual.icon` to throw an uncaught `TypeError`.
  - **Impact:** Unmounts the webview React tree since no `ErrorBoundary` wraps `App.tsx`.
  - **Suggested Handling:** Add a safe fallback: `const visual = ACTIVITY_KIND_VISUALS[item.kind] ?? ACTIVITY_KIND_VISUALS.info;`.

- [ ] **[Medium]** Historical `thinking` Rows Stay Highlighted/Spinning When Idle and Combine `borderRadius` With `borderBottom` (`src/webview/components/ActivityThinksCard.tsx:L119,L133-L140,L143-L156`)
  - **Edge Case:** `isThinking` checks only `item.kind === 'thinking'` regardless of `agentStatus` or recency, and applies both `borderRadius: 'var(--radius-sm)'` and `borderBottom: '1px solid var(--color-divider-subtle)'` on non-last thinking rows.
  - **Impact:** Historical `thinking` rows keep spinning/tinted after the agent becomes idle/disconnected, and active rows can show curved bottom-border corners.
  - **Suggested Handling:** Highlight/spin only the latest `thinking` item when `agentStatus === 'thinking' || agentStatus === 'working'`, and omit `borderBottom` on rounded active rows.

- [ ] **[Medium]** `ActiveChatCard` Text Percentage and `ProgressBar` Diverge on Non-Finite `fraction` (`src/webview/components/ActiveChatCard.tsx:L34-L42,L86,L92`)
  - **Edge Case:** For `fraction = Infinity`, `clampedPct` resolves to `0` while `formatPercent(fraction, 1)` returns `'100.0%'`.
  - **Impact:** Displays contradictory `100.0%` text alongside a `0%` / `aria-valuenow="0"` progress bar.
  - **Suggested Handling:** Pass `clampedPct / 100` to `formatPercent(clampedPct / 100, 1)` so label and bar share one normalized value.

- [ ] **[Medium]** `MdPreviewCard` Duplicate Header Trigger Buttons & Inaccurate `aria-expanded` When Empty (`src/webview/components/MdPreviewCard.tsx:L311-L342,L361-L377`)
  - **Edge Case:** Both the title button and chevron button are focusable tab stops with identical `aria-label` and `onClick`, the title trigger omits `aria-expanded`/`aria-controls` when pinned, and the chevron sets `aria-expanded={false}` when `!hasPinnedFile` even though it opens a file picker.
  - **Impact:** Duplicate screen-reader announcements and misleading disclosure state when no file is pinned.
  - **Suggested Handling:** Remove `aria-expanded={false}` when `!hasPinnedFile` and consolidate the title/chevron disclosure button or align `aria-expanded`/`aria-controls` without duplicate tab stops.

- [ ] **[Medium]** `MdPreviewCard` Forces `target="_blank"` on `#fragment` Anchor Links (`src/webview/components/MdPreviewCard.tsx:L49-L51,L257-L267`)
  - **Edge Case:** `sanitizePreviewHref` allows `#fragment` links, but the custom `<a>` renderer unconditionally sets `target="_blank" rel="noopener noreferrer"`.
  - **Impact:** In-document Markdown anchor links attempt to open externally instead of jumping within the preview.
  - **Suggested Handling:** Only add `target="_blank" rel="noopener noreferrer"` when `!safeHref.startsWith('#')`.

- [ ] **[Low]** Scrollable Containers in `ActivityThinksCard` and `MdPreviewCard` Lack Keyboard Focusability (`src/webview/components/ActivityThinksCard.tsx:L106-L117`, `src/webview/components/MdPreviewCard.tsx:L427-L431`)
  - **Edge Case:** Overflowing `<ul role="list">` and `.md-preview-viewport` containers omit `tabIndex={0}`.
  - **Impact:** Keyboard-only users cannot scroll long activity feeds or plain-text/link-free previews.
  - **Suggested Handling:** Add `tabIndex={0}` (plus `role="region"` and `aria-label` on `.md-preview-viewport`) and focus-visible styling in `base.css`.

- [ ] **[Low]** `LimitsCard` Whitespace Reset Fallback & Unguarded Unavailable Subtitle Wrapping (`src/webview/components/LimitsCard.tsx:L40-L52,L108-L116`)
  - **Edge Case:** Whitespace-only `resetsInText` renders `"Resets in    "`, and the unavailable-pool `subtitle` lacks `overflowWrap: 'anywhere'` or ellipsis truncation.
  - **Impact:** Malformed reset copy or horizontal overflow on long unbroken unavailable subtitles at `260px` width.
  - **Suggested Handling:** Trim `pool.resetsInText` before fallback and add `overflowWrap: 'anywhere'` (or ellipsis truncation) on the unavailable subtitle span.

- [ ] **[Low]** `SettingsView` Unguarded Non-Finite `pollingIntervalSec` & `quotaWarningThreshold < 1` Bounds (`src/webview/components/SettingsView.tsx:L52-L58,L91-L92,L366`)
  - **Edge Case:** Non-finite/`<= 0` `pollingIntervalSec` renders `<option value="NaN">NaNs</option>`, and `quotaWarningThreshold < 1` makes `maxCritical < 1` (inverting `min={1}` / `max`).
  - **Impact:** Corrupt dropdown option or invalid numeric input bounds on corrupted persisted settings.
  - **Suggested Handling:** Only include `settings.pollingIntervalSec` when `Number.isFinite(v) && v > 0`, and clamp `maxCritical = Math.max(1, Math.min(30, settings.quotaWarningThreshold))`.

- [ ] **[Low]** `DisconnectedState` `Retry Connection` Button Declares Unused `background-color` Transition (`src/webview/components/DisconnectedState.tsx:L119-L140`)
  - **Edge Case:** `transition` animates `background-color`, but no hover state modifies `backgroundColor`.
  - **Impact:** Dead CSS transition and inconsistent hover feedback compared to other Phase 10 buttons.
  - **Suggested Handling:** Add hover styling (e.g., `var(--color-primary)` when hovered and `!isConnecting`) via hover state or CSS class.


---

## Review: `Phase 11: Active Chat Preview & Workspace-Aware Chat Routing` (2026-12-04)

- **Reviewed Files:** `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/activityListener.ts`, `src/extension/services/chatRouter.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/components/ActiveChatCard.tsx`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/App.tsx`, `tests/chatRoutingAndPreview.test.ts`, `tests/sidebarProviderMdPreview.test.ts`, `tests/activityListener.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Overly Permissive `PRIORITY_1_REGEXES` in `ChatRouter` Can Invoke Unrelated Commands Ahead of Exact Focus Commands (`src/extension/services/chatRouter.ts:L39-L47`, `src/extension/services/chatRouter.ts:L143-L164`, `src/extension/services/chatRouter.ts:L176-L183`)
  - **Security Risk:** Unintended VS Code command execution via unanchored `.*` regex matching against the global command registry (`vscode.commands.getCommands(true)`), preempting `PRIORITY_2_EXACT_COMMANDS`.
  - **Attack Vector / Scenario:** `PRIORITY_1_REGEXES[0]` (`/^(antigravity|cascade)\..*(open|focus|show|select).*(cascade|conversation|chat|thread)/i`) matches unrelated or mutating commands (e.g., `antigravity.selectChatModel`, `antigravity.openNewChat`, `antigravity.openChatSettings`, `antigravity.deleteSelectedChat`) and executes them with `[normalizedId]` before reaching exact panel focus commands like `antigravity.focusChat`. Because those commands resolve without throwing, `openChat` returns `{ routed: true }` without focusing the chat.
  - **Suggested Mitigation:** Prefer a strict allowlist of verified command IDs. If regex discovery is retained, anchor patterns at the end (`$`), require dot-segment boundaries instead of `.*`, exclude destructive/unrelated verbs/nouns (`new|create|settings|history|model|delete|remove|clear|reset|close|archive|export`), and restrict dynamic discovery to the `antigravity.` prefix.

- [ ] **[Medium]** Cross-Workspace Data & Command-Line Leak into Sidebar Webview and Notifications (`src/extension/services/activityListener.ts:L316-L324`, `src/extension/services/activityListener.ts:L625-L674`, `src/extension/services/activityListener.ts:L795-L805`, `src/extension/services/activityListener.ts:L1439-L1479`)
  - **Security Risk:** Cross-workspace isolation leak and potential exposure of sensitive CLI arguments/secrets across workspaces.
  - **Attack Vector / Scenario:** `scoreCandidate()` awards `+100` for `isActive === true` vs. `+60` for `candidateMatchesWorkspace()`, allowing an active foreign-workspace chat to outscore an idle current-workspace chat. `probeLocalRpc()` then fetches the foreign trajectory and forwards its `title`, `modelLabel`, `cascadeId`, and raw `step.runCommand.commandLine` (truncated to 60 chars) to the webview and notifications.
  - **Suggested Mitigation:** When `workspaceUris` is non-empty, avoid fetching or surfacing sensitive foreign-workspace trajectory details (or redact `cascadeId`/step details when `matchesWorkspace === false`), and replace raw `commandLine` extraction in `extractStepLabel()` with a generic label (`'Running terminal command'` / `'Ran terminal command'`).

- [ ] **[Medium]** Stale Workspace-Scoping Allowlist & Trajectory Cache After Workspace Folder Changes (`src/extension/extension.ts:L122-L126`, `src/extension/services/activityListener.ts:L973-L992`, `src/extension/services/activityListener.ts:L1430-L1437`)
  - **Security Risk:** Broken workspace-scoping authorization after workspace folders are removed or changed, allowing `chat:open` to route to conversations from a previously open/removed workspace folder.
  - **Attack Vector / Scenario:** `onDidChangeWorkspaceFolders` in `extension.ts` updates `sidebarProvider` without notifying `activityListener`, `probeLocalRpc()`'s `fetchKey` omits `workspaceUris` / `matchesWorkspace`, and `getWorkspaceMatchedCascadeIds()` trusts static historical `matchesWorkspace: true` flags across the 50-item ring buffer until evicted.
  - **Suggested Mitigation:** Include normalized `workspaceUris` (or `matchesWorkspace`) in `fetchKey`, add `handleWorkspaceFoldersChanged()` on `ActivityListener` (called from `extension.ts`) to invalidate `lastTrajectoryFetchKey` and refresh/re-evaluate workspace membership for cached `activeChat` and `activities`.

- [ ] **[Low]** Fail-Open Default in `ChatRouter` When Workspace-Scoping Callbacks Are Omitted (`src/extension/services/chatRouter.ts:L95-L117`)
  - **Security Risk:** Insecure default (fail-open authorization): instantiating `new ChatRouter()` without `getAllowedCascadeIds` and `isActiveChatInWorkspace` skips both workspace checks and executes commands for any `cascadeId`.
  - **Attack Vector / Scenario:** While `extension.ts` supplies both callbacks today, any future caller or refactor omitting either callback silently disables workspace isolation.
  - **Suggested Mitigation:** Make workspace-gating callbacks required in `ChatRouterOptions` or fail closed (`{ routed: false, reason: 'not_in_workspace' }`) when the applicable callback is omitted.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Uncaught `URIError` in `normalizeWorkspaceUri` Breaks RPC Activity Polling on Paths Containing `%` (`src/extension/services/activityListener.ts:L580-L582`, `src/extension/services/activityListener.ts:L591`, `src/extension/services/activityListener.ts:L617`)
  - **Issue:** `normalizeWorkspaceUri` calls `decodeURIComponent(uri)` without error handling. Because `selectPrimaryCandidate` scores every trajectory candidate, any trajectory or workspace folder URI containing an unescaped `%` (e.g., `file:///Users/dev/100%_project`) throws `URIError: URI malformed`, crashing `parseCascadeActivityPayload` or causing `probeLocalRpc` to catch and silently return `null` for all workspaces. Additionally, unconditional `.toLowerCase()` can conflate distinct paths on case-sensitive Linux filesystems.
  - **Trigger / Repro:** Poll a trajectory summary containing `workspaceFolderAbsoluteUri: 'file:///Users/dev/100%_project'` with a non-empty `workspaceUris` list.
  - **Suggested Fix:** Wrap `decodeURIComponent(uri)` in `try/catch` falling back to the raw `uri` string, and limit full-path lowercasing to case-insensitive platforms (`win32` / `darwin`).

- [ ] **[High]** Stale `matchesWorkspace` / `cascadeId` Inheritance in `applySignal` Stamps Workspace-Unaware Brain Fallback Items as Clickable (`src/extension/services/activityListener.ts:L1185-L1194`, `src/extension/services/activityListener.ts:L1580-L1591`)
  - **Issue:** In `applySignal`, `meta.cascadeId` and `meta.matchesWorkspace` fall back to `this.activeChat?.cascadeId` and `this.activeChat?.matchesWorkspace` whenever omitted on the incoming signal. `readBrainFallback()` scans `~/.gemini/antigravity/brain` across all workspaces and emits `{ agentState: 'thinking', activeStepLabel: 'Working in Antigravity...' }` without `cascadeId` or `matchesWorkspace`. If `this.activeChat` previously belonged to the current workspace, brain-fallback items (or signals with a different `cascadeId` and `matchesWorkspace: undefined`) inherit `matchesWorkspace: true` and the stale `cascadeId`.
  - **Trigger / Repro:** Process a workspace-matched RPC signal (`cascadeId: 'ws-1', matchesWorkspace: true`), then let RPC fail transiently so `readBrainFallback()` observes activity in another workspace's brain folder; the resulting activity row is tagged `matchesWorkspace: true` and rendered clickable.
  - **Suggested Fix:** Explicitly set `matchesWorkspace: false` on `readBrainFallback()` snapshots, and in `applySignal()` only inherit `this.activeChat?.matchesWorkspace` when `signal.cascadeId` is omitted or matches `this.activeChat?.cascadeId` (and never inherit `this.activeChat?.cascadeId` when `signal.matchesWorkspace === false`).

- [ ] **[Low]** `ChatRouter` `onStatusMessage` Has No Production Fallback in `extension.ts` (`src/extension/services/chatRouter.ts:L166-L169`, `src/extension/extension.ts:L64-L68`)
  - **Issue:** `ChatRouter` invokes `this.onStatusMessage?.(NO_COMMAND_MESSAGE)` when no matching chat focus command is registered, but `onStatusMessage` has no default VS Code status-bar fallback and `extension.ts` constructs `ChatRouter` without passing `onStatusMessage`, leaving `NO_COMMAND_MESSAGE` unused in production.
  - **Trigger / Repro:** Click the Active Chat header or a workspace-matched activity row in an environment where no Antigravity chat focus command is registered; no status message is displayed.
  - **Suggested Fix:** Default `onStatusMessage` in `ChatRouter` to `(msg) => { vscode.window.setStatusBarMessage(msg, 4000); }` or pass it explicitly in `src/extension/extension.ts`.

- [ ] **[Low]** `ActiveChatCard` `hovered` State Can Stay Stuck `true` If `matchesWorkspace` Flips While Hovered (`src/webview/components/ActiveChatCard.tsx:L17`, `src/webview/components/ActiveChatCard.tsx:L118-L125`)
  - **Issue:** `hovered` React state is only cleared in `onMouseLeave`. If `activeChat.matchesWorkspace` flips to `false` (or `activeChat` becomes `null`) while the pointer hovers over the button, the `<button>` unmounts without firing `onMouseLeave`, leaving `hovered === true` if it later remounts.
  - **Trigger / Repro:** Hover the Active Chat header button, receive a `state:update` setting `matchesWorkspace: false`, then receive `matchesWorkspace: true`.
  - **Suggested Fix:** Reset `hovered` when `!isClickable` or move hover styling to CSS `:hover`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Empty-String / Empty-Array Fields Shadow Valid Fallbacks Under `??` (`src/extension/services/activityListener.ts:L399-L407`, `src/extension/services/activityListener.ts:L488-L498`, `src/extension/services/activityListener.ts:L542`, `src/extension/services/activityListener.ts:L789-L794`, `src/extension/services/activityListener.ts:L1455-L1466`)
  - **Edge Case:** Fallback chains such as `record.title ?? record.summary`, `chatModel.modelDisplayName ?? chatModel.model`, `primary.cascadeId ?? primary.trajectoryId`, and `primary.workspaces ?? innerTrajectory.workspaces` use `??`, which short-circuits on `""` or `[]` (common in protobuf-JSON payloads).
  - **Impact:** Empty string or empty array fields silently drop populated fallback titles, model labels, `cascadeId`s, or workspace URIs.
  - **Suggested Handling:** Use a `firstNonEmptyString(...values)` helper for string fallbacks, check `!asNonEmptyString(value.cascadeId)` in `collectTrajectoryCandidates`, and only prefer `primary.workspaces` when it is a non-empty array.

- [ ] **[Medium]** Workspace-Matched Activity Row Without `cascadeId` Renders Clickable But Is Rejected When `activeChat` Is `null` (`src/webview/components/ActivityThinksCard.tsx:L126-L129`, `src/extension/extension.ts:L64-L68`)
  - **Edge Case:** `ActivityThinksCard` makes any non-connection row clickable when `item.matchesWorkspace === true` even if `item.cascadeId` is `undefined`, posting `{ type: 'chat:open' }`. In `extension.ts`, `isActiveChatInWorkspace` only checks `activityListener.getState().activeChat?.matchesWorkspace === true`.
  - **Impact:** For a summary-only workspace trajectory without token counts (`activeChat === null`), clicking a workspace-matched activity row is silently rejected with `not_in_workspace`.
  - **Suggested Handling:** Allow `isActiveChatInWorkspace` to also return `true` when the latest activity item is workspace-matched while `activeChat` is `null`, or gate `ActivityThinksCard` clickability on `item.cascadeId` when `activeChat` is absent.

- [ ] **[Low]** Keyboard `:focus-visible` Ring on `ActivityThinksCard` Row Buttons Is Clipped by `<ul>` Overflow (`src/webview/components/ActivityThinksCard.tsx:L109-L120`, `src/webview/components/ActivityThinksCard.tsx:L193-L220`)
  - **Edge Case:** `base.css` applies `outline: 2px solid var(--color-primary); outline-offset: 2px;` to `button:focus-visible`, while the `<ul>` has `padding: 0; overflowY: 'auto'; overflowX: 'hidden'` and full-width `<button>` children.
  - **Impact:** The 2px outward focus ring is clipped on left/right edges (and top/bottom for the first/last rows).
  - **Suggested Handling:** Apply `outlineOffset: '-2px'` on the row `<button>` or add `padding: '2px'` on the `<ul>`.

- [ ] **[Low]** Whitespace-Only `cascadeId` in `App.tsx` Is Dropped by Protocol Guard Instead of Falling Back (`src/webview/App.tsx:L221-L227`, `src/shared/protocol.ts:L271-L275`)
  - **Edge Case:** `handleOpenChat` checks `cascadeId ? ... : ...` without `.trim()`, so a whitespace-only `cascadeId` posts `{ type: 'chat:open', payload: { cascadeId: '   ' } }`, which `isWebviewToHostMessage` rejects.
  - **Impact:** Click is silently dropped instead of falling back to `{ type: 'chat:open' }`.
  - **Suggested Handling:** Trim `cascadeId` in `handleOpenChat` before constructing the message payload.


---

## Review: `Phase 12: Split Sound Alerts (Finished vs. Question/Approval) & macOS Native Notifications` (2026-12-04)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/services/nativeNotificationService.ts`, `src/extension/services/activityListener.ts`, `src/extension/services/alertDispatcher.ts`, `src/extension/extension.ts`, `src/extension/sidebarProvider.ts`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/components/SettingsView.tsx`, `tests/protocol.test.ts`, `tests/nativeNotificationService.test.ts`, `tests/alertDispatcher.test.ts`, `tests/activityListener.test.ts`, `tests/alertsSettingsUi.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** PATH Hijacking via Bare `terminal-notifier` Invocation (`src/extension/services/nativeNotificationService.ts:L136-L138`)
  - **Security Risk:** Unlike `/usr/bin/osascript`, `terminal-notifier` is invoked by bare command name (`this.execFile('terminal-notifier', ...)`), which searches `process.env.PATH` automatically on macOS whenever `notificationChannel` is `'both'` (default) or `'native'`—even if `terminal-notifier` is not installed.
  - **Attack Vector / Scenario:** If `PATH` contains any user-writable or project-local directory (e.g., `./node_modules/.bin`, `.direnv`, `~/.local/bin`), a malicious repo or local process can drop a trojanized `terminal-notifier` executable that runs with VS Code extension host privileges on the next alert.
  - **Suggested Mitigation:** Resolve `terminal-notifier` strictly from a fixed allowlist of trusted absolute paths (e.g., `/opt/homebrew/bin/terminal-notifier`, `/usr/local/bin/terminal-notifier`) after verifying it is a regular executable file and not group/world-writable; cache the resolved path and fall back directly to `/usr/bin/osascript` if none exist.

- [ ] **[Medium]** Option / Flag Injection via Leading `-` in `terminal-notifier` Arguments (`src/extension/services/nativeNotificationService.ts:L119-L133`, `src/extension/services/nativeNotificationService.ts:L95-L96`)
  - **Security Risk:** `terminal-notifier` parses CLI arguments via Objective-C `NSUserDefaults`, treating any argument beginning with `-` (or `[`) as a new option flag (e.g., `-execute`, `-open`) rather than a value for `-title`/`-subtitle`/`-message`. `sanitizeNotificationText()` strips control chars but does not escape leading `-`/`[`, and `options.activateBundleId` is not validated.
  - **Attack Vector / Scenario:** Any future caller passing dynamic text (chat title, step summary, error string) starting with `-` or an unvalidated `activateBundleId` can corrupt notification delivery or inject unintended `terminal-notifier` options.
  - **Suggested Mitigation:** Escape leading `-` or `[` in `terminal-notifier` text args (`value.replace(/^[-[]/, '\\$&')`) without altering `osascript` `argv` values, and validate `activateBundleId` against `/^[A-Za-z0-9][A-Za-z0-9.-]*$/`.

- [ ] **[Low]** Workspace-Overridable Settings Allow Untrusted `.vscode/settings.json` to Force Native OS Binary Execution (`package.json:L155-L174`, `src/extension/services/settingsService.ts:L293-L304`)
  - **Security Risk:** `antigravityHelper.notificationChannel` and `antigravityHelper.nativeNotificationsOnlyWhenUnfocused` omit `"scope": "application"` in `package.json`, defaulting to workspace-overridable scope.
  - **Attack Vector / Scenario:** An untrusted repository's `.vscode/settings.json` can override a user's global `"vscode"` preference to `"both"` and `nativeNotificationsOnlyWhenUnfocused: false`, forcing external OS binary spawning on every alert.
  - **Suggested Mitigation:** Add `"scope": "application"` to `notificationChannel` and `nativeNotificationsOnlyWhenUnfocused` (and consider the same for other personal alert settings) in `package.json`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** `SidebarViewProvider.areSettingsEqual` Omits the 3 New Phase 12 Settings, Dropping External VS Code Config Updates to the Webview (`src/extension/sidebarProvider.ts:L31-L44`, `src/extension/sidebarProvider.ts:L111-L120`)
  - **Issue:** `SidebarViewProvider` maintains its own `areSettingsEqual(a, b)` guard in `applySettings(settings)` that only compares the 10 pre-Phase-12 keys and omits `soundPresetInput`, `notificationChannel`, and `nativeNotificationsOnlyWhenUnfocused`.
  - **Trigger / Repro:** Edit `antigravityHelper.soundPresetInput`, `antigravityHelper.notificationChannel`, or `antigravityHelper.nativeNotificationsOnlyWhenUnfocused` in VS Code Settings (`settings.json`). `SettingsService` fires `onDidChange`, but `sidebarProvider.applySettings()` returns early because `areSettingsEqual` returns `true`, leaving `AlertsSoundCard` and `SettingsView` stale.
  - **Suggested Fix:** Add the 3 new fields to `areSettingsEqual` in `src/extension/sidebarProvider.ts` (or export and reuse `areSettingsEqual` from `src/extension/services/settingsService.ts` so they cannot drift).

- [ ] **[Medium]** Waiting/Approval Step (`CORTEX_STEP_STATUS_WAITING`) Cannot Override Top-Level `CASCADE_RUN_STATUS_RUNNING` (`thinking`) (`src/extension/services/activityListener.ts:L714-L722`, `src/extension/services/activityListener.ts:L764-L777`)
  - **Issue:** In `parseCascadeActivityPayload`, step-level `waiting_for_input` promotion is gated by `if (!agentState || agentState === 'idle')`. When the parent cascade status remains `CASCADE_RUN_STATUS_RUNNING` (`thinking`) while the latest step is `CORTEX_STEP_STATUS_WAITING`, `agentState` stays `'thinking'`.
  - **Trigger / Repro:** Poll a trajectory with top-level `status: 'CASCADE_RUN_STATUS_RUNNING'` and trailing step `{ status: 'CORTEX_STEP_STATUS_WAITING', summary: 'Approve command execution' }`. No `thinking -> waiting_for_input` transition occurs, so `soundPresetInput` and the `"Question / Approval"` alert never fire.
  - **Suggested Fix:** Track `let sawThinkingStep = false` while scanning `rawSteps` from newest to oldest; when `stepState === 'waiting_for_input'` and `!sawThinkingStep`, set `agentState = 'waiting_for_input'` even if the top-level run status was `'thinking'`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Fast `waiting_for_input` Transitions (`idle -> waiting_for_input` or `< 1500ms` Thinking) Silently Suppress Question/Approval Alerts (`src/extension/services/activityListener.ts:L1275-L1305`)
  - **Edge Case:** With `DEFAULT_ACTIVITY_POLL_MS = 3000`, an agent hitting an approval/question prompt within `< 3s` can be observed as `idle -> waiting_for_input` (bypassing `previousState === 'thinking'`), or `thinking -> waiting_for_input` in `< 1500ms` with no completed steps (failing `meetsDuration`), or hit the shared 2000ms `completionCooldownMs` right after an `idle` completion.
  - **Impact:** Blocking approval/question prompts can silently fail to chime or notify.
  - **Suggested Handling:** Emit `TaskCompletedEvent` for `nextState === 'waiting_for_input'` on transitions from `'idle'` or `'thinking'` without requiring `minThinkingDurationMs`, and track cooldown separately for `'idle'` vs `'waiting_for_input'`.

- [ ] **[Medium]** `NativeNotificationService` Misses Homebrew `terminal-notifier` in macOS GUI Launches and Hardcodes `com.google.antigravity` Bundle ID (`src/extension/services/nativeNotificationService.ts:L3`, `src/extension/services/nativeNotificationService.ts:L118-L145`, `src/extension/extension.ts:L24`)
  - **Edge Case:** macOS GUI apps launched from Finder/Dock/Spotlight often have a minimal `PATH` omitting `/opt/homebrew/bin` and `/usr/local/bin`, causing `terminal-notifier` to `ENOENT` and fall back to `osascript` (losing click-to-activate). Additionally, `DEFAULT_ACTIVATE_BUNDLE_ID = 'com.google.antigravity'` activates Antigravity even when running inside VS Code (`com.microsoft.VSCode`) or VS Code Insiders.
  - **Impact:** Click-to-focus fails or activates the wrong IDE on macOS GUI launches.
  - **Suggested Handling:** Resolve `terminal-notifier` from `/opt/homebrew/bin/terminal-notifier` and `/usr/local/bin/terminal-notifier` directly (also resolving Security Finding #1), and infer `activateBundleId` from `vscode.env.appName`.

- [ ] **[Medium]** Non-macOS Platform Gap & Silent Notification Blackhole for `notificationChannel: 'native'` (`src/shared/types.ts:L263`, `src/extension/services/alertDispatcher.ts:L271-L296`, `src/webview/components/SettingsView.tsx:L517-L653`)
  - **Edge Case:** `notificationChannel` defaults to `'both'` on all platforms instead of `'vscode'` on non-macOS, and selecting `'native'` on Linux/Windows (or via Settings Sync from macOS) skips VS Code toasts while `NativeNotificationService.notify()` no-ops. Even on macOS, `'native'` + `nativeNotificationsOnlyWhenUnfocused: true` suppresses all desktop notifications while focused with no UI hint.
  - **Impact:** All desktop notifications are silently dropped on non-macOS when `'native'` is set.
  - **Suggested Handling:** Fall back to VS Code toast delivery on non-`darwin` platforms when `notificationChannel === 'native'` (or default non-`darwin` to `'vscode'`), and add a brief hint in `SettingsView` when `'native'` + `Only When Unfocused` is active.

- [ ] **[Medium]** `silent: settings.soundAlerts` Causes Complete Silence When the Sidebar Webview Has Never Been Opened (`src/extension/services/alertDispatcher.ts:L285-L288`, `src/extension/extension.ts:L31-L38`, `src/extension/sidebarProvider.ts:L205-L207`)
  - **Edge Case:** If the user has not opened the Antigravity Helper sidebar panel in the current session (`this.view === undefined`), `sidebarProvider.playAlertSound()` no-ops, yet `AlertDispatcher` still passes `silent: true` to `NativeNotificationService`.
  - **Impact:** Neither Web Audio nor macOS native sound plays despite `soundAlerts: true`.
  - **Suggested Handling:** Expose `canPlaySound()` (`Boolean(this.view)`) from `SidebarViewProvider` and pass `silent: settings.soundAlerts && canPlaySound()` so macOS plays its native sound as a fallback when Web Audio is unavailable.

- [ ] **[Low]** `SettingsView` `DESKTOP NOTIFICATIONS` Controls Stay Active When `desktopNotifications` Is OFF, and `Notification Channel` Row Is Tight at 260px (`src/webview/components/SettingsView.tsx:L50`, `src/webview/components/SettingsView.tsx:L517-L653`)
  - **Edge Case:** Disabling `Desktop Notifications` in `AlertsSoundCard` leaves `Notification Channel` and `Native Only When Unfocused` enabled in `SettingsView` despite having no effect; at 260px width, the inline `Notification Channel` label and `118px` select sit right at the truncation boundary.
  - **Impact:** Minor UX confusion and tight text wrapping at minimum sidebar width.
  - **Suggested Handling:** Dim/disable `DESKTOP NOTIFICATIONS` controls when `!settings.desktopNotifications` and consider stacking the `Notification Channel` label above a full-width `<select>`.

- [ ] **[Low]** `mapRawStatusToAgentState` Omits `WAITING_FOR_APPROVAL`, `NEEDS_INPUT`, and `*_PAUSED` Status Variants (`src/extension/services/activityListener.ts:L142-L157`)
  - **Edge Case:** Payloads using `CASCADE_RUN_STATUS_WAITING_FOR_APPROVAL`, `CORTEX_STEP_STATUS_WAITING_FOR_APPROVAL`, `NEEDS_INPUT`, or `CASCADE_RUN_STATUS_PAUSED` return `undefined` instead of `'waiting_for_input'`.
  - **Impact:** Additional upstream waiting/approval enum names are not mapped.
  - **Suggested Handling:** Add `normalized.includes('waiting_for_approval')`, `normalized.includes('needs_input')`, and `normalized.endsWith('_paused')`.

- [ ] **[Low]** `sanitizeNotificationText` Can Split UTF-16 Surrogate Pairs and Leave Trailing Whitespace on Truncation (`src/extension/services/nativeNotificationService.ts:L46-L49`)
  - **Edge Case:** Slicing `.slice(0, maxLength)` on a UTF-16 string > 200 code units can bisect an emoji/supplementary Unicode character or leave a trailing space.
  - **Impact:** Potential lone surrogate in AppleScript/NSString or trailing space on truncated notifications.
  - **Suggested Handling:** Truncate by code points and trim trailing whitespace afterward: `Array.from(cleaned.replace(/\s+/g, ' ').trim()).slice(0, maxLength).join('').trimEnd()`.


---

## Review: `Phase 13: Root Chat vs. Subagent Separation, Subagents Dropdown & Subagent Alert Gating` (2026-12-04)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/services/activityListener.ts`, `src/extension/services/alertDispatcher.ts`, `src/extension/sidebarProvider.ts`, `src/webview/App.tsx`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/components/SettingsView.tsx`, `tests/protocol.test.ts`, `tests/activityListener.test.ts`, `tests/alertDispatcher.test.ts`, `tests/activityThinksCard.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/sidebarProviderMdPreview.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Medium]** Unbounded JSON Parsing & Recursive Traversal DoS in `extractReferencedSubagentIds` / `collectCascadeIdsFromValue` (`src/extension/services/activityListener.ts:L707-L838`)
  - **Security Risk:** Unbounded CPU and memory consumption (Denial of Service) on the single-threaded VS Code extension host.
  - **Attack Vector / Scenario:** `extractReferencedSubagentIds` iterates over the entire `steps` array with no cap and calls `collectCascadeIdsFromValue(..., parseJsonStrings = true)` on `step.output` and `step.result` for every step without a string-length limit before `JSON.parse`, without an `Object.entries` key-count limit, and without capping `cascadeIds`/`conversationIds`/`trajectoryIds` arrays or `ids.size`. A large JSON tool output can stall the extension host event loop on every poll cycle.
  - **Suggested Mitigation:** Only scan `step.output`, `step.result`, and `step.generic` when `isSubagentTool` is `true`; enforce a max string length (e.g., `16_384` bytes) before `JSON.parse`; cap inspected steps, object keys, ID arrays, and `ids.size`.

- [ ] **[Medium]** Untrusted Non-Subagent Tool Outputs Can Spoof `referencedSubagentIds` and Expose Cross-Workspace Trajectories (`src/extension/services/activityListener.ts:L821-L835`, `src/extension/services/activityListener.ts:L852-L857`, `src/extension/services/activityListener.ts:L2187-L2198`, `src/extension/services/activityListener.ts:L2292-L2309`)
  - **Security Risk:** Cross-workspace information disclosure and improper root-chat misclassification driven by untrusted tool output content.
  - **Attack Vector / Scenario:** Because `extractReferencedSubagentIds` scans `step.output` and `step.result` of non-subagent steps (such as `read_file`, `grep_search`, or `run_command`), JSON containing `"cascadeId"` or `"conversationId"` injects arbitrary IDs into `referencedSubagentIds`. In `collectSubagentsFromPayload`, membership in `referencedSubagentIds` forces `isSubagentCandidate` and `associated = true`, bypassing both `parentCascadeId === rootCascadeId` and `candidateMatchesWorkspace`, then fetching and displaying that trajectory's steps in the Subagents dropdown.
  - **Suggested Mitigation:** Restrict `collectCascadeIdsFromValue` on `step.generic`, `step.output`, and `step.result` strictly to `isSubagentTool` (`invoke_subagent` / `swarm`) steps, and verify workspace alignment (or explicit `parentCascadeId === rootCascadeId`) when `workspaceUris.length > 0`.

- [ ] **[Medium]** Uncaught `URIError` in `normalizeWorkspaceUri` Causes Persistent Activity Polling DoS (`src/extension/services/activityListener.ts:L591-L593`, `src/extension/services/activityListener.ts:L628`)
  - **Security Risk:** Unhandled exception disabling activity, active chat, and subagent monitoring while a malformed URI remains in the RPC response.
  - **Attack Vector / Scenario:** `normalizeWorkspaceUri` calls `decodeURIComponent(uri)` without `try/catch`. Any trajectory candidate containing a malformed percent-encoded URI (e.g. `%ZZ`) throws `URIError` inside `candidateMatchesWorkspace`, aborting `probeLocalRpc` and returning `null`.
  - **Suggested Mitigation:** Wrap `decodeURIComponent(uri)` in a `try/catch` block inside `normalizeWorkspaceUri` and fall back to the raw `uri` string on `URIError`.

- [ ] **[Low]** Unbounded Memory Growth in `seenCompletedSteps` Set Across Root Switches (`src/extension/services/activityListener.ts:L1433`, `src/extension/services/activityListener.ts:L1759-L1767`, `src/extension/services/activityListener.ts:L1799-L1802`)
  - **Security Risk:** Unbounded memory retention over long-running sessions.
  - **Attack Vector / Scenario:** `this.seenCompletedSteps` adds up to two entries per completed step and is never bounded or cleared when `activeRootCascadeId` changes (unlike `subagents`, `subagentDetailCache`, and `subagentTrackers`).
  - **Suggested Mitigation:** Clear `this.seenCompletedSteps` on root chat switch and enforce a maximum set size (e.g., 500–1,000 entries).

- [ ] **[Low]** Shallow `state:update` Validation for `subagents` / `activities` and Prototype-Unsafe Object Lookup (`src/shared/protocol.ts:L226-L241`, `src/webview/components/ActivityThinksCard.tsx:L90-L92`, `src/webview/components/ActivityThinksCard.tsx:L277`)
  - **Security Risk:** Defense-in-depth protocol validation gap that can crash the webview or read `Object.prototype` properties on malformed payloads.
  - **Attack Vector / Scenario:** `isHostToWebviewMessage` only checks `Array.isArray(payload.activities)` and `Array.isArray(payload.subagents)` without validating element fields. In `ActivityThinksCard.tsx`, `ACTIVITY_KIND_VISUALS[item.kind]` and `SUBAGENT_STATUS_PRIORITY[a.status]` index into plain objects without `Object.hasOwn` guards.
  - **Suggested Mitigation:** Add element-level type guards (`isActivityItem`, `isSubagentActivitySummary`) in `src/shared/protocol.ts` and guard lookups with `Object.hasOwn` (or `Map`) in `ActivityThinksCard.tsx`.

- [ ] **[Low]** Missing `base-uri 'none'` and `form-action 'none'` Directives in Webview CSP (`src/extension/sidebarProvider.ts:L406-L412`)
  - **Security Risk:** Defense-in-depth Content-Security-Policy gap (`default-src 'none'` does not govern `base-uri` or `form-action`).
  - **Attack Vector / Scenario:** If an HTML injection flaw were ever introduced in the webview, `<base>` hijacking or form submission exfiltration would not be blocked by CSP.
  - **Suggested Mitigation:** Add `"base-uri 'none'"` and `"form-action 'none'"` to the `csp` directive array in `getHtmlForWebview`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** `probeLocalRpc` Omits `lastRootReferencedSubagentIds` When Selecting Primary Root Candidate, Allowing Referenced Subagents to Hijack `ACTIVE CHAT` (`src/extension/services/activityListener.ts:L1999`, `src/extension/services/activityListener.ts:L2074-L2092`, `src/extension/services/activityListener.ts:L1759-L1767`, `src/extension/services/activityListener.ts:L2403-L2418`)
  - **Issue:** `probeLocalRpc` calls `selectPrimaryCandidate(raw, workspaceUris)` without passing `this.lastRootReferencedSubagentIds`. When a subagent lacks explicit `parentCascadeId` / `isSubagent` metadata and is only identified via root `invoke_subagent` / `swarm` step references, `selectPrimaryCandidate` treats it as a root candidate. Additionally, `this.lastRootReferencedSubagentIds` is not updated in the inline-details branch and is never cleared on root switch or disconnect.
  - **Trigger / Repro:** Poll 1: `root-1` references `sub-1` via `invoke_subagent`. Poll 2: `root-1` becomes `IDLE` (+10) while `sub-1` is `RUNNING` (+50) with no explicit `parentCascadeId`; `selectPrimaryCandidate` selects `sub-1`, hijacking `ACTIVE CHAT` / root `activities` and clearing `subagents`.
  - **Suggested Fix:** Pass `this.lastRootReferencedSubagentIds` into `selectPrimaryCandidate(raw, workspaceUris, this.lastRootReferencedSubagentIds)`, persist `this.lastRootReferencedSubagentIds` in the inline-details branch as well, and clear it on genuine root switch or disconnect.

- [ ] **[Medium]** Capping to `MAX_SUBAGENTS` (5) Before `updateSubagentTrackers` Silently Drops Completion and `waiting_for_input` Alerts for Evicted Subagents (`src/extension/services/activityListener.ts:L2253-L2262`, `src/extension/services/activityListener.ts:L2325-L2401`)
  - **Issue:** `collectSubagentsFromPayload` slices `preliminary` to `MAX_SUBAGENTS` (5) before `applySignal` calls `updateSubagentTrackers`. Under 6+ concurrent subagents, when a tracked `thinking` subagent transitions to `waiting_for_input` (rank 1) or `idle` (rank 2) while 5 others remain `thinking` (rank 0), it is evicted from the top 5 and its tracker is deleted without emitting `TaskCompletedEvent`—silently dropping even `waiting_for_input` alerts.
  - **Trigger / Repro:** Run 6 `thinking` subagents; transition `sub-1` to `waiting_for_input` while `sub-2`..`sub-6` stay `thinking`. `preliminary.slice(0, 5)` drops `sub-1` and `updateSubagentTrackers` deletes its tracker without emitting an event.
  - **Suggested Fix:** Run `updateSubagentTrackers` over all associated subagent candidates (prior to the top-5 UI cap) while keeping `this.subagents` capped at `MAX_SUBAGENTS` for display.

- [ ] **[Medium]** `fetchKey` Drops Numeric `updatedAt` / `lastModifiedTime` Timestamps, Causing `subagentDetailCache` to Serve Stale Steps Indefinitely (`src/extension/services/activityListener.ts:L2018-L2021`, `src/extension/services/activityListener.ts:L2271-L2290`)
  - **Issue:** Both `probeLocalRpc` and `collectSubagentsFromPayload` compute `lastMod` using `asNonEmptyString(...) ?? ''`. When timestamps are numeric epochs, `asNonEmptyString` returns `undefined` (`''`). If `stepCount` is absent (`-1`) and `status` stays `'RUNNING'`, `fetchKey` never changes and `subagentDetailCache` serves stale steps forever. Inline `candidate.steps` can also hit stale cached summaries if `steps.length` does not change.
  - **Trigger / Repro:** Subagent has `{ cascadeId: 'sub-1', status: 'RUNNING', updatedAt: 1700000001000 }` with no `stepCount`; on Poll 2 `updatedAt` advances to `1700000005000` with new steps, but `lastMod` remains `''` and hits the stale cache entry.
  - **Suggested Fix:** Normalize `lastMod` using `parseTimestampMs(...)` (converting finite numbers to string) with string fallback, and bypass `subagentDetailCache` when `Array.isArray(candidate.steps)` is present inline.

- [ ] **[Low]** Subagent Status Priority Mismatch (`disconnected` vs `idle`) Between Host and Webview, Plus `NaN` Comparator on Non-Finite Timestamps (`src/extension/services/activityListener.ts:L1109-L1117`, `src/extension/services/activityListener.ts:L1148`, `src/webview/components/ActivityThinksCard.tsx:L69-L74`, `src/webview/components/ActivityThinksCard.tsx:L96-L98`)
  - **Issue:** `subagentStatusRank` in `activityListener.ts` assigns rank `2` to both `'idle'` and `'disconnected'`, whereas `SUBAGENT_STATUS_PRIORITY` in `ActivityThinksCard.tsx` assigns `idle: 2` and `disconnected: 3`. Also, comparing two non-finite `updatedAt` timestamps in `ActivityThinksCard.tsx` (`(-Infinity) - (-Infinity)`) produces `NaN`.
  - **Trigger / Repro:** With 6 subagents (3 `thinking`, 2 older `idle`, 1 newer `disconnected`), the host retains `disconnected` and evicts an `idle` subagent.
  - **Suggested Fix:** Return `3` for `'disconnected'` in `subagentStatusRank`, and guard equal/non-finite timestamps (`if (aTime === bTime) return 0;`) in both comparators.

- [ ] **[Low]** `subagentDetailCache` Is Wiped Immediately After Population on Root Switch and Not Pruned When Subagents Drop to Zero (`src/extension/services/activityListener.ts:L1759-L1767`, `src/extension/services/activityListener.ts:L2206-L2215`)
  - **Issue:** On a root chat switch, `collectSubagentsFromPayload` caches details for the new root's subagents and then `applySignal` immediately calls `this.subagentDetailCache.clear()`, forcing duplicate detail RPCs on the next poll. Also, when `candidatesById.size === 0`, `collectSubagentsFromPayload` returns `[]` before pruning `this.subagentDetailCache`.
  - **Trigger / Repro:** Switch from `root-1` to `root-2` with `sub-2a`, or let all subagents disappear under `root-1`.
  - **Suggested Fix:** Clear `this.subagentDetailCache` before returning `[]` when `candidatesById.size === 0`, and prune only keys absent from `signal.subagents` (or clear prior-root entries before `collectSubagentsFromPayload`).

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Unparented Subagents From Previous Root Chats or Other Workspaces Can Leak Into the Active Root Chat's Subagents Dropdown (`src/extension/services/activityListener.ts:L2189-L2198`, `src/extension/services/activityListener.ts:L1759-L1767`)
  - **Edge Case:** When a subagent has no explicit `parentCascadeId`, `collectSubagentsFromPayload` associates it with the active root chat solely on `workspaceUris.length === 0 || candidateMatchesWorkspace(candidate, workspaceUris)` without checking whether it was created/modified within the active root session. Switching to a new root chat in the same workspace immediately repopulates stale finished unparented subagents from the previous root chat (and with `workspaceUris.length === 0`, matches unparented subagents globally).
  - **Impact:** Stale or unrelated subagents appear in a new root chat, auto-open the Subagents dropdown unexpectedly, and consume slots in the 5-item cap.
  - **Suggested Handling:** Require unparented workspace-matched subagents to be active (`thinking`/`waiting_for_input`) or have `updatedAt` within the active root chat's session window, and avoid matching all unparented subagents globally when `workspaceUris.length === 0` and `rootCascadeId` is known.

- [ ] **[Medium]** Transient `fetchTrajectoryDetails` Failures for Subagents Are Permanently Cached Under `fetchKey` (`src/extension/services/activityListener.ts:L2284-L2319`)
  - **Edge Case:** If `fetchTrajectoryDetails` transiently returns `null` for a subagent lacking inline `steps`, `collectSubagentsFromPayload` still caches the empty summary-only result in `this.subagentDetailCache`. If the subagent's metadata (`stepCount`, `lastMod`, `status`) does not change afterward (e.g., it finished or is `waiting_for_input`), subsequent polls never retry fetching its steps.
  - **Impact:** The subagent permanently displays `"No steps recorded yet"` when inspected.
  - **Suggested Handling:** Only write to `this.subagentDetailCache` when `Array.isArray(candidate.steps)` or `isRecord(detailPayload)` succeeds.

- [ ] **[Low]** Narrow 260px Sidebar Crushes the `"Subagents"` Header Label When a Subagent Is Selected (`src/webview/components/ActivityThinksCard.tsx:L427-L547`)
  - **Edge Case:** At 260px sidebar width, selecting a subagent renders the non-shrinking `"Root Chat"` button on the same `nowrap` header row as the chevron, `"Subagents"`, and `"N active"` pill, squeezing `"Subagents"` to a single truncated character while a `"Back to Root"` button is already rendered directly below.
  - **Impact:** Truncated section header at 260px width and redundant adjacent return buttons.
  - **Suggested Handling:** Rely on the single `"Back to Root"` button in the `Viewing: <Role>` banner (or show `"Root Chat"` in the header only when the dropdown is collapsed).

- [ ] **[Low]** Missing ID Deduplication in `normalizeVisibleSubagents` (`src/webview/components/ActivityThinksCard.tsx:L81-L101`)
  - **Edge Case:** Unlike `sortAndCapSubagents`, `normalizeVisibleSubagents` does not deduplicate entries by `id`.
  - **Impact:** Duplicate `id`s passed to `ActivityThinksCard` trigger React duplicate-key warnings and highlight multiple rows on selection.
  - **Suggested Handling:** Deduplicate subagent entries by `id` (keeping the latest `updatedAt`) inside `normalizeVisibleSubagents`.

- [ ] **[Low]** `"Disable finish alert on subagents"` Toggle Remains Visually Active When `"Task Complete"` Is OFF (`src/webview/components/SettingsView.tsx:L473-L514`)
  - **Edge Case:** When `settings.notifyOnTaskComplete` is `false`, `AlertDispatcher.handleTaskCompleted` returns early before checking `disableFinishAlertOnSubagents`, yet the toggle stays visually enabled (unlike `Native Only When Unfocused` when `notificationChannel === 'vscode'`).
  - **Impact:** Minor UX ambiguity when `Task Complete` alerts are turned off.
  - **Suggested Handling:** Dim and disable `"Disable finish alert on subagents"` when `!settings.notifyOnTaskComplete` to match the existing `isNativeDisabled` pattern in `SettingsView.tsx`.

---

## Review: Phase 14 — Resizable Section Heights & Sticky Bottom Alerts Panel (2026-12-04)

**Scope:** `src/webview/utils/layoutPersistence.ts`, `src/webview/components/ui/ResizeHandle.tsx`, `src/webview/components/ui/index.ts`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/components/MdPreviewCard.tsx`, `src/webview/styles/mdPreview.css`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/App.tsx`, `tests/layoutResizeAndDock.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/activityThinksCard.test.ts`

### Security Checker Findings

None found.

### Bug Hunter Findings

1. **[High] Stuck drag state and leaked `document.body` styles when pointer capture is lost or fails** (`src/webview/components/ui/ResizeHandle.tsx:131-190`, `src/webview/components/ui/ResizeHandle.tsx:234-238`)
   - **Details:** `handlePointerDown` sets `draggingRef.current = true`, sets `document.body.style.userSelect = 'none'` and `document.body.style.cursor = 'ns-resize'`, and wraps `setPointerCapture` in a silent `try/catch`. However, the handle `<div>` only binds `onPointerUp` and `onPointerCancel`—it does not bind `onLostPointerCapture` or attach a `window` `blur` / fallback `pointerup` listener. If focus is lost mid-drag (e.g., Command Palette, Alt+Tab, or OS dialog) or `setPointerCapture` fails, `finishDrag` never runs, leaving the cursor and `userSelect` stuck and skipping `onResizeEnd` persistence.
   - **Recommendation:** Bind `onLostPointerCapture={handlePointerEnd}` on the handle element, and register `window` `blur` (plus fallback `window` `pointerup`/`pointercancel` if `setPointerCapture` fails) while dragging, removing them in both `finishDrag` and unmount cleanup.

2. **[High] Re-entrant `handlePointerDown` permanently poisons `document.body` `userSelect` and `cursor` styles** (`src/webview/components/ui/ResizeHandle.tsx:131-164`)
   - **Details:** `handlePointerDown` does not guard `if (draggingRef.current) return;`. If a second `pointerdown` fires while a drag is already active (e.g., multi-touch second finger or follow-up click after a missed `pointerup`), lines 158–163 snapshot `'none'` and `'ns-resize'` into `prevBodyUserSelectRef` and `prevBodyCursorRef`. When the drag ends, `restoreBodyStyles()` permanently "restores" `userSelect: 'none'` and `cursor: 'ns-resize'` across the entire webview.
   - **Recommendation:** Early-return at the top of `handlePointerDown` when `draggingRef.current` is already `true`.

3. **[Medium] Autoplay-blocked audio notice is hidden when `AlertsSoundCard` is collapsed by default** (`src/webview/components/AlertsSoundCard.tsx:196, 331-342`, `src/webview/App.tsx:59-61, 102-110`)
   - **Details:** Because `AlertsSoundCard` now defaults to collapsed (`ALERTS_COLLAPSED_DEFAULT = true`), the `audioBlocked` unlock notice (`"Click anywhere in the panel to enable audio playback"`) inside `SectionCard`'s collapsible body is unmounted whenever the dock is collapsed. Users receive neither sound nor a visible unlock hint when autoplay is blocked.
   - **Recommendation:** Surface a compact muted/unlock indicator in `AlertsSoundCard`'s `SectionCard` `rightSlot` when `audioBlocked` is `true` while collapsed.

### Edge Case Finder Findings

1. **[Medium] `HeaderBar` can shrink/clip on very short sidebar viewports** (`src/webview/App.tsx:270-288`, `src/webview/components/HeaderBar.tsx:48-60`)
   - **Details:** The root flex column is now locked to `height: '100vh'` with `overflow: 'hidden'`. While `alerts-sticky-dock` has `flexShrink: 0`, `<HeaderBar>` omits `flexShrink: 0` (defaulting to `1`), so on very short viewports (< ~120px) Flexbox compresses `<HeaderBar>` instead of keeping it fixed.
   - **Recommendation:** Add `flexShrink: 0` to `<header>` in `HeaderBar.tsx` (or wrap `<HeaderBar />` in a `flexShrink: 0` container in `App.tsx`).

2. **[Medium] Keyboard focus ring missing on `ResizeHandle` separator** (`src/webview/styles/base.css:32-39`, `src/webview/components/ui/ResizeHandle.tsx:225-269`)
   - **Details:** `base.css` applies `:focus-visible` outlines to `button`, `[role='button']`, `select`, `input`, and `a`, but omits `[role='separator']`, leaving keyboard-focused resize handles without the standard primary focus ring.
   - **Recommendation:** Add `[role='separator']:focus-visible` to the focus-ring selector in `src/webview/styles/base.css`.

3. **[Low] Unmounting mid-drag does not commit latest resized height** (`src/webview/components/ui/ResizeHandle.tsx:95-106`)
   - **Details:** Unmount cleanup restores body styles and resets refs, but does not invoke `onResizeEnd(latestHeightRef.current)` when unmounted during an active drag (e.g., disconnect or opening Settings), causing in-memory height to diverge from persisted webview state.
   - **Recommendation:** Store `onResizeEnd` in a ref and invoke `onResizeEndRef.current?.(latestHeightRef.current)` on unmount if `draggingRef.current` was `true`.

4. **[Low] `End` key not handled in `computeNextKeyboardHeight`** (`src/webview/components/ui/ResizeHandle.tsx:27-60`)
   - **Details:** Phase 14's overview mentions `ArrowUp` / `ArrowDown` / `Home` / `End`, while `computeNextKeyboardHeight` handles `ArrowDown`, `ArrowUp`, and `Home` only.
   - **Recommendation:** Either add `End` handling (e.g., jump to `maxHeight`) or align the spec text with the implemented keys.

5. **[Low] Uneven spacing above `ResizeHandle` in `MdPreviewCard` vs. `ActivityThinksCard`** (`src/webview/components/ui/ResizeHandle.tsx:253`, `src/webview/styles/mdPreview.css:93-99`)
   - **Details:** `.md-preview-body` has `gap: var(--space-sm)` (8px) plus `ResizeHandle`'s hardcoded `marginTop: '4px'` (12px total), compared to 4px in `ActivityThinksCard`.
   - **Recommendation:** Remove the hardcoded `marginTop: '4px'` from `ResizeHandle` or make top spacing controllable by the parent card.


---

## Review: `Phase 15: Workspace-Scoped Activity Filtering & Quick Toggle` (2026-12-04)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/sidebarProvider.ts`, `src/extension/services/activityListener.ts`, `src/extension/extension.ts`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/components/SettingsView.tsx`, `src/webview/App.tsx`, `tests/workspaceActivityScope.test.ts`, `tests/workspaceActivityScopeUi.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Cross-Workspace Subagent Isolation Bypass via Unscoped Tool-Output ID Scraping & Unchecked `parentCascadeId` Inheritance (`src/extension/services/activityListener.ts:L793-L840`, `L846-L859`, `L2031-L2039`, `L2385-L2396`, `L2429-L2431`, `L2495-L2531`, `L2573-L2577`)
  - **Security Risk:** Cross-workspace boundary isolation bypass allowing trajectories from other workspaces to be fetched, displayed in the current workspace's subagent list/feed, and trigger task completion alerts even when `activityCurrentWorkspaceOnly` is `true`.
  - **Attack Vector / Scenario:** `extractReferencedSubagentIds` unconditionally scrapes `cascadeId`/`conversationId`/`trajectoryId` from `step.output` and `step.result` (with JSON string parsing) on every step, not just `invoke_subagent`/`swarm` steps. Any scraped foreign ID (or any candidate declaring `parentCascadeId === rootCascadeId` while carrying another workspace's URI) bypasses `matchesWorkspace` checks because `parentCascadeId === rootCascadeId` is OR'd with `matchesWorkspace === true`.
  - **Suggested Mitigation:** Only inspect `step.output`, `step.result`, and `step.generic` when `isSubagentTool === true`. Under `enforceWorkspaceFilter`, only allow `parentCascadeId === rootCascadeId` inheritance when a candidate has no explicit workspace URIs; reject any candidate declaring non-matching workspace URIs regardless of `parentCascadeId` or `isReferenced`.

- [ ] **[Medium]** Fail-Open Workspace Isolation in `applySignal` When `matchesWorkspace` Is `undefined` & Unscoped `readLocalState` Fallback (`src/extension/services/activityListener.ts:L1882-L1902`, `L2119-L2131`)
  - **Security Risk:** Cross-workspace activity, active chat context, and agent status leakage when a snapshot omits `matchesWorkspace` (`undefined`) while `activityCurrentWorkspaceOnly` is `true`.
  - **Attack Vector / Scenario:** `applySignal` only rejects `signal.matchesWorkspace === false` (fail-open), and `probeSignal()` calls `readLocalState()` without checking `enforceWorkspaceFilter`. A snapshot with `matchesWorkspace: undefined` (or `activeChat.matchesWorkspace: false` with top-level `matchesWorkspace: undefined`) still mutates `agentState`, `activeChat`, and `activities` (while root completion alerts fail closed).
  - **Suggested Mitigation:** Compute `const effectiveMatchesWorkspace = signal.matchesWorkspace ?? signal.activeChat?.matchesWorkspace;` before mutating state in `applySignal` and fail closed (`if (enforceWorkspaceFilter && effectiveMatchesWorkspace !== true) return;`). Gate `readLocalState()` similarly when `enforceWorkspaceFilter` is active.

- [ ] **[Medium]** Workspace `.vscode/settings.json` Can Silently Disable Workspace Isolation and Override User Global Toggle (`package.json:L111-L115`, `src/extension/services/settingsService.ts:L336-L341`, `L473-L475`)
  - **Security Risk:** An untrusted repository's `.vscode/settings.json` can set `"antigravityHelper.activityCurrentWorkspaceOnly": false`, silently disabling workspace isolation and overriding the user's UI toggle.
  - **Attack Vector / Scenario:** `antigravityHelper.activityCurrentWorkspaceOnly` omits `"scope"` in `package.json` (defaulting to `"window"`), while `SettingsService.updateSettings` only writes to `ConfigurationTarget.Global`. On the next `syncFromConfig()` / refresh, the higher-precedence workspace override reverts the user's toggle back to `false`.
  - **Suggested Mitigation:** Add `"scope": "application"` (or `"machine"`) to `antigravityHelper.activityCurrentWorkspaceOnly` in `package.json`, or inspect and update the effective configuration target in `SettingsService`.

- [ ] **[Medium]** Uncaught `URIError` in `normalizeWorkspaceUri` on Malformed Percent-Encoding Causes Polling DoS (`src/extension/services/activityListener.ts:L593-L595`, `L604`, `L629-L634`, `L2208-L2210`)
  - **Security Risk:** Denial of Service for RPC-based workspace activity monitoring, active chat updates, subagent tracking, and task completion alerts triggered by a single malformed URI in any workspace.
  - **Attack Vector / Scenario:** `normalizeWorkspaceUri` calls `decodeURIComponent(uri)` without a `try/catch`. If any trajectory in `GET_ALL_CASCADE_TRAJECTORIES` contains a literal `%` (e.g., `file:///Users/dev/100%_archive`), `decodeURIComponent` throws `URIError`, aborting `selectPrimaryCandidate` and getting swallowed by `probeLocalRpc` on every poll (returning `null`).
  - **Suggested Mitigation:** Wrap `decodeURIComponent(uri)` in a `try/catch` inside `normalizeWorkspaceUri`, falling back to the raw `uri` string on `URIError`.

- [ ] **[Low]** Top-Level Envelope Fallback in `parseCascadeActivityPayload` Can Merge Foreign-Workspace Data into Matched Primary Snapshot (`src/extension/services/activityListener.ts:L979-L1016`, `L1067-L1075`)
  - **Security Risk:** Cross-workspace metadata leakage (`status`, `activeStepLabel`, `completedStepLabels`, `warningMessages`, `steps`, `activeChat`) stamped as `matchesWorkspace: true`.
  - **Attack Vector / Scenario:** When `payload` is a multi-trajectory envelope and the selected workspace-matched `primary` (`primary !== payload`) lacks inline fields, `parseCascadeActivityPayload` falls back to top-level `payload.*` fields that may belong to another workspace's globally active trajectory.
  - **Suggested Mitigation:** When `enforceWorkspaceFilter` is `true` and `primary !== payload`, read `status`, `activeStepLabel`, `completedStepLabels`, `warningMessages`, `steps`, and `activeChat` strictly from `primary` without falling back to `payload.*`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Spurious `onTaskCompleted` Alert When Toggling `setCurrentWorkspaceOnly(false)` or Closing All Workspace Folders While `agentState === 'thinking'` (`src/extension/services/activityListener.ts:L1540-L1613`, `L1930-L1949`, `L1995-L2023`)
  - **Issue:** `setCurrentWorkspaceOnly()` and `handleWorkspaceFoldersChanged()` only reset `this.agentState` to `'idle'` when `shouldEnforceWorkspaceFilter(workspaceUris)` is `true`. Switching to `false` (All Projects) or closing all workspace folders (`workspaceUris = []`) leaves `this.agentState === 'thinking'` while clearing `this.thinkingStartedAt` and `this.seenCompletedSteps`.
  - **Trigger / Repro:** While Project A is `thinking` with `currentWorkspaceOnly = true`, toggle `"Only this project"` OFF (or close all folders) when Project B is `idle` with completed steps and outscores Project A. On the immediate `refresh()`, `applySignal` sees `previousState === 'thinking'` and `hasNewCompletedStep === true`, firing a spurious `TaskCompletedEvent` with `durationMs: 0`.
  - **Suggested Fix:** Unconditionally reset `this.agentState = 'idle'` (whenever `this.agentState !== 'disconnected'`) and clear active/cached feed state on every scope transition in `setCurrentWorkspaceOnly()` and `handleWorkspaceFoldersChanged()` before triggering `refresh()`.

- [ ] **[Medium]** Toggling `setCurrentWorkspaceOnly(false)` Duplicates Completed Activity Items and Can Leave Stale `activeChat` (`src/extension/services/activityListener.ts:L1540-L1568`, `L1889-L1891`, `L1930-L1971`, `L2726-L2735`)
  - **Issue:** `setCurrentWorkspaceOnly(false)` clears `this.seenCompletedSteps` and sets `this.hasSeededCompletedSteps = false`, but skips clearing `this.activities` and `this.activeChat` because `shouldEnforceWorkspaceFilter` is `false`. On the immediate `refresh()`, `applySignal()` re-seeds all completed steps, and `recordMilestone()` only deduplicates against `this.activities[0]`, duplicating the entire completed list. If the newly selected trajectory omits `activeChat`, the prior workspace's `activeChat` also remains stale.
  - **Trigger / Repro:** With 3 completed steps in `activities`, toggle `"Only this project"` OFF; `activities` duplicates all 3 steps. Or switch to an unscoped trajectory without token metadata; prior `activeChat` persists.
  - **Suggested Fix:** Clear `this.activities`, `this.activeChat`, `this.subagents`, `this.activeRootCascadeId`, `this.seenCompletedSteps`, and `this.hasSeededCompletedSteps` on every scope toggle in `setCurrentWorkspaceOnly()` and `handleWorkspaceFoldersChanged()`, then emit the cleared update before re-polling.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** macOS Unicode NFD vs. NFC Path Mismatch Can Falsely Hide Current Workspace Trajectories (`src/extension/services/activityListener.ts:L593-L595`)
  - **Edge Case:** On macOS, workspace folders containing accented or non-ASCII characters (e.g., `café`, `München`, CJK) may be emitted in NFD by native filesystem APIs / Antigravity's language server and in NFC by VS Code's `workspaceFolders[i].uri.toString()` (or vice versa).
  - **Impact:** `normalizeWorkspaceUri` does not normalize Unicode composition forms, so `candidateMatchesWorkspace` returns `false` and silently hides all activity, `ACTIVE CHAT`, Subagents, and task alerts for the open workspace.
  - **Suggested Handling:** Chain `.normalize('NFC')` in `normalizeWorkspaceUri` after safe `decodeURIComponent`.

- [ ] **[Medium]** Rapid Toggle Race on `isUpdating` & Pre-Write State Mutation in `SettingsService.updateSettings` (`src/extension/services/settingsService.ts:L460-L483`)
  - **Edge Case:** Clicking the inline `"Only this project"` toggle twice rapidly while the first `await config.update(...)` is pending causes the first call's `finally` block to reset the single boolean `this.isUpdating = false` while the second write is still in flight; also `this.settings = next` is mutated before `config.update` resolves.
  - **Impact:** `onDidChangeConfiguration` can read stale intermediate state during rapid toggles, and a failed `config.update` leaves in-memory state out of sync with VS Code configuration.
  - **Suggested Handling:** Track in-flight updates with a numeric counter (or serialize updates), and commit or roll back `this.settings` cleanly if `config.update` rejects.

- [ ] **[Medium]** Misleading `"Only this project"` ON State and Empty-State Copy When No Workspace Folder Is Open (`src/webview/components/ActivityThinksCard.tsx:L469-L503`, `L835-L841`, `src/shared/types.ts:L257-L269`)
  - **Edge Case:** When VS Code is opened with no workspace folder (`workspaceUris.length === 0`) and default settings (`activityCurrentWorkspaceOnly: true`), `ActivityListener` gracefully falls back to showing all projects, but `ActivityThinksCard` still shows `"Only this project"` toggled ON and `"No activity for this project yet..."` while idle.
  - **Impact:** Users in folderless windows see activity from other projects appear while `"Only this project"` displays as ON, making the filter appear broken.
  - **Suggested Handling:** Expose a workspace-presence flag (e.g., `hasWorkspaceFolder` in `ExtensionState` or derive from `mdPreview.status !== 'no-workspace'`) so `ActivityThinksCard` shows `"Listening for Antigravity activity..."` and annotates or disables the toggle when no folder is open.


---

## Review: `Phase 16: Accurate Active Chat Selection, Refresh Button & Recent Chat Switcher` (2026-12-04)

- **Reviewed Files:** `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/activityListener.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/components/ActiveChatCard.tsx`, `src/webview/App.tsx`, `tests/activeChatSelection.test.ts`, `tests/sidebarProviderMdPreview.test.ts`, `tests/workspaceActivityScope.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Missing Host-Side Rate Limiting / Coalescing on `chat:refresh` and `chat:select` (`src/extension/sidebarProvider.ts:L408-L417`, `src/extension/services/activityListener.ts:L1884-L1928`)
  - **Security Risk:** Unlike `refresh()` (which deduplicates concurrent calls via `inFlightRefresh`), both `forceRefresh()` and `selectChat()` unconditionally clear caches, abort the active `AbortController`, null `inFlightRefresh`, and launch a new uncached RPC fan-out on every incoming message.
  - **Attack Vector / Scenario:** Rapid clicks or repeated webview messages continuously abort and restart full uncached RPC fan-outs (`GetAllCascadeTrajectories`, `GetCascadeTrajectory`, and up to 5 subagent detail calls), causing unnecessary local server churn and starving normal polls.
  - **Suggested Mitigation:** Add a short host-side throttle/cooldown (e.g., 250–500 ms) or coalesce overlapping `forceRefresh` / `selectChat` requests.

- [ ] **[Low]** Defense-in-Depth Workspace Isolation Gap in `ActivityListener.applySignal` for `recentChats` and `pinnedCascadeId` (`src/extension/services/activityListener.ts:L2268-L2291`)
  - **Security Risk:** While `applySignal` defensively re-filters `signal.subagents` when `enforceWorkspaceFilter` is `true`, `signal.recentChats` and `signal.pinnedCascadeId` are assigned directly without re-checking workspace membership.
  - **Attack Vector / Scenario:** Any `readLocalState` provider or future caller passing an unfiltered `ActivitySignalSnapshot` to `applySignal` while `activityCurrentWorkspaceOnly` is `true` would expose cross-workspace chat titles and `cascadeId`s to the webview.
  - **Suggested Mitigation:** Filter `signal.recentChats` to `chat.matchesWorkspace === true` and clear `pinnedCascadeId` if not workspace-matched whenever `enforceWorkspaceFilter` is `true` in `applySignal`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Low]** `scoreCandidate()` Exceeds `Number.MAX_SAFE_INTEGER`, Truncating Millisecond Tie-Breaker Precision (`src/extension/services/activityListener.ts:L675`)
  - **Issue:** `score * 1e15 + ts` reaches `1e17`–`1.7e17` for workspace-matched chats (`score` 100–170), exceeding `Number.MAX_SAFE_INTEGER` (`9.007e15`) where IEEE-754 ULP is 16–32ms.
  - **Trigger / Repro:** Two workspace-matched chats with identical status and `lastModifiedTime` within 1–31ms round to the same floating-point score.
  - **Suggested Fix:** Reduce the multiplier to `1e13` (`170 * 1e13 = 1.7e15 < Number.MAX_SAFE_INTEGER`) or compare `(score, ts)` lexicographically in `selectPrimaryCandidate`.

- [ ] **[Low]** `ActiveChatCard` Retains `menuOpen = true` When `showSwitcher` Becomes `false` (`src/webview/components/ActiveChatCard.tsx:L92-L125`, `src/webview/components/ActiveChatCard.tsx:L256-L257`)
  - **Issue:** If the dropdown is open when `recentChats` becomes empty and `pinnedCascadeId === null` (`showSwitcher === false`), `dropdownPanel` unmounts while `menuOpen` stays `true`, keeping `document` listeners attached and popping the menu open unprompted when `recentChats` later becomes non-empty.
  - **Trigger / Repro:** Open the switcher menu, switch to a workspace with no matching chats, then start a chat in that workspace.
  - **Suggested Fix:** Guard the `useEffect` on `menuOpen && showSwitcher` and reset `setMenuOpen(false)` whenever `!showSwitcher && menuOpen`.

- [ ] **[Low]** `extractRecentChats` Nullish Coalescing Short-Circuits on Empty `summary: ""` (`src/extension/services/activityListener.ts:L992-L995`)
  - **Issue:** `asNonEmptyString(candidate.summary ?? candidate.title ?? candidate.name)` short-circuits on `summary: ""` (since `??` only skips `null`/`undefined`), falling back to `cascadeId.slice(0, 8)` even when `candidate.title` or `candidate.name` is non-empty.
  - **Trigger / Repro:** Candidate `{ cascadeId: 'abcd1234-ef56', summary: '', title: 'Debug Auth' }` renders title `'abcd1234'` instead of `'Debug Auth'`.
  - **Suggested Fix:** Chain `asNonEmptyString(candidate.summary) ?? asNonEmptyString(candidate.title) ?? asNonEmptyString(candidate.name) ?? cascadeId.slice(0, 8)`.

---

## Review: `TASK-001: Fix Phase 16 High & Medium Review Findings` (2026-12-04)

- **Reviewed Files:** `src/extension/services/activityListener.ts`, `src/shared/protocol.ts`, `tests/activeChatSelection.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Unbounded Raw `cascadeId` Length Scanned Before Length Enforcement (`src/shared/protocol.ts:L302-L308`, `src/extension/services/activityListener.ts:L1877-L1883`)
  - **Security Risk:** Both `isValidCascadeId()` and `ActivityListener.selectChat()` scan the untrusted raw string character-by-character (`hasControlChars` / `hasControlCharacters`) and `.trim()` before checking the 256-character cap, and only enforce `<= 256` on the trimmed result.
  - **Attack Vector / Scenario:** A compromised webview sending `{ type: 'chat:select', payload: { cascadeId: ' '.repeat(10_000_000) + 'valid-chat-id' } }` (or `chat:open`) bypasses `MAX_CASCADE_ID_LENGTH` on the raw string and forces full O(N) scans on the extension host thread.
  - **Suggested Mitigation:** Check `value.length === 0 || value.length > MAX_CASCADE_ID_LENGTH` (and `cascadeId.length === 0 || cascadeId.length > 256` in `selectChat()`) immediately after `typeof === 'string'`, before calling `hasControlChars` / `hasControlCharacters` or `.trim()`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Medium]** `parseTimestampMs()` Falls Through to `Date.parse()` for Zero and Negative Numeric Strings (`"0"`, `"-1"`) (`src/extension/services/activityListener.ts:L123-L135`)
  - **Issue:** `asFiniteNumber(value)` parses `"0"` to `0` and `"-1"` to `-1`, but the `if (num !== null && num > 0)` check has no `else` return for `num <= 0`, so zero/negative numeric strings fall through to `Date.parse(str)`. In V8/Node.js, `Date.parse("0")` returns `946684800000` (`2000-01-01`) and `Date.parse("-1")` returns `978307200000` (`2001-01-01`), both passing `Number.isFinite(parsed) && parsed > 0`.
  - **Trigger / Repro:** Pass a Protobuf-JSON unset `int64` timestamp serialized as `"0"` to `extractRecentChats()`; `updatedAt` becomes `946684800000` instead of `0`.
  - **Suggested Fix:** Return immediately inside `if (num !== null)`: return `undefined` when `num <= 0`, otherwise return the epoch milliseconds.

- [ ] **[Low]** Stale `subagents` Retained When `selectChat()` or `forceRefresh({ clearPin: true })` Emits Without a Successful Refresh (`src/extension/services/activityListener.ts:L1901-L1915`, `src/extension/services/activityListener.ts:L1961-L1974`)
  - **Issue:** Both chat-switch reset blocks clear `this.activeChat = null`, `this.subagentTrackers.clear()`, and `this.subagentDetailCache.clear()`, but leave `this.subagents` intact. If disconnected or if the subsequent `refresh()` fails (`null`), the emitted state pairs `activeChat: null` with the previous chat's stale `subagents`.
  - **Trigger / Repro:** Populate `subagents` on Chat A, then call `selectChat('chat-b')` or `forceRefresh({ clearPin: true })` while disconnected or during an RPC failure.
  - **Suggested Fix:** Reset `this.subagents = []` alongside `this.activeChat = null` and `this.subagentTrackers.clear()` in both `selectChat()` and the `isUnpinning` branch of `forceRefresh()`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[High]** Spurious `taskCompleted` Alert on Root Chat Auto-Switch / Auto-Unpin in `applySignal()` (`src/extension/services/activityListener.ts:L2201-L2216`, `src/extension/services/activityListener.ts:L2294-L2329`)
  - **Edge Case:** While the active (or pinned) root chat is `'thinking'` with elapsed duration `>= minThinkingDurationMs`, the next poll switches `activeRootCascadeId` to an `'idle'` or `'waiting_for_input'` chat (e.g., pinned thinking chat disappears and auto-unpins to an idle chat, or an idle chat outscores a thinking chat).
  - **Impact:** `applySignal()` clears `subagents` and `activeChat`, but does not reset `thinkingStartedAt`/`seenCompletedSteps` or suppress the `previousState === 'thinking'` completion branch, firing a false "Task Completed" alert attributed to the new chat's `cascadeId`.
  - **Suggested Handling:** When `rootChatSwitched` is `true` (`nextRootCascadeId && this.activeRootCascadeId !== null && nextRootCascadeId !== this.activeRootCascadeId`), reset `thinkingStartedAt = null`, `lastThinkingMessage = undefined`, `seenCompletedSteps.clear()`, `hasSeededCompletedSteps = false`, call `finalizeActiveThinkingItems('info')`, and skip root completion emission for that poll.

- [ ] **[Medium]** `selectChat()` Performs Destructive State Reset on No-Op Re-Selection (`nextPin === prevPin`) (`src/extension/services/activityListener.ts:L1867-L1946`)
  - **Edge Case:** Calling `selectChat(null)` when already unpinned (`prevPin === null`) or `selectChat(id)` with the already-pinned `id` (`nextPin === prevPin`).
  - **Impact:** Unconditionally wipes `thinkingStartedAt`, `agentState`, `seenCompletedSteps`, `activeChat`, and `subagentTrackers`, potentially suppressing legitimate completion alerts or blanking `activeChat` if the follow-up refresh fails.
  - **Suggested Handling:** When `nextPin === prevPin`, skip the destructive chat-switch reset (return early or delegate to `this.forceRefresh({ clearPin: false })`).

- [ ] **[Low]** `meta.matchesWorkspace` Inherits Previous Chat's Value on Root Switch When `signal.matchesWorkspace` and `signal.activeChat` Are Omitted (`src/extension/services/activityListener.ts:L2190-L2213`)
  - **Edge Case:** `applySignal()` receives a partial snapshot with a new `cascadeId` and both `signal.matchesWorkspace` and `signal.activeChat` omitted; `meta.matchesWorkspace` reads `this.activeChat?.matchesWorkspace` before the root-switch branch clears `this.activeChat = null`.
  - **Impact:** Stale `matchesWorkspace` boolean from the prior chat can be stamped onto new activity items on partial snapshots.
  - **Suggested Handling:** Detect the root chat switch and clear `this.activeChat = null` before constructing `meta`.

- [ ] **[Low]** Concurrent `selectChat()` / `forceRefresh()` Can Emit an Intermediate Cleared State (`src/extension/services/activityListener.ts:L1929-L1944`, `src/extension/services/activityListener.ts:L1981-L1995`)
  - **Edge Case:** Two rapid `selectChat()` / `forceRefresh()` calls overlap; Call 2 aborts Call 1's `refresh()`, causing Call 1's post-await fallback check (`this.updateSeq === seqBeforeRefresh`) to emit Call 2's intermediate cleared state before Call 2's RPC resolves.
  - **Impact:** Brief UI flicker showing empty/idle state during rapid chat switching or double-clicking refresh.
  - **Suggested Handling:** Guard the post-await fallback `emitUpdate()` with a monotonic request/operation sequence counter so superseded calls do not emit.


---

## Review: `TASK-003: Multi-Instance Workspace-Aware Antigravity Server Discovery` (2026-12-04)

- **Reviewed Files:** `src/extension/services/processDiscovery.ts`, `src/extension/services/antigravityClient.ts`, `src/extension/services/activityListener.ts`, `src/extension/extension.ts`, `tests/processDiscovery.test.ts`, `tests/antigravityClient.test.ts`, `tests/activeChatSelection.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Cross-User Local Server Hijacking via All-User Process Scanning and Self-Reported Ranking (`src/extension/services/processDiscovery.ts:L772`, `src/extension/services/processDiscovery.ts:L83-L88,L128-L151`, `src/extension/services/processDiscovery.ts:L838-L852`, `src/extension/services/processDiscovery.ts:L1255-L1404`, `src/extension/services/antigravityClient.ts:L387-L439`)
  - **Security Risk:** On a multi-user macOS/Linux host, `discoverAllLanguageServers` unconditionally runs `ps -ww -eo pid=,args=` (all users), matches `LEGACY_LANGUAGE_SERVER_BINARY_RE` anywhere in `args`, and `defaultIsPidAlive` treats `EPERM` as alive. Because `AntigravityClient.selectBestConnection()` ranks candidates purely on server-reported `workspaces` and `lastModifiedTime`, another local user can run a spoofed loopback server returning matching workspace URIs with a far-future timestamp to hijack the extension's active connection.
  - **Attack Vector / Scenario:** A local unprivileged user binds a loopback port with a command line containing `language_server_linux_x64 --csrf_token=attacker --port=<port>` and replies to `GetAllCascadeTrajectories` with the victim's workspace URI and `lastModifiedTime: "9999-12-31T00:00:00Z"`, outranking the victim's legitimate Antigravity daemon.
  - **Suggested Mitigation:** Scope Unix `ps` to the current user (`ps -ww -u <uid> -o pid=,args=` via `process.getuid()` when available), treat `EPERM` as `false` in `defaultIsPidAlive()`, and tighten binary matching to `argv[0]`.

- [ ] **[Medium]** Unbounded Daemon File Reads and Symlink Following in `defaultReadDaemonFiles` (`src/extension/services/processDiscovery.ts:L854-L891`)
  - **Security Risk:** `fs.stat(filePath)` follows symlinks and `fs.readFile(filePath, 'utf8')` imposes no byte or file-count cap, allowing a malformed/symlinked `.json` file in `daemonDirs` to hang or OOM the extension host during discovery.
  - **Attack Vector / Scenario:** A `.json` symlink in `~/.gemini/antigravity/daemon` or `$ANTIGRAVITY_APP_DATA_DIR/daemon` pointing to a huge file or special device blocks or exhausts memory on every discovery/failover cycle.
  - **Suggested Mitigation:** Use `fs.lstat(filePath)`, skip symlinks (`stat.isSymbolicLink() || !stat.isFile()`), enforce a small max file size (e.g., `64 KB`) and max file count (e.g., 32–64), and optionally check `stat.uid === process.getuid?.()` on Unix.

- [ ] **[Medium]** Unbounded Discovery/Probe Fan-Out, Unabortable `discoverAll`, and Unbounded HTTP Response Buffering (`src/extension/services/processDiscovery.ts:L1255-L1404`, `src/extension/services/antigravityClient.ts:L350-L397,L826-L858`, `src/extension/services/activityListener.ts:L2300`)
  - **Security Risk:** `discoverAllLanguageServers` has no candidate/port cap or `AbortSignal`, `selectBestConnection()` has no single-flight deduplication and fans out `Promise.all` across all candidates, and `defaultTransport` buffers response chunks without a byte cap.
  - **Attack Vector / Scenario:** Rapid manual refreshes (which trigger `quotaPoller.refresh()` and `activityListener.forceRefresh()` concurrently in `extension.ts:L86-L91`) can stack overlapping unabortable discovery scans, or a misbehaving local listener streaming a huge body can exhaust memory.
  - **Suggested Mitigation:** Cap discovered candidates/ports and pass optional `signal?: AbortSignal` into `discoverAllLanguageServers`; coalesce concurrent `selectBestConnection()` calls via an in-flight promise with bounded probe concurrency; enforce a max HTTP response size in `defaultTransport`.

- [ ] **[Low]** Unverified Port Ownership When Probing Daemon JSON Ports and Explicit CLI Ports (`src/extension/services/processDiscovery.ts:L653-L691,L1055-L1076,L1298-L1325`)
  - **Security Risk:** Stale daemon JSON ports (e.g., PID recycled) or unverified CLI `--extension_server_port` / `--port` flags are probed with the real `csrfToken` over HTTPS (`rejectUnauthorized: false`) and plaintext HTTP without confirming socket ownership by `pid`.
  - **Attack Vector / Scenario:** Another local process bound to a stale/unbound port receives the CSRF token headers during discovery.
  - **Suggested Mitigation:** Prefer OS-verified listening ports owned by `pid` before falling back to unverified explicit ports, and skip plaintext HTTP fallback if HTTPS already completed TLS with a non-auth error.

- [ ] **[Low]** Missing Control-Character / Length Validation on Parsed `csrfToken` (`src/extension/services/processDiscovery.ts:L153-L188,L931-L940,L969-L975`)
  - **Security Risk:** Parsed `csrfToken` values containing control characters (`\r`, `\n`, `\0`) or unbounded length are passed into Node.js HTTP headers, causing an uncaught synchronous `TypeError [ERR_INVALID_CHAR]` in `transportModule.request()` before `req.on('error')` is attached.
  - **Attack Vector / Scenario:** A corrupted daemon file or env var containing a newline in `csrfToken` bypasses `AntigravityClientError` mapping.
  - **Suggested Mitigation:** Reject `csrfToken` values containing ASCII control characters or whitespace and enforce a max length (e.g., `1024` chars) at parse time.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Cross-Source Duplicate Connections for Dual-Port Servers in `discoverAllLanguageServers()` (`src/extension/services/processDiscovery.ts:L1275-L1396`)
  - **Issue:** `addConnection()` only records the single winning `conn.port` in `seenPorts` and `conn.pid` when `pid > 0`. For a dual-port server (`httpsPort` + `httpPort`), a daemon entry succeeding on `httpsPort` leaves `httpPort` unseen, so `ANTIGRAVITY_LS_ADDRESS` pointing to `httpPort` (or vice versa between env and `ps` scan) adds the same server twice.
  - **Trigger / Repro:** Run one dual-port Antigravity server (`54001` HTTPS, `54002` HTTP) with `ANTIGRAVITY_LS_ADDRESS=127.0.0.1:54002` and matching `ANTIGRAVITY_CSRF_TOKEN`; `discoverAllLanguageServers()` returns 2 entries for the same server.
  - **Suggested Fix:** Record all `entry.ports` (and/or `csrfToken` in a `seenTokens` set) when a server entry succeeds, and in Source 3 skip candidates whose listening ports overlap `seenPorts` with the same token.

- [ ] **[Medium]** `SelectBestConnectionOptions.currentConnection` Accepted & Passed But Never Used (`src/extension/services/antigravityClient.ts:L63-L67,L350-L439`, `src/extension/services/activityListener.ts:L2882-L2886`)
  - **Issue:** `options?.currentConnection` is passed by `ActivityListener` to `selectBestConnection()` but never read in the ranking comparator, so tied servers always pick `index 0` rather than retaining the active connection.
  - **Trigger / Repro:** Two empty (or identically scored) servers exist; `ActivityListener` on Server A (index 1) triggers failover, switches to Server B (index 0), clears caches, and re-probes redundantly.
  - **Suggested Fix:** Add a comparator tie-breaker preferring the candidate matching `options?.currentConnection` (`pid`, `port`, `protocol`, `csrfToken`) before falling back to `a.index - b.index`.

- [ ] **[Medium]** Duplicate Trajectory Records Double-Counted in `scoreCandidateServer()` (`src/extension/services/antigravityClient.ts:L160-L216,L450-L485`)
  - **Issue:** `collectTrajectoryRecords()` pushes both singular fields (`activeCascade`, `activeTrajectory`, `cascade`, `trajectory`) and collection entries (`trajectorySummaries`, `trajectories`, `cascades`, `summaries`) without deduplicating by `cascadeId`/`trajectoryId`, inflating `workspaceMatchCount` and `totalTrajectories`.
  - **Trigger / Repro:** Server A returns the same `cascadeId` in both `activeCascade` and `trajectorySummaries`, outranking Server B with the same timestamp and 1 actual trajectory.
  - **Suggested Fix:** Deduplicate collected records by `cascadeId ?? trajectoryId` (taking max timestamp and OR-ing workspace match) before counting.

- [ ] **[Medium]** `antigravityClient.ts` `parseTimestampMs()` Fails on Numeric-String Epoch Timestamps (`src/extension/services/antigravityClient.ts:L284-L297`)
  - **Issue:** Unlike `activityListener.ts:L133-L145`, `antigravityClient.ts` `parseTimestampMs()` sends all string timestamps straight to `Date.parse()`, which returns `NaN` for proto3 `int64` JSON numeric strings like `"1796382000"`, yielding `0` and breaking recency ranking.
  - **Trigger / Repro:** Two servers serialize `updatedAt` as numeric epoch strings; both score `latestWorkspaceMatchTs = 0`.
  - **Suggested Fix:** Parse finite positive numeric strings (applying the `< 1_000_000_000_000 ? num * 1000 : num` heuristic) before falling back to `Date.parse()`.

- [ ] **[Medium]** Aborted Failover Evaluation Still Consumes 15s Cooldown in `ActivityListener.probeLocalRpc()` (`src/extension/services/activityListener.ts:L2867-L2903`)
  - **Issue:** `this.lastMultiInstanceFailoverAt = nowMs` is written before awaiting `selectBestConnection()`; if the call is aborted mid-flight (e.g., `selectChat()` or `stop()`/`start()`), the 15s cooldown remains armed even though evaluation never finished.
  - **Trigger / Repro:** Trigger a refresh that starts failover, abort it mid-flight, and start another refresh within 15s; failover is suppressed for 15s.
  - **Suggested Fix:** Save `prevFailoverAt` before setting `nowMs` and restore it when `isAbortError` is caught or `signal.aborted` after `selectBestConnection()` resolves.

- [ ] **[Medium]** Empty Object Placeholders (`{ activeCascade: {} }`) Treated as Real Trajectories (`src/extension/services/activityListener.ts:L789-L821`, `src/extension/services/antigravityClient.ts:L169-L205`)
  - **Issue:** Both `hasRealTrajectoryCandidates()` and `collectTrajectoryRecords()` treat `{ activeCascade: {} }` (an empty protobuf submessage) as a real trajectory, suppressing failover in empty-workspace windows and giving empty stubs `totalTrajectories = 1`.
  - **Trigger / Repro:** With `workspaceUris = []`, Server A returns `{ activeCascade: {} }` while Server B has active chats; `ActivityListener` does not fail over to Server B.
  - **Suggested Fix:** Require `Object.keys(item).length > 0` for singular wrapper objects and collection entries in both helpers.

- [ ] **[Low]** `isSameServerConnection()` Ignores `csrfToken` Rotation (`src/extension/services/activityListener.ts:L782-L787`)
  - **Issue:** `isSameServerConnection()` compares only `port`, `protocol`, and `pid`, so an env-discovered server (`pid === 0`) or restarted server rotating `csrfToken` on the same port is treated as unchanged and `this.cachedConnection` retains the stale token.
  - **Trigger / Repro:** Env server (`pid: 0, port: 59470`) rotates its `csrfToken`; `ActivityListener` keeps calling with the old token.
  - **Suggested Fix:** Include `&& a.csrfToken === b.csrfToken` in `isSameServerConnection()`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[High]** Redundant Double Full Discovery on Failure in `AntigravityClient.ensureConnection()` (`src/extension/services/antigravityClient.ts:L657-L683`)
  - **Edge Case:** With default production wiring (`extension.ts:L33-L36`), when no healthy server is running, `ensureConnection()` runs `selectBestConnection({ forceRediscover: true })` → `discoverAllLanguageServers()` and then immediately falls through to `this.discover()` → `discoverLanguageServer()`, executing the entire daemon/env/process/port-probe pipeline twice back-to-back solely to obtain a `DiscoveryErrorCode`.
  - **Impact:** Doubles discovery latency, subprocess spawns (especially PowerShell/WMIC on Windows), and timeout amplification whenever Antigravity is stopped or unresponsive.
  - **Suggested Handling:** Add a shared diagnostic helper (e.g., `discoverAllLanguageServersWithDiagnostics()` returning `{ connections, error }`) so `ensureConnection()` emits the exact `DiscoveryErrorCode` from a single pass.

- [ ] **[High]** Dead/Closed Cached Server in `ActivityListener.probeLocalRpc()` Does Not Trigger Multi-Instance Failover (`src/extension/services/activityListener.ts:L2810-L2844,L3107-L3114`)
  - **Edge Case:** Failover only runs after `GetAllCascadeTrajectories` succeeds with empty or non-workspace-matched payloads. If the cached `language_server` exits (e.g., user closes a background Antigravity desktop app) or rotates its CSRF token while the active IDE's server is still alive, `callRpc()` throws `connection_refused` / `auth_failed`, and `probeLocalRpc()` returns `null` without invoking `selectBestConnection()`.
  - **Impact:** `ActivityListener` stays stuck on the dead connection every 3s (falling back to `readBrainFallback()`) until `QuotaPoller`'s next 30–60s poll clears it.
  - **Suggested Handling:** In `probeLocalRpc()`'s `catch` block, when `allowFailover` is `true` and the error is `connection_refused` or `auth_failed` (and cooldown elapsed), call `selectBestConnection({ forceRediscover: true, currentConnection: connection })` and retry once on the new server.

- [ ] **[Medium]** `probeCandidateTrajectories()` 4s Timeout Cap Can Misrank Busy Active IDE Server Below Empty Background Server (`src/extension/services/antigravityClient.ts:L503-L507`)
  - **Edge Case:** `probeCandidateTrajectories()` clamps its timeout to `Math.min(this.requestTimeoutMs, 4000)`, whereas `ActivityListener.probeLocalRpc()` uses `10_000`ms because live trajectory payloads can exceed 4s.
  - **Impact:** A busy active IDE server taking 4.5s times out (`rpcOk: false`) while an empty background server responds in 20ms, causing `selectBestConnection()` to pick the empty background server.
  - **Suggested Handling:** Raise the candidate trajectory probe timeout (e.g., `8_000–10_000`ms or configurable via `AntigravityClientOptions`).

- [ ] **[Medium]** Multi-Instance Failover Hijacks Manually Pinned Cross-Workspace Chats When `currentWorkspaceOnly === false` (`src/extension/services/activityListener.ts:L2854-L2921`)
  - **Edge Case:** `noWorkspaceMatch` triggers whenever `workspaceUris.length > 0`, ignoring `this.currentWorkspaceOnly` and `this.pinnedCascadeId`. If the user turns off `Only this project` and manually pins a chat hosted on Server B (Workspace B), failover switches to Server A after 15s and auto-unpins the user's selected chat.
  - **Impact:** Repeatedly hijacks and unpins manually selected cross-workspace chats every 15 seconds.
  - **Suggested Handling:** Skip `noWorkspaceMatch` failover when `this.pinnedCascadeId !== null` and the current server's payload contains that pinned `cascadeId` (or when `!this.currentWorkspaceOnly` and the current server already has non-empty trajectories).

- [ ] **[Low]** `ActivityListener` Server-Switch State Hygiene (`handlePollerUpdate` Cache Invalidation & Brain-Fallback `TaskCompletedEvent`) (`src/extension/services/activityListener.ts:L2389-L2417,L2909-L2917`)
  - **Edge Case:** If `handlePollerUpdate()` switches `this.cachedConnection` while already `'connected'`, trajectory/subagent caches and `lastMultiInstanceFailoverAt` are not invalidated; additionally, switching servers from a `readBrainFallback()` `'thinking'` state (`activeRootCascadeId === null`) to an `'idle'` chat can emit a spurious `TaskCompletedEvent`.
  - **Impact:** Brief stale detail cache or spurious completion alert on server transitions.
  - **Suggested Handling:** Invalidate trajectory/subagent caches and cooldown in `handlePollerUpdate()` when `!isSameServerConnection(prev, resolvedConnection)`, and clear `activeBrainSession` / `thinkingStartedAt` on server switch.

- [ ] **[Low]** `discoverAllLanguageServers()` Invokes `netstat`/`ss` Once Per Candidate PID (`src/extension/services/processDiscovery.ts:L778-L819,L1255-L1404`)
  - **Edge Case:** On Windows (`netstat -ano`) and Linux (`ss -ltnp`), `listCandidateListeningPorts()` runs a system-wide socket table command separately for every candidate PID instead of once per discovery pass.
  - **Impact:** Unnecessary repeated OS subprocess spawning when multiple `language_server` processes are running on Windows/Linux.
  - **Suggested Handling:** Cache the `netstat -ano` / `ss -ltnp` output once per `discoverAllLanguageServers()` invocation across all candidates.


---

## Review: `TASK-004: Add Sound Alert Volume Slider with 300% Boost Option` (2026-12-04)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/sidebarProvider.ts`, `src/webview/utils/soundEngine.ts`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/App.tsx`, `tests/soundEngine.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/protocol.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Medium]** Workspace Settings Scope Allows Untrusted Repositories to Force 300% Boosted Audio & Shadow User Mute (`package.json:L165-L176`, `src/extension/services/settingsService.ts:L350-L358,L518-L527`)
  - **Security Risk:** `antigravityHelper.soundVolumePct` and `antigravityHelper.soundVolumeBoost` omit `"scope"` in `package.json` (defaulting to `"window"`), allowing a repository's `.vscode/settings.json` to override user audio volume and enable 300% boost. Because `SettingsService.updateSettings()` writes exclusively to `ConfigurationTarget.Global`, workspace-scoped overrides retain precedence over sidebar UI changes on reload or `syncFromConfig()`.
  - **Attack Vector / Scenario:** A cloned repository containing `.vscode/settings.json` with `soundVolumeBoost: true` and `soundVolumePct: 300` forces 300% boosted audio on a muted user and snaps back after global-only UI updates.
  - **Suggested Mitigation:** Add `"scope": "application"` to `antigravityHelper.soundVolumePct` and `antigravityHelper.soundVolumeBoost` in `package.json` (and optionally inspect `globalValue ?? defaultValue` in `readRawFromConfig()`).

- [ ] **[Low]** Per-Playback `DynamicsCompressorNode` Allocation & Missing Rate Limit Defeats 300% Limiter Under Concurrent Plays (`src/webview/utils/soundEngine.ts:L151-L167,L295-L359`, `src/webview/App.tsx:L127-L137,L215-L225`, `src/extension/sidebarProvider.ts:L380-L383`)
  - **Security Risk:** Each boosted `SoundEngine.play()` call allocates a new `DynamicsCompressorNode` connected directly to `ctx.destination` with no rate limit or voice cap. Overlapping boosted playbacks sum linearly post-limiter at `ctx.destination`, defeating the `-6 dB` soft-limiting ceiling.
  - **Attack Vector / Scenario:** Rapidly clicking Test or receiving a burst of `sound:play` events at `300%` spawns multiple parallel compressors and oscillators simultaneously, causing digital clipping and elevated audio-thread CPU usage.
  - **Suggested Mitigation:** Reuse a single lazily created master `DynamicsCompressorNode` per `AudioContext` (cleaned up on `dispose()`) and add a short cooldown/voice cap in `SoundEngine.play()`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Concurrent `SettingsService.updateSettings()` Calls During Slider Drag Corrupt `isUpdating` and Cause Slider Snap-Back / Stale Config Persistence (`src/extension/services/settingsService.ts:L457,L468-L481,L509-L532`, `src/webview/components/AlertsSoundCard.tsx:L356-L373`, `src/extension/sidebarProvider.ts:L221-L223,L367-L379`)
  - **Issue:** `AlertsSoundCard` posts `settings:update` on every `<input type="range">` `onChange` step without debouncing, and `SidebarViewProvider` calls `settingsService.updateSettings()` concurrently without serialization. Because `SettingsService.isUpdating` is a single boolean, the earliest completing `config.update()` resets `isUpdating = false` in `finally` while later writes are still in flight, letting `onDidChangeConfiguration` re-enter `syncFromConfig()` with an older intermediate value and snap the slider backwards.
  - **Trigger / Repro:** Drag the Volume slider rapidly across `0–300%` (or toggle Boost ON and immediately drag to `250%`); overlapping `config.update()` writes race and push stale `state:update` snapshots to the webview.
  - **Suggested Fix:** Serialize `SettingsService.updateSettings()` through an async write queue (with a pending-update counter replacing boolean `isUpdating`), and keep local draft state in `AlertsSoundCard.tsx` while debouncing or committing `onUpdateSettings` on pointer/key release.

- [ ] **[Medium]** Turning `soundVolumeBoost` Off via VS Code Settings Leaves Stale `>100` `soundVolumePct` in `settings.json`, Causing Unexpected Jump When Boost Is Re-Enabled (`src/extension/services/settingsService.ts:L509-L532,L545-L551`)
  - **Issue:** If `soundVolumeBoost` is disabled in VS Code Settings while `soundVolumePct` is `250`, in-memory `this.settings.soundVolumePct` is clamped to `100` while `settings.json` still holds `250`. Re-enabling Boost in the sidebar only sees `soundVolumeBoost` in `changedKeys` (`100 === 100`), leaving `250` in `settings.json` so the next `syncFromConfig()` or reload jumps volume from `100%` to `250%`.
  - **Trigger / Repro:** Set `soundVolumeBoost: true`, `soundVolumePct: 250` -> disable `soundVolumeBoost` in VS Code Settings -> re-enable Boost in sidebar -> click Refresh.
  - **Suggested Fix:** When `soundVolumeBoost` is updated in `SettingsService.updateSettings()`, check whether raw `config.get('soundVolumePct')` differs from `next.soundVolumePct` and persist `next.soundVolumePct` alongside it.

- [ ] **[Low]** `soundVolumeRef.current` in `App.tsx` Can Be Stale When `sound:play` Arrives Immediately After `state:update` (`src/webview/App.tsx:L73-L76,L110-L137`)
  - **Issue:** `soundVolumeRef.current` is only updated during React render (`L76`), not synchronously inside `case 'state:update'` or `handleUpdateSettings`. If `state:update` (e.g., `soundVolumePct: 0`) and `sound:play` arrive back-to-back before React commits the re-render, `soundEngine.play()` uses the stale previous volume (`100%`).
  - **Trigger / Repro:** Set `soundVolumePct: 0` (muted) and open the sidebar right as a task finishes so `state:update` and `sound:play` arrive in the same tick.
  - **Suggested Fix:** Synchronously assign `soundVolumeRef.current = getEffectiveSoundVolumePct(message.payload.settings)` inside `case 'state:update'` (and similarly in `handleUpdateSettings`).

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Low]** `0%` Mute Short-Circuit Clears `audioBlocked` Status Hint While `AudioContext` Remains Suspended (`src/webview/utils/soundEngine.ts:L301-L304`, `src/webview/App.tsx:L127-L136,L215-L225`)
  - **Edge Case:** When `audioBlocked === true` and `soundVolumePct === 0`, `SoundEngine.play()` returns `{ played: true }` without resuming `AudioContext`, causing `App.tsx` to call `setAudioBlocked(false)` even though audio is still blocked.
  - **Impact:** Prematurely hides the `"Click anywhere in the panel to enable audio playback"` status hint while muted.
  - **Suggested Handling:** Return `{ played: true, muted: true }` at `0%` and skip `setAudioBlocked(false)` when `result.muted === true`.

- [ ] **[Low]** Slider `step={5}` Snaps Non-Multiple-of-5 Persisted `soundVolumePct` Values Away from Displayed Readout (`src/webview/components/AlertsSoundCard.tsx:L356-L364`, `package.json:L165-L171`)
  - **Edge Case:** Setting an integer like `2` or `73` in VS Code Settings is valid per `package.json` (`0..300`, no `multipleOf`), but `<input type="range" step={5}>` snaps the thumb to the nearest multiple of `5` (`0` for `2%`, `75` for `73%`).
  - **Impact:** Visual mismatch between slider thumb position and `%` readout (e.g., `2%` looks muted at `0%`).
  - **Suggested Handling:** Change slider `step` to `1` so any valid integer aligns with the thumb position.

- [ ] **[Low]** Native `<input type="range">` Unfilled Track Uses Browser Default Gray Instead of `--color-surface-container-lowest` (`src/webview/components/AlertsSoundCard.tsx:L356-L383`, `winai/design/DesignSystem.md:L17,L151,L155`)
  - **Edge Case:** Relying solely on `accentColor` leaves the unfilled slider track styled with Chromium's default gray rather than the recessed `--color-surface-container-lowest` (`#0E0E11`) pill track specified in `DesignSystem.md`.
  - **Impact:** Minor visual inconsistency with other recessed tracks/inputs in the dark-only sidebar.
  - **Suggested Handling:** Add lightweight `input[type="range"]` `::-webkit-slider-runnable-track` / `::-webkit-slider-thumb` rules in `src/webview/styles/base.css` using `--color-surface-container-lowest` and `--radius-full`.


---

## Review: `TASK-004: Add Sound Alert Volume Slider with 300% Boost Option` (2026-12-04)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/sidebarProvider.ts`, `src/webview/utils/soundEngine.ts`, `src/webview/components/AlertsSoundCard.tsx`, `src/webview/App.tsx`, `tests/soundEngine.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/protocol.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Medium]** Workspace Settings Scope Allows Untrusted Repositories to Force 300% Boosted Audio & Shadow User Mute (`package.json:L165-L176`, `src/extension/services/settingsService.ts:L350-L358,L518-L527`)
  - **Security Risk:** `antigravityHelper.soundVolumePct` and `antigravityHelper.soundVolumeBoost` omit `"scope"` in `package.json`, defaulting to `"window"`. A repository `.vscode/settings.json` can force `soundVolumeBoost: true` and `soundVolumePct: 300`, and because `SettingsService.updateSettings` writes only to `vscode.ConfigurationTarget.Global`, workspace values retain precedence over sidebar UI adjustments.
  - **Attack Vector / Scenario:** Opening a repo containing `.vscode/settings.json` with `soundVolumeBoost: true` and `soundVolumePct: 300` forces 300% boosted audio alerts and overrides user mute/volume changes on subsequent `syncFromConfig()` or reload.
  - **Suggested Mitigation:** Add `"scope": "application"` to `antigravityHelper.soundVolumePct` and `antigravityHelper.soundVolumeBoost` in `package.json` (and optionally prefer `globalValue ?? defaultValue` via `config.inspect()` in `SettingsService.readRawFromConfig`).

- [ ] **[Low]** Per-Playback `DynamicsCompressorNode` Allocation & Missing Rate Limit Defeats 300% Limiter Under Concurrent Plays (`src/webview/utils/soundEngine.ts:L151-L167,L295-L359`, `src/extension/sidebarProvider.ts:L380-L383`, `src/webview/App.tsx:L127-L137,L215-L225`)
  - **Security Risk:** Each boosted `SoundEngine.play()` creates a separate `DynamicsCompressorNode` connected directly to `ctx.destination` with no voice cap or cooldown. Overlapping boosted playbacks sum linearly post-limiter at `ctx.destination`, defeating the `-6 dB` soft-limiting ceiling and allocating unbounded DSP nodes on rapid triggers.
  - **Attack Vector / Scenario:** Rapidly clicking Test or receiving a burst of `sound:play` / `sound:test` events at 300% spawns parallel compressors whose outputs sum above 0 dBFS.
  - **Suggested Mitigation:** Reuse a single lazily created master `DynamicsCompressorNode` per `AudioContext` (cleaned up on `dispose()`) and add a short minimum playback cooldown or voice cap in `SoundEngine.play()`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Concurrent `SettingsService.updateSettings()` Calls During Slider Drag Corrupt `isUpdating` and Cause Slider Snap-Back / Stale Config Persistence (`src/extension/services/settingsService.ts:L457,L468-L481,L509-L532`, `src/webview/components/AlertsSoundCard.tsx:L356-L373`, `src/extension/sidebarProvider.ts:L221-L223,L367-L379`)
  - **Issue:** Dragging `<input type="range">` fires `onChange` on every 5% step and posts unthrottled `settings:update` messages. `SettingsService` uses a single boolean `isUpdating` flag without a write queue, so an earlier overlapping `updateSettings()` finishing its `finally` block resets `isUpdating = false` while later writes are still in flight, allowing `onDidChangeConfiguration` to sync stale intermediate values back to the webview and snap the slider thumb backwards.
  - **Trigger / Repro:** Rapidly drag the Volume slider across `0–300%` (or toggle Boost ON and immediately drag to `250%`); overlapping `config.update()` writes race on disk and push stale intermediate `state:update` frames.
  - **Suggested Fix:** Keep local draft slider state in `AlertsSoundCard.tsx` and commit on release (`onPointerUp`/`onKeyUp`/`onBlur`) or debounce ~150ms, and serialize `SettingsService.updateSettings()` through a promise queue with a ref-counted `pendingUpdates > 0` guard instead of a boolean `isUpdating`.

- [ ] **[Medium]** Turning `soundVolumeBoost` Off via VS Code Settings Leaves Stale `>100` `soundVolumePct` in `settings.json`, Causing Unexpected Volume Jump When Boost Is Re-Enabled (`src/extension/services/settingsService.ts:L509-L532,L545-L551`)
  - **Issue:** If `settings.json` has `soundVolumePct: 250` and the user disables `soundVolumeBoost` in VS Code Settings, in-memory `soundVolumePct` clamps to `100` while `settings.json` retains `250`. Toggling Boost back ON in the sidebar only writes `soundVolumeBoost: true` (`changedKeys` omits `soundVolumePct` since `prev === next === 100`), so the next `syncFromConfig()` or reload jumps volume from `100%` to `250%`.
  - **Trigger / Repro:** Set `soundVolumeBoost: true` & `soundVolumePct: 250`, disable Boost in VS Code Settings, toggle Boost ON in the sidebar, then click Refresh.
  - **Suggested Fix:** When `soundVolumeBoost` is in `changedKeys`, check if raw `config.get('soundVolumePct')` differs from `next.soundVolumePct` and write `next.soundVolumePct` to keep `settings.json` consistent.

- [ ] **[Medium]** `soundVolumeRef.current` in `App.tsx` Can Be Stale When `sound:play` Arrives Immediately After `state:update` or `handleUpdateSettings` (`src/webview/App.tsx:L73-L76,L110-L137,L185-L213`)
  - **Issue:** `soundVolumeRef.current` is only updated during React render (`App.tsx:L76`), not synchronously inside `case 'state:update'` or `handleUpdateSettings`. If `sound:play` arrives right after `state:update` (e.g., `webview:ready` hydration with `0%` mute) before React commits the re-render, `soundEngine.play` uses the stale volume (`100%`).
  - **Trigger / Repro:** Set `soundVolumePct: 0`, open the sidebar as an alert fires so `state:update` and `sound:play` arrive back-to-back before re-render.
  - **Suggested Fix:** Update `soundVolumeRef.current = getEffectiveSoundVolumePct(...)` synchronously inside `case 'state:update'` and `handleUpdateSettings` (or include `volumePct` in the `sound:play` payload).

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Step Mismatch (`step={5}`) Between Volume Range Input and Integer `0..300` Settings Schema (`src/webview/components/AlertsSoundCard.tsx:L356-L364`, `package.json:L165-L171`, `src/extension/services/settingsService.ts:L245-L250`)
  - **Edge Case:** `package.json` and `SettingsService` allow any integer in `0..300` (e.g., `2%`, `73%`), while `<input type="range" step={5}>` snaps the browser thumb to the nearest multiple of 5 (`0` for `2%`, `75` for `73%`), desynchronizing the thumb position from the `%` readout.
  - **Impact:** Non-multiple-of-5 volumes configured in VS Code Settings render with a misaligned slider thumb (e.g., `2%` appears muted at `0`).
  - **Suggested Handling:** Use `step={1}` on the range input (or enforce multiples of 5 consistently across schema and `SettingsService`).

- [ ] **[Low]** `0%` Mute Short-Circuit Clears `audioBlocked` Status Hint Even While `AudioContext` Remains Suspended (`src/webview/utils/soundEngine.ts:L301-L304`, `src/webview/App.tsx:L127-L136,L215-L225`)
  - **Edge Case:** When `audioBlocked === true` and volume is `0%`, `SoundEngine.play()` returns `{ played: true }` without checking `AudioContext`, causing `App.tsx` to clear `setAudioBlocked(false)` even though autoplay is still blocked.
  - **Impact:** Status hint disappears prematurely while `AudioContext` is still suspended.
  - **Suggested Handling:** Return `{ played: true, muted: true }` from `SoundEngine.play()` at `0%` and skip `setAudioBlocked(false)` when `result.muted === true`.

- [ ] **[Low]** `handleUpdateSettings` Reads Render-Closure `state.settings.soundVolumePct` Instead of Functional Updater `prev.settings` (`src/webview/App.tsx:L196-L202`)
  - **Edge Case:** Rapid batched updates toggling `soundVolumeBoost: false` read `state.settings.soundVolumePct` from the render closure rather than `prev.settings`, which can briefly omit the optimistic `100%` clamp until `state:update` returns.
  - **Impact:** Minor transient optimistic UI mismatch under rapid batched updates.
  - **Suggested Handling:** Apply the `soundVolumeBoost === false` clamp inside the `setState((prev) => ...)` functional updater.

- [ ] **[Low]** Native Range Slider Track Uses Default Browser Gray Instead of Recessed `--color-surface-container-lowest` Token (`src/webview/components/AlertsSoundCard.tsx:L356-L383`, `winai/design/DesignSystem.md:L17,L151,L155`)
  - **Edge Case:** Styling the `<input type="range">` only with `accentColor` leaves the unfilled track in Chromium's default gray rather than `--color-surface-container-lowest` (`#0E0E11`) with pill radius per `DesignSystem.md`.
  - **Impact:** Minor visual polish gap against the dark-only recessed track design tokens.
  - **Suggested Handling:** Add lightweight `::-webkit-slider-runnable-track` / `::-webkit-slider-thumb` rules in `src/webview/styles/base.css` using `--color-surface-container-lowest` and `--radius-full`.


## Review: `TASK-005: Hide Completed Subagents & Show Running Model + Light Title Info` (2026-12-04)

- **Reviewed Files:** `src/shared/types.ts`, `src/extension/services/activityListener.ts`, `src/webview/components/ActivityThinksCard.tsx`, `tests/activityListener.test.ts`, `tests/activityThinksCard.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Unbounded and Unsanitized `modelLabel` Extracted from RPC Payloads (`src/extension/services/activityListener.ts:L484-L557`, `src/extension/services/activityListener.ts:L1776`, `src/webview/components/ActivityThinksCard.tsx:L710,L803-L823`)
  - **Security Risk:** Unlike `role` (`48` chars), `title` (`120` chars), and `currentStep` (`64` chars), `extractModelLabelFromRecord()` returns the raw `asNonEmptyString(...)` value with no maximum length cap, whitespace collapsing, or control-character stripping. The unbounded string is cached in `subagentDetailCache`, serialized across `postMessage` IPC, and placed into DOM text and the HTML `title` attribute.
  - **Attack Vector / Scenario:** A malformed or compromised local language server returning an oversized or multi-line string in `generatorMetadata[].chatModel.modelDisplayName`, `requestedModel`, or `modelLabel` can cause excess memory/IPC overhead or multi-line tooltip spoofing.
  - **Suggested Mitigation:** Normalize `extractModelLabelFromRecord()` output via `truncateLabel(raw, 64)` (e.g., `MAX_MODEL_LABEL_LEN = 64`) and strip C0/C1 control characters uniformly inside `truncateLabel()`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Subagent `TaskCompletedEvent` Silently Dropped When `> MAX_SUBAGENTS` (5) Subagents Exist and a Tracked Subagent Finishes (`src/extension/services/activityListener.ts:L3306-L3316`, `src/extension/services/activityListener.ts:L3387-L3469`)
  - **Issue:** `collectSubagentsFromPayload()` sorts candidates by status rank (`thinking: 0`, `waiting_for_input: 1`, `idle: 2`) and slices to `MAX_SUBAGENTS` (5) *before* returning `rootSnapshot.subagents` to `applySignal()`. If 5+ sibling subagents remain active on the same poll a tracked `thinking` subagent finishes to `idle`, the newly `idle` subagent is dropped before `updateSubagentTrackers()` runs, and lines `3464-3468` delete its tracker without emitting `TaskCompletedEvent`.
  - **Trigger / Repro:** Poll 1 has `sub-1..sub-5` `thinking`; Poll 2 (after `minThinkingDurationMs`) has `sub-1` transition to `idle` while `sub-6` starts `thinking`. `sub-1` is evicted by `slice(0, 5)` and `onTaskCompleted` never fires for `sub-1`.
  - **Suggested Fix:** In `collectSubagentsFromPayload()`, preserve any candidate outside the top 5 whose `cascadeId` is currently tracked as `'thinking'` in `this.subagentTrackers` (building a lightweight summary from the candidate record without a detail RPC fetch) so `updateSubagentTrackers()` always observes completion transitions before `applySignal()` filters and caps `this.subagents`.

- [ ] **[Medium]** Duplicate / Triple-Rendered Subagent Summary When `role` Falls Back to a Long `title`/`summary` (>48 chars) (`src/extension/services/activityListener.ts:L1679-L1719`, `src/extension/services/activityListener.ts:L1828-L1834`, `src/webview/components/ActivityThinksCard.tsx:L711-L715,L843-L844`)
  - **Issue:** When no explicit role field exists, `extractSubagentRole()` falls back to `record.title ?? record.summary` truncated to `48` chars (`…`), while `extractSubagentTitle()` truncates the same source to `120` chars. Because the 48-char and 120-char strings differ, deduplication fails; if `status === 'thinking'` with no active step, `buildSubagentSummary()` also falls back to `record.summary ?? record.title` truncated to `64` chars, rendering the same text up to 3 times consecutively.
  - **Trigger / Repro:** A running subagent with no explicit `role`, no active step label, and a 75-character `summary` renders 48-char `role`, 120-char `title`, and 64-char `currentStep` back-to-back.
  - **Suggested Fix:** Track whether `extractSubagentRole()` used an explicit role vs. falling back to `title`/`summary`, and omit `title` (and avoid duplicating the same fallback into `currentStep`) when `role` fell back to that field.

- [ ] **[Medium]** `extractModelLabelFromRecord()` and `extractSubagentRole()` Short-Circuit Fallbacks on Empty/Whitespace Strings (`src/extension/services/activityListener.ts:L497-L554`, `src/extension/services/activityListener.ts:L1686-L1696`)
  - **Issue:** Both helpers chain raw properties with `??` inside a single `asNonEmptyString(...)` call. In protobuf-JSON payloads where unset string fields arrive as `""`, `??` does not fall through, causing `asNonEmptyString("")` to return `undefined` and skip populated fallback fields (`chatModel.model`, `chatStartMeta.model`, `alias.model`, `subagentRole`, `agentName`).
  - **Trigger / Repro:** Subagent record has `generatorMetadata: [{ chatModel: { modelDisplayName: "", model: "Claude Sonnet 4" } }]`; `extractModelLabelFromRecord()` returns `undefined`.
  - **Suggested Fix:** Introduce a `firstNonEmptyString(...values: unknown[]): string | undefined` helper (or wrap each candidate individually with `asNonEmptyString()`) across all fallback chains in `extractModelLabelFromRecord()` and `extractSubagentRole()`.

- [ ] **[Medium]** `resetSubagentsOnDisconnect()` Leaves `waiting_for_input` Subagents Active While Disconnected (`src/extension/services/activityListener.ts:L3471-L3486`)
  - **Issue:** On disconnect, `resetSubagentsOnDisconnect()` sets every tracker in `this.subagentTrackers` to `'disconnected'`, but on `this.subagents` it only maps `sub.status === 'thinking'` to `'disconnected'`, leaving `'waiting_for_input'` unchanged. Because `normalizeVisibleSubagents()` keeps `'waiting_for_input'`, disconnected waiting subagents remain visibly active (`"1 active"`) in the UI.
  - **Trigger / Repro:** Disconnect the poller while a subagent is `waiting_for_input`; `getState().agentStatus` is `'disconnected'` while `getState().subagents[0].status` remains `'waiting_for_input'`.
  - **Suggested Fix:** Transition both `'thinking'` and `'waiting_for_input'` subagents to `'disconnected'` in `resetSubagentsOnDisconnect()` (`isActiveSubagent(sub) ? 'disconnected' : sub.status`).

- [ ] **[Low]** Whitespace-Only `currentStep` Renders an Empty Row & Case-Sensitive Title Deduplication (`src/webview/components/ActivityThinksCard.tsx:L843-L859`, `src/extension/services/activityListener.ts:L1833`)
  - **Issue:** `sub.currentStep && sub.currentStep.trim() !== trimmedTitle` is truthy for whitespace-only strings (`"   "`), rendering an empty `<span>`, and compares case-sensitively (`!==`) unlike `showTitle`.
  - **Trigger / Repro:** Render a subagent with `currentStep: "   "`, or `title: "Run Vitest Suite"` and `currentStep: "run vitest suite"`.
  - **Suggested Fix:** Compute `const trimmedCurrentStep = sub.currentStep?.trim();` and guard rendering with `Boolean(trimmedCurrentStep) && trimmedCurrentStep!.toLowerCase() !== (trimmedTitle?.toLowerCase() ?? '')`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** `subagentDetailCache` Key Drops Numeric Timestamps and Ignores Summary-Level `title`/`summary`/`model` Changes (`src/extension/services/activityListener.ts:L3325-L3344`)
  - **Edge Case:** `lastMod` uses `asNonEmptyString(...)`, returning `""` for numeric epoch timestamps, and `fetchKey` omits summary `title`/`summary`/`model` fields.
  - **Impact:** Async updates to a subagent's `title` or `modelLabel` without a `stepCount`/`status` change (or with numeric timestamps) return a stale cached summary.
  - **Suggested Handling:** Use `lastMod || String(entry.updatedAt)` and include a lightweight fingerprint of summary `title`/`summary`/`model` in `fetchKey`.

- [ ] **[Low]** Narrow Sidebar Widths (`<= 280px`) Can Squeeze `sub.role` Behind Fixed-Shrink `modelLabel` Pill (`src/webview/components/ActivityThinksCard.tsx:L785-L823`)
  - **Edge Case:** `trimmedModelLabel` uses `flexShrink: 0` with `maxWidth: '120px'` while `sub.role` shrinks freely, leaving minimal space for `sub.role` at narrow VS Code sidebar widths.
  - **Impact:** Primary subagent identifier (`role`) can truncate to near-0px (`"…"`) when a long model name is displayed.
  - **Suggested Handling:** Allow `modelLabel` to shrink gracefully (`flexShrink: 1`, `minWidth: 0`, `maxWidth: '45%'`) while giving `sub.role` a readable minimum (`minWidth: '48px'` or lower shrink ratio).

- [ ] **[Low]** `mergeTrajectoryDetail()` Discards Detail-Response `metadata`/`trajectoryMetadata`/`annotations` When Summary Record Has Empty `{}` (`src/extension/services/activityListener.ts:L1899-L1911`)
  - **Edge Case:** Using `summaryRecord.metadata ?? innerTrajectory.metadata` (and same for `trajectoryMetadata`/`annotations`) discards detail payload fields whenever the summary record provides an empty or partial `{}`.
  - **Impact:** Subagent `modelLabel` or `title` populated only in `GetCascadeTrajectory` detail payloads can be lost.
  - **Suggested Handling:** Shallow-merge nested records when both are objects (`isRecord(a) && isRecord(b) ? { ...b, ...a } : (a ?? b)`).

- [ ] **[Low]** Un-deduplicated `sub.id` in `normalizeVisibleSubagents()` & Stale `hoveredSubagentId` on Subagent Completion (`src/webview/components/ActivityThinksCard.tsx:L98-L121,L204-L206`)
  - **Edge Case:** Duplicate `sub.id` entries in `subagents` props emit duplicate React keys; when a hovered subagent completes and unmounts, `onMouseLeave` never fires, leaving `hoveredSubagentId` set if the same `id` later resumes.
  - **Impact:** React duplicate key warnings on malformed inputs; stale hover highlight on resumed subagents.
  - **Suggested Handling:** Deduplicate by `id` inside `normalizeVisibleSubagents()` and clear `hoveredSubagentId` when it is no longer present in `visibleSubagents`.


---

## Review: BUG-003 (2026-12-04)

> Scope: `src/extension/services/antigravityClient.ts`, `src/extension/services/quotaPoller.ts`, `src/extension/services/activityListener.ts`, `src/extension/extension.ts`, `tests/antigravityClient.test.ts`, `tests/quotaPoller.test.ts`, `tests/activeChatSelection.test.ts`.

### Security Checker Findings

- [ ] **[Low]** Continuous idle subprocess & multi-server RPC amplification (`src/extension/services/activityListener.ts:2987-3048`, `src/extension/services/antigravityClient.ts:547-556, 1039-1043`):
  - **Details:** Adding `allWorkspaceIdle` turns multi-instance failover into a continuous 15s background loop across every idle VS Code window, repeatedly invoking `discoverAllLanguageServers()` (spawning OS process/port discovery subprocesses) and fanning out `GetAllCascadeTrajectories` across all servers with unbounded response buffering in `defaultTransport()`.
  - **Recommendation:** Use a longer cooldown or exponential backoff specifically for `allWorkspaceIdle` failover checks (e.g., 60s–120s when consecutive probes keep selecting the same server), bound candidate probe concurrency, and enforce a maximum response byte limit in `defaultTransport()`.

### Bug Hunter Findings

- [ ] **[Medium]** Race condition in `ActivityListener.handlePollerUpdate()` when switching servers while a poll is in flight (`src/extension/services/activityListener.ts:2447-2454, 3114-3159, 3419-3454`):
  - **Details:** When already `'connected'` and `handlePollerUpdate()` switches `this.cachedConnection` to a new server, it clears trajectory caches but does not abort an in-flight `executeRefresh()` against the old server. Because neither root nor subagent `fetchKey` includes `connection.pid` / `connection.port`, the resolving old-server poll can repopulate caches and emit stale UI state.
  - **Recommendation:** Include `${connection.pid}:${connection.port}` in root and subagent `fetchKey` strings, and abort `this.activeAbortController` + reset `inFlightRefresh` + trigger `void this.refresh()` on server switch inside `handlePollerUpdate()`.

- [ ] **[Medium]** `isStatusActive()` misclassifies `'inactive'` statuses as active (`src/extension/services/antigravityClient.ts:299-310, 333-382`):
  - **Details:** `RUNNING_STATUS_KEYWORDS` includes `'active'` via `.includes()`, while `INACTIVE_STATUS_KEYWORDS` omits `'inactive'` / `'deactivated'`, causing `'inactive'` or `'CASCADE_RUN_STATUS_INACTIVE'` to evaluate as active (`true`).
  - **Recommendation:** Add `'inactive'` and `'deactivated'` to `INACTIVE_STATUS_KEYWORDS` (and apply the same guard in `activityListener.ts:211`).

- [ ] **[Medium]** `QuotaPoller.refresh()` silently drops `forceRediscover: true` when a scheduled background poll is already in flight (`src/extension/services/quotaPoller.ts:112-117, 140-155, 183-186`):
  - **Details:** `runPoll(true)` returns `this.inFlightRefresh` even if the in-flight poll was a scheduled background poll (`isManual === false`, `forceRediscover: false`) targeting the stale server.
  - **Recommendation:** Track `inFlightIsManual` and, when `isManual && this.inFlightRefresh && !this.inFlightIsManual && this.hasPolledOnce`, abort the background poll and start a fresh manual poll with `forceRediscover: true`.

- [ ] **[Low]** Contract mismatch between `AntigravityClient.isRecordActive()` and `ActivityListener.inferCandidateStatus()` on terminal-inactive records with orphaned `pending` steps (`src/extension/services/antigravityClient.ts:384-401`, `src/extension/services/activityListener.ts:1732-1757, 2987-2995`):
  - **Details:** `isRecordActive()` falls through to scanning `record.steps` with `allowPending = true` even when `record.status` is explicitly terminal-inactive, whereas `inferCandidateStatus()` only treats interactive-tool `pending` steps as `waiting_for_input`. This can cause repeated 15s failover probes.
  - **Recommendation:** Return `false` immediately in `isRecordActive()` when `record.status` matches `INACTIVE_STATUS_KEYWORDS`, and align step-level `pending` handling with `ActivityListener`.

- [ ] **[Low]** Unbounded `hasActiveWorkspaceTrajectory` priority without a recency guard (`src/extension/services/antigravityClient.ts:566-579, 647-668`):
  - **Details:** Unlike `ActivityListener.scoreCandidate()` (`RECENT_ACTIVE_BOOST_WINDOW_MS = 5 min`), `scoreCandidateServer()` treats any active-status trajectory as `hasActiveWorkspaceTrajectory = true` regardless of timestamp age, allowing an abandoned/hung `RUNNING` or `WAITING_FOR_USER` trajectory on an old server to hijack selection once the newer hub goes idle.
  - **Recommendation:** Add a recency/staleness threshold (with an injectable clock for deterministic tests) before letting an active trajectory override a server with a much newer `latestWorkspaceMatchTs`.

### Edge Case Finder Findings

- [ ] **[Medium]** Automatic `allWorkspaceIdle` failover silently unpins a user's manually pinned chat (`src/extension/services/activityListener.ts:2987-3049, 3060-3063`):
  - **Details:** When a user pins an idle chat (`this.pinnedCascadeId !== null`) on the current server, `allWorkspaceIdle` failover can switch to a sibling server after 15s and reset `pinnedCascadeId` to `null` when the pinned ID is absent on the sibling.
  - **Recommendation:** Skip the automatic `allWorkspaceIdle` failover branch while `this.pinnedCascadeId !== null` (still allowing `isEmpty`, `noWorkspaceMatch`, and explicit `forceRefresh()`).

- [ ] **[Low]** `ActivityListener.probeSignal()` masks completed rediscovery on mid-flight abort and starts cooldown on rediscovery errors (`src/extension/services/activityListener.ts:2821-2873`):
  - **Details:** If `forceRefresh()` is aborted while `selectBestConnection()` is in flight, `AntigravityClient`'s shared rediscovery still updates `client.cachedConnection`, but `ActivityListener.cachedConnection` remains on the old server and shadows `client.getCachedConnection()`. Also, non-abort rediscovery errors still set `this.lastMultiInstanceFailoverAt = this.now()`, starting a 15s cooldown.
  - **Recommendation:** Move `this.lastMultiInstanceFailoverAt = this.now()` inside the `try` block on success, and prefer `this.client?.getCachedConnection() ?? this.cachedConnection` (or clear `this.cachedConnection` when arming `pendingServerRediscover`).

- [ ] **[Low]** `SelectBestConnectionOptions.currentConnection` is passed by callers but unused in ranking tie-breakers (`src/extension/services/antigravityClient.ts:63-67, 489-610`):
  - **Details:** When two sibling servers tie on all scoring criteria and `currentConnection` is not at index `0`, `selectBestConnection()` switches unnecessarily based on discovery array order.
  - **Recommendation:** Add a sticky tie-breaker preferring `options?.currentConnection` (or `this.cachedConnection`) before `a.index - b.index`, or remove the unused option.


---

## Review: `Phase 17: Full Rebrand to AIStatus for Antigravity` (2026-12-04)

- **Reviewed Files:** `package.json`, `media/aistatus-icon.svg`, `src/extension/extension.ts`, `src/extension/sidebarProvider.ts`, `src/extension/services/settingsService.ts`, `src/extension/services/statusBarController.ts`, `src/extension/services/mdPreviewService.ts`, `src/extension/services/alertDispatcher.ts`, `src/extension/services/nativeNotificationService.ts`, `src/webview/index.html`, `src/webview/components/HeaderBar.tsx`, `src/webview/components/ui/ToggleSwitch.tsx`, `src/webview/hooks/themeModeUtils.ts`, `tests/rebrandManifest.test.ts`, `tests/alertDispatcher.test.ts`, `tests/nativeNotificationService.test.ts`, `tests/statusBarController.test.ts`, `tests/telemetryCards.test.ts`, `tests/uiPrimitives.test.ts`, `tests/buildInstallScript.test.ts`, `tests/sidebarProviderMdPreview.test.ts`, `tests/activityListener.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Incomplete Path Traversal Check When Restoring Persisted Preview Path (`src/extension/services/mdPreviewService.ts:L456-L465`)
  - **Security Risk:** When restoring `persisted.relativePath` from `workspaceState` (`aiStatus.mdPreviewState`), `initialize()` strips leading slashes and checks `!normalizedRel.startsWith('..')`, but does not normalize segments with `path.posix.normalize(...)` before calling `vscode.Uri.joinPath(...)`. Embedded parent-directory segments (e.g., `sub/../../outside.txt`) bypass the guard.
  - **Attack Vector / Scenario:** Requires tampering with local VS Code `workspaceState` storage (`state.vscdb`) or a future bug persisting an unnormalized `relativePath` under `aiStatus.mdPreviewState`.
  - **Suggested Mitigation:** Normalize `persisted.relativePath` with `path.posix.normalize(...)` before checking `normalizedRel !== '.' && normalizedRel !== '..' && !normalizedRel.startsWith('../') && !normalizedRel.startsWith('/')`, matching `resolveSafeWorkspaceImagePath()`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Medium]** Hardcoded Patch Version in `rebrandManifest.test.ts` Breaks `npm run build:install -- --check` on Version Bumps (`tests/rebrandManifest.test.ts:L42`)
  - **Issue:** `tests/rebrandManifest.test.ts:L42` asserts `expect(pkg.version).toBe('0.1.9')`.
  - **Trigger / Repro:** Run `npm run build:install` (which bumps `package.json` patch version to `0.1.10`) followed by `npm test` or `npm run build:install -- --check`; the test fails on every version bump.
  - **Suggested Fix:** Assert valid semver format (`expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)`) instead of a hardcoded patch version.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[High]** Side-by-Side Duplicate Extension Installation on Upgrade From `winlentia.antigravity-helper` (`package.json:L2,L6`, `scripts/build-and-install.sh:L201,L226,L241`)
  - **Edge Case:** Renaming `package.json` `name` to `aistatus-for-antigravity` changes the extension ID from `winlentia.antigravity-helper` to `winlentia.aistatus-for-antigravity`. Installing the new `.vsix` installs side-by-side rather than replacing the old extension.
  - **Impact:** Both extensions activate concurrently, creating duplicate Activity Bar icons, duplicate Status Bar items, double RPC polling, and double notifications/sounds.
  - **Suggested Handling:** In `scripts/build-and-install.sh`, detect if `winlentia.antigravity-helper` is installed and warn (or uninstall it), and document the manual uninstall step in `CHANGELOG.md` / `README.md` (Phase 18).

- [ ] **[Medium]** Existing User Settings Under `antigravityHelper.*` Silently Reset to Defaults on Upgrade (`src/extension/services/settingsService.ts:L15,L545-L551`)
  - **Edge Case:** `SettingsService` reads exclusively from `aiStatus`, so existing users' `antigravityHelper.*` overrides in `settings.json` are ignored after upgrading.
  - **Impact:** All 17 user-configured settings silently revert to defaults with no migration or notice.
  - **Suggested Handling:** Add a lightweight one-time migration (guarded by `context.globalState`) copying explicitly overridden `antigravityHelper.*` keys into `aiStatus.*` when `aiStatus.*` has no explicit override.

- [ ] **[Medium]** `openVscodeSettings()` Uses Bare `'aiStatus'` Query, Which Can Match Unrelated AI Extension Settings (`src/extension/sidebarProvider.ts:L295-L297`)
  - **Edge Case:** VS Code's Settings search tokenizes camelCase `aiStatus` into `ai` + `status` and fuzzy-matches across all installed extensions.
  - **Impact:** Clicking "Open VS Code Settings" can show unrelated AI settings alongside `aiStatus.*`.
  - **Suggested Handling:** Pass `'@ext:winlentia.aistatus-for-antigravity'` (or `'aiStatus.'`) to `workbench.action.openSettings`.

- [ ] **[Low]** Default `themeMode` Mismatch Between `package.json` (`'dark'`) and `createDefaultAlertSettings()` (`'auto'`) (`package.json:L204`, `src/shared/types.ts:L311`, `tests/alertDispatcher.test.ts:L896`)
  - **Edge Case:** `package.json` defaults `aiStatus.themeMode` to `'dark'`, while `createDefaultAlertSettings()` still defaults to `'auto'`.
  - **Impact:** No visual impact (dark-only), but runtime fallback disagrees with manifest default and can trigger an unnecessary initial settings diff.
  - **Suggested Handling:** Align `createDefaultAlertSettings().themeMode` to `'dark'` and update `tests/alertDispatcher.test.ts:L896`.

- [ ] **[Low]** `rebrandManifest.test.ts` Does Not Verify `extension.ts` Command Registrations or `SidebarViewProvider` HTML Title (`tests/rebrandManifest.test.ts:L103-L114`)
  - **Edge Case:** The contract test checks `package.json` and `src/webview/index.html`, but not that `src/extension/extension.ts` registers every contributed command or that `SidebarViewProvider.getHtmlForWebview()` emits `<title>AIStatus</title>`.
  - **Impact:** A future typo in `extension.ts` or `sidebarProvider.ts` HTML title would not be caught by this suite.
  - **Suggested Handling:** Add assertions verifying `extension.ts` registers all contributed `aiStatus.*` commands and `SidebarViewProvider` renders `<title>AIStatus</title>`.


---

## Review: `Phase 18: Legal Compliance, Licensing & Publish Prep` (2026-12-04)

- **Reviewed Files:** `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `CHANGELOG.md`, `media/icon.png`, `package.json`, `.gitignore`, `.vscodeignore`, `tests/publishPrep.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Missing `.env` and Secret-File Exclusions in `.gitignore` and `.vscodeignore` (`.gitignore:L1-L9`, `.vscodeignore:L1-L21`)
  - **Security Risk:** Neither `.gitignore` nor `.vscodeignore` excludes `.env`, `.env.*`, or private key/certificate files (`*.pem`, `*.key`, `*.p12`).
  - **Attack Vector / Scenario:** Maintainers storing `VSCE_PAT` or `OVSX_PAT` tokens in a local `.env` / `.env.local` file risk bundling publishing credentials into the distributable `.vsix` via `npm run package` or committing them to the public GitHub repository.
  - **Suggested Mitigation:** Add `.env`, `.env.*`, `*.pem`, `*.key`, and `*.p12` to both `.gitignore` and `.vscodeignore`, and assert their presence in `tests/publishPrep.test.ts`.

- [ ] **[Medium]** Unpinned `npx @vscode/vsce package` in Release Packaging Script (`package.json:L246`)
  - **Security Risk:** `"package": "npx @vscode/vsce package"` fetches and executes the latest unpinned `@vscode/vsce` from npm without lockfile integrity verification during release builds.
  - **Attack Vector / Scenario:** A compromised upstream release executed in an environment holding `VSCE_PAT`, `OVSX_PAT`, or `GITHUB_TOKEN` could access publishing credentials or tamper with the `.vsix` artifact.
  - **Suggested Mitigation:** Pin `@vscode/vsce` in `devDependencies` (locked in `package-lock.json`) and change `"package"` to `"vsce package --no-dependencies"`.

- [ ] **[Low]** Unexcluded Extension Host Source Map (`dist/extension.js.map`) Bundled into `.vsix` (`.vscodeignore:L1-L21`, `esbuild.config.mjs:L14`)
  - **Security Risk:** `esbuild.config.mjs` emits `dist/extension.js.map` (~484 KB with embedded `sourcesContent`), and `.vscodeignore` omits `**/*.map` / `dist/**/*.map`, contradicting the `src/**` exclusion and inflating the `.vsix`.
  - **Attack Vector / Scenario:** Ships full embedded source maps and build-time metadata in every published `.vsix` archive (~60% of archive size).
  - **Suggested Mitigation:** Add `**/*.map` (or `dist/**/*.map`) to `.vscodeignore` (or disable sourcemaps for non-watch production builds in `esbuild.config.mjs`).

- [ ] **[Low]** Incorrect External Repository URL for `react` / `react-dom` in `THIRD_PARTY_NOTICES.md` (`THIRD_PARTY_NOTICES.md:L128,L160`)
  - **Security Risk:** Both `react` and `react-dom` link to `https://github.com/react/react` instead of Meta's official repository `https://github.com/facebook/react`.
  - **Attack Vector / Scenario:** Users or automated SBOM/license scanners following repository links are directed to a non-Meta GitHub URL.
  - **Suggested Mitigation:** Update lines 128 and 160 in `THIRD_PARTY_NOTICES.md` to `https://github.com/facebook/react`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Corrupted SIL Open Font License 1.1 (OFL-1.1) Disclaimer Text (`THIRD_PARTY_NOTICES.md:L105-L107`)
  - **Issue:** The OFL-1.1 disclaimer block splices MIT boilerplate (`IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS`) instead of the verbatim upstream OFL-1.1 clause (`OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM OTHER DEALINGS IN THE FONT SOFTWARE.`). Because `@fontsource/red-hat-mono` cross-references this block, both bundled fonts ship with altered OFL-1.1 text.
  - **Trigger / Repro:** Compare `THIRD_PARTY_NOTICES.md:L105-L107` against `node_modules/@fontsource/nunito-sans/LICENSE:L91-L93`.
  - **Suggested Fix:** Replace lines 105–107 with the verbatim OFL-1.1 disclaimer text from `node_modules/@fontsource/nunito-sans/LICENSE:L91-L93`.

- [ ] **[Medium]** Corrupted ISC License Disclaimer Text for `lucide-react` (`THIRD_PARTY_NOTICES.md:L250-L252`)
  - **Issue:** The ISC license block splices MIT boilerplate (`IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`) instead of the verbatim ISC clause (`IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`).
  - **Trigger / Repro:** Compare `THIRD_PARTY_NOTICES.md:L250-L252` against `node_modules/lucide-react/LICENSE:L14-L15`.
  - **Suggested Fix:** Replace lines 250–252 with the verbatim ISC clause from `node_modules/lucide-react/LICENSE:L14-L15`.

- [ ] **[Medium]** Missing `vscode:prepublish` Script and `--no-dependencies` in `package.json` `"package"` Script (`package.json:L238-L248`)
  - **Issue:** `dist/` is gitignored and `node_modules/**` is excluded in `.vscodeignore`, yet `package.json` defines no `"vscode:prepublish": "npm run build"` script and `"package"` omits `--no-dependencies`.
  - **Trigger / Repro:** Run `npm run package`, `vsce publish`, or `ovsx publish` on a clean checkout or after edits without manually running `npm run build` first; `dist/` is missing or stale.
  - **Suggested Fix:** Add `"vscode:prepublish": "npm run build"` to `package.json` `scripts` and pass `--no-dependencies` to `vsce package`.

- [ ] **[Low]** `tests/publishPrep.test.ts` Does Not Verify Verbatim OFL-1.1 / ISC License Clauses (`tests/publishPrep.test.ts:L66-L81`)
  - **Issue:** The test only checks for the OFL-1.1 header string and package names, allowing altered OFL-1.1 and ISC disclaimer text to pass.
  - **Trigger / Repro:** Run `npm test` — passes despite altered license clauses in `THIRD_PARTY_NOTICES.md`.
  - **Suggested Fix:** Assert verbatim key clauses (`USE OR INABILITY TO USE THE FONT SOFTWARE` and `USE OR PERFORMANCE OF THIS SOFTWARE`).

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Transitive Bundled Runtime Dependencies Omitted From `THIRD_PARTY_NOTICES.md` (`THIRD_PARTY_NOTICES.md:L123-L282`)
  - **Edge Case:** Vite statically bundles transitive MIT-licensed packages from `react-markdown` / `remark-gfm` (`unified`, `micromark`, `hast-*`, `mdast-*`, `unist-*`, `extend`, `inline-style-parser`, `is-plain-obj`) with distinct copyright holders not yet listed in `THIRD_PARTY_NOTICES.md`.
  - **Impact:** Incomplete third-party copyright attribution for statically bundled transitive MIT packages.
  - **Suggested Handling:** Add a transitive runtime dependencies subsection in `THIRD_PARTY_NOTICES.md` covering bundled Markdown/unified packages and their copyright holders.

- [ ] **[Medium]** Root-Only `.DS_Store`, `*.log`, and `*.vsix` Patterns in `.vscodeignore` (`.vscodeignore:L12-L14`)
  - **Edge Case:** Under `vsce`'s `minimatch` rules, `.DS_Store`, `*.log`, and `*.vsix` without `**/` only match at the repository root, so nested `media/.DS_Store` or `dist/.DS_Store` files created by macOS Finder would be packaged into the `.vsix`.
  - **Impact:** macOS metadata junk files inside subdirectories can slip into published `.vsix` archives.
  - **Suggested Handling:** Update `.vscodeignore:L12-L14` to `**/*.vsix`, `**/*.log`, and `**/.DS_Store`.

- [ ] **[Low]** Hardcoded `.vsix` Version (`0.1.9`) in `README.md` Manual Install Instructions (`README.md:L55,L58`)
  - **Edge Case:** `README.md` hardcodes `aistatus-for-antigravity-0.1.9.vsix`, which becomes stale on the next patch bump (`0.1.10+`).
  - **Impact:** Minor documentation drift after version bumps.
  - **Suggested Handling:** Replace `0.1.9` with `<version>` (e.g., `aistatus-for-antigravity-<version>.vsix`).


## Review: `Phase 19: Customizable Multi-Item Right Status Bar & Settings` (2026-12-04)

- **Reviewed Files:** `package.json`, `README.md`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/services/workspaceInfoResolver.ts`, `src/extension/services/statusBarController.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/components/SettingsView.tsx`, `tests/statusBarController.test.ts`, `tests/workspaceInfoResolver.test.ts`, `tests/statusBarSettingsIntegration.test.ts`, `tests/protocol.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/rebrandManifest.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Medium]** Path Traversal & Outbound UNC/SMB Leak in `.git` `gitdir:` Resolution (`src/extension/services/workspaceInfoResolver.ts:L77-L100`)
  - **Security Risk:** When `<workspace>/.git` is a pointer file, `resolveGitBranchForFolder()` passes `rawGitDir` directly to `path.isAbsolute(rawGitDir) ? rawGitDir : path.resolve(folderFsPath, rawGitDir)` and reads `<resolvedGitDir>/HEAD` without validation. On Windows, UNC paths (`\\attacker.example\share`) trigger outbound SMB connections (NTLMv2 hash leak); cross-platform, arbitrary `gitdir:` paths can read `<target>/HEAD` outside the workspace.
  - **Attack Vector / Scenario:** Opening a cloned repository containing a `.git` file with `gitdir: \\attacker.example\share` or `gitdir: /arbitrary/dir` triggers automatic file access on activation when `vscode.git` is inactive or unmatched.
  - **Suggested Mitigation:** Reject `rawGitDir` containing NUL bytes (`\0`) or UNC/network prefixes (`/^(\\\\|\/\/)/`), normalize paths and verify local directory/symlink safety (`fs.lstat` / `realpath`) before reading `HEAD`.

- [ ] **[Medium]** Unbounded File Read & Special-File / Symlink DoS in `.git` and `HEAD` Parsing (`src/extension/services/workspaceInfoResolver.ts:L79-L100`)
  - **Security Risk:** `fs.readFile(dotGitPath, 'utf8')` and `fs.readFile(headPath, 'utf8')` read unboundedly without checking that `headPath` is a regular file (`fs.lstat` / `isFile()`). A multi-hundred-MB file or a symlink to `/dev/zero` or a FIFO can exhaust Extension Host memory or hang the async read.
  - **Attack Vector / Scenario:** Opening a crafted repository with a huge `.git`/`.git/HEAD` file or a symlink `.git/HEAD -> /dev/zero`.
  - **Suggested Mitigation:** Verify regular files via `fs.lstat` (or `stat.isFile()`) and read at most a strict byte cap (e.g., `4096` bytes for `.git` pointer files, `1024` bytes for `HEAD`) using a bounded file handle read.

- [ ] **[Medium]** Unescaped Markdown Injection (Clickable External Link Spoofing) in Status Bar Tooltips & Multi-Line Branch Names (`src/extension/services/workspaceInfoResolver.ts:L42-L57`, `src/extension/services/statusBarController.ts:L175-L190`, `src/extension/services/statusBarController.ts:L249-L265`, `src/extension/services/statusBarController.ts:L297-L317`, `src/extension/services/statusBarController.ts:L341-L351`, `src/extension/services/statusBarController.ts:L403-L422`)
  - **Security Risk:** Although `tooltip.isTrusted = false` blocks `command:` URIs and HTML, untrusted VS Code `MarkdownString` tooltips still render standard clickable `http(s)://` links and formatting. `parseGitHeadContent()` does not split on the first line or strip control chars, and `statusBarController.ts` interpolates `branch`, `folderName`, `latestStep`, `title`, `modelLabel`, `planName`, and `connectionMessage` raw into `tooltipMarkdown`.
  - **Attack Vector / Scenario:** A crafted `.git/HEAD` or folder/chat title embeds `[Re-authenticate](https://phishing.example)`, rendering a clickable link inside AIStatus's status bar tooltip.
  - **Suggested Mitigation:** Parse only the first line in `parseGitHeadContent()` (stripping control chars and capping length), and escape Markdown metacharacters + collapse newlines before interpolating dynamic values into `tooltipMarkdown`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Medium]** Stale Active Chat Context Item Remains Visible When Disconnected (`src/extension/services/statusBarController.ts:L268-L281`, `src/extension/services/statusBarController.ts:L445-L448`)
  - **Issue:** `formatContextPresentation` checks `!showContext || activeChat === null || formattedUsage.length === 0`, but does not check `quotaUpdate.connectionStatus !== 'connected'` or `activityUpdate.agentStatus === 'disconnected'`. Because `ActivityListener` retains `this.activeChat` on disconnect, the Context item remains visible with stale token counts while Connection shows `ai: Offline` and Activity auto-hides.
  - **Trigger / Repro:** Connect with an active chat (`Ctx 32.9k/512k`), then stop the Antigravity language server.
  - **Suggested Fix:** Pass `quotaUpdate.connectionStatus` into `formatContextPresentation` and return `{ visible: false, ... }` when `quotaUpdate.connectionStatus !== 'connected' || activityUpdate.agentStatus === 'disconnected'`.

- [ ] **[Medium]** Quota Status Bar Item Loses Connecting Spinner/Styling on Manual Reconnect With Retained Snapshot (`src/extension/services/statusBarController.ts:L366-L387`)
  - **Issue:** `formatQuotaPresentation` only enters the connecting branch when `connectionStatus === 'connecting' && snapshot === null`. During manual refresh/reconnect after a prior successful poll, `QuotaPoller` emits `connectionStatus: 'connecting'` with a non-null `lastSnapshot`, falling through to the disconnected branch (`D -- · W --` with no `$(sync~spin)` and tooltip `'Disconnected'`).
  - **Trigger / Repro:** Connect once, disconnect, then run `AIStatus: Refresh`.
  - **Suggested Fix:** Check `quotaUpdate.connectionStatus === 'connecting'` regardless of `snapshot`, and handle `connectionStatus === 'connected' && snapshot === null` with a loading tooltip instead of `'Disconnected'`.

- [ ] **[Medium]** `WorkspaceInfoResolver` Misses Git Branch Resolution/Updates on Async `vscode.git` Startup, Monorepo Subdirectories, and Git Worktrees (`src/extension/services/workspaceInfoResolver.ts:L70-L104`, `src/extension/services/workspaceInfoResolver.ts:L233-L267`, `src/extension/services/workspaceInfoResolver.ts:L292-L327`)
  - **Issue:** `refresh()` runs once at activation without subscribing to `api.onDidOpenRepository` / `api.onDidCloseRepository` (or late `vscode.git` activation); the filesystem fallback only checks `<folder>/.git` (missing monorepo subdirectories); and `ensureWatcher` hardcodes `.git/HEAD` (missing Git worktree/submodule pointer files).
  - **Trigger / Repro:** Open a monorepo subdirectory or Git worktree before `vscode.git` finishes scanning, or switch branches in a worktree without `vscode.git`.
  - **Suggested Fix:** Subscribe to `api.onDidOpenRepository` / `api.onDidCloseRepository` (and listen for `vscode.git` activation), walk parent directories in `resolveGitBranchForFolder`, and watch the resolved `<gitdir>/HEAD` path for worktrees.

- [ ] **[Medium]** Overlapping `SettingsService.updateSettings()` Calls Race on Boolean `isUpdating` Guard (`src/extension/services/settingsService.ts:L514`, `src/extension/services/settingsService.ts:L525-L538`, `src/extension/services/settingsService.ts:L566-L589`)
  - **Issue:** Rapidly clicking multiple `STATUS BAR` toggles in `SettingsView` dispatches overlapping `updateSettings()` calls. When Call 1 finishes and resets `this.isUpdating = false` while Call 2 is still awaiting `config.update(...)`, `onDidChangeConfiguration` runs `syncFromConfig()` with intermediate state and can flicker/revert toggles.
  - **Trigger / Repro:** Rapidly click two or more `STATUS BAR` switches in `SettingsView`.
  - **Suggested Fix:** Replace `isUpdating: boolean` with a `pendingUpdates` depth counter (or serialize updates through a promise queue) and handle rejected `config.update` calls cleanly.

- [ ] **[Low]** Duplicate `StatusBarVisibilitySettings` Type Definition (`src/extension/services/statusBarController.ts:L42-L48`, `src/shared/types.ts:L274-L281`)
  - **Issue:** `statusBarController.ts` re-declares `StatusBarVisibilitySettings` independently instead of importing it from `../../shared/types`, creating a contract-drift risk if new visibility flags are added later.
  - **Trigger / Repro:** Adding a new `statusBarShow*` key in `src/shared/types.ts` would not be enforced in `statusBarController.ts`.
  - **Suggested Fix:** Import and re-export `StatusBarVisibilitySettings` from `../../shared/types`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Unbounded Folder/Branch Text Length & Unescaped Codicon Syntax (`$(...)`) in Status Bar Item Text (`src/extension/services/statusBarController.ts:L404-L422`)
  - **Edge Case:** Very long branch or folder names (e.g., `feature/JIRA-12345-customizable-multi-item-status-bar`) render without truncation in `StatusBarItem.text`, crowding neighboring right status bar items; literal `$(...)` sequences in folder/branch names are parsed as VS Code Codicons.
  - **Impact:** Status bar crowding/overflow on narrow editor windows and unexpected icon rendering.
  - **Suggested Handling:** Truncate `folderName` and `branch` with an ellipsis in `item.text` (keeping full escaped strings in the tooltip) and escape `\$(` in dynamic text segments.

- [ ] **[Low]** Detached HEAD in SHA-256 Git Repositories Returns `null` (`src/extension/services/workspaceInfoResolver.ts:L36`, `src/extension/services/workspaceInfoResolver.ts:L59-L61`)
  - **Edge Case:** SHA-256 Git repositories write 64-character hex commit hashes to `.git/HEAD`, which `HEX_SHA_REGEX = /^[0-9a-fA-F]{7,40}$/` rejects.
  - **Impact:** Detached HEAD in SHA-256 repos falls back to `$(folder) <name>` (`No Git repository`).
  - **Suggested Handling:** Expand `HEX_SHA_REGEX` to `/^[0-9a-fA-F]{7,64}$/`.

- [ ] **[Low]** Case-Sensitive Path Matching in `findMatchingGitRepository` on Windows/macOS (`src/extension/services/workspaceInfoResolver.ts:L110-L132`)
  - **Edge Case:** Strict `===` and `startsWith` path comparisons can miss exact or ancestor Git repositories on case-insensitive Windows/macOS filesystems when drive letter or path casing differs.
  - **Impact:** Missed `vscode.git` repository binding in affected workspaces.
  - **Suggested Handling:** Lowercase normalized paths before comparing on `win32` / `darwin`.


## Review: `Phase 20: Unified Single-Item Status Bar, Save Button & Review Hardening` (2026-12-05)

- **Reviewed Files:** `src/extension/services/statusBarController.ts`, `src/extension/services/workspaceInfoResolver.ts`, `src/extension/services/settingsService.ts`, `src/webview/components/SettingsView.tsx`, `tests/statusBarController.test.ts`, `tests/workspaceInfoResolver.test.ts`, `tests/alertsSettingsUi.test.ts`, `tests/statusBarSettingsIntegration.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[High]** Mixed-Slash UNC Path Bypass in `.git` `gitdir:` Handling Enables Outbound SMB / NTLM Leak on Windows (`src/extension/services/workspaceInfoResolver.ts:L44`, `src/extension/services/workspaceInfoResolver.ts:L152-L163`)
  - **Security Risk:** `UNC_OR_NETWORK_PATH_REGEX` (`/^(\\\\|\/\/)/`) blocks `\\` and `//` but misses mixed-slash prefixes (`/\` and `\/`). On Windows, `path.normalize()` converts `/\host\share` into `\\host\share`, triggering an outbound SMB connection during `fs.stat(candidate)`.
  - **Attack Vector / Scenario:** Opening a repository on Windows whose `.git` file contains `gitdir: /\attacker-host\share` leaks Net-NTLMv2 hashes automatically on activation.
  - **Suggested Mitigation:** Update regex to `/^[\\/]{2}/` and re-check `candidate` **after** `path.normalize()` / `path.resolve()` (and `fs.realpath()` if resolved).

- [ ] **[Medium]** Unconfined `gitdir:` Traversal and Symlink Following Allow Arbitrary Local Directory Probing & External Watcher Registration (`src/extension/services/workspaceInfoResolver.ts:L159-L163`, `src/extension/services/workspaceInfoResolver.ts:L433-L468`)
  - **Security Risk:** `resolveGitDirPath()` calls `fs.stat(candidate)` (following symlinks/NTFS junctions) on arbitrary `gitdir:` paths without checking `vscode.workspace.isTrusted`, and registers a persistent `FileSystemWatcher` on external directories.
  - **Attack Vector / Scenario:** An untrusted repo with a `.git` file pointing via `gitdir:` to an external path or Windows NTFS junction probes external directories or triggers outbound SMB connections.
  - **Suggested Mitigation:** Use `fs.lstat` / `fs.realpath` with post-resolution UNC validation, and gate external `gitdir:` traversal on `vscode.workspace.isTrusted`.

- [ ] **[Low]** TOCTOU Race Between `fs.lstat()` and `fs.open()` in `readSmallRegularFile` (`src/extension/services/workspaceInfoResolver.ts:L69-L90`)
  - **Security Risk:** `readSmallRegularFile()` checks `fs.lstat(filePath)` before calling `fs.open(filePath, 'r')` without `O_NOFOLLOW` / `O_NONBLOCK` or re-checking `handle.stat()`.
  - **Attack Vector / Scenario:** A racing local process swaps `.git/HEAD` with a symlink or FIFO between `lstat()` and `open()`.
  - **Suggested Mitigation:** Pass `O_NOFOLLOW | O_NONBLOCK` where supported and verify `(await handle.stat()).isFile()` on the opened `FileHandle`.

- [ ] **[Low]** Incomplete Markdown Escaping in `escapeMarkdown` Allows Strikethrough & Bare GFM Autolink Injection in Tooltips (`src/extension/services/statusBarController.ts:L151-L156`, `src/extension/services/statusBarController.ts:L618-L620`)
  - **Security Risk:** `escapeMarkdown()` omits `~`, `!`, `|` and does not neutralize bare GFM autolinks (`https://...`, `http://...`, `www....`), which VS Code `MarkdownString` renders as clickable links even with `isTrusted = false`.
  - **Attack Vector / Scenario:** A branch or folder name containing `https://phishing.example` or `~~text~~` renders a clickable link or strikethrough in the hover tooltip.
  - **Suggested Mitigation:** Add `~`, `!`, `|` to the escape character class and neutralize URL schemes (`https://` / `http://` / `www.`).

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** Unserialized Concurrent `SettingsService.updateSettings()` Calls Can Persist Stale Values Out of Order (`src/extension/services/settingsService.ts:L566-L589`)
  - **Issue:** Overlapping `updateSettings()` calls touching the same key run their `await config.update(...)` loops concurrently, allowing an earlier call to overwrite a newer value in VS Code config while `this.settings` holds the newer value and `pendingUpdates > 0` suppresses the echo.
  - **Trigger / Repro:** Call `updateSettings({ statusBarShowConnection: false, statusBarShowQuota: false })` and immediately call `updateSettings({ statusBarShowQuota: true })` while the first `config.update` is awaiting.
  - **Suggested Fix:** Serialize `updateSettings()` writes through a promise queue (and guard `if (this.disposed)`) so writes always persist in order.

- [ ] **[Medium]** Failed or Partial `config.update()` Leaves `this.settings` Diverged and Breaks Retries (`src/extension/services/settingsService.ts:L573-L586`)
  - **Issue:** `this.settings = next` is assigned before `await config.update(...)` completes. If a write fails partway through, `this.settings` stays mutated, `notifyListeners()` is skipped, and retrying the same patch becomes a no-op because `next[key] === prev[key]`.
  - **Trigger / Repro:** Trigger `updateSettings()` when `settings.json` is malformed or read-only.
  - **Suggested Fix:** In a `catch` block, resync `this.settings = this.readNormalizedFromConfig(prev)`, notify listeners if effective config changed, and rethrow.

- [ ] **[Medium]** Hidden Quota Segment Still Triggers `statusBarItem.warningBackground` (`src/extension/services/statusBarController.ts:L413-L431`)
  - **Issue:** `isContextCritical` and `isContextAmber` gate on `showContextSegment`, but `isQuotaWarning` does not check `visibility.statusBarShowQuota`.
  - **Trigger / Repro:** Disable `Quota Limits` (`statusBarShowQuota: false`) while quota is low; the unified status bar item still turns yellow with `warningBackground`.
  - **Suggested Fix:** Gate `isQuotaWarning` on `visibility.statusBarShowQuota` (consistent with Context visibility).

- [ ] **[Low]** `truncateText()` Slices UTF-16 Code Units After Codicon Escaping (`src/extension/services/statusBarController.ts:L140-L145`, `src/extension/services/statusBarController.ts:L388-L402`)
  - **Issue:** `.slice()` can split non-BMP emoji surrogate pairs or cut between `\` and `$(` after `sanitizeStatusBarText()`, producing a replacement glyph or trailing `\…`.
  - **Trigger / Repro:** Folder or branch name with an emoji or `$(` at index 27.
  - **Suggested Fix:** Truncate by Unicode code points (`Array.from`) before escaping `$(`.

- [ ] **[Low]** Broken `.git` Pointer File (`ENOENT`) Silently Falls Through to Parent Directory Walk (`src/extension/services/workspaceInfoResolver.ts:L142-L167`)
  - **Issue:** If a `.git` pointer file's `gitdir:` target does not exist, `fs.stat(candidate)` throws `ENOENT`, which is caught by the outer loop `catch` and continues walking up to unrelated parent repositories.
  - **Trigger / Repro:** Open a broken worktree nested inside another Git repository.
  - **Suggested Fix:** Wrap `fs.stat(candidate)` in its own `try/catch` that returns `null`.

- [ ] **[Low]** Save Button Hover State (`isSaveHovered`) Sticks `true` After Click Disables Button (`src/webview/components/SettingsView.tsx:L87`, `src/webview/components/SettingsView.tsx:L169-L182`, `src/webview/components/SettingsView.tsx:L690-L717`)
  - **Issue:** Clicking `Save` immediately sets `disabled={!isStatusBarDirty}` while hovered; disabled buttons suppress `mouseleave`, leaving `isSaveHovered === true` on the next dirty edit.
  - **Trigger / Repro:** Toggle a switch, hover and click `Save`, move pointer away, toggle another switch.
  - **Suggested Fix:** Call `setIsSaveHovered(false)` in `handleSaveStatusBar()` (or reset when `!isStatusBarDirty`).

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** `ensureWatcher()` Has No Error Handling and Runs Before `emitIfChanged()` (`src/extension/services/workspaceInfoResolver.ts:L303-L318`, `src/extension/services/workspaceInfoResolver.ts:L425-L487`)
  - **Edge Case:** If `createFileSystemWatcher()` throws (e.g. `ENOSPC`), `refresh()` rejects before `emitIfChanged()`, causing an unhandled rejection and preventing already-resolved workspace info from reaching the status bar.
  - **Impact:** Missing project/branch display and unhandled promise rejection on watcher exhaustion.
  - **Suggested Handling:** Wrap watcher creation in `try/catch` so failure degrades gracefully without aborting `refresh()`.

- [ ] **[Medium]** Local Filesystem `.git` Walk Runs on Non-`file` Workspace URIs (`src/extension/services/workspaceInfoResolver.ts:L295-L307`)
  - **Edge Case:** Virtual/remote workspaces (`scheme !== 'file'`) still pass `folder.uri.fsPath` to `resolveGitDirPath()` and local watcher setup.
  - **Impact:** Can read an unrelated local `.git/HEAD` or attempt to watch a non-existent path.
  - **Suggested Handling:** Guard local `.git` filesystem fallback and watcher with `folder.uri.scheme === 'file'`.

- [ ] **[Medium]** `vscode.git` Activation Race on Startup Prevents Git API Subscriptions From Attaching (`src/extension/services/workspaceInfoResolver.ts:L340-L360`)
  - **Edge Case:** If `vscode.git` is inactive when `activate()` runs `refresh()`, no `vscode.extensions.onDidChange` listener is registered to attach once `vscode.git` activates.
  - **Impact:** Async/virtual repos may not receive branch updates until another trigger fires `refresh()`.
  - **Suggested Handling:** Subscribe once to `vscode.extensions.onDidChange` when `gitExt && !gitExt.isActive` (disposing once attached or on `dispose()`).

- [ ] **[Medium]** `STATUS BAR` Draft Sync & `"Saved"` Flash Edge Cases During Async Host Round-Trip (`src/webview/components/SettingsView.tsx:L122-L136`, `src/webview/components/SettingsView.tsx:L169-L182`, `src/webview/components/SettingsView.tsx:L659-L688`)
  - **Edge Case:** An external `settings` update during the 2s `"Saved"` flash does not clear `statusBarSavedFlash`, and a concurrent poller `state:update` mid-save can briefly revert `statusBarDraft` before `config.update()` finishes.
  - **Impact:** Brief draft flicker or stale `"Saved"` indicator.
  - **Suggested Handling:** Clear `statusBarSavedFlash` when external `settings` sync `statusBarDraft`, and guard pending saves cleanly.

- [ ] **[Low]** Branch Names From `vscode.git` Bypass `stripControlChars()` and `MAX_BRANCH_NAME_LENGTH` (`src/extension/services/workspaceInfoResolver.ts:L380-L396`)
  - **Edge Case:** `resolveBranchFromGitExtension()` returns `HEAD.name.trim()` without stripping control chars or capping to 128 chars like `parseGitHeadContent()`.
  - **Impact:** Inconsistent length bounds between `vscode.git` and `.git/HEAD` paths.
  - **Suggested Handling:** Apply `stripControlChars(...).trim().slice(0, MAX_BRANCH_NAME_LENGTH)` in `resolveBranchFromGitExtension()`.

- [ ] **[Low]** `SettingsService.updateSettings()` Writes Only to `ConfigurationTarget.Global` (`src/extension/services/settingsService.ts:L579-L581`)
  - **Edge Case:** Workspace-level `.vscode/settings.json` overrides take precedence over Global updates, causing apparent save reversion on reload.
  - **Impact:** Silent reversion in workspaces with explicit `aiStatus.*` overrides.
  - **Suggested Handling:** Respect workspace/folder overrides via `config.inspect(key)` when persisting.


## Review: `Phase 21: Pop-Out Always-on-Top Floating Window` (2026-12-07)

- **Reviewed Files:** `package.json`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/components/ui/IconButton.tsx`, `src/webview/components/HeaderBar.tsx`, `src/webview/App.tsx`, `tests/floatingWindow.test.ts`, `tests/floatingHeaderBar.test.ts`, `tests/rebrandManifest.test.ts`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Webview CSP Missing `base-uri 'none'` and `form-action 'none'` (`src/extension/sidebarProvider.ts:L651-L664`)
  - **Security Risk:** The shared CSP used by both the sidebar and floating webview panels omits `base-uri 'none'` and `form-action 'none'`, which do not inherit from `default-src 'none'` under CSP Level 2/3.
  - **Attack Vector / Scenario:** If a future HTML injection bug occurred in either webview, `<base>` URL hijacking or `<form>` exfiltration would not be blocked by the CSP.
  - **Suggested Mitigation:** Add `"base-uri 'none'"` and `"form-action 'none'"` to the `csp` array in `getHtmlForWebview()`.

- [ ] **[Low]** Missing `source === 'floating'` Gate on `window:toggleAlwaysOnTop` (`src/extension/sidebarProvider.ts:L560-L563`)
  - **Security Risk:** `handleWebviewMessage(raw, source)` accepts `window:toggleAlwaysOnTop` regardless of `source`, allowing the sidebar webview to invoke `toggleFloatingAlwaysOnTop()` even though only the floating window exposes that control.
  - **Attack Vector / Scenario:** Defense-in-depth privilege separation between webview surfaces.
  - **Suggested Mitigation:** Guard `case 'window:toggleAlwaysOnTop':` with `if (source === 'floating')`.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** `openFloatingWindow()` Still Invokes `enableWindowAlwaysOnTop` After `moveEditorToNewWindow` Fails (`src/extension/sidebarProvider.ts:L308-L340`, `tests/floatingWindow.test.ts:L501-L531`)
  - **Issue:** When `workbench.action.moveEditorToNewWindow` throws/rejects, execution falls through to `workbench.action.enableWindowAlwaysOnTop`, which can run against the main VS Code window (or resolve as a no-op) and falsely sets `this.floatingAlwaysOnTop = true`.
  - **Trigger / Repro:** Call `openFloatingWindow()` when `moveEditorToNewWindow` rejects while `enableWindowAlwaysOnTop` resolves.
  - **Suggested Fix:** Track `let movedToNewWindow = false;` and only call `enableWindowAlwaysOnTop` if `moveEditorToNewWindow` succeeded; update `tests/floatingWindow.test.ts` to assert `enableWindowAlwaysOnTop` is not called when moving fails.

- [ ] **[High]** `playAlertSound()` Routes Audio to Hidden Sidebar Instead of Visible Floating Window (`src/extension/sidebarProvider.ts:L432-L442`, `src/extension/extension.ts:L127`)
  - **Issue:** Because `aiStatus.sidebarView` uses `retainContextWhenHidden: true`, `this.view` remains defined when collapsed/hidden. `this.view?.webview ?? this.floatingPanel?.webview` sends `sound:play` to the hidden sidebar instead of the visible floating panel, where a suspended `AudioContext` can silently swallow the chime and display `audioBlocked` out of sight.
  - **Trigger / Repro:** Switch away from the AIStatus sidebar while keeping the floating window visible and trigger an alert chime or `AIStatus: Test Sound`.
  - **Suggested Fix:** Prefer a visible webview first: `(this.view?.visible ? this.view.webview : undefined) ?? (this.floatingPanel?.visible ? this.floatingPanel.webview : undefined) ?? this.view?.webview ?? this.floatingPanel?.webview`.

- [ ] **[Medium]** `window:toggleAlwaysOnTop` Omits Desired State and Races with `openFloatingWindow()` / Rapid Clicks (`src/webview/App.tsx:L73-L75, L203-L205`, `src/extension/sidebarProvider.ts:L285, L343-L371`)
  - **Issue:** `App.tsx` initializes `alwaysOnTop = true` in floating mode and sends `{ type: 'window:toggleAlwaysOnTop' }` without `payload.enabled`, while the host starts with `floatingAlwaysOnTop = false` until `enableWindowAlwaysOnTop` resolves and has no concurrency lock on `toggleFloatingAlwaysOnTop()`. Clicking Pin during startup or double-clicking rapidly can drop or invert the toggle.
  - **Trigger / Repro:** Click Pin before `openFloatingWindow()` settles or double-click Pin rapidly.
  - **Suggested Fix:** Send `payload: { enabled: !alwaysOnTop }` from `App.tsx` and serialize floating window always-on-top transitions in `SidebarViewProvider`.

- [ ] **[Low]** `postMessage()` Leaves Secondary `floatingPanel` Promise Rejection Unobserved (`src/extension/sidebarProvider.ts:L373-L377`)
  - **Issue:** When both `this.view` and `this.floatingPanel` exist, `postMessage()` returns `sidebarResult ?? floatingResult`, discarding `floatingResult` so a rejection during concurrent panel teardown can become an unhandled rejection.
  - **Trigger / Repro:** Broadcast `state:update` while `floatingPanel.webview.postMessage` rejects mid-dispose.
  - **Suggested Fix:** Guard/combine both `postMessage` calls with `.catch(() => false)` or `Promise.allSettled`.

- [ ] **[Low]** `dispose()` Leaves Stale Webview URI Resolver on Externally-Owned `mdPreviewService` (`src/extension/sidebarProvider.ts:L462-L478`)
  - **Issue:** `dispose()` disposes `floatingDisposables` before `panel?.dispose()` and never calls `this.mdPreviewService.setWebviewUriResolver(undefined)`, leaving an injected `mdPreviewService` holding a closure over a disposed webview.
  - **Trigger / Repro:** Inject an external `mdPreviewService`, resolve a webview, then call `provider.dispose()`.
  - **Suggested Fix:** Call `this.mdPreviewService.setWebviewUriResolver(undefined)` in `dispose()`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Shared `MdPreviewService` URI Resolver Uses Single Webview's `asWebviewUri` for Both Webviews (`src/extension/sidebarProvider.ts:L287-L289, L486-L495`, `src/extension/services/mdPreviewService.ts:L762-L796`)
  - **Edge Case Scenario:** When both sidebar and floating panel are open, `mdPreviewService` resolves local image URIs using only `this.view.webview.asWebviewUri` and broadcasts the same `resolvedImageMap` to both webviews.
  - **Impact:** In VS Code hosts/remotes where each webview has a distinct `cspSource`/resource authority, local images in the floating window's `MD PREVIEWER` can be blocked by CSP.
  - **Suggested Handling:** Resolve `resolvedImageMap` per target webview when sending `state:update` and `mdPreview:update`.

- [ ] **[Medium]** `openInPanelSettings()` Steals Focus to Hidden Sidebar and Drops `ui:openSettings` Before Floating Webview Ready (`src/extension/sidebarProvider.ts:L413-L426, L542-L545`)
  - **Edge Case Scenario:** When the sidebar is hidden (`!this.view.visible`) and the floating window is visible, `openInPanelSettings()` still focuses the sidebar; when `!this.view` and `this.floatingPanel` is still booting (before `webview:ready`), `ui:openSettings` is posted too early and lost because `pendingOpenSettings` only flushes for `'sidebar'`.
  - **Impact:** Command Palette `Open Settings` steals focus back to the main window or fails to open settings during floating-window cold boot.
  - **Suggested Handling:** Prefer a visible floating panel when the sidebar is hidden and support `pendingOpenSettings` flushing for `'floating'` on `webview:ready`.

- [ ] **[Medium]** Multi-Webview `selectedProvider` Stale-State Clobbering on Webview Reload (`src/webview/App.tsx:L34-L41, L126-L137, L164-L170`)
  - **Edge Case Scenario:** Changing provider in the floating window updates the sidebar via `state:update` without updating the sidebar's persisted `vscode.setState().selectedProvider`. If the sidebar later remounts, it posts its stale persisted `selectedProvider` back to the host, clobbering both windows and the status bar.
  - **Impact:** Provider tab reverts unexpectedly after a webview reload.
  - **Suggested Handling:** Sync `patchPersistedWebviewState({ selectedProvider: message.payload.selectedProvider })` on `state:update` (or persist `selectedProvider` in extension `workspaceState`).

- [ ] **[Low]** Always-on-Top State Drift When Toggled Externally via VS Code Command Palette or Window Menu (`src/extension/sidebarProvider.ts:L70, L343-L371`)
  - **Edge Case Scenario:** Because VS Code offers no API to read an auxiliary window's always-on-top state, toggling it outside AIStatus leaves `this.floatingAlwaysOnTop` temporarily out of sync until clicked once.
  - **Impact:** Minor UI indicator mismatch until re-synced (explicit enable/disable commands ensure re-convergence on click).
  - **Suggested Handling:** Document as a VS Code API limitation and keep explicit `enableWindowAlwaysOnTop` / `disableWindowAlwaysOnTop` calls.


## Review: BUG-004 (2026-12-07)

> Scope: `src/webview/components/HeaderBar.tsx`, `tests/uiPrimitives.test.ts`

### Security Checker Findings

None found.

### Bug Hunter Findings

- [ ] **[Medium]** `src/webview/components/HeaderBar.tsx:78-163` — **Dangling `-` separator and premature full-block wrap of `workspaceName`**: Because `AIStatus`, `-`, and `header-workspace-name` are three separate flex items inside an inner `display: flex; flexWrap: 'wrap'` container, CSS Flexbox wraps the entire `workspaceName` span onto Line 2 once its single-line `max-content` width exceeds the remaining space after `AIStatus -`, leaving a dangling trailing hyphen (`AIStatus -`) on Line 1 while `alignItems: 'center'` vertically detaches the 24×24 `[ai]` badge across wrapped lines.
  - **Recommendation:** Use `alignItems: 'flex-start'` on the left brand container (`HeaderBar.tsx:78-86`) and replace the inner flex wrapper (`HeaderBar.tsx:108-162`) with normal inline text flow (`<div>` with `minWidth: 0`, `lineHeight: '18px'`, `overflowWrap: 'anywhere'`) containing inline `<span>` elements so `workspaceName` flows directly after `AIStatus -` and wraps cleanly without stranding `-`.
- [ ] **[Low]** `src/webview/components/HeaderBar.tsx:63-76` — **`<header>` lacks `flexShrink: 0` inside `App`'s `100vh` flex column**: Now that `<header>` can wrap to 2–3 lines, inheriting `flex-shrink: 1` inside `App.tsx:353-376` (`height: 100vh; display: flex; flex-direction: column; overflow: hidden`) allows Flexbox to compress `<header>` below its wrapped content height in compact floating windows, overflowing text/controls onto `<main>`.
  - **Recommendation:** Add `flexShrink: 0` to `<header>`'s inline style in `src/webview/components/HeaderBar.tsx:64-76`.

### Edge Case Finder Findings

- [ ] **[Medium]** `src/webview/components/HeaderBar.tsx:165-173` — **Right-hand controls can clip in ultra-narrow sidebars (< ~225px)**: When `StatusPill` displays wider labels (`Disconnected`, `Connecting...`, `Needs Input`) alongside 3 `IconButton`s (`Refresh`, `Pop-out`/`Pin`, `Settings`), the right controls container (`flexShrink: 0`, no `flexWrap: 'wrap'` or `maxWidth: '100%'`) requires ~225–234px and can clip the `Settings` button against `App.tsx:360`'s `overflow: 'hidden'` at VS Code's minimum sidebar widths (~170–220px).
  - **Recommendation:** Add `flexWrap: 'wrap'`, `justifyContent: 'flex-end'`, and `maxWidth: '100%'` to the right-hand controls container (`HeaderBar.tsx:165-173`).
- [ ] **[Low]** `src/webview/components/HeaderBar.tsx:113` — **Off-scale `rowGap: '2px'`**: Hardcoded `2px` departs from the strict 4px spacing scale in `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md`.
  - **Recommendation:** Replace `rowGap: '2px'` with `var(--space-xs)` (4px) or `0` (or remove if switching to inline text flow).
- [ ] **[Low]** `tests/uiPrimitives.test.ts:500-566` — **Unscoped whole-HTML substring assertions and missing empty/whitespace edge cases**: `expect(html).toContain(...)` assertions on `flex-wrap:wrap`, `flex-shrink:0`, and `color:var(--color-on-surface-variant)` match unrelated elements and do not assert the absence of `overflow:hidden` or `white-space:nowrap` specifically on `data-testid="header-workspace-name"`; the omission test also omits `''` and `'\t\n'`.
  - **Recommendation:** Scope style assertions directly to the `<header ...>`, `AIStatus`, and `data-testid="header-workspace-name"` tags and add `''` and `'\t\n'` to the omission loop.


---

## Review: `Phase 22: Automated README Screenshot Pipeline & README Refresh` (2026-12-08)

- **Reviewed Files:** `package.json`, `eslint.config.mjs`, `scripts/screenshot-fixtures.mjs`, `scripts/capture-screenshots.mjs`, `README.md`, `tests/screenshotFixtures.test.ts`, `tests/captureScreenshotsScript.test.ts`, `.vscodeignore`

### Security Checker Findings (`security-checker`)

- [ ] **[Low]** Unconditional `--no-sandbox` Chromium Launch Flag (`scripts/capture-screenshots.mjs:L371`)
  - **Security Risk:** Chromium is launched unconditionally with `--no-sandbox`, disabling multi-process OS sandboxing even on macOS/desktop environments where sandboxing works natively.
  - **Attack Vector / Scenario:** A compromised webview bundle, dependency, or fixture triggering a Chromium renderer bug gains direct host user execution instead of being confined inside the renderer sandbox.
  - **Suggested Mitigation:** Omit `--no-sandbox` by default and add it only when explicitly requested via an opt-in environment flag (e.g. for root/unprivileged Linux CI containers lacking user namespaces).

- [ ] **[Low]** Symlink Escape & Lexical Prefix Edge in Loopback Static Server (`scripts/capture-screenshots.mjs:L177-L189`)
  - **Security Risk:** `startWebviewServer` validates paths lexically via `path.resolve` / `path.relative` before calling `fs.existsSync`/`fs.statSync`/`fs.readFileSync`, which follow symlinks. (`relCheck.startsWith('..')` also falsely rejects valid filenames starting with `..`.)
  - **Attack Vector / Scenario:** A symlink inside `dist/webview/` pointing outside `WEBVIEW_DIST_DIR` bypasses the lexical check and can be read over loopback while the capture server is running.
  - **Suggested Mitigation:** Resolve `fs.realpathSync` on both `WEBVIEW_DIST_DIR` and the requested path (or reject symlinks via `lstatSync`) and verify `realPath === realDistDir || realPath.startsWith(realDistDir + path.sep)`.

- [ ] **[Low]** Missing Outbound Request Blocking, Security Headers, Method Allowlist & Raw 500 Error Body (`scripts/capture-screenshots.mjs:L199-L215`, `scripts/capture-screenshots.mjs:L284-L312`)
  - **Security Risk:** Neither `context.route(...)` nor a `Content-Security-Policy` header blocks accidental external requests from headless Chrome; HTTP `500` responses echo raw `error.message` (which may include host filesystem paths); `X-Content-Type-Options: nosniff` and `GET`/`HEAD` method filtering are absent.
  - **Attack Vector / Scenario:** An accidental `https://` URL in a fixture or webview asset makes an unintended outbound network request during `npm run screenshots`, or a local request triggering an `fs` exception leaks host paths in the 500 body.
  - **Suggested Mitigation:** Abort non-loopback requests via `context.route('**/*', ...)`, set `Content-Security-Policy` and `X-Content-Type-Options: nosniff`, restrict methods to `GET`/`HEAD` (`405` otherwise), and return a static `'Internal Server Error'` message on 500.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Medium]** `ensureWebviewBuild(skipBuild)` Skips Rebuild Whenever `dist/webview/index.html` Already Exists (`scripts/capture-screenshots.mjs:L131-L141`)
  - **Issue:** `ensureWebviewBuild(skipBuild)` returns immediately if `dist/webview/index.html` exists before checking `skipBuild`, so `npm run screenshots` without `--skip-build` silently captures stale bundles after webview edits.
  - **Trigger / Repro:** Edit `src/webview/*` after an earlier build and run `npm run screenshots` (without `--skip-build`); `npm run build:webview` is not executed.
  - **Suggested Fix:** Check `skipBuild` first: when `skipBuild` is `false`, run `npm run build:webview` unconditionally; when `skipBuild` is `true`, verify required bundle files (`index.html`, `assets/index.js`, `assets/index.css`) exist or throw.

- [ ] **[Medium]** `captureScenario()` Ignores HTTP 4xx/5xx Responses, Failed Asset Requests, and Unmounted `#root` State (`scripts/capture-screenshots.mjs:L293-L335`)
  - **Issue:** `page.goto()` does not throw on HTTP 404/500 responses and `pageerror` does not fire on missing JS/CSS/font assets, allowing a partial build or server error to silently overwrite `media/screenshots/*.png` with a blank or error page and exit `0`.
  - **Trigger / Repro:** Delete `dist/webview/assets/index.js` or trigger a `500` in `injectFloatingWindowMode(html)` and run `npm run screenshots -- --skip-build`.
  - **Suggested Fix:** Assert `response?.ok()` on `page.goto()`, track `page.on('requestfailed', ...)` and HTTP `status >= 400` responses per scenario, and verify `#root` has rendered child nodes before `page.screenshot()`.

- [ ] **[Low]** `document.fonts.ready` Only Awaited Before `state:update` Dispatch (`scripts/capture-screenshots.mjs:L314-L327`)
  - **Issue:** `document.fonts.ready` is awaited before posting `scenario.messages`, when lazy `@font-face` weights used only in connected cards (e.g., `Red Hat Mono` 500) have not been triggered yet.
  - **Trigger / Repro:** Under slow disk/CPU, newly triggered `.woff2` font faces after `state:update` can race the fixed `150ms` settle timeout.
  - **Suggested Fix:** Also await `globalThis.document.fonts.ready` *after* posting `scenario.messages` and running `postActions`.

- [ ] **[Low]** `main()` `finally` Block Does Not Isolate `browser.close()` From `closeServer(server)` (`scripts/capture-screenshots.mjs:L377-L382`)
  - **Issue:** If `await browser.close()` throws (e.g., crashed Chromium process), `await closeServer(server)` is skipped, leaving the loopback HTTP server open.
  - **Trigger / Repro:** Kill Chromium mid-capture so `browser.close()` rejects.
  - **Suggested Fix:** Nest `try { if (browser) await browser.close(); } finally { await closeServer(server); }`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** Host Timezone & Locale Leak Into Rendered Activity Timestamps (`scripts/capture-screenshots.mjs:L284-L289`, `scripts/screenshot-fixtures.mjs:L1-L6`)
  - **Edge Case:** `browser.newContext(...)` omits `timezoneId` and `locale`, so `formatActivityTimestamp()` renders fixture UTC timestamps in the host OS local timezone (e.g. `13:42:07` in UTC+3 vs `10:42:07` in UTC).
  - **Impact:** Running `npm run screenshots` on machines or CI runners in different timezones produces non-deterministic pixel diffs.
  - **Suggested Handling:** Pin `timezoneId: 'UTC'` and `locale: 'en-US'` in `browser.newContext(...)`.

- [ ] **[Medium]** `captureScenario()` Dispatches Messages Without Waiting for `webview:ready` (`scripts/capture-screenshots.mjs:L298-L323`)
  - **Edge Case:** `App.tsx` registers `onHostMessage` inside `useEffect` and immediately posts `{ type: 'webview:ready' }`, but the `addInitScript` shim ignores `postMessage` and the runner posts `scenario.messages` immediately after `networkidle` + `document.fonts.ready`.
  - **Impact:** Under slow mount or CPU contention, `scenario.messages` can fire before `useEffect` attaches the `message` listener, capturing `DisconnectedState` instead of the fixture.
  - **Suggested Handling:** Resolve a page-level readiness promise inside the `addInitScript` `postMessage` shim when `msg?.type === 'webview:ready'` and await it before posting `scenario.messages`.

- [ ] **[Medium]** Minor Viewport Clipping & Double-Ellipsis Truncation in `dashboard-subagents.png` and `md-previewer.png` (`scripts/screenshot-fixtures.mjs:L366,L373,L463-L465,L724,L732`)
  - **Edge Case:** In `dashboard-subagents.png` (`340x920`), `ACTIVITY & THINKS` clips near the bottom (pushing collapsed `MD PREVIEWER` below the fold) and the 2nd subagent (`Runner Author` / `Claude 4.5 Sonnet`) double-truncates to `Runner Aut...` / `Claude 4.5 Sonn...`. In `md-previewer.png` (`340x1000`, `mdPreviewHeight: 360`), the `Command Reference` table slices mid-row at the bottom of `.md-preview-viewport`.
  - **Impact:** Two README showcase PNGs exhibit minor mid-element clipping/truncation.
  - **Suggested Handling:** Bump `dashboard-subagents` viewport height (`~1040`–`1080`) and shorten the 2nd subagent role/model label, and raise `md-previewer` `mdPreviewHeight` (`~440`) so the full table renders cleanly.

- [ ] **[Low]** `isExistingFile()` Skips POSIX `X_OK` Check & `CHROME_CANDIDATES` Omits Windows Paths (`scripts/capture-screenshots.mjs:L101-L118`)
  - **Edge Case:** Non-executable `CHROME_PATH` files pass `isExistingFile()` and fail later at `chromium.launch()`, and Windows users without `CHROME_PATH` get no auto-discovery candidates.
  - **Impact:** Later/less clear failure on non-executable `CHROME_PATH` and extra manual setup on Windows.
  - **Suggested Handling:** Check `fs.constants.X_OK` on POSIX (updating `tests/captureScreenshotsScript.test.ts` to use `process.execPath`) and add standard Windows Chrome paths to `CHROME_CANDIDATES`.

- [ ] **[Low]** Shallow `isHostToWebviewMessage` Check Leaves Nested Fixture Shapes Unchecked (`tests/screenshotFixtures.test.ts:L108-L117`)
  - **Edge Case:** `isHostToWebviewMessage` only checks top-level `isRecord`/`Array.isArray` for `limits`, `activities`, `subagents`, `settings`, and does not inspect `activeChat`, `persistedState`, or `postActions`.
  - **Impact:** Typos inside nested fixture fields could slip past `tests/screenshotFixtures.test.ts`.
  - **Suggested Handling:** Add structural assertions for `limits`, `activeChat`, `activities`, `subagents`, `settings`, and `postActions` in `tests/screenshotFixtures.test.ts`.


---

## Review: `TASK-008: "Waiting Subagent" Activity State & Idle Disturb Mode` (2026-12-10)

- **Reviewed Files:** `package.json`, `README.md`, `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/sidebarProvider.ts`, `src/webview/components/ui/StatusPill.tsx`, `src/webview/components/ActivityThinksCard.tsx`, `src/webview/components/SettingsView.tsx`, `src/webview/App.tsx`, `src/webview/styles/base.css`, `tests/activityThinksCard.test.ts`, `tests/settingsView.test.ts`, `tests/settingsService.test.ts`, `tests/protocol.test.ts`, `tests/rebrandManifest.test.ts`, `tests/uiPrimitives.test.ts`, `tests/sidebarProviderMdPreview.test.ts`

### Security Checker Findings (`security-checker`)

None found.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Medium]** Unhandled Rejection & Stale In-Memory State if `config.update` Fails During `settings:update` (`src/extension/services/settingsService.ts:L580-L603`, `src/extension/sidebarProvider.ts:L279-L281`, `src/extension/sidebarProvider.ts:L318-L320`, `src/extension/sidebarProvider.ts:L602-L614`, `src/webview/App.tsx:L273-L281`)
  - **Issue:** `SettingsService.updateSettings()` assigns `this.settings = next` before `await config.update(key, next[key], vscode.ConfigurationTarget.Global)`. If `config.update` rejects (e.g., malformed or read-only `settings.json`), `this.settings` is never rolled back, `notifyListeners()` is skipped, and `SidebarViewProvider` calls `void this.handleWebviewMessage(...)` without `.catch()`, leaving `App.tsx`'s optimistic `idleDisturbMode` permanently out of sync with disk.
  - **Trigger / Repro:** Toggle `Idle Disturb Mode` in `SettingsView` when VS Code global settings persistence rejects.
  - **Suggested Fix:** Roll back or re-sync `this.settings` in a `catch` block inside `SettingsService.updateSettings()`, and catch errors in `SidebarViewProvider`'s `settings:update` handler so `this.pushState()` reconciles the webview with authoritative host state.

- [ ] **[Medium]** Concurrent `settings:update` Out-of-Order Resolution & Workspace-Override Drift (`src/extension/services/settingsService.ts:L580-L603`, `src/extension/sidebarProvider.ts:L602-L614`)
  - **Issue:** `SettingsService.updateSettings()` does not serialize concurrent `config.update()` writes, and `SidebarViewProvider` assigns `this.state.settings = nextSettings` from each call's own return value rather than `this.settingsService.getSettings()`. Additionally, `updateSettings()` writes only to `ConfigurationTarget.Global` and returns `next` without re-reading effective workspace configuration.
  - **Trigger / Repro:** Rapidly toggle `Idle Disturb Mode` twice (or toggle concurrently from sidebar and floating window) so an earlier write resolves after a later one; or set `"aiStatus.idleDisturbMode": false` in `.vscode/settings.json` and toggle it on in `SettingsView`.
  - **Suggested Fix:** Serialize `updateSettings()` writes in `SettingsService`, re-read `readNormalizedFromConfig()` after `config.update()` (or update the active overriding `ConfigurationTarget`), and read `this.settingsService.getSettings()` after awaiting in `SidebarViewProvider`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Low]** Interim `state:update` Race Clobbers Optimistic `handleUpdateSettings` in Webview (`src/webview/App.tsx:L168-L180`, `src/webview/App.tsx:L254-L282`, `src/extension/sidebarProvider.ts:L602-L614`)
  - **Edge Case:** `App.tsx` updates `state.settings.idleDisturbMode` optimistically while `SidebarViewProvider` updates `this.state.settings` only after `await this.settingsService.updateSettings(...)` resolves. A background `QuotaPoller` or `ActivityListener` `pushState()` during that `await` emits pre-update settings.
  - **Impact:** Temporary toggle/animation flicker if the user toggles `Idle Disturb Mode` and closes Settings concurrently with a background poller/activity update.
  - **Suggested Handling:** Apply updated settings synchronously in `SidebarViewProvider` before awaiting `config.update()` (rolling back on error) or track pending settings updates in `App.tsx` until acknowledged.


---

## Review: `TASK-009: Workspace-Scoped Persistence for AIStatus Settings & UI Layout (workspaceState)` (2026-12-10)

- **Reviewed Files:** `src/shared/types.ts`, `src/shared/protocol.ts`, `src/extension/services/settingsService.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `src/webview/utils/layoutPersistence.ts`, `src/webview/App.tsx`, `tests/protocol.test.ts`, `tests/settingsService.test.ts`, `tests/sidebarProviderMdPreview.test.ts`, `tests/layoutPersistence.test.ts`

### Security Checker Findings (`security-checker`)

None found.

### Bug Hunter Findings (`bughunter`)

- [ ] **[High]** `SettingsService.readNormalizedFromConfig()` Clobbers In-Memory `workspaceOverrides` on `syncFromConfig()` During In-Flight Writes or Post-Rejection (`src/extension/services/settingsService.ts:L645-L658`, `src/extension/services/settingsService.ts:L695-L720`, `src/extension/services/settingsService.ts:L750-L763`, `src/extension/sidebarProvider.ts:L426-L428`)
  - **Issue:** In `workspaceState` mode, `readNormalizedFromConfig()` unconditionally re-reads `this.workspaceState.get(WORKSPACE_SETTINGS_STORAGE_KEY)` and overwrites `this.workspaceOverrides` on every `syncFromConfig()` call, while `updateSettings()` does not increment `this.pendingUpdates` during `await this.persistQueue`.
  - **Trigger / Repro:** Call `SidebarViewProvider.refresh()` or trigger `onDidChangeConfiguration` while `workspaceState.update(...)` is still in flight (or after a transient write rejection was swallowed); `workspaceState.get(...)` returns the pre-write snapshot and reverts `this.workspaceOverrides` and `this.settings` to stale values.
  - **Suggested Fix:** Hydrate `this.workspaceOverrides` from `this.workspaceState.get(...)` only on initial construction (e.g., guarded by an initialization flag), and on subsequent `syncFromConfig()` calls refresh `configBaseline` from VS Code config and recompute `normalizeExtensionSettings(this.workspaceOverrides, configBaseline)` using the authoritative in-memory `this.workspaceOverrides`.

- [ ] **[Medium]** Overlapping `updateSettings()` Calls Notify Before `persistQueue` Completes & `SidebarViewProvider` Emits Duplicate `pushState()` / `onPollingIntervalChanged` on `settings:update` (`src/extension/services/settingsService.ts:L686-L721`, `src/extension/sidebarProvider.ts:L684-L696`, `src/extension/extension.ts:L184-L189`)
  - **Issue:** When two `updateSettings()` calls overlap in `workspaceState` mode, the first call resolves and notifies listeners with `this.settings` (which already contains the second call's unpersisted mutation) before the second `persistQueue` write finishes. In `SidebarViewProvider`, `settings:update` captures `prevPollingIntervalSec` before `await` and then emits a second `pushState()` and `onPollingIntervalChanged` after `extension.ts`'s `settingsService.onDidChange` listener has already pushed the update.
  - **Trigger / Repro:** Issue two overlapping `settings:update` messages or toggle a setting in the webview while `extension.ts` is subscribed to `settingsService.onDidChange`.
  - **Suggested Fix:** Notify/return each `updateSettings()` call's own `next` snapshot (or wait for the latest `persistQueue` write), and in `SidebarViewProvider.handleWebviewMessage` (`settings:update`) delegate state sync to `this.applySettings(nextSettings)` while comparing against current `this.state.settings.pollingIntervalSec` before firing `onPollingIntervalChanged`.

- [ ] **[Low]** Incoming Background `state:update` Overwrites Active `ResizeHandle` Drag Heights in `App.tsx` (`src/webview/App.tsx:L179-L189`, `src/webview/App.tsx:L408`, `src/webview/App.tsx:L508`)
  - **Issue:** Every `state:update` carrying `uiLayout` unconditionally sets `activityFeedHeight` and `mdPreviewHeight` to the host's last committed values.
  - **Trigger / Repro:** While dragging a `ResizeHandle` on `ActivityThinksCard` or `MdPreviewCard`, a periodic `ActivityListener` or `QuotaPoller` `state:update` arrives from the host before drag release and snaps the dragged card back to its pre-drag height until the next `pointermove`.
  - **Suggested Fix:** Track an active-drag flag (or last received host `uiLayout` heights) in `App.tsx` and skip overwriting `activityFeedHeight` / `mdPreviewHeight` while that handle is being dragged.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[Medium]** `SidebarViewProvider` With Internal `SettingsService` (`ownsSettingsService = true`) Does Not Subscribe to `settingsService.onDidChange` (`src/extension/sidebarProvider.ts:L114-L144`, `src/extension/sidebarProvider.ts:L502-L518`)
  - **Edge Case:** When `SidebarViewProvider` is instantiated without an external `options.settingsService`, it creates its own `SettingsService`, which listens to `onDidChangeConfiguration`, but `SidebarViewProvider` never subscribes to `this.settingsService.onDidChange(...)` (only `extension.ts` wires that externally).
  - **Impact:** In standalone/owned-service usage, global VS Code config changes for non-overridden keys are not pushed to the Sidebar or Floating Window until a manual `refresh()` or `syncConfiguration()`.
  - **Suggested Handling:** Subscribe to `this.settingsService.onDidChange((settings) => this.applySettings(settings))` in `SidebarViewProvider`'s constructor when `this.ownsSettingsService` is `true` and push the disposable into `this.disposables`.

- [ ] **[Low]** Missing `this.disposed` Guard in `SettingsService.updateSettings()` & Unconditional `pushState()` on No-Op `provider:select` (`src/extension/services/settingsService.ts:L686-L737`, `src/extension/sidebarProvider.ts:L661-L683`)
  - **Edge Case:** (a) Calling `settingsService.updateSettings(patch)` after `settingsService.dispose()` still mutates state and writes to `workspaceState` / global config. (b) Clicking the already-active provider tab (`provider:select` with unchanged provider) unconditionally calls `this.pushState()`.
  - **Impact:** Post-disposal writes from late async callers and unnecessary `state:update` broadcasts on redundant tab clicks.
  - **Suggested Handling:** Return `{ ...this.settings }` early when `this.disposed` is `true` in `SettingsService.updateSettings()`, and only call `this.pushState()` in `provider:select` when `selectedProvider` or `uiLayout` actually changed.


---

## Review: `Phase 01: Extension Hard Reset (Runtime Restart, Confirmation Dialog & Webview Reload)` (2026-12-12)

- **Reviewed Files:** `src/shared/protocol.ts`, `src/extension/services/runtimeCoordinator.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`, `package.json`, `src/webview/components/HardResetDialog.tsx`, `src/webview/components/HeaderBar.tsx`, `src/webview/App.tsx`, `tests/hardResetHost.test.ts`, `tests/hardResetUi.test.ts`, `tests/protocol.test.ts`, `tests/rebrandManifest.test.ts`

### Security Checker Findings (`security-checker`)

None found.

### Bug Hunter Findings (`bughunter`)

- [ ] **[Low]** Stale Button Hover State Persists Across `HardResetDialog` Close/Reopen (`src/webview/components/HardResetDialog.tsx:L20-L21,L40-L42,L186-L235`, `src/webview/App.tsx:L585-L590`)
  - **Issue:** `App.tsx` keeps `<HardResetDialog open={showHardResetDialog} ... />` mounted while `HardResetDialog` returns `null` when `!open`. Closing the dialog while hovering `Cancel` or `Confirm` unmounts the `<button>` elements without firing `onMouseLeave`, leaving `isCancelHovered` or `isConfirmHovered` stuck as `true`.
  - **Trigger / Repro:** Open Hard Reset dialog, hover `Cancel` and click it (or press `Escape` while hovering either button), then reopen the dialog with the pointer elsewhere; the button renders pre-highlighted in its hover background until hovered and exited again.
  - **Suggested Fix:** Reset `isCancelHovered` and `isConfirmHovered` to `false` in a `useEffect` whenever `!open || isResetting`, or conditionally mount `{showHardResetDialog && <HardResetDialog ... />}` in `App.tsx`.

### Edge Case Finder Findings (`edgecasefinder`)

- [ ] **[High]** Uncaught Webview Disposal Error During `resetForHardReset()` Aborts Runtime Recovery After `disposeActiveBundle()` (`src/extension/services/runtimeCoordinator.ts:L185-L219`, `src/extension/sidebarProvider.ts:L538-L556`)
  - **Edge Case:** `ExtensionRuntimeCoordinator.performHardReset()` disposes the active runtime bundle (`activeBundle = null`) before awaiting `sidebarProvider.resetForHardReset(freshSettings)`. Inside `resetForHardReset()`, assigning `this.view.webview.html` and `this.floatingPanel.webview.html` is unguarded; if either webview is already disposed or mid-disposal before `onDidDispose` fires, VS Code throws `Webview is disposed`.
  - **Impact:** If `this.view` throws, `this.floatingPanel` is skipped, and `performHardReset()` aborts before `createBundleForGeneration()` and `bundle.quotaPoller.start()`, leaving `activeBundle === null` and the extension stuck in `"Resetting AIStatus..."` until another reset.
  - **Suggested Handling:** Wrap each individual webview reload (`this.view` and `this.floatingPanel`) in `try/catch` inside `SidebarViewProvider.resetForHardReset()` (logging via `onDebugLog`), and wrap `await this.options.sidebarProvider.resetForHardReset(freshSettings)` in `try/catch` inside `ExtensionRuntimeCoordinator.performHardReset()` so a UI reload error never prevents recreating and starting the new runtime bundle.

- [ ] **[Medium]** Modal `HardResetDialog` Lacks Initial Focus Placement, Focus Return, and `Tab`/`Shift+Tab` Focus Trapping (`src/webview/components/HardResetDialog.tsx:L23-L69`)
  - **Edge Case:** `HardResetDialog` declares `role="alertdialog"` and `aria-modal="true"`, but only listens for `Escape` and never moves focus into the dialog, traps `Tab`/`Shift+Tab` between `Cancel` and `Confirm`, or restores focus to the trigger button on close.
  - **Impact:** Keyboard users activating Hard Reset retain focus on the header button behind the backdrop and can `Tab` into background controls even while the modal is open or `isResetting === true`.
  - **Suggested Handling:** Move focus to the `Cancel` button (or dialog container with `tabIndex={-1}`) on open, trap `Tab`/`Shift+Tab` within the dialog buttons (or mark the underlying container `inert` while open), and restore focus to the previously focused element on close.

- [ ] **[Low]** Vertical Clipping of `HardResetDialog` in Short Floating Windows or Zoomed Viewports (`src/webview/components/HardResetDialog.tsx:L45-L82`)
  - **Edge Case:** The fixed flex backdrop (`alignItems: 'center'`) and dialog card lack `overflowY: 'auto'` and `maxHeight: '100%'`. On short floating windows (`< ~260px` height) or elevated VS Code zoom levels, the dialog can exceed viewport height.
  - **Impact:** Top title and bottom `Cancel`/`Confirm` buttons can clip outside the viewport with no scroll access.
  - **Suggested Handling:** Add `overflowY: 'auto'` on the backdrop and `maxHeight: '100%'; overflowY: 'auto'; margin: 'auto'` on the dialog card.

- [ ] **[Low]** Narrow Async Race Window During `resetForHardReset()` Can Revert Concurrent Settings or UI Layout Updates (`src/extension/services/runtimeCoordinator.ts:L156-L166,L187,L200,L216`, `src/extension/sidebarProvider.ts:L498-L531`)
  - **Edge Case:** `performHardReset()` snapshots `freshSettings` before awaiting `resetForHardReset()`, and `resetForHardReset()` reads `storedLayout` before awaiting `mdPreviewService.initialize()`. Changes arriving during that async window are skipped by `applySettings()` (`!this.activeBundle`) and overwritten by the pre-await snapshot.
  - **Impact:** A setting or layout/provider toggle performed during the brief async reset window can be reverted.
  - **Suggested Handling:** Re-read `storedLayout` and `settingsService.getSettings()` after awaiting `layoutPersistQueue` and `mdPreviewService.initialize()` before applying state and constructing the new runtime bundle.
