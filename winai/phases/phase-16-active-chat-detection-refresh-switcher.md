# Phase 16: Accurate Active Chat Selection, Refresh Button & Recent Chat Switcher

- **Status:** Completed
- **Prerequisites:** Phase 13, Phase 15

## Overview & Goals

Fix the bug where `ACTIVE CHAT` displays the wrong conversation (e.g., an older chat stuck in `waiting_for_input` or carrying summary-level token metadata), add a dedicated **Refresh** button next to the `ACTIVE CHAT` header to force immediate re-discovery of the current chat, and add a compact **Recent Chats Switcher** dropdown so the user can manually select another recent root chat (or return to `Auto (Latest)`) when multiple conversations exist in the same project.

**Goals:**
1. Fix `scoreCandidate` / `selectPrimaryCandidate` in `ActivityListener` so `ACTIVE CHAT` reliably picks the user's current root chat:
   - Prefer workspace-matched root trajectories when a workspace folder is open.
   - Boost `thinking` or `isActive === true` trajectories **only** when recently modified (e.g., within `RECENT_ACTIVE_BOOST_WINDOW_MS = 5 * 60 * 1000`), preventing stale/abandoned chats from overriding a freshly updated conversation.
   - Remove the stale `waiting_for_input` (`+40`) and `extractActiveChatFromRecord` (`+5`) score bonuses that let older conversations beat the most recently updated chat.
   - Otherwise always pick the **most recently modified** (`lastModifiedTime` / `updatedAt` / `updateTime`) root chat.
2. Add `forceRefresh()` to `ActivityListener` that clears cached trajectory/subagent snapshots (`lastTrajectoryFetchKey`, `lastTrajectorySnapshot`, `subagentDetailCache`), optionally clears any manual chat pin (`clearPin: true`), and immediately re-fetches `GetAllCascadeTrajectories` + `GetCascadeTrajectory`. Wire this to both the new `chat:refresh` action and the existing top `HeaderBar` refresh action.
3. Expose `recentChats: RecentChatSummary[]` (capped at `MAX_RECENT_CHATS = 8`, root trajectories only, sorted by recency, respecting workspace scope) and `pinnedCascadeId: string | null` in `ExtensionState`.
4. Add a **Refresh** `IconButton` (with spin feedback) and a compact **Recent Chat Switcher** dropdown in `ActiveChatCard`'s header `rightSlot`, allowing the user to pin a specific chat (`chat:select`) or switch back to **Auto (Latest)** (`chat:select` with `cascadeId: null`).

**Non-Goals:**
- Changing Antigravity's own active chat tab in the IDE when selecting a chat in the switcher (the switcher controls which chat `antigravity-helper` monitors; clicking the chat title row still routes to the chat in the IDE via `chat:open`).
- Listing subagent trajectories inside the recent-chat switcher (only root chats appear in the switcher).

## Reference Images

- `../ref-image/ui-dark-reference.png` — Dark-only charcoal card surfaces (`#1F1F22`, `#0E0E11` recessed inputs/popovers, `rgba(255, 255, 255, 0.08)` borders, `#8ED5FF` / `#38BDF8` Sky Cyan active accents, `#45E3CE` Mint Teal context bar). The `ACTIVE CHAT` header buttons and dropdown menu must stay compact for the 340px sidebar.

## Technical Specification

### Architecture & Design

#### 1. Shared Types & Protocol (`src/shared/types.ts` & `src/shared/protocol.ts`)
- Add `MAX_RECENT_CHATS = 8` and `RecentChatSummary` interface in `src/shared/types.ts`:
  ```ts
  export const MAX_RECENT_CHATS = 8;

  export interface RecentChatSummary {
    cascadeId: string;
    title: string;
    status: AgentActivityState;
    updatedAt: number;
    matchesWorkspace: boolean;
  }
  ```
- Extend `ExtensionState` in `src/shared/types.ts` (and `createInitialExtensionState`):
  - `recentChats: RecentChatSummary[]` (default `[]`)
  - `pinnedCascadeId: string | null` (default `null`)
- Extend `WebviewToHostMessage` in `src/shared/protocol.ts`:
  - `{ type: 'chat:refresh' }` — force-refresh active chat detection (clears manual pin + busts cache + re-fetches immediately).
  - `{ type: 'chat:select'; payload: { cascadeId: string | null } }` — pin a specific root `cascadeId` or pass `null` to return to `Auto (Latest)`.
