# Phase 17: Full Rebrand to `AIStatus for Antigravity` (`aistatus-for-antigravity`)

- **Status:** Completed
- **Prerequisites:** Phase 16

## Overview & Goals

Rename the entire extension from `antigravity-helper` / `Antigravity Helper` / `antigravityHelper.*` to the trademark-safe brand **`AIStatus for Antigravity`** (`aistatus-for-antigravity`) with clean `aiStatus.*` internal identifiers so the extension leads with its own distinct brand name and uses `for Antigravity` strictly referentially (compliant with Google Trademark Guidelines and VS Code Marketplace / Open VSX naming rules).

**Goals:**
1. Rename manifest identifiers in `package.json`:
   - `"name": "aistatus-for-antigravity"`
   - `"displayName": "AIStatus for Antigravity"`
   - Activity Bar container ID `aiStatus`, title `AIStatus for Antigravity`, icon `media/aistatus-icon.svg`
   - Sidebar view ID `aiStatus.sidebarView`, view name `AIStatus`
   - Commands: `aiStatus.refresh`, `aiStatus.openSettings`, `aiStatus.testSound`, `aiStatus.selectPreviewFile`, `aiStatus.pinPreviewFile` (category: `AIStatus for Antigravity`)
   - Configuration section & keys: `aiStatus.*` (all 17 properties, configuration title `AIStatus for Antigravity`, deprecation copy updated to `AIStatus for Antigravity`)
2. Replace `media/antigravity-helper-icon.svg` with `media/aistatus-icon.svg` featuring a clean monochrome `ai` monogram matching the existing rounded-square Activity Bar style (`viewBox="0 0 24 24"`, `stroke="currentColor"`).
3. Update all Extension Host references:
   - `CONFIG_SECTION = 'aiStatus'` in `src/extension/services/settingsService.ts`
   - `viewType = 'aiStatus.sidebarView'` and HTML `<title>AIStatus</title>` in `src/extension/sidebarProvider.ts`
   - `FOCUS_SIDEBAR_COMMAND = 'aiStatus.sidebarView.focus'`, status bar item name `AIStatus Quota`, tooltip headers `**AIStatus for Antigravity**`, and footer `_Click to open AIStatus sidebar_` in `src/extension/services/statusBarController.ts`
   - `MD_PREVIEW_STATE_KEY = 'aiStatus.mdPreviewState'` in `src/extension/services/mdPreviewService.ts`
   - `NOTIFICATION_TITLE = 'AIStatus for Antigravity'` in `src/extension/services/alertDispatcher.ts`
   - `FALLBACK_TITLE = 'AIStatus for Antigravity'` in `src/extension/services/nativeNotificationService.ts`
   - Output channel `'AIStatus for Antigravity'` and all `registerCommand('aiStatus.*')` calls in `src/extension/extension.ts`
4. Update Webview branding:
   - `HeaderBar.tsx`: update badge monogram from `ag` to `ai` and header brand label from `antigravity-helper` to `AIStatus`.
   - `src/webview/index.html`: `<title>AIStatus</title>`.
   - Update stale comments in `src/webview/components/ui/ToggleSwitch.tsx` and `src/webview/hooks/themeModeUtils.ts`.
5. Update all unit tests and `winai/design/DesignSystem.md` / `winai/design/StyleGuideDarkTheme.md` naming references so `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` pass with zero leftover `antigravityHelper` / `antigravity-helper` / `Antigravity Helper` strings in `src/`, `tests/`, or `package.json`.

**Non-Goals:**
- Changing any Antigravity IPC/ConnectRPC protocol metadata (`ideName: 'antigravity'`, `extensionName: 'antigravity'`, `com.google.antigravity`, `~/.gemini/antigravity/*`, `ANTIGRAVITY_*` env vars) — those MUST remain intact because they communicate with Google Antigravity's local runtime.
- Adding `LICENSE`, `README.md`, `.gitignore`, or the 128×128 PNG Marketplace icon (handled in Phase 18).
- Bumping the extension version (keep `0.1.9` until release).

