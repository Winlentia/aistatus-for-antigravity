# Project Roadmap

> High-level phase tracker. Granular technical specs and subtasks live in `winai/phases/`.

## Pages

- **Main Dashboard – Populated (`sidebar:main`)** — Primary 340px VS Code sidebar view displaying the header bar (`AIStatus` with `ai` badge, live status pill, refresh, pop-out arrow, settings), `LIMITS` card (`Gemini | Claude` tabs with Daily & Weekly progress meters and reset countdowns), `ACTIVE CHAT` context meter (with refresh button & recent-chat switcher), resizable `ACTIVITY & THINKS` live feed (with inline `"Only this project"` workspace scope toggle), resizable/expandable `MD PREVIEWER` card, and a bottom-docked sticky collapsible `ALERTS & SOUND` card (collapsed by default).
- **Main Dashboard – Disconnected / Empty (`sidebar:empty`)** — Graceful offline/reconnecting fallback when Antigravity's local language server is unreachable, displaying connection state, manual retry action, troubleshooting hint, and the always-available resizable `MD PREVIEWER` card.
- **Floating Window (`floating:main`)** — Singleton popped-out VS Code auxiliary `WebviewPanel` window with Always-on-Top enabled by default, rendering the full `AIStatus` dashboard and replacing the header pop-out arrow with a Pin/Unpin (`Always on Top`) toggle button while staying synchronized with the sidebar.
- **Settings View (`sidebar:settings`)** — Compact in-panel settings overlay opened via the header gear icon for polling interval, quota warning/critical thresholds, activity workspace scope (`Current project only`), right status bar item visibility toggles (`STATUS BAR`), notification/sound trigger toggles, and a shortcut to native VS Code Settings (`aiStatus.*`), rendered in the dark-only theme.

## Phases

- [x] **Phase 01: Extension & Webview Scaffold**
  - **Description:** Bootstrap the TypeScript VS Code extension (`esbuild` host bundle + `React` & `Vite` sidebar webview), ESLint/Vitest verification tooling, Activity Bar view container, `WebviewViewProvider`, and typed host↔webview message protocol.
  - **Related Pages:** `[Main Dashboard – Disconnected / Empty]`
  - **Reference Images:** `[./ref-image/project.png]`
  - **Detail:** [phase-01-extension-scaffold.md](./phases/phase-01-extension-scaffold.md)

- [x] **Phase 02: Design System & Core UI Shell**
  - **Description:** Implement the `antigravity-helper Playful` design system tokens from `winai/DESIGN.md` (Light & Dark CSS variables, `Nunito Sans` + `Red Hat Mono`, 4px spacing scale, tonal cards, pills, reduced motion), top header bar, status pill, and disconnected/loading states.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty]`
  - **Reference Images:** `[./ref-image/project.png]`
  - **Detail:** [phase-02-design-system-ui-shell.md](./phases/phase-02-design-system-ui-shell.md)

- [x] **Phase 03: Antigravity Connection & Quota Service**
  - **Description:** Build local Antigravity `language_server` discovery (loopback port + `--csrf_token`), Connect-RPC/HTTPS quota polling client (referencing `Winlentia/antigravity-panel` strictly for connection & backend logic), and Gemini/Claude Daily & Weekly quota normalization with reconnect handling.
  - **Related Pages:** `[]`
  - **Reference Images:** `[]`
  - **Detail:** [phase-03-antigravity-connection-quota.md](./phases/phase-03-antigravity-connection-quota.md)

- [x] **Phase 04: Limits & Active Chat Telemetry UI**
  - **Description:** Build the `LIMITS` card with `Gemini | Claude` provider tabs, Daily & Weekly progress meters, tabular counts, reset countdowns, the `ACTIVE CHAT` context window meter, and a compact VS Code status bar summary item wired to live extension-host telemetry.
  - **Related Pages:** `[Main Dashboard – Populated]`
  - **Reference Images:** `[./ref-image/project.png]`
  - **Detail:** [phase-04-limits-active-chat-ui.md](./phases/phase-04-limits-active-chat-ui.md)

- [x] **Phase 05: Live Status Listener & Activity/Thinks Feed**
  - **Description:** Implement the Antigravity status/activity stream listener (live thinking/step events and active chat context with graceful fallback), idle/completion state transition detection, and the `ACTIVITY & THINKS` card with `Thinking...` badge, status icons, and `HH:MM:SS` timestamps.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty]`
  - **Reference Images:** `[./ref-image/project.png]`
  - **Detail:** [phase-05-activity-thinks-feed.md](./phases/phase-05-activity-thinks-feed.md)