- Add type guards in `src/shared/protocol.ts` for `chat:refresh`, `chat:select`, and `RecentChatSummary` / `ExtensionState` fields (keeping `recentChats` and `pinnedCascadeId` backward-compatible with optional defaults in `App.tsx`).

#### 2. Fixed Primary Chat Scoring & Recent Chats Extraction (`src/extension/services/activityListener.ts`)
- **Scoring rewrite (`scoreCandidate(candidate, workspaceUris, nowMs)`):**
  - Constants:
    - `RECENT_ACTIVE_BOOST_WINDOW_MS = 5 * 60 * 1000` (5 minutes).
  - Extract candidate timestamp `ts` from `lastModifiedTime ?? updatedAt ?? updateTime ?? createdAt` (fallback `0`).
  - Determine `isRecentlyUpdated = ts > 0 && nowMs - ts <= RECENT_ACTIVE_BOOST_WINDOW_MS` (if `ts === 0` and `candidate.isActive === true`, still treat `isActive` as active).
  - Tiered priority score (no stale `+40 waiting_for_input` or `+5 hasInlineActiveChat` distortions):
    1. `matchesWorkspace` (when `workspaceUris.length > 0`): `+100`
    2. `candidate.isActive === true && (isRecentlyUpdated || ts === 0)`: `+40`
    3. `state === 'thinking' && isRecentlyUpdated`: `+30`
    4. Tie-breaker: `ts` (most recently modified wins!)
  - Formula: `score * 1e15 + ts`.
  - Result:
    - Within the open workspace, an actively running `thinking` chat updated within the last 5 minutes wins; otherwise the **single most recently modified root chat** in the workspace always wins — never hijacked by an older chat left in `waiting_for_input` or carrying summary metadata.
- **Manual Pin Support (`pinnedCascadeId`):**
  - Add `private pinnedCascadeId: string | null = null;` to `ActivityListener`.
  - Add `public selectChat(cascadeId: string | null): Promise<void>`:
    - Sets `this.pinnedCascadeId = cascadeId?.trim() || null`.
    - Invalidates `lastTrajectoryFetchKey` / `lastTrajectorySnapshot` / `subagentDetailCache` and resets transition tracking (so switching chats does not fire a false task-completed alert).
    - Immediately runs `this.refresh()`.
  - In `selectPrimaryCandidate(...)`:
    - If `pinnedCascadeId` is set and exists in the eligible candidate pool (respecting `currentWorkspaceOnly` when enabled), select that pinned candidate directly.
    - If the pinned candidate is no longer present in the eligible pool, clear `this.pinnedCascadeId = null` and fall back to automatic scoring.
- **Force Refresh (`forceRefresh(options?: { clearPin?: boolean }): Promise<void>`):**
  - If `options?.clearPin` is `true`, sets `this.pinnedCascadeId = null`.
  - Clears `this.lastTrajectoryFetchKey = null`, `this.lastTrajectorySnapshot = null`, and `this.subagentDetailCache.clear()`.
  - If a refresh is currently in flight, aborts it (or chains immediately after) so the user always gets a fresh RPC round-trip to `GetAllCascadeTrajectories` + `GetCascadeTrajectory`.
- **Recent Chats List (`extractRecentChats`):**
  - From the same `GetAllCascadeTrajectories` response, collect all non-subagent root candidates (respecting `currentWorkspaceOnly` when enabled and `workspaceUris.length > 0`), deduplicate by `cascadeId`, sort by `updatedAt` descending, and take the top `MAX_RECENT_CHATS` (`8`).
  - Derive display `title` from `summary ?? title ?? name ?? cascadeId.slice(0, 8)` (trimmed & truncated cleanly).
  - Include `recentChats` and `pinnedCascadeId` in `ActivityUpdate` (and update equality checks so UI updates whenever `recentChats` or `pinnedCascadeId` changes).

#### 3. Extension Host & Sidebar Wiring (`src/extension/sidebarProvider.ts` & `src/extension/extension.ts`)
- **`SidebarViewProvider`:**
  - Add `onRefreshChatRequested?: () => Promise<void> | void` and `onSelectChatRequested?: (cascadeId: string | null) => Promise<void> | void` callbacks + setters.
  - Handle `chat:refresh` and `chat:select` webview messages in `handleWebviewMessage`.
  - Propagate `recentChats` and `pinnedCascadeId` in `applyActivityUpdate`.
