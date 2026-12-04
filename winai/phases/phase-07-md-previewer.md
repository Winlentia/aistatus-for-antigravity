# Phase 07: Active Project MD Previewer

- **Status:** Completed
- **Prerequisites:** Phase 02

## Overview & Goals

Add an always-visible, expandable **`MD PREVIEWER`** card directly above `ALERTS & SOUND` in the `antigravity-helper` sidebar so users can keep a live-updating document from their **currently open (active) workspace** pinned inside the extension at all times:

1. **Active Workspace File Selection:**
   - When no file is selected yet, clicking the expandable `MD PREVIEWER` header opens a VS Code QuickPick of files in the active workspace (prioritizing `.md` / `.markdown` files first, while also allowing other text files).
   - Once a file is selected, clicking the `MD PREVIEWER` header toggles expand/collapse. Compact header actions allow **Change file**, **Open in Editor**, and **Clear**.
   - Also supports right-clicking a file in the active project's Explorer (`Antigravity Helper: Pin in MD Previewer`).
2. **Markdown & Plain-Text Rendering:**
   - `.md` / `.markdown` files render safely as read-only GitHub Flavored Markdown (headings, paragraphs, lists, read-only task checklists, tables, code blocks, blockquotes, links, and local relative images).
   - Non-Markdown text files render cleanly as read-only monospaced text without Markdown parsing.
3. **Live Change Detection & Strict Scroll Preservation:**
   - Watches the pinned file on disk via `vscode.workspace.createFileSystemWatcher` and re-renders automatically when it changes.
   - Hosts content in a scrollable inner viewport (`max-height: 320px`) that **strictly preserves `scrollTop`** across live file re-renders, card collapse/expand, and IDE reloads (persisted per active workspace in `context.workspaceState`).
4. **Always Available:**
   - Remains visible and usable even when Antigravity's local language server is disconnected or offline.

**Non-Goals:**
- No inline Markdown editing or writing back to disk on checkbox clicks (read-only preview + `Open in Editor` button).
- No Mermaid diagram rendering or arbitrary HTML/script execution inside Markdown.
- No pinning files outside the active workspace folders.

## Reference Images

- None

## Technical Specification

### Architecture & Design

