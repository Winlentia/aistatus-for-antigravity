# Phase 08: VSIX Build, Version Bump & Terminal Install Script

- **Status:** Completed
- **Prerequisites:** Phase 01

## Overview & Goals

Provide a fast, reliable one-command terminal workflow (`scripts/build-and-install.sh`, exposed via an npm script alias) to bump the extension version, build and package a lean `.vsix` archive into `production-builds/`, and install the newly built `.vsix` directly into VS Code (or Antigravity IDE) from the terminal:

1. **Automated SemVer Bump (No Git Commit/Tag):**
   - Defaults to bumping `patch` (`0.1.0` → `0.1.1`) in `package.json` and `package-lock.json` via `npm version <bump> --no-git-tag-version`.
   - Supports optional positional/flag bump types: `patch` (default), `minor`, `major`, or `--no-bump` / `none` (repackage current version).
   - Automatically rolls back `package.json` and `package-lock.json` version changes if the build or `.vsix` packaging step fails before producing a valid archive.
2. **Lean `.vsix` Packaging into `production-builds/`:**
   - Adds a `.vscodeignore` file so `@vscode/vsce package` only includes runtime artifacts (`dist/`, `media/`, `package.json`, and docs if present) and excludes `src/`, `tests/`, `winai/`, `scripts/`, `production-builds/`, `node_modules/`, and config files.
   - Creates `production-builds/` if missing and writes each packaged release to `production-builds/antigravity-helper-<version>.vsix`, keeping versioned builds organized out of the repository root.
   - Runs `npm run build` before packaging; supports an optional `--check` flag to also run `npm run typecheck`, `npm run lint`, and `npm test` prior to packaging.
3. **Terminal Installation into VS Code / Antigravity:**
   - Installs the generated `.vsix` via `<cli> --install-extension "<vsix-path>" --force`.
   - Defaults to the `code` CLI, supports `--cli <code|antigravity|<custom-bin>>` (or `VSCODE_CLI` env var), and automatically falls back to `antigravity` if `code` is not found in `PATH` (when no explicit `--cli` was forced).
   - Supports `--no-install` (build and package into `production-builds/` only) and `--help` / `-h` usage output.

**Non-Goals:**
- No automatic `git commit`, `git tag`, or `git push`.
- No publishing to the Visual Studio Marketplace (`vsce publish`) or Open VSX.
- No UI changes to the extension sidebar or `winai/DESIGN.md`.

## Reference Images

- None

## Technical Specification

### Architecture & Design

- **Shell Script (`scripts/build-and-install.sh`):**
  - Uses `#!/usr/bin/env bash` with `set -euo pipefail`.
  - Resolves `ROOT_DIR` relative to the script's own path (`cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd`) so it works regardless of the caller's current working directory.
  - **CLI Interface:**
    ```text
    Usage: ./scripts/build-and-install.sh [patch|minor|major|none] [options]

    Options:
      --no-bump            Do not increment version (same as passing 'none')
      --check              Run typecheck, lint, and test before building
      --cli <binary>       Editor CLI to install with (default: code, fallback: antigravity)
      --no-install         Build and package .vsix only; skip editor installation
      -h, --help           Show help message and exit
    ```
  - **Execution Flow:**
    1. Parse arguments and validate bump mode (`patch`, `minor`, `major`, `none`) and flags; exit with non-zero status and usage hint on unknown arguments.
    2. Resolve editor CLI binary (unless `--no-install` is set):
       - If `--cli <bin>` or `VSCODE_CLI` is explicitly provided, verify `command -v "$EDITOR_CLI"` exists; otherwise print a clear actionable error and exit `1` **before** bumping the version.
       - Otherwise, prefer `code`, falling back to `antigravity`; if neither is in `PATH`, fail cleanly before bumping the version.
    3. Verify `node` and `npm` are available in `PATH`.
    4. Capture `PREV_VERSION` from `package.json` (via `node -p "require('./package.json').version"`) and set up an `ERR` / cleanup rollback handler that restores `package.json` and `package-lock.json` (using `npm version "$PREV_VERSION" --no-git-tag-version --allow-same-version`) if a version bump occurred and a subsequent step fails before packaging completes.
    5. If `--check` is enabled, run `npm run typecheck`, `npm run lint`, and `npm test` (before bumping the version so failed checks leave `package.json` untouched).
    6. Bump version (unless `none` / `--no-bump`):
       - Run `npm version "$BUMP_TYPE" --no-git-tag-version`.
       - Read `NEW_VERSION` and `PKG_NAME` from `package.json`.
    7. Run `npm run build` (`build:extension` + `build:webview`).
    8. Ensure `production-builds/` directory exists (`mkdir -p "$ROOT_DIR/production-builds"`).
    9. Package `.vsix` non-interactively into `production-builds/${PKG_NAME}-${NEW_VERSION}.vsix`:
       - Run `npx --yes @vscode/vsce package --no-dependencies --allow-missing-repository -o "$VSIX_PATH"`.
       - Verify `$VSIX_PATH` exists and is non-empty.
       - Disarm the version rollback handler once the `.vsix` is created.
    10. Unless `--no-install` is set, run `"$EDITOR_CLI" --install-extension "$VSIX_PATH" --force`.
    11. Print a concise summary showing previous → new version, `.vsix` output path & file size, and installation target (reminding the user to run `Developer: Reload Window` if the extension was already loaded).

