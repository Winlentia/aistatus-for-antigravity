# Phase 18: Legal Compliance, Licensing & Publish Prep (GitHub, VS Code Marketplace & Open VSX)

- **Status:** Completed
- **Prerequisites:** Phase 17

## Overview & Goals

Prepare `AIStatus for Antigravity` (`aistatus-for-antigravity`) for clean, legally compliant public release across **GitHub**, **Visual Studio Code Marketplace**, and **Open VSX Registry** (used by Antigravity IDE).

**Goals:**
1. Add standard **MIT** licensing (`LICENSE` with `Copyright (c) 2026 Winlentia` + `"license": "MIT"` in `package.json`).
2. Add `THIRD_PARTY_NOTICES.md` with full license/copyright notices for all bundled runtime dependencies—specifically complying with **OFL-1.1** for bundled fonts (`@fontsource/nunito-sans`, `@fontsource/red-hat-mono`) and **MIT/ISC** runtime packages (`react`, `react-dom`, `react-markdown`, `remark-gfm`, `lucide-react`).
3. Create a clear, Marketplace-ready `README.md` and `CHANGELOG.md` containing:
   - Feature overview, requirements, installation (VS Code Marketplace, Open VSX / Antigravity IDE, `.vsix`), and configuration table (`aiStatus.*`).
   - **Privacy & Security** disclosure documenting that the extension is 100% local, read-only, makes zero external network requests, explains why local process/file reads (`127.0.0.1`, `~/.gemini/antigravity/{daemon,brain}`, `ps`/`lsof`/`osascript`) exist, and never touches OAuth tokens.
   - **Disclaimer / Trademark Notice**: explicit non-affiliation with Google LLC and attribution that *Google Antigravity™ is a trademark of Google LLC*.
   - **Acknowledgments**: credit to `n2ns/antigravity-panel` (Apache-2.0) for connection discovery research/inspiration.