- [x] **Phase 06: Alerts, Sound Engine & In-Panel Settings**
  - **Description:** Implement the collapsible `ALERTS & SOUND` card (Desktop Notifications & Sound Alerts toggles, sound preset picker + `Test` button), Web Audio chime engine & VS Code notification dispatcher for task completion and quota threshold alerts, and the in-panel Settings view persisted to VS Code configuration.
  - **Related Pages:** `[Main Dashboard – Populated, Settings View]`
  - **Reference Images:** `[./ref-image/project.png]`
  - **Detail:** [phase-06-alerts-sound-settings.md](./phases/phase-06-alerts-sound-settings.md)

- [x] **Phase 07: Active Project MD Previewer**
  - **Description:** Add an always-visible, expandable `MD PREVIEWER` card directly above `ALERTS & SOUND` that pins a file from the active workspace (rendering `.md` files as read-only GFM with local images and non-Markdown files as plain monospace text), auto-re-renders on file changes, and strictly preserves scroll position across re-renders, collapse/expand, and IDE reloads.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty]`
  - **Reference Images:** `[]`
  - **Detail:** [phase-07-md-previewer.md](./phases/phase-07-md-previewer.md)

- [x] **Phase 08: VSIX Build, Version Bump & Terminal Install Script**
  - **Description:** Add an executable shell script (`scripts/build-and-install.sh`) and `.vscodeignore` packaging hygiene that bumps the extension version (default `patch`, with `minor`/`major`/`--no-bump` options), runs `npm run build` (plus optional `--check` verification), packages a lean `.vsix` into `production-builds/`, and installs it via terminal (`code` or `--cli antigravity`).
  - **Related Pages:** `[]`
  - **Reference Images:** `[]`
  - **Detail:** [phase-08-vsix-build-install-script.md](./phases/phase-08-vsix-build-install-script.md)

- [x] **Phase 09: Dark-Only Design Tokens & UI Primitives Overhaul**
  - **Description:** Replace the legacy Playful light/dark palette with the dark-only `antigravity-helper Dark` charcoal + Sky Cyan / Soft Indigo / Mint Teal token system (plus semantic translucent pill, subtle hairline, active-row, and amber warning tokens), lock theme resolution to dark-only (removing the Light/Auto theme selector), overhaul shared UI primitives to match the dark reference screenshot, and update design token & primitive tests.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Settings View]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-09-dark-tokens-ui-primitives.md](./phases/phase-09-dark-tokens-ui-primitives.md)

- [x] **Phase 10: Dashboard Cards, Activity Feed & Secondary Views Visual Polish**
  - **Description:** Align every sidebar component with the dark reference screenshot and updated design system: neutral `ag` badge and translucent `Listening` pill in `HeaderBar`, swapped Sky Cyan Daily / Soft Indigo Weekly meters with accent `%` values in `LimitsCard`, bare colored icons + tinted active thinking row + translucent `Thinking...` pill in `ActivityThinksCard`, Sky Cyan `Test` icon and toggles in `AlertsSoundCard`, and dark-palette harmonization for `ActiveChatCard`, `MdPreviewCard`, `DisconnectedState`, and `SettingsView`.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Settings View]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-10-dashboard-cards-visual-polish.md](./phases/phase-10-dashboard-cards-visual-polish.md)

- [x] **Phase 11: Active Chat Preview & Workspace-Aware Chat Routing**
  - **Description:** Display the active chat title and model label inside `ActiveChatCard`, propagate `cascadeId` and `matchesWorkspace` on active chat and activity items, and enable click-to-route to the conversation from `ActiveChatCard` and `ActivityThinksCard` rows when the chat belongs to the currently open workspace.
  - **Related Pages:** `[Main Dashboard – Populated]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-11-active-chat-preview-and-routing.md](./phases/phase-11-active-chat-preview-and-routing.md)