- **Packaging Hygiene (`.vscodeignore`):**
  - Exclude development and planning files so the `.vsix` contains only what VS Code needs at runtime:
    - Exclude: `src/**`, `tests/**`, `winai/**`, `scripts/**`, `production-builds/**`, `node_modules/**`, `.git/**`, `.gitignore`, `.vscode/**`, `.vscode-test/**`, `coverage/**`, `*.vsix`, `*.log`, `.DS_Store`, `tsconfig*.json`, `esbuild.config.mjs`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.mjs`, `package-lock.json`.
    - Keep: `package.json`, `dist/**`, `media/**`, `README.md` (if present), `LICENSE` (if present).

- **NPM Script Alias (`package.json`):**
  - Add `"install:local": "bash ./scripts/build-and-install.sh"` (or `"build:install"`) to `package.json` `scripts` so users can also invoke `npm run build:install` or `npm run build:install -- minor --cli antigravity`.

- **Git Ignore Hygiene (`.gitignore`):**
  - Ensure `production-builds/` is listed in `.gitignore` (alongside existing `*.vsix`) so built archives in `production-builds/` are never accidentally committed.

### Files to Create / Modify

- `scripts/build-and-install.sh` — Create executable (`chmod +x`) bash script implementing argument parsing, preflight checks, version bump with failure rollback, build, `.vsix` packaging into `production-builds/`, and terminal installation.
- `.vscodeignore` — Create packaging ignore rules so `.vsix` archives contain only `dist/`, `media/`, and extension manifest metadata.
- `.gitignore` — Add `production-builds/` entry so local production `.vsix` builds remain untracked.
- `package.json` — Add `"build:install": "bash ./scripts/build-and-install.sh"` script entry.
- `tests/buildInstallScript.test.ts` — Add Vitest tests verifying script argument parsing (`--help`, invalid args, missing CLI preflight failure without mutating `package.json`, `--no-bump --no-install` dry/package behavior with stubbed tools or temp workspace) and `.vscodeignore` coverage.

### Edge Cases & Constraints

- **Non-Interactive Packaging:** `@vscode/vsce package` may prompt interactively if `repository` is missing in `package.json` or if `npx` needs to fetch `@vscode/vsce`. Passing `npx --yes @vscode/vsce package --no-dependencies --allow-missing-repository` prevents hangs in terminal automation. (Note: if `vsce` still warns/prompts about a missing `README.md`, handle it cleanly or verify non-interactive behavior during execution.)
- **Rollback on Failure:** If `npm run build` or `vsce package` fails after `npm version` ran, restore `PREV_VERSION` in `package.json` / `package-lock.json` so failed builds do not burn version numbers.
- **Preflight Before Bump:** Validate CLI flags, `--check` suite, and editor CLI availability **before** mutating `package.json` so early failures leave the workspace clean.
- **Whitespace-Safe Paths:** Always quote `"$ROOT_DIR"`, `"$VSIX_PATH"`, and `"$EDITOR_CLI"` in bash commands so workspace paths with spaces work reliably.
- **macOS Bash Compatibility:** macOS ships Bash 3.2 at `/bin/bash`; avoid Bash 4+ only features (like associative arrays or `${var,,}`) so the script runs cleanly with default macOS `bash`.
- **Clean Packaging Verification:** Verify `vsce ls` (or unzip listing of the `.vsix`) confirms `dist/extension.js`, `dist/webview/`, and `media/antigravity-helper-icon.svg` are included while `src/`, `tests/`, `winai/`, and `production-builds/` are excluded.

## Tasks

- [x] Create `.vscodeignore` excluding `src/`, `tests/`, `winai/`, `scripts/`, `production-builds/`, `node_modules/`, and build/test config files while keeping `dist/`, `media/`, and `package.json`.
- [x] Update `.gitignore` to include `production-builds/`.
- [x] Create `scripts/build-and-install.sh` (Bash 3.2+ compatible, `chmod +x`) supporting `[patch|minor|major|none]`, `--no-bump`, `--check`, `--cli <binary>` (default `code`, fallback `antigravity`), `--no-install`, and `-h`/`--help`, with preflight validation, rollback on failure, build, non-interactive `.vsix` packaging into `production-builds/`, and terminal installation.
- [x] Add `"build:install": "bash ./scripts/build-and-install.sh"` script alias to `package.json`.
- [x] Add unit/integration tests in `tests/buildInstallScript.test.ts` validating `--help`, invalid argument handling, missing `--cli` preflight rejection without mutating `package.json`, `bash -n` syntax validity, and `.vscodeignore` rules.
- [x] Run a real smoke verification of `./scripts/build-and-install.sh --no-bump --no-install` (confirming `production-builds/antigravity-helper-<version>.vsix` is created cleanly and contains expected bundled files without `src/` or `winai/`), then verify full build/typecheck/lint/test suite.

## Verification Criteria

- **Automated Checks:**
  - `bash -n scripts/build-and-install.sh`
  - `npm run build`
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
- **Acceptance Checks:**
  - Running `./scripts/build-and-install.sh --help` prints usage and exits `0` without modifying `package.json`.
  - Running `./scripts/build-and-install.sh --no-bump --no-install` builds the extension and creates `production-builds/antigravity-helper-<version>.vsix` without errors or interactive prompts.
  - Inspecting the generated `.vsix` archive confirms `extension/dist/extension.js`, `extension/dist/webview/`, and `extension/media/antigravity-helper-icon.svg` are present, while `src/`, `tests/`, `winai/`, and `production-builds/` are excluded.
  - Running `./scripts/build-and-install.sh` (or with `minor` / `major` / `--cli antigravity`) increments `package.json` version, writes the versioned `.vsix` into `production-builds/`, and invokes `<cli> --install-extension <vsix> --force`.

## Verification Results

- `bash -n scripts/build-and-install.sh` — **Passed** (exit 0)
- `npm run build` (via `./scripts/build-and-install.sh --no-bump --no-install`) — **Passed** (`dist/extension.js` 134.3kb, `dist/webview/` built cleanly)
- `./scripts/build-and-install.sh --no-bump --no-install` — **Passed** (non-interactive packaging via `printf 'y\ny\ny\n' | npx --yes @vscode/vsce package --no-dependencies --allow-missing-repository`, produced `production-builds/antigravity-helper-0.1.0.vsix`, 53 files / 709.48 KB; confirmed `package.json`, `dist/extension.js`, `dist/webview/`, and `media/antigravity-helper-icon.svg` included and `src/`, `tests/`, `winai/`, `scripts/`, `production-builds/`, `node_modules/` excluded)
- `npm run typecheck` — **Passed** (exit 0)
- `npm run lint` — **Passed** (exit 0)
- `npm test` — **Passed** (19/19 test files, 304/304 tests including 13/13 in `tests/buildInstallScript.test.ts`)
