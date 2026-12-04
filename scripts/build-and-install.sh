#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"

BUMP_TYPE="patch"
BUMP_SET=0
NO_BUMP_FLAG=0
RUN_CHECK=0
NO_INSTALL=0
CLI_EXPLICIT=0
EDITOR_CLI=""

PREV_VERSION=""
PKG_NAME=""
BUMPED=0

usage() {
  cat <<'EOF'
Usage: ./scripts/build-and-install.sh [patch|minor|major|none] [options]

Options:
  --no-bump            Do not increment version (same as passing 'none')
  --check              Run typecheck, lint, and test before building
  --cli <binary>       Editor CLI to install with (default: antigravity / antigravity-ide, fallback: code)
  --no-install         Build and package .vsix only; skip editor installation
  -h, --help           Show help message and exit
EOF
}

cleanup_on_exit() {
  local rc=$?
  if [ "$rc" -ne 0 ] && [ "${BUMPED:-0}" -eq 1 ]; then
    echo "Warning: Build or packaging failed (exit code $rc). Rolling back package.json version to $PREV_VERSION..." >&2
    npm version "$PREV_VERSION" --no-git-tag-version --allow-same-version >/dev/null 2>&1 || true
    BUMPED=0
  fi
  exit "$rc"
}

trap 'exit 130' INT
trap 'exit 143' TERM
trap cleanup_on_exit EXIT

while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    patch|minor|major|none)
      if [ "$BUMP_SET" -eq 1 ]; then
        echo "Error: Multiple version bump arguments provided ('$BUMP_TYPE' and '$1')." >&2
        usage >&2
        exit 1
      fi
      if [ "$NO_BUMP_FLAG" -eq 1 ] && [ "$1" != "none" ]; then
        echo "Error: Cannot combine --no-bump with '$1'." >&2
        usage >&2
        exit 1
      fi
      BUMP_TYPE="$1"
      BUMP_SET=1
      shift
      ;;
    --no-bump)
      if [ "$BUMP_SET" -eq 1 ] && [ "$BUMP_TYPE" != "none" ]; then
        echo "Error: Cannot combine '$BUMP_TYPE' with --no-bump." >&2
        usage >&2
        exit 1
      fi
      BUMP_TYPE="none"
      NO_BUMP_FLAG=1
      shift
      ;;
    --check)
      RUN_CHECK=1
      shift
      ;;
    --no-install)
      NO_INSTALL=1
      shift
      ;;
    --cli)
      if [ $# -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Error: --cli requires a binary name." >&2
        usage >&2
        exit 1
      fi
      case "$2" in
        -*)
          echo "Error: --cli requires a binary name, got option '$2'." >&2
          usage >&2
          exit 1
          ;;
      esac
      EDITOR_CLI="$2"
      CLI_EXPLICIT=1
      shift 2
      ;;
    --cli=*)
      EDITOR_CLI="${1#--cli=}"
      if [ -z "$EDITOR_CLI" ]; then
        echo "Error: --cli= requires a non-empty binary name." >&2
        usage >&2
        exit 1
      fi
      CLI_EXPLICIT=1
      shift
      ;;
    -*)
      echo "Error: Unknown option '$1'." >&2
      usage >&2
      exit 1
      ;;
    *)
      echo "Error: Invalid bump argument '$1'. Expected patch, minor, major, or none." >&2
      usage >&2
      exit 1
      ;;
  esac
done

# Preflight checks before mutating package.json
if ! command -v node >/dev/null 2>&1; then
  echo "Error: 'node' is required but was not found in PATH." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: 'npm' is required but was not found in PATH." >&2
  exit 1
fi

if [ ! -f "$ROOT_DIR/package.json" ]; then
  echo "Error: package.json not found at '$ROOT_DIR/package.json'." >&2
  exit 1
fi

ANTIGRAVITY_IDE_APP_BIN="${ANTIGRAVITY_IDE_APP_BIN-/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide}"
ANTIGRAVITY_APP_BIN="${ANTIGRAVITY_APP_BIN-/Applications/Antigravity.app/Contents/Resources/app/bin/antigravity}"

resolve_antigravity_cli() {
  if command -v antigravity >/dev/null 2>&1; then
    echo "antigravity"
    return 0
  elif command -v antigravity-ide >/dev/null 2>&1; then
    echo "antigravity-ide"
    return 0
  elif [ -n "$ANTIGRAVITY_IDE_APP_BIN" ] && [ -x "$ANTIGRAVITY_IDE_APP_BIN" ]; then
    echo "$ANTIGRAVITY_IDE_APP_BIN"
    return 0
  elif [ -n "$ANTIGRAVITY_APP_BIN" ] && [ -x "$ANTIGRAVITY_APP_BIN" ]; then
    echo "$ANTIGRAVITY_APP_BIN"
    return 0
  fi
  return 1
}

