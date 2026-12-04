# Phase 05: Live Status Listener & Activity/Thinks Feed

- **Status:** Completed
- **Prerequisites:** Phase 03, Phase 04

## Overview & Goals

Listen to Antigravity's live agent status, active chat context, and thinking/activity steps in the Extension Host, detect `thinking → idle/done` transitions (which will power notifications & sounds in Phase 06), and render the `ACTIVITY & THINKS` card in the sidebar.

**Non-Goals:**
- Do not implement desktop notifications or sound playback yet (Phase 06 will subscribe to the events emitted by this phase's listener).

## Reference Images

- `../ref-image/project.png` — Match the `ACTIVITY & THINKS` card: uppercase header on the left, live `◌ Thinking...` sky-blue pill badge on the right when active, vertical scrollable list of timestamped rows (`HH:MM:SS` in `Red Hat Mono` on the right), semantic leading icons (spinning indicator for active step, mint check for completed step, butter-yellow lightning for warning/context trim, signal icon for connection/IPC attachment), and subtle row dividers.

## Technical Specification

### Architecture & Design

- **Status & Activity Listener (`src/extension/services/activityListener.ts`):**
  - Combines two complementary local signals so the feed works reliably across Antigravity versions:
    1. **Local RPC / Server Status Stream:** Polls/subscribes to Antigravity's local status & active cascade/trajectory endpoints (referencing `Winlentia/antigravity-panel` strictly for backend/connection endpoints if exposed) to read active agent state (`idle` | `thinking` | `waiting_for_input` | `error`), active chat context token usage, and current step/thought labels.
    2. **Local Antigravity State/Transcript Watcher (Graceful Fallback):** Watches local Antigravity brain/log activity metadata (read-only, non-intrusive) plus connection lifecycle events (`Attached to local server :<port>`, `Quota refreshed`, `Context window updated`, `Reconnected`) so even when a build limits granular RPC thought streaming, the feed still surfaces accurate live milestones and active/idle transitions.
  - **State Machine & Event Emitter:**
    - Tracks `agentState: 'idle' | 'thinking' | 'waiting_for_input' | 'disconnected'`.
    - Emits typed `taskCompleted` event whenever `agentState` transitions from `thinking` → `idle` or `waiting_for_input` (with debounce to avoid duplicate bursts).
    - Maintains a bounded ring buffer (e.g., max 50 items) of `ActivityItem` entries:
      - `id: string`
      - `kind: 'thinking' | 'completed' | 'warning' | 'connection' | 'error'`
      - `message: string`
      - `timestamp: number` (epoch ms, formatted as `HH:MM:SS` in UI)
- **`ACTIVITY & THINKS` Card (`src/webview/components/ActivityThinksCard.tsx`):**
  - Header: `ACTIVITY & THINKS` title + conditional status badge (`Thinking...` with subtle spinner in `secondary-container` when `agentState === 'thinking'`, `Waiting` in `primary-container` when `waiting_for_input`, or `Idle` muted badge).
  - Feed list: max-height scrollable container (`~220px`) with subtle scrollbar styling, newest item at top, active `thinking` row highlighted with a soft tonal background (`surface-container-high`), semantic icons per `kind`, single-line ellipsis with full text on `title` tooltip, and right-aligned `HH:MM:SS` in `Red Hat Mono`.
  - Empty state: concise message (`Listening for Antigravity activity...`) when no events have arrived yet.

### Files to Create / Modify

- `src/shared/types.ts` — add `AgentActivityState` (`idle` | `thinking` | `waiting_for_input` | `disconnected`), `ActivityItemKind`, `ActivityItem`, and `ActiveChatContext` updates.
- `src/extension/services/activityListener.ts` — status listener, ring-buffer feed manager, active chat context extractor, and `thinking → idle/waiting` transition detector.
- `src/extension/extension.ts` & `src/extension/sidebarProvider.ts` — connect `ActivityListener` to `QuotaPoller` connection info and push live activity + active chat updates to the webview.
- `src/webview/components/ActivityThinksCard.tsx` — `ACTIVITY & THINKS` card with `Thinking...` pill, status icons, timestamps, and scrollable feed.
- `src/webview/App.tsx` — mount `ActivityThinksCard` below `ActiveChatCard` and reflect live `Listening` / `Thinking` / `Disconnected` state in `HeaderBar`.
- `tests/activityListener.test.ts` — unit tests for ring-buffer capping, `thinking → idle` and `thinking → waiting_for_input` transition emission, duplicate-event debouncing, and timestamp formatting.

### Edge Cases & Constraints

- **Bounded Memory:** Cap stored activity items at 50 entries so long coding sessions never bloat webview memory.
- **Debounced Transitions:** Brief sub-second status flickers must not spam completion events (e.g., require ≥1.5s in `thinking` or confirmed step completion before firing `taskCompleted`).
- **Reduced Motion:** Spinner icon inside `Thinking...` pill and active row stops rotating under `prefers-reduced-motion: reduce`.
- **Read-Only Local Inspection:** Never write to or modify Antigravity's own files or directories.

## Tasks

- [x] Extend `src/shared/types.ts` with `AgentActivityState`, `ActivityItemKind`, and `ActivityItem` types.
- [x] Implement `src/extension/services/activityListener.ts` with local status polling/watching, bounded ring buffer, active chat context extraction, and debounced `taskCompleted` transition detection.
- [x] Wire `ActivityListener` into `src/extension/extension.ts` and `src/extension/sidebarProvider.ts` so live feed and active chat updates stream to the webview.
- [x] Build `src/webview/components/ActivityThinksCard.tsx` matching `project.png` layout with `winai/DESIGN.md` tokens, semantic icons, `Thinking...` pill, and `HH:MM:SS` tabular timestamps.
- [x] Integrate `ActivityThinksCard` into `src/webview/App.tsx` and update `HeaderBar` live status pill.
- [x] Add unit tests in `tests/activityListener.test.ts` and run `typecheck`, `lint`, `test`, and `build`.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - `ACTIVITY & THINKS` renders active (`Thinking...`), completed, warning, and connection items with `HH:MM:SS` timestamps and caps history at 50 items.
  - Transitioning from `thinking` to `idle` / `waiting_for_input` emits exactly one debounced `taskCompleted` event.
  - When Antigravity is offline, the listener pauses cleanly and resumes automatically upon reconnection.

## Verification Results

- `npm run typecheck` — Passed (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`)
- `npm run lint` — Passed (`eslint .`)
- `npm test` — Passed (`11` test files, `195/195` tests including `14/14` in `tests/activityListener.test.ts`)
- `npm run build` — Passed (`esbuild` extension bundle `93.8kb` + Vite webview production build)
