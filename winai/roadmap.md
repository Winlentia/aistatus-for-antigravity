# Project Roadmap

> High-level phase tracker. Granular technical specs and subtasks live in `winai/phases/`.
> Archived versions: see [archives/INDEX.md](./archives/INDEX.md) · Latest: version1

## Pages

- **Main Dashboard – Populated (`sidebar:main`)** — Primary 340px VS Code sidebar view displaying the header bar (`AIStatus` with `ai` badge, live status pill, hard reset, refresh, pop-out arrow, settings), `LIMITS` card (`Gemini | Claude` tabs with Daily & Weekly progress meters and reset countdowns), `ACTIVE CHAT` context meter (with refresh button & recent-chat switcher), resizable `ACTIVITY & THINKS` live feed (with inline `"Only this project"` workspace scope toggle), resizable/expandable `MD PREVIEWER` card, bottom-docked sticky collapsible `ALERTS & SOUND` card (collapsed by default), and the in-panel Hard Reset confirmation dialog.
- **Main Dashboard – Disconnected / Empty (`sidebar:empty`)** — Graceful offline/reconnecting fallback when Antigravity's local language server is unreachable, displaying connection state, manual retry action, troubleshooting hint, and the always-available resizable `MD PREVIEWER` card.
- **Floating Window (`floating:main`)** — Singleton popped-out VS Code auxiliary `WebviewPanel` window with Always-on-Top enabled by default, rendering the full `AIStatus` dashboard (including Hard Reset button & confirmation dialog) and replacing the header pop-out arrow with a Pin/Unpin (`Always on Top`) toggle button while staying synchronized with the sidebar.
- **Settings View (`sidebar:settings`)** — Compact in-panel settings overlay opened via the header gear icon for polling interval, quota warning/critical thresholds, activity workspace scope (`Current project only`), right status bar item visibility toggles (`STATUS BAR`), notification/sound trigger toggles, and a shortcut to native VS Code Settings (`aiStatus.*`), rendered in the dark-only theme.

## Phases

- [x] **Phase 01: Extension Hard Reset (Runtime Restart, Confirmation Dialog & Webview Reload)**
  - **Description:** Add a Hard Reset header button (left of Refresh), a dark-themed in-panel confirmation dialog/toast reassuring users that settings and Antigravity chats are preserved, an `aiStatus.hardReset` command, full in-process runtime service teardown & fresh re-instantiation, and clean DOM/WebAudio reload of both sidebar and floating webviews.
  - **Related Pages:** `[Main Dashboard – Populated, Main Dashboard – Disconnected / Empty, Floating Window, Settings View]`
  - **Reference Images:** `[]`
  - **Detail:** [phase-01-hard-reset-extension.md](./phases/phase-01-hard-reset-extension.md)