- **`extension.ts`:**
  - Wire `sidebarProvider.setOnRefreshChatRequested(() => activityListener.forceRefresh({ clearPin: true }))`.
  - Wire `sidebarProvider.setOnSelectChatRequested((cascadeId) => activityListener.selectChat(cascadeId))`.
  - Update `sidebarProvider.setOnRefreshRequested` so the top `HeaderBar` refresh refreshes **both** `quotaPoller.refresh()` and `activityListener.forceRefresh({ clearPin: false })`.

#### 4. `ActiveChatCard` Refresh Button & Recent Chat Switcher (`src/webview/components/ActiveChatCard.tsx` & `src/webview/App.tsx`)
- **`ActiveChatCardProps`:**
  ```ts
  export interface ActiveChatCardProps {
    activeChat: ActiveChatContext | null;
    recentChats?: readonly RecentChatSummary[];
    pinnedCascadeId?: string | null;
    isRefreshing?: boolean;
    onOpenChat?: (cascadeId?: string) => void;
    onRefreshChat?: () => void;
    onSelectChat?: (cascadeId: string | null) => void;
  }
  ```
- **Header `rightSlot` (shown in both populated and empty `No active chat session` states!):**
  - Compact **Switcher** button (e.g., `ChevronDown` / `ListFilter` or `History` icon button, shown when `recentChats.length > 0` or `pinnedCascadeId !== null`) that toggles an inline dropdown panel directly below the header (inside `SectionCard` or anchored popover, styled with `--color-surface-container-lowest` + `1px solid var(--color-border-subtle)` + `var(--radius-sm)`):
    - First row: **`Auto (Latest)`** — shows active checkmark when `pinnedCascadeId === null`; clicking calls `onSelectChat(null)` and closes the menu.
    - Divider (`1px solid var(--color-divider-subtle)`).
    - Up to 8 recent root chats: each row displays a compact status dot/icon (`thinking` Sky Cyan spinner, `waiting_for_input` Soft Indigo, `idle` Mint Teal/muted), truncated single-line `title`, and checkmark if selected (`cascadeId === (pinnedCascadeId ?? activeChat?.cascadeId)`). Clicking calls `onSelectChat(chat.cascadeId)` and closes the menu.
    - Clicking outside or pressing `Escape` closes the dropdown.
  - Compact **Refresh** `IconButton` (`RefreshCw`, `size={13}`, `aria-label="Refresh active chat"`, spinning via `.ag-spin` while `isRefreshing` is `true`) right next to the switcher button; clicking calls `onRefreshChat()` and closes the dropdown if open.
  - When `pinnedCascadeId !== null`, show a subtle compact `"Pinned"` label or tinted switcher icon (`var(--color-primary)`) so the user knows they are viewing a manually selected chat and can click Refresh or `Auto (Latest)` to resume auto-detection.
