# Phase 01: Extension & Webview Scaffold

- **Status:** Completed
- **Prerequisites:** None

## Overview & Goals

Bootstrap the `antigravity-helper` VS Code extension repository with a clean, dual-target TypeScript architecture:
- **Extension Host** bundled with `esbuild` targeting Node (`dist/extension.js`).
- **Sidebar Webview** built with `React` + `Vite` (`dist/webview/`).
- **Shared Protocol** defining strongly typed host↔webview messages and core state snapshots.
- **Verification Tooling** (`typecheck`, `lint`, `test`, `build`) ready for all subsequent phases.

**Non-Goals:**
- Do not implement Antigravity RPC discovery or quota polling yet (Phase 03).
- Do not implement the full design system or feature cards yet (Phases 02, 04–06).

## Reference Images

- `../ref-image/project.png` — Confirms the extension lives in a narrow (~340px) VS Code sidebar view (`antigravity-helper`) with an Activity Bar icon.

## Technical Specification

### Architecture & Design

- **Workspace Layout:**
  - `src/extension/` — VS Code Extension Host code (`extension.ts`, `sidebarProvider.ts`, future services).
  - `src/shared/` — Shared TypeScript types (`protocol.ts`, `types.ts`) imported by both extension host and webview.
  - `src/webview/` — React + Vite application (`main.tsx`, `App.tsx`, `vscodeApi.ts`, future components & styles).
  - `media/` — Activity Bar monochrome SVG icon (`antigravity-helper-icon.svg`).
  - `tests/` — Vitest unit tests covering shared protocol helpers and extension/webview bootstrap logic.
- **VS Code Contributions (`package.json`):**
  - `viewsContainers.activitybar`: `antigravityHelper` ("Antigravity Helper") with `media/antigravity-helper-icon.svg`.
  - `views.antigravityHelper`: webview view `antigravityHelper.sidebarView` ("antigravity-helper").
  - `commands`: `antigravityHelper.refresh`, `antigravityHelper.openSettings`, `antigravityHelper.testSound`.
  - `configuration`: initial `antigravityHelper.*` schema (polling interval, thresholds, notification/sound toggles, sound preset, theme override).
- **Webview Security:**
  - Strict Content Security Policy (CSP) with per-render cryptographic nonce, `webview.cspSource`, and `localResourceRoots` restricted to `dist/webview`.
  - `retainContextWhenHidden: true` so Web Audio and live feed state stay intact while switching sidebar tabs.
- **Typed Message Bridge (`src/shared/protocol.ts`):**
  - Discriminated unions `HostToWebviewMessage` (e.g., `state:update`, `sound:play`) and `WebviewToHostMessage` (e.g., `webview:ready`, `action:refresh`, `action:openVscodeSettings`, `settings:update`, `sound:test`).

### Files to Create / Modify

- `.gitignore` — ignore `node_modules/`, `dist/`, `*.vsix`, `.vscode-test/`, coverage outputs.
- `package.json` — extension manifest, contributions, scripts (`build`, `build:extension`, `build:webview`, `typecheck`, `lint`, `test`, `package`).
- `tsconfig.json` & `tsconfig.webview.json` — strict TypeScript configs for extension host (Node/CommonJS or ESM via esbuild) and React webview (DOM/JSX).
- `esbuild.config.mjs` — extension host bundler script outputting `dist/extension.js` (externalizing `vscode`).
- `vite.config.ts` — Vite + React config building deterministic assets into `dist/webview/`.
- `eslint.config.mjs` — ESLint flat config for TypeScript + React hooks.
- `vitest.config.ts` — Vitest configuration for unit tests.
- `media/antigravity-helper-icon.svg` — clean monochrome Activity Bar icon (`ag` emblem).
- `src/shared/types.ts` — initial domain interfaces (`ProviderId = 'gemini' | 'claude'`, `QuotaPool`, `ProviderLimits`, `ActiveChatContext`, `ActivityItem`, `AlertSettings`, `ExtensionState`).
- `src/shared/protocol.ts` — typed `HostToWebviewMessage` and `WebviewToHostMessage` unions + runtime type guards.
- `src/extension/extension.ts` — `activate()` / `deactivate()`, registers `SidebarViewProvider` and commands.
- `src/extension/sidebarProvider.ts` — `vscode.WebviewViewProvider` rendering the Vite bundle with CSP nonce and handling `webview:ready` handshake.
- `src/webview/vscodeApi.ts` — typed wrapper around `acquireVsCodeApi()` with safe mock fallback for browser/test environments.
- `src/webview/index.html`, `src/webview/main.tsx`, `src/webview/App.tsx` — minimal React mount confirming handshake with extension host.
- `tests/protocol.test.ts` — unit tests validating protocol guards and initial state factories.
- `winai/context.md` — update Verification Commands and Tech Stack once scaffold is verified (only via explicit task or `/winai-init` refresh).

### Edge Cases & Constraints

- Never import `vscode` inside `src/shared/` or `src/webview/`.
- Never inspect or copy any UI or theme code from `https://github.com/Winlentia/antigravity-panel`.
- Ensure `npm run build` succeeds cleanly from a cold workspace with zero manual steps.
- Ensure `webview.asWebviewUri(...)` is used for all script/CSS links in the webview HTML so assets load reliably across macOS, Windows, and Linux.

## Tasks

- [x] Initialize `package.json`, `.gitignore`, `tsconfig.json`, `tsconfig.webview.json`, `esbuild.config.mjs`, `vite.config.ts`, `eslint.config.mjs`, and `vitest.config.ts`, and install dependencies (`vscode` types, `react`, `react-dom`, `esbuild`, `vite`, `@vitejs/plugin-react`, `typescript`, `eslint`, `vitest`).
- [x] Create `media/antigravity-helper-icon.svg` and wire Activity Bar view container, sidebar webview, commands, and `antigravityHelper.*` configuration schema in `package.json`.
- [x] Define shared domain models in `src/shared/types.ts` and discriminated message unions + guards in `src/shared/protocol.ts`.
- [x] Implement `src/extension/sidebarProvider.ts` (CSP nonce, `asWebviewUri`, message routing) and `src/extension/extension.ts` (`activate` / `deactivate` + command registration).
- [x] Create the React webview shell (`src/webview/index.html`, `src/webview/vscodeApi.ts`, `src/webview/main.tsx`, `src/webview/App.tsx`) with `webview:ready` handshake.
- [x] Add unit tests in `tests/protocol.test.ts` covering message guards and default state creation, and verify `build`, `typecheck`, `lint`, and `test`.

## Verification Criteria

- **Automated Checks:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npm run build`
- **Acceptance Checks:**
  - `dist/extension.js` and `dist/webview/` build cleanly with no errors or unresolved imports.
  - `package.json` contributes the `antigravityHelper` Activity Bar container and `antigravityHelper.sidebarView` webview view.
  - Unit tests pass and confirm typed host↔webview protocol guards.

## Verification Results

- `npm run typecheck`: **PASS** (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`)
- `npm run lint`: **PASS** (`eslint .`)
- `npm test`: **PASS** (`vitest run` — 1 test file, 8/8 tests passed)
- `npm run build`: **PASS** (`dist/extension.js` 11.9kb via esbuild; `dist/webview/assets/index.js` 227.85kb via Vite)
