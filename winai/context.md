# Project Context

> Last updated: 2026-12-04

## Overview

`AIStatus for Antigravity` (`aistatus-for-antigravity`, v`0.1.9`, MIT) is a dark-only VS Code / Antigravity IDE sidebar extension that monitors local Antigravity runtime telemetry with zero external network requests. Its extension host discovers the local Antigravity `language_server` over loopback (`127.0.0.1`), normalizes Gemini and Claude daily/weekly quota limits, streams active chat context, live activity/thinks, and subagent state, dispatches VS Code and macOS native notifications, and serves an active-project Markdown previewer to a React 19 sidebar webview (`aiStatus.sidebarView`).

## Tech Stack

- **Language(s):** TypeScript (`^5.7.3`)
- **Framework(s):** VS Code Extension API (`^1.90.0`), React (`^19.0.0`) + React DOM (`^19.0.0`) for sidebar webview
- **Database / Storage:** VS Code Workspace Configuration (`aiStatus.*`), VS Code `workspaceState` (`aiStatus.mdPreviewState`), and Webview `vscode.setState` (section heights, collapse state, active tab)
- **Build / Package Manager:** `npm`, `esbuild` (`^0.24.2`, extension host → `dist/extension.js`), `Vite` (`^6.0.7` + `@vitejs/plugin-react`, webview → `dist/webview/`)
- **Testing & QA:** Vitest (`^3.0.4`, 28 test suites), ESLint 9 flat config (`eslint.config.mjs` with `typescript-eslint` + `eslint-plugin-react-hooks`)
- **Infrastructure / Deployment:** `.vsix` packaging for VS Code Marketplace & Open VSX (`npx @vscode/vsce package` / `scripts/build-and-install.sh`), Git repository on `main`

## Folder Structure

```text
.
├── media/
│   ├── aistatus-icon.svg            # Monochrome Activity Bar `ai` monogram icon
│   └── icon.png                     # 256×256 dark-mode Marketplace & Open VSX PNG icon
├── scripts/
│   └── build-and-install.sh         # Version bump, build, .vsix package, and IDE CLI installer
├── src/
│   ├── extension/                   # VS Code Extension Host (extension.ts, sidebarProvider.ts)
│   │   └── services/                # processDiscovery, antigravityClient, quotaNormalizer, quotaPoller,
│   │                                # activityListener, chatRouter, alertDispatcher, nativeNotificationService,
│   │                                # mdPreviewService, settingsService, statusBarController
│   ├── shared/                      # Shared domain types & typed host↔webview protocol (no vscode imports)
│   └── webview/                     # Dark-only React + Vite sidebar webview
│       ├── components/              # HeaderBar, LimitsCard, ActiveChatCard, ActivityThinksCard,
│       │                            # MdPreviewCard, AlertsSoundCard, SettingsView, DisconnectedState, ui/
│       ├── hooks/                   # useThemeMode, themeModeUtils
│       ├── styles/                  # tokens.css, base.css, mdPreview.css
│       └── utils/                   # formatters, layoutPersistence, soundEngine
├── tests/                           # 28 Vitest unit & integration test suites
├── dist/                            # Build outputs (extension.js, webview/) — gitignored
├── production-builds/               # Built .vsix archives — gitignored
├── LICENSE                          # MIT License (Copyright (c) 2026 Winlentia)
├── THIRD_PARTY_NOTICES.md           # OFL-1.1 font licenses & MIT/ISC runtime dependency notices
├── README.md                        # Storefront docs, configuration table, privacy & trademark disclaimer
├── CHANGELOG.md                     # Keep-a-Changelog release history
├── package.json                     # Extension manifest (`aistatus-for-antigravity`), contributions & scripts
├── tsconfig.json                    # Extension host + shared + tests TypeScript config
├── tsconfig.webview.json            # React webview + shared TypeScript config
├── esbuild.config.mjs               # Extension host bundler
├── vite.config.ts                   # Webview bundler
├── eslint.config.mjs                # ESLint 9 flat config
├── vitest.config.ts                 # Vitest configuration
├── .gitignore                       # Excludes node_modules, dist, production-builds, winai/, etc.
├── .vscodeignore                    # Excludes dev/test/winai/node_modules from .vsix archives
└── winai/                           # WinAI planning, context, design system, settings, and trackers
    ├── context.md
    ├── roadmap.md
    ├── tasks.md
    ├── bugs.md
    ├── settings.md
    ├── suggestions.md
    ├── design/                      # DesignSystem.md, StyleGuideDarkTheme.md, StyleGuideWhiteTheme.md
    ├── phases/                      # Phase 01–18 specifications
    └── ref-image/                   # Visual references & bug screenshots
```

## Key Dependencies

### Runtime