- **Workspace Persistence & File Service (`src/extension/services/mdPreviewService.ts`):**
  - Stores per-workspace state in `context.workspaceState` under key `antigravityHelper.mdPreviewState`:
    ```ts
    interface PersistedMdPreviewState {
      workspaceFolderUri: string;
      relativePath: string;
      collapsed: boolean;
      scrollTop: number;
    }
    ```
  - **File Picker (`selectFile()`):**
    - Checks `vscode.workspace.workspaceFolders`; if empty, surfaces `status: 'no-workspace'`.
    - Uses `vscode.workspace.findFiles('**/*', '**/{node_modules,.git,dist,build,.next,out,.venv}/**', 2000)` to gather candidate files in the active workspace.
    - Sorts `.md` / `.markdown` files first, then remaining files alphabetically; formats QuickPick items with filename as `label` and workspace-relative path (prefixed with folder name in multi-root workspaces) as `description`.
    - Selecting a new file resets persisted `scrollTop` to `0`, expands the card (`collapsed: false`), saves to `workspaceState`, reads the file, and starts watching it.
  - **Pin Specific URI (`pinFile(uri: vscode.Uri)`):**
    - Used by the Explorer context menu command (`antigravityHelper.pinPreviewFile`) to pin any right-clicked file directly.
  - **Safe File Reading (`vscode.workspace.fs`):**
    - Reads file bytes via `vscode.workspace.fs.readFile(uri)` (Remote SSH / WSL / Dev Container compatible).
    - Guards against oversized files (e.g., `MAX_PREVIEW_BYTES = 512 * 1024`) and binary files (null-byte heuristic in first 8 KB), returning a clean `status: 'error'` message instead of crashing or lagging the webview.
    - Detects mode from extension: `.md` / `.markdown` (case-insensitive) → `'markdown'`, all other text files → `'plaintext'`.
  - **Live File Watching:**
    - Creates a targeted `vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, relativePath))`.
    - Debounces `onDidChange` by `150ms` to coalesce rapid agent/editor saves, then re-reads and emits updated content to the webview.
    - Handles `onDidDelete` by transitioning to `status: 'missing'` (keeping the path displayed so the user can re-select or clear), and `onDidCreate` by automatically recovering if the file is recreated (e.g. atomic save via rename).
    - Disposes the previous watcher whenever the pinned file changes or is cleared.
  - **Local Relative Image Support:**
    - Updates `SidebarViewProvider` so `webview.options.localResourceRoots` includes `vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')` plus all active `vscode.workspace.workspaceFolders.map((f) => f.uri)` (and refreshes on `vscode.workspace.onDidChangeWorkspaceFolders`).
    - For Markdown files, provides a resolver (or rewrites relative image `src` attributes on the host / maps relative paths against the pinned file's parent directory via `webview.asWebviewUri(...)`, rejecting paths that escape the workspace root).
- **Shared Types & Protocol (`src/shared/types.ts`, `src/shared/protocol.ts`):**
  - Add:
    - `MdPreviewMode = 'markdown' | 'plaintext'`
    - `MdPreviewStatus = 'empty' | 'ready' | 'missing' | 'error' | 'no-workspace'`
    - `MdPreviewState`: `{ status: MdPreviewStatus; fileName: string | null; relativePath: string | null; mode: MdPreviewMode; content: string; resolvedImageMap: Record<string, string>; collapsed: boolean; scrollTop: number; lastUpdatedIso: string | null; errorMessage?: string }`
  - Add `mdPreview: MdPreviewState` to `ExtensionState` (and `createInitialExtensionState`).
  - Add Webview → Host messages:
    - `{ type: 'mdPreview:selectFile' }`
    - `{ type: 'mdPreview:clearFile' }`
    - `{ type: 'mdPreview:openInEditor' }`
    - `{ type: 'mdPreview:setCollapsed'; payload: { collapsed: boolean } }`
    - `{ type: 'mdPreview:setScrollTop'; payload: { scrollTop: number } }`
  - Add Host → Webview message:
    - `{ type: 'mdPreview:update'; payload: MdPreviewState }` (so live file updates do not unnecessarily disturb other dashboard state).
- **Webview UI (`src/webview/components/MdPreviewCard.tsx`):**
  - **Placement:** Rendered in `src/webview/App.tsx` directly above `ALERTS & SOUND` (and rendered even when `state.connectionStatus !== 'connected'`, directly below `<DisconnectedState />`).
  - **Header & Expandable Button Behavior:**
    - Uses `SectionCard` styling (`surface-container`, `16px` radius, `1px solid outline-variant`, uppercase `.type-title-sm` title **`MD PREVIEWER`**).
    - **When no file is pinned (`status === 'empty'` or `'no-workspace'`):** Clicking the expandable `MD PREVIEWER` header/chevron triggers `mdPreview:selectFile` (opening the QuickPick) instead of expanding an empty body. A subtle hint badge (`Select file`) appears in the right slot.
    - **When a file is pinned (`ready` / `missing` / `error`):** Clicking the header/chevron expands or collapses the preview (`mdPreview:setCollapsed`), and the right slot shows compact `IconButton`s for **Change file**, **Open in Editor**, and **Clear**.
  - **Scrollable Viewport & Strict Scroll Preservation:**
    - Inner container: `maxHeight: '320px'`, `overflowY: 'auto'`, `overflowX: 'hidden'`, recessed `surface-container-lowest` background, `var(--radius-default)` (`12px`), `1px solid var(--color-outline-variant)`, `padding: var(--space-md)`.
    - Maintains `scrollTopRef = useRef<number>(preview.scrollTop)`.
    - On `onScroll`: updates `scrollTopRef.current = el.scrollTop` immediately and debounce-posts `mdPreview:setScrollTop` (`200ms`) to persist to `workspaceState`.
    - Inside `useLayoutEffect([preview.content, preview.collapsed, preview.relativePath])`:
      - If `preview.relativePath` changed to a *new* file, reset `scrollTopRef.current = preview.scrollTop` (which is `0` for newly selected files, or the persisted offset on initial hydration).
      - When expanded, synchronously restore `containerRef.current.scrollTop = scrollTopRef.current` (clamped to max scrollable height) so live file re-renders and collapse→expand cycles **never** jump back to the top.
  - **Markdown & Plain-Text Renderer:**
    - Add runtime dependencies `react-markdown` and `remark-gfm` in `package.json`.
    - Render `.md` / `.markdown` via `<ReactMarkdown remarkPlugins={[remarkGfm]}>` with custom styled components aligned to `winai/DESIGN.md` (`Nunito Sans` headings/body, `Red Hat Mono` inline/fenced code, horizontal-scroll wrapper around `<table>` and `<pre>`, read-only `<input type="checkbox" disabled />`, and `img` component mapping relative `src` via `resolvedImageMap` with `max-width: 100%; border-radius: var(--radius-sm)`).
    - Render non-Markdown files inside a recessed `<pre className="type-mono-sm">` with `white-space: pre-wrap; word-break: break-word; margin: 0;`.
- **Design System Alignment (`winai/DESIGN.md`):**
  - Style Markdown prose (headings, links, blockquotes, tables, code blocks, scrollbars) exclusively using existing `--color-*`, `--space-*`, `--radius-*`, `--font-sans`, and `--font-mono` tokens in `src/webview/styles/mdPreview.css` (or `global.css`), supporting both light and dark themes cleanly.

### Files to Create / Modify

- `package.json` — add `react-markdown` and `remark-gfm` dependencies; contribute commands `antigravityHelper.selectPreviewFile` and `antigravityHelper.pinPreviewFile`, plus `menus["explorer/context"]` entry.
- `src/shared/types.ts` — add `MdPreviewMode`, `MdPreviewStatus`, `MdPreviewState`, `createInitialMdPreviewState()`, and `mdPreview` field on `ExtensionState`.
- `src/shared/protocol.ts` — add `mdPreview:*` host/webview message types and type guards.
- `src/extension/services/mdPreviewService.ts` — workspace-scoped persistence, QuickPick file selector, `vscode.workspace.fs` reader with size/binary guards, relative image URI resolver, and debounced `FileSystemWatcher`.
- `src/extension/sidebarProvider.ts` — pass `vscode.Memento` (`context.workspaceState`), include active workspace folders in `localResourceRoots`, wire `MdPreviewService` and `mdPreview:*` message handlers.
- `src/extension/extension.ts` — register `antigravityHelper.selectPreviewFile` and `antigravityHelper.pinPreviewFile` commands and workspace-folder change listener.
- `src/webview/components/MdPreviewCard.tsx` — expandable `MD PREVIEWER` card with QuickPick-on-empty behavior, header actions, GFM / plain-text renderer, and strict `useLayoutEffect` scroll preservation.
- `src/webview/styles/mdPreview.css` — theme-aware Markdown prose and recessed scroll-container styles using `winai/DESIGN.md` tokens.
- `src/webview/App.tsx` — render `MdPreviewCard` directly above `ALERTS & SOUND` (and in disconnected mode) and handle `mdPreview:update` messages.
- `winai/DESIGN.md` — document the `MD PREVIEWER` recessed viewport and Markdown prose styling tokens/conventions.
- `tests/mdPreviewService.test.ts` — unit tests for Markdown vs. plain-text mode detection, binary/size guards, relative image path extraction & traversal protection, and scroll/collapse state persistence.
- `tests/mdPreviewCard.test.ts` — unit tests for protocol guards and `MdPreviewCard` rendering/scroll-restoration behavior.

### Edge Cases & Constraints

- **No Workspace Open:** If `vscode.workspace.workspaceFolders` is empty, clicking `MD PREVIEWER` shows an informative VS Code notification ("Open a folder to preview project files") and displays a clean empty state without throwing.
- **Atomic File Saves (Write-to-Temp + Rename):** Many editors and agents save files atomically, triggering delete+create or rapid change events. Debouncing `150ms` and handling `onDidCreate` prevents flickering to `missing` state or losing the watcher.
- **Scroll Preservation Across All Events:** Live re-renders, collapse→expand, and sidebar hide→show / IDE reload must preserve `scrollTop`; only explicitly selecting a *different* file resets scroll to `0`.
- **XSS & Path Traversal Protection:** Never enable raw HTML in `react-markdown`, ignore `javascript:` URLs, and reject relative image paths that resolve outside the active workspace folder.
- **Large / Binary Files:** Cap preview reads at `512 KB` and reject binary files cleanly with an inline hint + `Open in Editor` fallback.
- **Multi-Root Workspaces:** Persist both `workspaceFolderUri` and `relativePath` so identically named files across multiple workspace roots never collide.

## Tasks

- [x] Install `react-markdown` and `remark-gfm` in `package.json`, and contribute `antigravityHelper.selectPreviewFile`, `antigravityHelper.pinPreviewFile`, and the `explorer/context` menu entry.
- [x] Add `MdPreviewState` types/defaults in `src/shared/types.ts` and `mdPreview:*` message definitions + runtime guards in `src/shared/protocol.ts`.
- [x] Implement `src/extension/services/mdPreviewService.ts` with `workspaceState` persistence, QuickPick file selection (`.md` prioritized), `vscode.workspace.fs` reading with size/binary guards, relative image URI resolution, and debounced `FileSystemWatcher` live updates.
- [x] Wire `MdPreviewService`, workspace-folder `localResourceRoots`, and new commands into `src/extension/sidebarProvider.ts` and `src/extension/extension.ts`.
- [x] Create `src/webview/styles/mdPreview.css` and `src/webview/components/MdPreviewCard.tsx` with `MD PREVIEWER` expandable header behavior (QuickPick when empty, expand/collapse when pinned, Change/Open/Clear actions), read-only GFM + plain-text rendering, and strict `useLayoutEffect` + persisted `scrollTop` preservation.
- [x] Integrate `MdPreviewCard` into `src/webview/App.tsx` directly above `ALERTS & SOUND` and ensure it stays visible in both connected and disconnected states.
- [x] Document the `MD PREVIEWER` recessed preview surface and Markdown prose conventions in `winai/DESIGN.md`.
- [x] Add unit tests (`tests/mdPreviewService.test.ts` and `tests/mdPreviewCard.test.ts`) and run `typecheck`, `lint`, `test`, and `build`.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - `MD PREVIEWER` appears directly above `ALERTS & SOUND` and remains visible even when Antigravity is disconnected.
  - Clicking `MD PREVIEWER` with no file pinned opens a QuickPick of active workspace files (`.md` files listed first); selecting a file expands and renders it.
  - Clicking `MD PREVIEWER` with a file pinned toggles expand/collapse; header actions change the file, open it in the VS Code editor, or clear the pin.
  - `.md` files render GFM (headings, tables, code blocks, checklists, local relative images); non-Markdown files render cleanly as plain monospaced text.
  - Editing and saving the pinned file on disk automatically re-renders the preview **without** resetting the scroll position; collapsing/expanding and reloading VS Code also restore the exact `scrollTop` for the active workspace.

## Verification Results

- `npm run typecheck`: Passed (0 errors across `tsconfig.json` and `tsconfig.webview.json`)
- `npm run lint`: Passed (0 errors, 0 warnings)
- `npm test`: Passed (17/17 test files, 288/288 tests including 22 in `tests/mdPreviewService.test.ts` and 12 in `tests/mdPreviewCard.test.ts`)
- `npm run build`: Passed (`dist/extension.js` + `dist/webview/assets/index.js` & `index.css`)
