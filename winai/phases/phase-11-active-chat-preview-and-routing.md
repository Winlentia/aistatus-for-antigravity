# Phase 11: Active Chat Preview & Workspace-Aware Chat Routing

- **Status:** Completed
- **Prerequisites:** Phase 10

## Overview & Goals

Enhance the `ACTIVE CHAT` and `ACTIVITY & THINKS` cards so users can immediately see **which chat** and **which model** are active (e.g., `Winai-Execute Phase 10` · `Gemini 4 Neon (Medium)`) and click to jump directly to that conversation whenever it belongs to the currently open VS Code workspace.

### Non-Goals
- Do not route or switch OS windows to conversations belonging to other workspaces/projects.
- Do not modify quota polling, alert dispatch, or Markdown preview behavior.

## Reference Images

- `../ref-image/ui-dark-reference.png` — Dark-only visual baseline for `ACTIVE CHAT` and `ACTIVITY & THINKS` density, typography, subtle hairlines, and Sky Cyan / Mint Teal accents.

## Technical Specification

### Architecture & Design

1. **Shared Types & Protocol (`src/shared/types.ts`, `src/shared/protocol.ts`):**
   - Extend `ActiveChatContext`:
     - `cascadeId?: string` — unique Antigravity trajectory/conversation ID.
     - `matchesWorkspace?: boolean` — `true` when the trajectory's workspace URIs match one of the currently open VS Code workspace folders.
   - Extend `ActivityItem`:
     - `cascadeId?: string` — optional conversation ID associated with the activity row.
     - `matchesWorkspace?: boolean` — `true` when the row's conversation belongs to the current workspace.
   - Add Webview → Host message in `WebviewToHostMessage`:
     - `{ type: 'chat:open'; payload?: { cascadeId?: string } }`
     - Validate in `isWebviewToHostMessage` (`payload` omitted or `{ cascadeId?: string }` with non-empty string if present).

2. **Workspace-Aware Trajectory Tagging (`src/extension/services/activityListener.ts`):**
   - When selecting and parsing the primary trajectory from `GetAllCascadeTrajectories` + `GetCascadeTrajectory`, compute `matchesWorkspace = candidateMatchesWorkspace(primary, workspaceUris)` and attach `cascadeId` + `matchesWorkspace` onto `activeChat` and onto recorded activity items produced for that trajectory.
   - Preserve `cascadeId` and `matchesWorkspace` in `areActiveChatsEqual` and `getState()`.

3. **Extension Host Chat Router (`src/extension/services/chatRouter.ts`, `src/extension/sidebarProvider.ts`, `src/extension/extension.ts`):**
   - Create a small, testable `ChatRouter` helper (`openChat(cascadeId?: string)`):
     - Verifies the requested chat belongs to the current workspace (if a `cascadeId` is provided, checks against the latest workspace-matched `cascadeId` or rejects non-workspace routing safely).
     - Inspects `vscode.commands.getCommands(true)` for Antigravity's registered conversation/chat focus commands in priority order (e.g. commands matching conversation open/focus with `cascadeId` argument, falling back to focusing the Antigravity chat panel view/command).
     - Never throws an unhandled rejection if no matching command is registered; gracefully no-ops or logs a non-intrusive status message.
   - Wire `chat:open` in `SidebarViewProvider.handleWebviewMessage` to an `onOpenChatRequested` callback registered in `extension.ts`.

4. **`ACTIVE CHAT` Preview UI (`src/webview/components/ActiveChatCard.tsx`):**
   - Above the `Context` row (`32.9k/512k  6.4%` + Mint Teal `ProgressBar`), render a compact chat identity header whenever `activeChat.title` or `activeChat.modelLabel` is present:
     - **Chat Title:** crisp `var(--color-on-surface)` (`type-body-sm`, `fontWeight: 600`), single-line `overflow: hidden; textOverflow: ellipsis; whiteSpace: nowrap` with full `title` tooltip.
     - **Model Label:** subtle muted monospace/label pill or secondary subtext (`var(--color-on-surface-variant)`, `type-label-md`), truncated cleanly so `260px` narrow sidebars never overflow.
   - When `activeChat.matchesWorkspace === true` and `onOpenChat` is provided:
     - Render the chat title row as an accessible interactive `<button type="button">` with subtle hover highlight (`var(--color-row-active-bg)`), right-aligned muted `ArrowUpRight` / `ExternalLink` (`12px`) affordance in Sky Cyan (`var(--color-primary)`), and `aria-label="Open chat <title>"`.
   - When `activeChat.matchesWorkspace !== true`:
     - Render as static non-clickable text (no broken route affordance to another project).

