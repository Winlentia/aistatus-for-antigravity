# Phase 03: Antigravity Connection & Quota Service

- **Status:** Completed
- **Prerequisites:** Phase 01

## Overview & Goals

Build the Extension Host backend service that discovers the running local Antigravity `language_server` process, authenticates with its ephemeral `--csrf_token`, queries quota endpoints over local HTTPS/Connect-RPC, and normalizes **Gemini** and **Claude** Daily & Weekly quota pools with reset timestamps.

> **Strict Reference Boundary:** You MAY inspect `https://github.com/Winlentia/antigravity-panel` strictly for **Antigravity local server discovery, CSRF authentication, RPC endpoint paths, and response parsing logic**. **NEVER** inspect, copy, or draw inspiration from any UI, webview, CSS, or theme code in that repository.

**Non-Goals:**
- Do not build webview UI components in this phase (Phase 04).
- Do not build the thinking/activity feed stream yet (Phase 05).

## Reference Images

None (backend Extension Host service phase).

## Technical Specification

### Architecture & Design

- **Process & Port Discovery (`src/extension/services/processDiscovery.ts`):**
  - Cross-platform local process inspection (`ps` / `lsof` on macOS & Linux; PowerShell / `wmic` / `netstat` on Windows) to locate Antigravity's `language_server` process (`language_server_macos_*`, `language_server_linux_*`, `language_server_windows_*`).
  - Extract `--csrf_token` (and any explicit `--extension_server_port` / `--https_server_port` flags) from process arguments.
  - Discover listening loopback (`127.0.0.1`) TCP ports owned by that PID and probe candidate ports with a lightweight health/heartbeat check over HTTPS (allowing self-signed loopback certs strictly on `127.0.0.1` / `localhost`).
  - Return a `ServerConnectionInfo` (`pid`, `port`, `protocol`, `csrfToken`, `discoveredAt`) or a typed `DiscoveryError` (`not_running`, `no_csrf_token`, `no_listening_port`, `probe_failed`).
- **Local RPC Client (`src/extension/services/antigravityClient.ts`):**
  - Sends Connect-RPC JSON POST requests to `https://127.0.0.1:<port>/exa.language_server_pb.LanguageServerService/GetUserStatus` (and fallback/companion quota endpoints discovered from `antigravity-panel` logic such as `GetCommandModelConfigs` / `RetrieveUserQuotaSummary` as applicable).
  - Attaches `X-Codeium-Csrf-Token` and `Connect-Protocol-Version: 1` headers with short request timeouts (e.g., 5s) and automatic retry/re-discovery on `ECONNREFUSED` or `401/403`.
- **Quota Normalizer (`src/extension/services/quotaNormalizer.ts`):**
  - Maps raw Antigravity model/quota payloads into clean, UI-ready structures for both providers:
    - `gemini`: `{ daily: QuotaBucket, weekly: QuotaBucket, models: ModelQuotaDetail[] }`
    - `claude`: `{ daily: QuotaBucket, weekly: QuotaBucket, models: ModelQuotaDetail[] }`
  - Each `QuotaBucket` contains:
    - `remainingFraction` (`0..1`), `remainingPercent` (`0..100`)
    - `used` / `limit` (when absolute counts are exposed, or `null` when only percentage/fraction is provided by the server)
    - `resetAt` (ISO timestamp) and computed `resetsInLabel` (e.g., `4h 12m`, `3d 14h`)
    - `available` boolean (gracefully handles accounts/plans where one bucket or provider is absent)
- **Polling Manager (`src/extension/services/quotaPoller.ts`):**
  - Coordinates periodic polling (configurable interval, default 30s), manual `refresh()` requests (with debounce/in-flight deduplication), exponential backoff when disconnected, and emits typed state snapshots to `SidebarViewProvider`.
  - Properly disposes timers and aborts in-flight requests on `deactivate()`.

### Files to Create / Modify