if [ "$NO_INSTALL" -eq 0 ]; then
  if [ "$CLI_EXPLICIT" -eq 1 ]; then
    if ! command -v "$EDITOR_CLI" >/dev/null 2>&1 && [ ! -x "$EDITOR_CLI" ]; then
      if [ "$EDITOR_CLI" = "antigravity" ] || [ "$EDITOR_CLI" = "antigravity-ide" ]; then
        if resolved_cli="$(resolve_antigravity_cli)"; then
          EDITOR_CLI="$resolved_cli"
        fi
      fi
    fi
    if ! command -v "$EDITOR_CLI" >/dev/null 2>&1 && [ ! -x "$EDITOR_CLI" ]; then
      echo "Error: Specified editor CLI '$EDITOR_CLI' was not found in PATH. Provide a valid binary via --cli <binary> or pass --no-install to skip installation." >&2
      exit 1
    fi
  elif [ -n "${VSCODE_CLI:-}" ] && [ "${VSCODE_CLI}" != "1" ] && [ "${VSCODE_CLI}" != "0" ] && [ "${VSCODE_CLI}" != "true" ] && [ "${VSCODE_CLI}" != "false" ]; then
    EDITOR_CLI="$VSCODE_CLI"
    if ! command -v "$EDITOR_CLI" >/dev/null 2>&1 && [ ! -x "$EDITOR_CLI" ]; then
      echo "Error: Editor CLI '$EDITOR_CLI' (from VSCODE_CLI) was not found in PATH. Provide a valid binary via --cli <binary> or pass --no-install to skip installation." >&2
      exit 1
    fi
  else
    if resolved_cli="$(resolve_antigravity_cli)"; then
      EDITOR_CLI="$resolved_cli"
    elif command -v code >/dev/null 2>&1; then
      EDITOR_CLI="code"
    else
      echo "Error: Neither 'antigravity' nor 'code' CLI was found. Install one of them, specify a binary with --cli <binary>, or pass --no-install to skip installation." >&2
      exit 1
    fi
  fi
fi

cd "$ROOT_DIR"

if [ "$RUN_CHECK" -eq 1 ]; then
  echo "Running pre-build checks (typecheck, lint, test)..."
  npm run typecheck
  npm run lint
  npm test
fi

PREV_VERSION="$(node -p "require('./package.json').version")"
PKG_NAME="$(node -p "require('./package.json').name")"

if [ -z "$PREV_VERSION" ] || [ "$PREV_VERSION" = "undefined" ]; then
  echo "Error: Could not read version from '$ROOT_DIR/package.json'." >&2
  exit 1
fi

if [ -z "$PKG_NAME" ] || [ "$PKG_NAME" = "undefined" ]; then
  echo "Error: Could not read name from '$ROOT_DIR/package.json'." >&2
  exit 1
fi

if [ "$BUMP_TYPE" != "none" ]; then
  echo "Bumping version ($BUMP_TYPE)..."
  npm version "$BUMP_TYPE" --no-git-tag-version
  BUMPED=1
fi

NEW_VERSION="$(node -p "require('./package.json').version")"

echo "Building extension and webview..."
npm run build

OUTPUT_DIR="$ROOT_DIR/production-builds"
mkdir -p "$OUTPUT_DIR"
VSIX_PATH="$OUTPUT_DIR/${PKG_NAME}-${NEW_VERSION}.vsix"

echo "Packaging VSIX to $VSIX_PATH..."
printf 'y\ny\ny\n' | npx --yes @vscode/vsce package --no-dependencies --allow-missing-repository -o "$VSIX_PATH"

if [ ! -s "$VSIX_PATH" ]; then
  echo "Error: Packaged VSIX file was not created or is empty at '$VSIX_PATH'." >&2
  exit 1
fi

# Disarm rollback once build and packaging succeed
BUMPED=0

if [ "$NO_INSTALL" -eq 0 ]; then
  echo "Installing VSIX via '$EDITOR_CLI'..."
  "$EDITOR_CLI" --install-extension "$VSIX_PATH" --force
fi

VSIX_SIZE="$(du -h "$VSIX_PATH" | awk '{print $1}')"

echo ""
echo "Build & Package Summary:"
if [ "$PREV_VERSION" = "$NEW_VERSION" ]; then
  echo "  Version: $NEW_VERSION (unchanged)"
else
  echo "  Version: $PREV_VERSION -> $NEW_VERSION"
fi
echo "  Package: $VSIX_PATH ($VSIX_SIZE)"
if [ "$NO_INSTALL" -eq 0 ]; then
  echo "  Install: Installed via '$EDITOR_CLI'. Run \"Developer: Reload Window\" if the extension is already loaded."
else
  echo "  Install: Skipped (--no-install)"
fi