- [x] **Phase 12: Split Sound Alerts (Finished vs. Question/Approval) & macOS Native Notifications**
  - **Description:** Separate sound alerts for Task Finished (`idle`) vs. Question/Approval (`waiting_for_input`) with two compact preset dropdown + `Test` rows in `AlertsSoundCard`, and add macOS native desktop notifications (`terminal-notifier` with `osascript` fallback) with user-selectable delivery channel (`VS Code` / `macOS Native` / `Both`) and an unfocused-only toggle in `SettingsView`.
  - **Related Pages:** `[Main Dashboard – Populated, Settings View]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-12-split-sound-alerts-macos-notifications.md](./phases/phase-12-split-sound-alerts-macos-notifications.md)

- [x] **Phase 13: Root Chat vs. Subagent Separation, Subagents Dropdown & Subagent Alert Gating**
  - **Description:** Separate root chat trajectories from subagent trajectories so `ACTIVE CHAT` and the primary `ACTIVITY & THINKS` feed remain anchored to the root chat, add a collapsible Subagents dropdown (auto-opened when subagents exist, capped at 5 subagents with running prioritized above finished, and click-to-inspect steps) inside `ACTIVITY & THINKS`, and add the `"Disable finish alert on subagents"` toggle (default OFF) in `SettingsView` (`ALERT TRIGGERS`) to suppress finish sound and desktop notifications for subagents.
  - **Related Pages:** `[Main Dashboard – Populated, Settings View]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-13-root-vs-subagent-separation.md](./phases/phase-13-root-vs-subagent-separation.md)

- [x] **Phase 14: Resizable Section Heights & Sticky Bottom Alerts Panel**
  - **Description:** Add custom bottom-edge drag resize handles (with min/max clamping, double-click reset, and webview-state persistence) to `ACTIVITY & THINKS` and `MD PREVIEWER`, and refactor the sidebar layout into a `100vh` flex shell with `ALERTS & SOUND` sticky-docked at the bottom (collapsed by default, remembering expand/collapse state across reloads).
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-14-resizable-sections-sticky-alerts.md](./phases/phase-14-resizable-sections-sticky-alerts.md)

- [x] **Phase 15: Workspace-Scoped Activity Filtering & Quick Toggle**
  - **Description:** Add the `antigravityHelper.activityCurrentWorkspaceOnly` setting (default `true`, graceful fallback when no workspace folder is open) to scope `ACTIVE CHAT`, `ACTIVITY & THINKS`, Subagents, and task-finish/needs-input alerts strictly to the currently open workspace, with synchronized controls in both `SettingsView` and an inline `"Only this project"` toggle inside `ACTIVITY & THINKS`.
  - **Related Pages:** `[Main Dashboard – Populated, Settings View]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-15-workspace-scoped-activity-filtering.md](./phases/phase-15-workspace-scoped-activity-filtering.md)

- [x] **Phase 16: Accurate Active Chat Selection, Refresh Button & Recent Chat Switcher**
  - **Description:** Fix primary chat scoring in `ActivityListener` so stale `waiting_for_input` chats and summary metadata no longer hijack `ACTIVE CHAT` (preferring workspace-matched, recently active `thinking` or most recently updated root chats), add a cache-busting Refresh button (`chat:refresh`) next to `ACTIVE CHAT`, and provide a compact recent-chat switcher dropdown (`recentChats` + `chat:select`) with an `Auto (Latest)` option to pin or re-discover the active chat on demand.
  - **Related Pages:** `[Main Dashboard – Populated]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-16-active-chat-detection-refresh-switcher.md](./phases/phase-16-active-chat-detection-refresh-switcher.md)