## Reference Images

- `../ref-image/ui-dark-reference.png` — Keep the exact dark-only header layout, 24×24 neutral rounded badge (`#2A2A2F` surface, `rgba(255,255,255,0.08)` border, `#E4E1E6` bold mono ink), and `13px` bold header title; only the monogram text changes (`ag` → `ai`) and title changes (`antigravity-helper` → `AIStatus`).

## Technical Specification

### Naming Mapping Table

| Area | Old Value | New Value |
|---|---|---|
| Package `name` | `antigravity-helper` | `aistatus-for-antigravity` |
| `displayName` | `Antigravity Helper` | `AIStatus for Antigravity` |
| View container ID | `antigravityHelper` | `aiStatus` |
| View container title | `Antigravity Helper` | `AIStatus for Antigravity` |
| Activity Bar SVG | `media/antigravity-helper-icon.svg` (`ag`) | `media/aistatus-icon.svg` (`ai`) |
| Sidebar view ID | `antigravityHelper.sidebarView` | `aiStatus.sidebarView` |
| Sidebar view name | `antigravity-helper` | `AIStatus` |
| Command prefix | `antigravityHelper.*` | `aiStatus.*` |
| Command category | `Antigravity Helper` | `AIStatus for Antigravity` |
| Config section | `antigravityHelper` | `aiStatus` |
| Config title | `Antigravity Helper` | `AIStatus for Antigravity` |
| Workspace state key | `antigravityHelper.mdPreviewState` | `aiStatus.mdPreviewState` |
| Output channel | `Antigravity Helper` | `AIStatus for Antigravity` |
| Notification title | `Antigravity Helper` | `AIStatus for Antigravity` |
| Status bar item name | `Antigravity Helper Quota` | `AIStatus Quota` |
| Status bar tooltip title | `**Antigravity Helper**` | `**AIStatus for Antigravity**` |
| Status bar tooltip footer | `_Click to open Antigravity Helper sidebar_` | `_Click to open AIStatus sidebar_` |
| Webview `<title>` | `antigravity-helper` | `AIStatus` |
| `HeaderBar` badge | `ag` | `ai` |
| `HeaderBar` label | `antigravity-helper` | `AIStatus` |

### Files to Create, Rename, or Modify

- **Manifest & Assets:**
  - Modify `package.json`
  - Create `media/aistatus-icon.svg` and remove `media/antigravity-helper-icon.svg`
- **Extension Host:**
  - Modify `src/extension/extension.ts`
  - Modify `src/extension/sidebarProvider.ts`
  - Modify `src/extension/services/settingsService.ts`
  - Modify `src/extension/services/statusBarController.ts`
  - Modify `src/extension/services/mdPreviewService.ts`
  - Modify `src/extension/services/alertDispatcher.ts`
  - Modify `src/extension/services/nativeNotificationService.ts`
- **Webview:**
  - Modify `src/webview/index.html`
  - Modify `src/webview/components/HeaderBar.tsx`
  - Modify `src/webview/components/ui/ToggleSwitch.tsx` (comment)
  - Modify `src/webview/hooks/themeModeUtils.ts` (comment)
- **Tests:**
  - Modify `tests/alertDispatcher.test.ts`
  - Modify `tests/nativeNotificationService.test.ts`
  - Modify `tests/statusBarController.test.ts`
  - Modify `tests/telemetryCards.test.ts`
  - Modify `tests/uiPrimitives.test.ts`
  - Modify `tests/buildInstallScript.test.ts`
  - Modify `tests/sidebarProviderMdPreview.test.ts`
  - Modify `tests/activityListener.test.ts` (optional fixture path cleanup for consistency)
- **Design Docs:**
  - Modify `winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md` (update extension name & `ai` badge reference)