- `react` (`^19.0.0`), `react-dom` (`^19.0.0`) — Sidebar webview UI rendering
- `lucide-react` (`^1.86.0`) — Crisp monochrome UI icons
- `@fontsource/nunito-sans` (`^5.3.0`), `@fontsource/red-hat-mono` (`^5.3.0`) — Bundled OFL-1.1 UI & tabular monospace fonts
- `react-markdown` (`^10.1.0`), `remark-gfm` (`^4.0.1`) — Read-only GFM rendering in `MdPreviewCard`

### Development

- `@types/vscode` (`^1.90.0`), `@types/node` (`^22.10.0`), `@types/react` (`^19.0.0`), `@types/react-dom` (`^19.0.0`)
- `typescript` (`^5.7.3`), `esbuild` (`^0.24.2`), `vite` (`^6.0.7`), `@vitejs/plugin-react` (`^4.3.4`)
- `eslint` (`^9.18.0`), `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, `globals`
- `vitest` (`^3.0.4`)

## Conventions & Patterns

- **Code Style & Naming:** TypeScript strict mode, camelCase variables/functions, PascalCase React components/types, kebab-case media/scripts, `aiStatus.*` namespace for VS Code commands, view IDs, workspace state, and configuration keys.
- **Architecture & Layering:** Strict 3-layer split: `src/extension/` (Node/VS Code Extension Host services + `SidebarViewProvider`), `src/shared/` (pure runtime-agnostic types and message validators with zero `vscode` imports), and `src/webview/` (dark-only React SPA communicating exclusively via typed `postMessage` contracts). Antigravity local IPC/Connect-RPC constants (`ideName: 'antigravity'`, `com.google.antigravity`, `.gemini/antigravity`) remain isolated in extension services.
- **Error Handling & Logging:** Typed `AntigravityClientError` codes (`not_running`, `no_csrf_token`, `no_listening_port`, `probe_failed`, `connection_refused`, `auth_failed`, `timeout`, `http_error`, `invalid_response`), secret-safe error messages (never leaking CSRF tokens), and structured timestamped logging to the `AIStatus for Antigravity` VS Code Output Channel.
- **Testing Conventions:** Vitest unit and SSR component tests under `tests/*.test.ts` (mocking `vscode` via `vi.mock('vscode', ...)` and rendering React components via `react-dom/server` `renderToStaticMarkup`); `tests/antigravityClient.test.ts` includes real local loopback HTTP transport tests.

## Verification Commands

- **Build:** `npm run build` (`npm run build:extension && npm run build:webview`)
- **Typecheck:** `npm run typecheck` (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.webview.json --noEmit`)
- **Lint:** `npm run lint` (`eslint .`)
- **Test:** `npm test` (`vitest run`)

## Findings

- **[High]** `Release Hygiene (.gitignore / .vscodeignore)`: Neither `.gitignore` nor `.vscodeignore` currently excludes `.env`, `.env.*`, `*.pem`, `*.key`, or `*.p12`, and `.vscodeignore` omits `**/*.map` (allowing `dist/extension.js.map` into `.vsix`) and uses root-only `.DS_Store` / `*.log` / `*.vsix` globs (`.gitignore`, `.vscodeignore`).
- **[High]** `License Compliance (THIRD_PARTY_NOTICES.md)`: The OFL-1.1 disclaimer (`THIRD_PARTY_NOTICES.md:105-107`) and ISC disclaimer (`THIRD_PARTY_NOTICES.md:250-252`) contain slightly altered wording vs. upstream `node_modules/` licenses, and `react`/`react-dom` link to `github.com/react/react` instead of `github.com/facebook/react`.
- **[Medium]** `Packaging Script (package.json)`: Missing `"vscode:prepublish": "npm run build"` and `--no-dependencies` in `"package"` (`package.json:238-248`), and `@vscode/vsce` is invoked via unpinned `npx`.
- **[Low]** `Version-Bump Test Coupling (tests/rebrandManifest.test.ts)`: `expect(pkg.version).toBe('0.1.9')` (`tests/rebrandManifest.test.ts:42`) will fail when `scripts/build-and-install.sh` bumps the patch version unless relaxed to a semver regex.

## Notes & Decisions

- **Project Name:** `AIStatus for Antigravity` (`aistatus-for-antigravity`, formerly `antigravity-helper` — rebranded in Phase 17 for trademark safety).
- **Core Capabilities (High-Level):**
  - List remaining daily and weekly Antigravity quota limits.
  - Listen to Antigravity status updates.
  - List status items / thoughts ("thinks"), trigger sound playback, and send notifications.
- **Reference Repository Rule (Strict):**
  - You MAY inspect `https://github.com/Winlentia/antigravity-panel` for **Antigravity connection mechanisms and backend/data logic only**.
  - **NEVER** inspect, copy, or draw inspiration from `antigravity-panel` for **UI, layout, or theme** implementation.
- Detailed feature specifications will be provided by the user later (via `/winai-spec`).
