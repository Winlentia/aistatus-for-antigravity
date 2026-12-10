# AIStatus for Antigravity

Compact dark-mode sidebar and floating window companion for Antigravity quota limits, active chat context, live activity & thinks, sound/desktop alerts, customizable Status Bar, and an active-project Markdown previewer.

**Open VSX Registry:** [https://open-vsx.org/extension/winlentia/aistatus-for-antigravity](https://open-vsx.org/extension/winlentia/aistatus-for-antigravity)

---

## Screenshots

### Main Sidebar Dashboard

Monitor **Daily & Weekly** `Gemini` / `Claude` quota limits with reset countdowns, identify the active workspace right in the **`AIStatus - <project-name>`** header bar, track **Active Chat** model and context usage, follow real-time **Activity & Thinks** steps, and keep a pinned **MD Previewer** file open right in the sidebar.

<table>
  <tr>
    <td align="center" valign="top">
      <img src="media/screenshots/dashboard-overview.png" alt="AIStatus main sidebar dashboard overview" width="320" /><br />
      <sub><strong>Dashboard Overview</strong> — Active project name in the header, quota limits, active chat context meter, live activity feed, collapsed MD previewer, and sticky alerts footer.</sub>
    </td>
    <td align="center" valign="top">
      <img src="media/screenshots/dashboard-live-activity.png" alt="AIStatus live activity and thinks updates" width="320" /><br />
      <sub><strong>Live Activity &amp; Context Updates</strong> — Real-time thinking steps, command execution logs, and updating context window usage.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top">
      <img src="media/screenshots/dashboard-subagents.png" alt="AIStatus active subagents dropdown" width="320" /><br />
      <sub><strong>Active Subagents Tracking</strong> — Auto-expanded <code>SUBAGENTS</code> dropdown showing 3 concurrent subagents with model pills and live thinking status alongside the root chat feed.</sub>
    </td>
    <td align="center" valign="top">
      <img src="media/screenshots/dashboard-needs-input.png" alt="AIStatus waiting for input or approval state" width="320" /><br />
      <sub><strong>Needs Input / Approval State</strong> — Highlighted <code>Needs Input</code> pill and <em>Waiting for your input or approval</em> banner triggered when Antigravity asks a question or awaits confirmation.</sub>
    </td>
  </tr>
</table>

### Compact Mode, Floating Window & MD Previewer

Reclaim vertical space with collapsible **`LIMITS`** and **`ACTIVE CHAT`** header summaries, pop the full dashboard into a **Floating Always-on-Top Window**, or expand the **MD Previewer** for live GFM Markdown rendering inside the sidebar.

<table>
  <tr>
    <td align="center" valign="top">
      <img src="media/screenshots/dashboard-collapsed-cards.png" alt="Collapsible Limits and Active Chat summary headers" width="320" /><br />
      <sub><strong>Collapsible Limits &amp; Active Chat</strong> — Compact <code>D 68% - W 77%</code> inline summary and <code>194.8k/512k 38.1%</code> with stacked active model, keeping more room for <code>ACTIVITY &amp; THINKS</code>.</sub>
    </td>
    <td align="center" valign="top">
      <img src="media/screenshots/floating-window.png" alt="Floating Always-on-Top Window" width="320" /><br />
      <sub><strong>Floating Always-on-Top Window</strong> — Popped-out auxiliary window with Pin/Unpin toggle in the header, synchronized with the sidebar.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" colspan="2">
      <img src="media/screenshots/md-previewer.png" alt="Expanded MD Previewer with GFM checklists and tables" width="320" /><br />
      <sub><strong>Expanded MD Previewer</strong> — Live GFM Markdown preview with checklists, tables, and scroll persistence inside the sidebar.</sub>
    </td>
  </tr>
</table>

### Alerts, Sound Controls & In-Panel Settings

Quickly toggle desktop/sound notifications, adjust master volume (with optional **300% Boost**), test separate **Finished** and **Needs Input** chimes, or customize polling, workspace scope, **Status Bar** items, alert triggers, and macOS native notification channels without leaving the sidebar.

<table>
  <tr>
    <td align="center" valign="top">
      <img src="media/screenshots/alerts-sound.png" alt="Alerts and Sound expanded panel" width="340" /><br />
      <sub><strong>Alerts &amp; Sound Panel</strong> — Sticky bottom drawer with notification toggles, 300% volume boost, and split Finished / Needs Input sound presets.</sub>
    </td>
    <td align="center" valign="top">
      <img src="media/screenshots/settings-view.png" alt="In-panel Settings view" width="320" /><br />
      <sub><strong>In-Panel Settings</strong> — Polling interval, warning/critical thresholds, current-project scope, customizable Status Bar toggles with Save button, alert triggers, and macOS native notification options.</sub>
    </td>
  </tr>
</table>

### Customizable Status Bar

Keep live Antigravity telemetry visible at a glance in a single unified right-hand **Status Bar** item — showing connection state, active thinking/waiting status, chat context usage, active-tab Daily &amp; Weekly quota, and workspace + Git branch, with a full hover tooltip and one-click sidebar focus. Toggle any segment on or off from **Settings → Status Bar** or `aiStatus.statusBarShow*`.

<p align="center">
  <img src="media/screenshots/status-bar.png" alt="AIStatus unified right Status Bar item" width="600" /><br />
  <sub><strong>Unified Status Bar</strong> — Single right-aligned status bar item combining connection status, active chat context, Daily &amp; Weekly quota, and project / Git branch.</sub>
</p>

---

## Features

- **Header Active Project Name**
  - Displays `AIStatus - <project-name>` in the header bar alongside the live connection/activity status pill so multi-window setups stay unmistakable.
- **Floating Always-on-Top Window**
  - Pop out the full dashboard into a synchronized auxiliary window via the header pop-out arrow or `AIStatus for Antigravity: Open Floating Window`.
  - Includes a Pin/Unpin Always-on-Top toggle right in the floating window header and stays in live sync with the sidebar.
- **Quota Limits & Collapsible Summaries**
  - Dedicated `Gemini` and `Claude` model-group tabs with **Daily** and **Weekly** progress meters and reset countdowns.
  - Configurable warning and critical remaining-quota thresholds.
  - Collapsible **`LIMITS`** and **`ACTIVE CHAT`** cards with compact header summaries — collapsing `LIMITS` to `D XX% - W YY%` and `ACTIVE CHAT` to `used/max %` with the active model label stacked beneath it to reclaim vertical space for activity logs.
- **Customizable Status Bar**
  - Unified right-hand **Status Bar** item displaying connection status (`ai: Listening`), live activity (`Thinking...` / `Waiting...`), active chat context (`Ctx`), active-tab Daily & Weekly quota (`D % · W %`), and workspace + Git branch (`🔀 project - branch`), with hover tooltip and one-click sidebar focus.
  - Show or hide any segment individually via **Settings → Status Bar** (with Save button) or VS Code Settings (`aiStatus.statusBarShow*`).
- **Active Chat Context & Recent-Chat Switcher**
  - Live context token usage meter, active chat title, and selected model indicator.
  - Quick refresh action and workspace-aware recent-chat switching with click-to-route navigation.
- **Live Activity & Thinks + Subagents**
  - Real-time step stream for agent actions and reasoning updates.
  - Collapsible **Subagents** dropdown to monitor active and completed subagent runs.
  - Inline **"Only this project"** workspace filter and resizable panel height.
- **Split Sound Alerts & macOS Native Notifications**
  - Distinct Web Audio chime presets for **Task Finished** (`chime-subtle`, `bell-soft`, `pop-playful`, `ping-crisp`) and **Question / Approval** waiting-for-input alerts.
  - Master volume control (`0–100%`) with optional **Volume Boost** up to `300%` (soft-limited).
  - Flexible notification delivery via **VS Code**, **macOS Native**, or **Both**, with unfocused-window gating and a toggle to suppress finish alerts on subagents.
  - Sticky, collapsible **`ALERTS & SOUND`** footer panel for quick toggles and sound testing.
- **Active Project MD Previewer**
  - Pin any workspace `.md` or text file directly from the Explorer context menu or Command Palette.
  - Live reload on save, scroll position persistence, and resizable height inside the sidebar.

---

## Requirements & Installation

### Requirements

- **Antigravity IDE** or **Visual Studio Code** `^1.90.0`
- A local Antigravity session running on the same machine for live quota, chat, and activity telemetry.
- *(Optional, macOS)* [`terminal-notifier`](https://github.com/julienXX/terminal-notifier) for enhanced native banners (falls back automatically to built-in macOS `osascript`).

### Install from Open VSX / Antigravity IDE

Available on the Open VSX Registry: **[open-vsx.org/extension/winlentia/aistatus-for-antigravity](https://open-vsx.org/extension/winlentia/aistatus-for-antigravity)**

1. Open the **Extensions** view (`Cmd+Shift+X` / `Ctrl+Shift+X`) in Antigravity IDE.
2. Search for **`AIStatus for Antigravity`** or extension ID **`winlentia.aistatus-for-antigravity`**.
3. Click **Install**.

### Install from Visual Studio Code Marketplace

1. Open the **Extensions** view (`Cmd+Shift+X` / `Ctrl+Shift+X`) in VS Code.
2. Search for **`winlentia.aistatus-for-antigravity`**.
3. Click **Install**.

### Install Manually from `.vsix`

```bash
# Visual Studio Code
code --install-extension aistatus-for-antigravity-0.1.12.vsix

# Antigravity IDE
antigravity --install-extension aistatus-for-antigravity-0.1.12.vsix
```

> **Upgrading from `antigravity-helper`?**  
> Early users who installed the legacy `winlentia.antigravity-helper` package should uninstall `winlentia.antigravity-helper` before installing `winlentia.aistatus-for-antigravity` to avoid side-by-side duplicate sidebars and commands.

---

## Configuration

All extension settings live under the `aiStatus.*` namespace (open via **Settings** or `AIStatus for Antigravity: Open Settings`).

| Setting | Type / Values | Default | Description |
| --- | --- | --- | --- |
| `aiStatus.pollingIntervalSec` | `number` (`10–300`) | `30` | Quota polling interval in seconds. |
| `aiStatus.quotaWarningThresholdPct` | `number` (`50–95`) | `80` | Quota usage percentage threshold for visual warning highlights (synced with remaining warning threshold). |
| `aiStatus.quotaWarningThreshold` | `number` (`5–50`) | `20` | Remaining quota percentage threshold for warning alerts. |
| `aiStatus.quotaCriticalThreshold` | `number` (`1–30`) | `10` | Remaining quota percentage threshold for critical alerts. |
| `aiStatus.notifyOnTaskComplete` | `boolean` | `true` | Trigger notifications and/or sound alerts when Antigravity finishes a task and awaits input. |
| `aiStatus.disableFinishAlertOnSubagents` | `boolean` | `false` | Disable task-finished sound alerts and desktop notifications when a subagent completes its task. |
| `aiStatus.idleDisturbMode` | `boolean` | `false` | Highlight the panel with an animated rainbow gradient when the chat is idle/finished and nothing (neither root chat nor subagents) is running. |
| `aiStatus.activityCurrentWorkspaceOnly` | `boolean` | `true` | Only show Activity & Thinks, Active Chat, Subagents, and task alerts for the currently open workspace folder. |
| `aiStatus.notifyOnLowQuota` | `boolean` | `true` | Trigger notifications and/or sound alerts when remaining quota crosses warning or critical thresholds. |
| `aiStatus.desktopNotifications` | `boolean` | `true` | Enable VS Code desktop notifications for task completion and quota warnings. |
| `aiStatus.soundAlerts` | `boolean` | `true` | Enable Web Audio sound alerts. |
| `aiStatus.soundPreset` | `chime-subtle` \| `bell-soft` \| `pop-playful` \| `ping-crisp` | `"chime-subtle"` | Sound preset for **Task Finished** alert chimes. |
| `aiStatus.soundPresetInput` | `chime-subtle` \| `bell-soft` \| `pop-playful` \| `ping-crisp` | `"ping-crisp"` | Sound preset for **Question / Approval** (waiting for input) alert chimes. |
| `aiStatus.soundVolumePct` | `number` (`0–300`) | `100` | Master volume percentage for Web Audio sound alerts (`0–100%`, or up to `300%` when Boost is enabled). |
| `aiStatus.soundVolumeBoost` | `boolean` | `false` | Allow boosting Web Audio sound alert volume above `100%` up to `300%` with soft limiting. |
| `aiStatus.notificationChannel` | `vscode` \| `native` \| `both` | `"both"` | Desktop notification delivery channel (`VS Code Only`, `macOS Native`, or `Both`). |
| `aiStatus.nativeNotificationsOnlyWhenUnfocused` | `boolean` | `true` | When enabled, native OS notifications only fire while the VS Code / Antigravity window is unfocused. |
| `aiStatus.statusBarShowConnection` | `boolean` | `true` | Show the connection status item (`ai: Listening` / `Offline`) in the right status bar. |
| `aiStatus.statusBarShowActivity` | `boolean` | `true` | Show the live agent activity item (`Thinking...` / `Waiting...`) in the right status bar when active. |
| `aiStatus.statusBarShowContext` | `boolean` | `true` | Show the active chat context usage item (`Ctx` tokens) in the right status bar. |
| `aiStatus.statusBarShowQuota` | `boolean` | `true` | Show the active provider Daily & Weekly quota item (`D % · W %`) in the right status bar. |
| `aiStatus.statusBarShowWorkspace` | `boolean` | `true` | Show the open project name and Git branch in the right status bar. |
| `aiStatus.themeMode` | `auto` \| `light` \| `dark` | `"dark"` | **Deprecated:** AIStatus for Antigravity renders exclusively in dark mode; kept for backwards compatibility and has no effect. |

### Available Commands

- `AIStatus for Antigravity: Refresh` (`aiStatus.refresh`)
- `AIStatus for Antigravity: Open Settings` (`aiStatus.openSettings`)
- `AIStatus for Antigravity: Open Floating Window` (`aiStatus.openFloatingWindow`)
- `AIStatus for Antigravity: Test Sound` (`aiStatus.testSound`)
- `AIStatus for Antigravity: Select File for MD Previewer` (`aiStatus.selectPreviewFile`)
- `AIStatus for Antigravity: Pin in MD Previewer` (`aiStatus.pinPreviewFile`)

---

## Privacy & Security

AIStatus for Antigravity is designed for **100% local, read-only telemetry**:

- **Zero external network requests & zero telemetry:** The extension makes no outbound internet connections and collects or transmits no usage analytics.
- **Loopback-only local server communication:** Communicates strictly with Antigravity's local loopback language server (`127.0.0.1`), discovered via standard OS process and port queries (`ps` / `lsof` on macOS and Linux; PowerShell / `netstat` on Windows).
- **Read-only local metadata, zero credentials:** Reads local Antigravity metadata under `~/.gemini/antigravity/daemon` and `~/.gemini/antigravity/brain` strictly read-only to display activity and quota status. It **never** reads, stores, or transmits Google OAuth tokens or account credentials.
- **Shell-free local notifications on macOS:** Optional native notifications invoke `terminal-notifier` (if installed) or `osascript` directly without spawning a shell.

---

## Acknowledgments

- Thanks to [`n2ns/antigravity-panel`](https://github.com/n2ns/antigravity-panel) (Apache-2.0) for local Antigravity connection discovery research and inspiration.

---

## Disclaimer & Trademarks

*Unofficial community extension. Not affiliated with, endorsed by, or sponsored by Google LLC. Google Antigravity™ is a trademark of Google LLC.*

---

## License

Licensed under the **MIT License** — see [`LICENSE`](./LICENSE).  
Third-party font and library notices are documented in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