- `src/shared/types.ts` — refine `ServerConnectionInfo`, `QuotaBucket`, `ProviderQuota`, `QuotaSnapshot`, and `ConnectionStatus` (`connected` | `connecting` | `disconnected` | `error`).
- `src/extension/services/processDiscovery.ts` — cross-platform Antigravity `language_server` PID, `--csrf_token`, and loopback port discovery.
- `src/extension/services/antigravityClient.ts` — local HTTPS/Connect-RPC client with CSRF header and strict loopback-only TLS bypass.
- `src/extension/services/quotaNormalizer.ts` — pure functions mapping raw Antigravity responses into normalized Gemini & Claude Daily/Weekly `QuotaSnapshot`.
- `src/extension/services/quotaPoller.ts` — polling lifecycle, backoff, manual refresh, and event emission.
- `src/extension/extension.ts` & `src/extension/sidebarProvider.ts` — wire `QuotaPoller` into extension activation, `antigravityHelper.refresh` command, and `state:update` messages to the webview.
- `tests/quotaNormalizer.test.ts` — unit tests for Gemini & Claude normalization, missing buckets, percentage-only vs count payloads, and reset countdown formatting.
- `tests/processDiscovery.test.ts` — unit tests for CLI argument parsing (`--csrf_token`, port extraction) across macOS/Linux/Windows command output fixtures.

### Edge Cases & Constraints

- **Security:** Never disable TLS verification globally (`NODE_TLS_REJECT_UNAUTHORIZED=0` is forbidden); use a scoped `https.Agent({ rejectUnauthorized: false })` strictly on loopback `127.0.0.1` connections.
- **Security:** Never log the `--csrf_token` in output channels, error messages, or webview state payloads.
- **Resilience:** Handle multiple `language_server` processes (e.g., multiple open Antigravity windows) by probing candidates and selecting the first responsive Antigravity instance.
- **Partial Data:** If Antigravity returns only remaining percentage (e.g., `remainingFraction: 0.71`) without raw request counts, normalize cleanly so the UI displays `71%` without showing `NaN / undefined`.

## Tasks

- [x] Inspect Antigravity local connection & quota RPC contract (referencing `https://github.com/Winlentia/antigravity-panel` strictly for backend/connection logic—never UI/theme) and finalize `QuotaSnapshot` types in `src/shared/types.ts`.
- [x] Implement cross-platform `language_server` discovery and `--csrf_token` / port parsing in `src/extension/services/processDiscovery.ts`.
- [x] Implement scoped loopback Connect-RPC client in `src/extension/services/antigravityClient.ts` with timeout and re-discovery handling.
- [x] Implement pure Gemini & Claude Daily/Weekly quota normalization and reset countdown formatting in `src/extension/services/quotaNormalizer.ts`.
- [x] Implement `src/extension/services/quotaPoller.ts` with configurable polling interval, backoff, and manual refresh deduplication, and wire it into `extension.ts` and `sidebarProvider.ts`.
- [x] Add unit tests in `tests/processDiscovery.test.ts` and `tests/quotaNormalizer.test.ts` (including mocked RPC responses and edge cases) and run `typecheck`, `lint`, `test`, and `build`.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - Process discovery extracts PID, port, and CSRF token from fixture outputs on macOS, Linux, and Windows without leaking tokens to logs.
  - Normalizer accurately separates Gemini and Claude Daily/Weekly quota pools and formats reset countdowns for both full and partial payloads.
  - Extension host cleanly transitions between `connecting`, `connected`, and `disconnected` states when the local server starts or stops.

## Verification Results

- `npm run typecheck` (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`): **Passed**
- `npm run lint` (`eslint .`): **Passed**
- `npm test` (`vitest run`): **Passed** (5 test files, 82/82 tests passed — including 26 tests in `tests/processDiscovery.test.ts` and 17 tests in `tests/quotaNormalizer.test.ts`)
- `npm run build` (`npm run build:extension && npm run build:webview`): **Passed** (`dist/extension.js` 62.1kb, `dist/webview/` built cleanly)