- [x] **Phase 17: Full Rebrand to `AIStatus for Antigravity` (`aistatus-for-antigravity`)**
  - **Description:** Rename the extension package, display name, Activity Bar container/icon, view ID, commands, configuration keys (`aiStatus.*`), workspace state key, notification/status-bar/output titles, and sidebar `HeaderBar` (`ai` badge + `AIStatus` label) to trademark-safe `AIStatus for Antigravity`, and update all affected unit tests and build script tests.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Settings View]`
  - **Reference Images:** `[./ref-image/ui-dark-reference.png]`
  - **Detail:** [phase-17-rebrand-aistatus-for-antigravity.md](./phases/phase-17-rebrand-aistatus-for-antigravity.md)

- [x] **Phase 18: Legal Compliance, Licensing & Publish Prep (GitHub, VS Code Marketplace & Open VSX)**
  - **Description:** Add `LICENSE` (MIT, `Copyright (c) 2026 Winlentia`), `THIRD_PARTY_NOTICES.md` (OFL-1.1 bundled fonts + MIT/ISC runtime deps), `README.md` (with Google Antigravity™ non-affiliation disclaimer, local-only Privacy & Security disclosure, and `n2ns/antigravity-panel` credit), `CHANGELOG.md`, `.gitignore` (excluding `winai/` and build artifacts), a 128×128 PNG Marketplace icon (`media/icon.png`), complete `package.json` publishing metadata, and `.vsix` / Open VSX packaging verification.
  - **Related Pages:** `[]`
  - **Reference Images:** `[]`
  - **Detail:** [phase-18-legal-licensing-and-publish-prep.md](./phases/phase-18-legal-licensing-and-publish-prep.md)

- [x] **Phase 19: Customizable Multi-Item Right Status Bar & Settings**
  - **Description:** Replace the single status bar item with 5 independently toggleable right-aligned VS Code status bar items (`ai: Listening`, `Thinking...` / `Waiting...`, `Ctx 32.9k/512k`, `D 71% · W 70%`, and `project - branch`), all enabled by default, using `AIStatus Dark` foreground accent colors and native warning/error highlights, backed by `aiStatus.statusBarShow*` VS Code settings and a new `STATUS BAR` toggle section in `SettingsView`.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Settings View]`
  - **Reference Images:** `[./ref-image/status-bar-reference.png]`
  - **Detail:** [phase-19-customizable-status-bar.md](./phases/phase-19-customizable-status-bar.md)

- [x] **Phase 20: Unified Single-Item Status Bar, Save Button & Review Hardening**
  - **Description:** Consolidate the 5 separate right status bar items into one unified `vscode.StatusBarItem` (` | `-separated segments, dynamic `AIStatus Dark` accent color + native warning/error backgrounds, and `🔀` / `📁` emojis for project & Git branch), add local draft toggles + a **Save** button to `SettingsView` (`STATUS BAR`), and apply Phase 19 review hardening (hide stale `Ctx` offline, keep reconnect spinner, escape tooltip Markdown, truncate long folder/branch names, and harden `workspaceInfoResolver.ts`).
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Settings View]`
  - **Reference Images:** `[./ref-image/status-bar-reference.png]`
  - **Detail:** [phase-20-unified-status-bar-and-save.md](./phases/phase-20-unified-status-bar-and-save.md)

- [x] **Phase 21: Pop-Out Always-on-Top Floating Window**
  - **Description:** Add a top-right arrow (`ArrowUpRight`) pop-out button between Refresh and Settings in the sidebar `HeaderBar` and a Command Palette command (`aiStatus.openFloatingWindow`) that opens a singleton `WebviewPanel` rendering the full `AIStatus` dashboard, moves it into a new auxiliary window with Always-on-Top enabled, swaps the pop-out button for a Pin/Unpin toggle inside the floating window, and synchronizes state across both webviews while deduplicating sound playback.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Floating Window]`
  - **Reference Images:** `[]`
  - **Detail:** [phase-21-floating-always-on-top-window.md](./phases/phase-21-floating-always-on-top-window.md)


- [x] **Phase 22: Automated README Screenshot Pipeline & README Refresh**
  - **Description:** Add a reusable `scripts/capture-screenshots.mjs` pipeline (`npm run screenshots`) using `playwright-core` + local Google Chrome against the built webview bundle (`dist/webview/`) with deterministic `aistatus-for-antigravity` `HostToWebviewMessage` fixtures to generate 9 `@2x` Retina PNG screenshots in `media/screenshots/` (all 6 existing webview shots refreshed plus Collapsed Cards, Floating Window, and expanded MD Previewer), remove superseded `.jpg` files, refresh `README.md`, and add fixture & README asset tests.
  - **Related Pages:** `[Main Dashboard – Populated, Floating Window, Settings View]`
  - **Reference Images:** `[]`
  - **Detail:** [phase-22-automated-readme-screenshots.md](./phases/phase-22-automated-readme-screenshots.md)