- **`App.tsx`:**
  - Add brief `isRefreshingChat` state (cleared on next `state:update` or after `600ms` timeout, matching `HeaderBar`'s refresh feedback pattern).
  - Pass `recentChats={state.recentChats}`, `pinnedCascadeId={state.pinnedCascadeId}`, `isRefreshing={isRefreshingChat}`, `onRefreshChat`, and `onSelectChat` to `ActiveChatCard`.

### Files to Create / Modify

- `src/shared/types.ts` — Add `MAX_RECENT_CHATS`, `RecentChatSummary`, and `recentChats` / `pinnedCascadeId` on `ExtensionState` + `createInitialExtensionState`.
- `src/shared/protocol.ts` — Add `chat:refresh` and `chat:select` webview messages and validation guards.
- `src/extension/services/activityListener.ts` — Fix `scoreCandidate` / `selectPrimaryCandidate` (recency-gated `thinking`/`isActive` boost, remove stale `waiting_for_input` & inline-chat bias), add `forceRefresh()`, `selectChat()`, `pinnedCascadeId`, and `recentChats` extraction.
- `src/extension/sidebarProvider.ts` — Handle `chat:refresh` / `chat:select` messages and propagate `recentChats` / `pinnedCascadeId`.
- `src/extension/extension.ts` — Wire `chat:refresh`, `chat:select`, and include `activityListener.forceRefresh()` in top-level `action:refresh`.
- `src/webview/components/ActiveChatCard.tsx` — Add Refresh `IconButton` and compact Recent Chat Switcher dropdown in `SectionCard`'s `rightSlot` (available even when `activeChat === null`).
- `src/webview/App.tsx` — Wire `recentChats`, `pinnedCascadeId`, `isRefreshingChat`, `handleRefreshChat`, and `handleSelectChat` to `ActiveChatCard`.
- `tests/activeChatSelection.test.ts` — Unit tests covering fixed candidate scoring (recent idle chat beats stale `waiting_for_input` chat; recently thinking chat beats older idle chat; workspace-matched chat wins), `forceRefresh()` cache invalidation, `selectChat()` pinning + auto fallback, and `recentChats` extraction/capping.

### Edge Cases & Constraints

- **Empty state still has Refresh & Switcher:** Even when `activeChat === null` (`"No active chat session"`), the Refresh button (and Switcher if recent chats exist) MUST still render in `ACTIVE CHAT`'s header so the user can trigger re-discovery immediately.
- **No false alerts on manual chat switch or refresh:** Switching `pinnedCascadeId` or clicking Refresh must reset transition tracking cleanly so switching from an idle chat to a thinking chat (or vice versa) never fires a spurious task-finished chime/notification.
- **Stale pinned chat deleted or filtered out:** If a manually pinned `cascadeId` disappears from `GetAllCascadeTrajectories` or is excluded after toggling `"Only this project"`, automatically clear `pinnedCascadeId` to `null` and fall back to live auto-detection.
- **Timestamp parsing resilience:** Handle ISO strings, epoch seconds, and epoch milliseconds consistently across `lastModifiedTime`, `updatedAt`, `updateTime`, and `createdAt` so recency comparison is always accurate.
- **340px narrow sidebar fit:** Keep `ACTIVE CHAT` header icons compact (`24px` hit target) and truncate dropdown chat titles with `text-overflow: ellipsis` so there is never horizontal overflow.

## Tasks

- [x] Add `MAX_RECENT_CHATS`, `RecentChatSummary`, `recentChats`, and `pinnedCascadeId` to `src/shared/types.ts`, and add `chat:refresh` / `chat:select` messages + validators to `src/shared/protocol.ts`.
- [x] Update `src/extension/services/activityListener.ts` to fix `scoreCandidate` / `selectPrimaryCandidate` (remove stale `waiting_for_input` and inline-chat score bias, gate `thinking`/`isActive` boost on recent modification), add `forceRefresh()`, `selectChat()`, and `recentChats` extraction.
- [x] Wire `chat:refresh`, `chat:select`, `recentChats`, and `pinnedCascadeId` in `src/extension/sidebarProvider.ts` and `src/extension/extension.ts` (including calling `activityListener.forceRefresh()` on top-bar refresh).
- [x] Update `src/webview/components/ActiveChatCard.tsx` and `src/webview/App.tsx` to add the Refresh `IconButton` (with spin feedback) and compact Recent Chat Switcher dropdown (`Auto (Latest)` + recent root chats) in `ACTIVE CHAT`'s header `rightSlot`.
- [x] Add unit tests in `tests/activeChatSelection.test.ts` (and update any existing activity/protocol tests affected by the new scoring and state fields).

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck` passes with zero errors.
  - `npm run lint` passes with zero errors.
  - `npm test` passes with all existing and new tests green.
  - `npm run build` succeeds for both extension host and webview bundles.
- **Acceptance Checks:**
  - When an older chat is left in `waiting_for_input` and a newer chat in the same workspace is active/recently updated, `ACTIVE CHAT` automatically selects the newer chat instead of the stale one.
  - Clicking the Refresh button next to `ACTIVE CHAT` spins briefly, busts the trajectory cache, re-queries Antigravity, and updates to the current active chat.
  - Opening the Recent Chat Switcher next to `ACTIVE CHAT` lists up to 8 recent root chats plus `Auto (Latest)`; selecting a chat pins `ACTIVE CHAT`, `ACTIVITY & THINKS`, and `Subagents` to that chat without firing false alerts, and clicking Refresh or `Auto (Latest)` returns to automatic detection.

## Verification Results

- `npm run typecheck` — Passed (0 errors across `tsconfig.json` and `tsconfig.webview.json`)
- `npm run lint` — Passed (0 errors via `eslint .`)
- `npm test` — Passed (26/26 test files, 441/441 tests green, including 15 new tests in `tests/activeChatSelection.test.ts` and updated workspace-priority expectations in `tests/workspaceActivityScope.test.ts` and `tests/sidebarProviderMdPreview.test.ts`)
- `npm run build` — Passed (`dist/extension.js` + `dist/webview/` built cleanly)