5. **`ACTIVITY & THINKS` Click-to-Route (`src/webview/components/ActivityThinksCard.tsx`, `src/webview/App.tsx`):**
   - Accept optional `onOpenChat?: (cascadeId?: string) => void` prop.
   - For activity rows where `item.matchesWorkspace === true` (and `item.kind !== 'connection'`):
     - Make the row keyboard- and pointer-clickable (`<button type="button">` inside `<li>` filling the row with clean focus-visible ring and subtle hover surface `var(--color-row-active-bg)`), calling `onOpenChat(item.cascadeId)`.
   - For rows not belonging to the current workspace (`!item.matchesWorkspace`) or connection milestone rows: keep them non-interactive `<li>` content.
   - Wire `onOpenChat` in `src/webview/App.tsx` to post `{ type: 'chat:open', payload: { cascadeId } }` via `getVsCodeApi().postMessage(...)`.

### Files to Create / Modify

- `src/shared/types.ts` — add `cascadeId?: string` and `matchesWorkspace?: boolean` to `ActiveChatContext` and `ActivityItem`
- `src/shared/protocol.ts` — add `chat:open` to `WebviewToHostMessage` and `isWebviewToHostMessage`
- `src/extension/services/activityListener.ts` — populate `cascadeId` and `matchesWorkspace` on `activeChat` and activity items
- `src/extension/services/chatRouter.ts` — new testable helper that discovers and invokes Antigravity chat/conversation focus commands with graceful fallback
- `src/extension/sidebarProvider.ts` — handle `chat:open` message and expose `setOnOpenChatRequested`
- `src/extension/extension.ts` — wire `ChatRouter` to `SidebarViewProvider`
- `src/webview/components/ActiveChatCard.tsx` — render chat title + model label preview and workspace-gated click-to-route button
- `src/webview/components/ActivityThinksCard.tsx` — make workspace-matched activity rows clickable to route to the chat
- `src/webview/App.tsx` — pass `onOpenChat` handler posting `chat:open` to `ActiveChatCard` and `ActivityThinksCard`
- `tests/chatRoutingAndPreview.test.ts` — unit tests for `chat:open` protocol guard, `ChatRouter` command discovery/fallback, `ActiveChatCard` title+model rendering & click gating, and `ActivityThinksCard` clickable vs. non-clickable rows

### Edge Cases & Constraints

- **Strict workspace gating:** Never render a clickable route affordance or invoke chat routing for conversations from other workspaces (`matchesWorkspace !== true`).
- **Narrow sidebar (`260px`):** Long chat titles and model names (e.g. `Gemini 4 Neon (Medium)`) must truncate with `minWidth: 0; overflow: hidden; textOverflow: ellipsis; whiteSpace: nowrap` with zero horizontal overflow.
- **Design system alignment:** Follow `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md` (dark charcoal surfaces, `--color-border-subtle`, `--color-row-active-bg`, Sky Cyan `--color-primary`, Mint Teal `--color-tertiary`).
- **Missing title/model:** When `title` and `modelLabel` are both absent, `ActiveChatCard` gracefully falls back to the existing compact `Context` meter layout.

## Tasks

- [x] Extend `ActiveChatContext`, `ActivityItem`, and `WebviewToHostMessage` (`chat:open`) in `src/shared/types.ts` and `src/shared/protocol.ts` with validation guards.
- [x] Update `src/extension/services/activityListener.ts` to attach `cascadeId` and `matchesWorkspace` onto `activeChat` and activity items derived from the selected trajectory.
- [x] Create `src/extension/services/chatRouter.ts` and wire `chat:open` through `src/extension/sidebarProvider.ts` and `src/extension/extension.ts`.
- [x] Update `src/webview/components/ActiveChatCard.tsx` to display the active chat title and model label (with narrow-sidebar truncation) and make it clickable when `matchesWorkspace` is true.
- [x] Update `src/webview/components/ActivityThinksCard.tsx` and `src/webview/App.tsx` to support click-to-route on workspace-matched activity rows.
- [x] Add unit tests in `tests/chatRoutingAndPreview.test.ts` (and update `tests/telemetryCards.test.ts` / `tests/activityListener.test.ts` if needed) covering protocol validation, `ChatRouter` fallbacks, active chat title/model preview, and workspace-gated click routing.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - `ACTIVE CHAT` displays the active chat title (e.g., `Winai-Execute Phase 10`) and model name (e.g., `Gemini 4 Neon (Medium)`) cleanly above the Mint Teal context meter without horizontal overflow at `260px`.
  - Clicking the `ACTIVE CHAT` title row or a workspace-matched `ACTIVITY & THINKS` row routes/focuses the Antigravity chat when it belongs to the current workspace, and rows from other workspaces remain non-clickable.

## Verification Results

- **Execution Mode:** Parallel swarm (`extension-routing`, `webview-chat-ui`, `routing-tests` in `workspace: inherit`) + coordinator prerequisite (`src/shared/types.ts`, `src/shared/protocol.ts`) and direct Verification Gate.
- **`npm run typecheck`:** Passed (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`).
- **`npm run lint`:** Passed (`eslint .`).
- **`npm test`:** Passed (`21` test files, `355` tests passed, including `13` new tests in `tests/chatRoutingAndPreview.test.ts`).
- **`npm run build`:** Passed (`esbuild` extension bundle + `vite` webview bundle).