### Edge Cases & Constraints
- Do **not** alter `ANTIGRAVITY_APP_DATA_DIR`, `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`, `x-antigravity-csrf-token`, `com.google.antigravity`, `~/.gemini/antigravity`, or `ideName: 'antigravity'` — these are Google Antigravity runtime constants.
- Verify `scripts/build-and-install.sh` dynamically reads `name` from `package.json` (so it outputs `production-builds/aistatus-for-antigravity-<version>.vsix` with no hardcoded old name).
- Ensure `vscode.commands.executeCommand('workbench.action.openSettings', 'aiStatus')` (or `@ext:winlentia.aistatus-for-antigravity`) in `extension.ts` opens the renamed settings section cleanly.

## Tasks

- [x] Update `package.json` with `name: "aistatus-for-antigravity"`, `displayName: "AIStatus for Antigravity"`, `aiStatus` view container, `aiStatus.sidebarView`, `aiStatus.*` commands/menus/configuration properties, and `media/aistatus-icon.svg`.
- [x] Create monochrome `media/aistatus-icon.svg` with the `ai` rounded-square monogram and delete `media/antigravity-helper-icon.svg`.
- [x] Update Extension Host identifiers and user-facing titles in `src/extension/extension.ts`, `src/extension/sidebarProvider.ts`, `src/extension/services/settingsService.ts`, `src/extension/services/statusBarController.ts`, `src/extension/services/mdPreviewService.ts`, `src/extension/services/alertDispatcher.ts`, and `src/extension/services/nativeNotificationService.ts`.
- [x] Update Webview branding (`ai` badge, `AIStatus` header label, `<title>AIStatus</title>`, and comments) in `src/webview/components/HeaderBar.tsx`, `src/webview/index.html`, `src/webview/components/ui/ToggleSwitch.tsx`, and `src/webview/hooks/themeModeUtils.ts`.
- [x] Update all affected unit tests (`tests/alertDispatcher.test.ts`, `tests/nativeNotificationService.test.ts`, `tests/statusBarController.test.ts`, `tests/telemetryCards.test.ts`, `tests/uiPrimitives.test.ts`, `tests/buildInstallScript.test.ts`, `tests/sidebarProviderMdPreview.test.ts`, `tests/activityListener.test.ts`) to assert the new `AIStatus` / `aiStatus.*` / `aistatus-for-antigravity` identifiers.
- [x] Update design documentation (`winai/design/DesignSystem.md` and `winai/design/StyleGuideDarkTheme.md`) to reflect the `AIStatus for Antigravity` brand and `ai` header badge.
- [x] Run a grep audit across `src/`, `tests/`, `scripts/`, and `package.json` to confirm zero leftover `antigravityHelper`, `antigravity-helper`, or `Antigravity Helper` references, then run full verification (`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`).

## Verification Criteria

- `npm run typecheck` passes with 0 errors.
- `npm run lint` passes with 0 errors/warnings.
- `npm test` passes all unit tests.
- `npm run build` succeeds and bundles `dist/extension.js` and `dist/webview/`.
- `grep -rni "antigravityhelper\|antigravity-helper\|antigravity helper" src/ tests/ scripts/ package.json` returns 0 matches.
- Antigravity runtime constants (`ideName: 'antigravity'`, `com.google.antigravity`, `.gemini/antigravity`) remain intact and covered by existing tests.

## Verification Results

- `grep -rni "antigravityhelper\|antigravity-helper\|antigravity helper" src/ tests/ scripts/ package.json`: **PASS** (0 matches)
- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors/warnings)
- `npm test`: **PASS** (26/26 test files, 518/518 tests passed; loopback transport suite in `tests/antigravityClient.test.ts` verified with 49/49 passing)
- `npm run build`: **PASS** (`dist/extension.js` 251.1kb + `dist/webview/` bundled cleanly)