4. Generate a crisp **128×128 PNG** Marketplace icon (`media/icon.png`) matching the `AIStatus` dark-mode charcoal + cyan aesthetic (required because `vsce` blocks SVG top-level icons).
5. Complete `package.json` Marketplace & Open VSX metadata (`license`, `icon`, `repository`, `homepage`, `bugs`, `keywords`, `categories`, `galleryBanner`) and verify `.vscodeignore` packages all required legal/storefront files (`LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `CHANGELOG.md`, `media/icon.png`, `media/aistatus-icon.svg`, `dist/`).
6. Add `.gitignore` excluding `node_modules/`, `dist/`, `production-builds/`, `*.vsix`, `winai/`, `coverage/`, `*.log`, and `.DS_Store` so private planning docs, `winai/ref-image/` screenshots, and `.vsix` binaries are never committed to GitHub.
7. Validate `.vsix` packaging (`npx @vscode/vsce ls` and dry-run packaging) so the archive passes VS Code Marketplace and Open VSX manifest checks cleanly.

**Non-Goals:**
- Automatically running `git init`, `git commit`, `git push`, `vsce publish`, or `ovsx publish` (left to the user after reviewing the final repo and registering publisher tokens).
- Changing runtime application logic or UI components.

## Reference Images

- None (Marketplace `media/icon.png` follows the dark palette in `winai/design/DesignSystem.md`: `#131316` / `#1F1F22` charcoal background, `#8ED5FF` / `#38BDF8` Sky Cyan accent, `#E4E1E6` crisp `ai` monogram).

## Technical Specification

### 1. `LICENSE` (Root)
- Standard OSI **MIT License** text with:
  ```text
  Copyright (c) 2026 Winlentia
  ```

### 2. `THIRD_PARTY_NOTICES.md` (Root)
- Extract exact copyright lines and license texts from `node_modules/` for every bundled runtime dependency:
  - `@fontsource/nunito-sans` — **OFL-1.1** (include full SIL Open Font License 1.1 text + copyright notice)
  - `@fontsource/red-hat-mono` — **OFL-1.1** (include copyright notice + OFL-1.1 reference)
  - `react` & `react-dom` — **MIT**
  - `react-markdown` & `remark-gfm` — **MIT**
  - `lucide-react` — **ISC**
- Include an Acknowledgments note referencing `n2ns/antigravity-panel` (Apache-2.0) as protocol/connection discovery inspiration.

### 3. `README.md` & `CHANGELOG.md` (Root)
- `README.md` sections:
  1. Title & concise tagline (`AIStatus for Antigravity`)
  2. Features (Quota Limits for Gemini & Claude, Active Chat Context & Switcher, Live Activity & Thinks + Subagents, Split Sound Alerts & macOS Native Notifications, Active Project MD Previewer)
  3. Installation (Open VSX / Antigravity IDE, VS Code Marketplace, manual `.vsix`)
  4. Configuration (`aiStatus.*` key summary)
  5. **Privacy & Security** (100% local `127.0.0.1` loopback, read-only, zero telemetry, zero OAuth/credential access, transparent explanation of local daemon/brain reads and OS notification commands)
  6. **Acknowledgments** (`n2ns/antigravity-panel`)
  7. **Disclaimer & Trademarks** (*"Unofficial community extension. Not affiliated with, endorsed by, or sponsored by Google LLC. Google Antigravity™ is a trademark of Google LLC."*)
  8. **License** (`MIT` + link to `THIRD_PARTY_NOTICES.md`)
- Note: Do **not** embed relative SVG images in `README.md` (blocked by `vsce`).
- `CHANGELOG.md`: Keep-a-Changelog format summarizing `0.1.9` (initial public release prep under `AIStatus for Antigravity`).

### 4. Marketplace PNG Icon (`media/icon.png`)
- Generate a clean 128×128 (or 256×256) PNG at `media/icon.png` with dark charcoal rounded tile (`#131316` / `#1F1F22`), subtle cyan accent ring (`#38BDF8` / `#8ED5FF`), and crisp `ai` monogram matching `media/aistatus-icon.svg`.
- Verify PNG dimensions and non-zero file size (and confirm it is a valid PNG, not an SVG).

### 5. `package.json` Publishing Metadata
- Add/update top-level fields:
  ```json
  "license": "MIT",
  "icon": "media/icon.png",
  "galleryBanner": {
    "color": "#131316",
    "theme": "dark"
  },
  "categories": [
    "AI",
    "Visualization",
    "Other"
  ],
  "keywords": [
    "antigravity",
    "ai",
    "quota",
    "monitor",
    "telemetry",
    "notifications",
    "status",
    "gemini",
    "claude"
  ],
  "repository": {
    "type": "git",
    "url": "https://github.com/Winlentia/aistatus-for-antigravity.git"
  },
  "homepage": "https://github.com/Winlentia/aistatus-for-antigravity#readme",
  "bugs": {
    "url": "https://github.com/Winlentia/aistatus-for-antigravity/issues"
  }
  ```
- Update `description` to clearly describe the extension and note compatibility (`Compact dark-mode sidebar companion for Antigravity: daily & weekly quota limits, active chat context, live activity thinks, sound/desktop alerts, and MD previewer.`).

### 6. `.gitignore` & `.vscodeignore`
- Create `.gitignore`:
  ```gitignore
  node_modules/
  dist/
  production-builds/
  coverage/
  *.vsix
  *.log
  .DS_Store
  winai/
  ```
- Verify `.vscodeignore` excludes dev/test/build-meta files while **keeping**:
  - `package.json`
  - `LICENSE`
  - `THIRD_PARTY_NOTICES.md`
  - `README.md`
  - `CHANGELOG.md`
  - `media/icon.png`
  - `media/aistatus-icon.svg`
  - `dist/**`

### Files to Create or Modify
- Create `LICENSE`
- Create `THIRD_PARTY_NOTICES.md`
- Create `README.md`
- Create `CHANGELOG.md`
- Create `.gitignore`
- Create `media/icon.png`
- Modify `package.json`
- Verify/update `.vscodeignore` if needed

## Tasks

- [x] Create root `LICENSE` with the MIT License and `Copyright (c) 2026 Winlentia`.
- [x] Create root `THIRD_PARTY_NOTICES.md` with accurate copyright and license notices (including full OFL-1.1 text for `@fontsource/nunito-sans` & `@fontsource/red-hat-mono`, MIT/ISC notices for React/Markdown/Lucide runtime dependencies, and acknowledgment of `n2ns/antigravity-panel`).
- [x] Create root `README.md` with feature overview, VS Code Marketplace & Open VSX / Antigravity IDE installation guide, `aiStatus.*` settings summary, local-only Privacy & Security disclosure, `n2ns/antigravity-panel` acknowledgment, and Google Antigravity™ non-affiliation/trademark disclaimer (no SVG images).
- [x] Create root `CHANGELOG.md` documenting the initial `AIStatus for Antigravity` release.
- [x] Generate a 128×128 (or 256×256) dark-themed PNG Marketplace icon at `media/icon.png` and verify valid PNG format and dimensions.
- [x] Update `package.json` with `"license": "MIT"`, `"icon": "media/icon.png"`, `"galleryBanner"`, `"categories"`, `"keywords"`, `"repository"`, `"homepage"`, `"bugs"`, and polished `"description"`.
- [x] Create `.gitignore` excluding `node_modules/`, `dist/`, `production-builds/`, `coverage/`, `*.vsix`, `*.log`, `.DS_Store`, and `winai/`, and verify `.vscodeignore` preserves all required package/legal files.
- [x] Run full verification (`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`) and validate `.vsix` contents (`npx @vscode/vsce ls` or dry-run package check) to confirm `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `CHANGELOG.md`, `media/icon.png`, `media/aistatus-icon.svg`, and `dist/**` are bundled with zero errors or missing-field warnings.

## Verification Criteria

- `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` all pass with 0 errors.
- `package.json` contains valid SPDX `"license": "MIT"`, `"icon": "media/icon.png"`, `"repository"`, `"homepage"`, `"bugs"`, `"categories"`, and `"keywords"`.
- `media/icon.png` is a valid PNG file (≥ 128×128 px).
- `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `CHANGELOG.md`, and `.gitignore` exist in the workspace root; `.gitignore` ignores `winai/` and `production-builds/`.
- `vsce` file list / packaging check confirms all legal & storefront files are included in the `.vsix` and `winai/`, `src/`, `tests/`, and `node_modules/` are excluded.

## Verification Results

- `npm run typecheck`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors/warnings)
- `npm test`: **PASS** (27/27 test files, 522/522 tests passed; loopback transport suite `tests/antigravityClient.test.ts` verified 49/49 passing)
- `npm run build`: **PASS** (`dist/extension.js` 251.1kb + `dist/webview/` bundled cleanly)
- `media/icon.png`: **PASS** (`PNG image data, 256 x 256, 8-bit/color RGBA`, 12,445 bytes)
- `npx --yes @vscode/vsce ls` & dry-run `npx --yes @vscode/vsce package`: **PASS** (58 files, 800.99 KB; zero warnings/errors; includes `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `CHANGELOG.md`, `package.json`, `media/icon.png`, `media/aistatus-icon.svg`, `dist/**`; excludes `winai/`, `src/`, `tests/`, `node_modules/`, `scripts/`, `production-builds/`)
