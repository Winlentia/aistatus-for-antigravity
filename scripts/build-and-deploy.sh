#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
ROOT_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

BUMP_TYPE="patch"
BUMP_SET=0
NO_BUMP_FLAG=0
RUN_CHECK=0
DRY_RUN=0

PREV_VERSION=""
NEXT_VERSION=""
PKG_NAME=""
PUBLISHER=""
BUMPED=0

usage() {
  cat <<'EOF'
Usage: sh scripts/build-and-deploy.sh [patch|minor|major|none] [options]

Builds, packages, and publishes the extension VSIX to Open VSX
(https://open-vsx.org/extension/winlentia/aistatus-for-antigravity).

Options:
  --no-bump            Do not increment version (same as passing 'none')
  --check              Run typecheck, lint, and test before building
  --dry-run            Build and package .vsix only; skip Open VSX publish
  -h, --help           Show help message and exit

Environment:
  OVSX_PAT             Open VSX Personal Access Token (recommended; exported in ~/.zshrc)
                       Also accepts OPEN_VSX_TOKEN or OVSX_TOKEN as fallbacks.
EOF
}

cleanup_on_exit() {
  rc=$?
  if [ "$rc" -ne 0 ] && [ "${BUMPED:-0}" -eq 1 ]; then
    echo "Warning: Build, packaging, or deployment failed (exit code $rc). Rolling back package.json version to $PREV_VERSION..." >&2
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
    --dry-run)
      DRY_RUN=1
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

# Preflight checks before prompting or mutating package.json
if ! command -v node >/dev/null 2>&1; then
  echo "Error: 'node' is required but was not found in PATH." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: 'npm' is required but was not found in PATH." >&2
  exit 1
fi

if ! command -v npx >/dev/null 2>&1; then
  echo "Error: 'npx' is required but was not found in PATH." >&2
  exit 1
fi

if [ ! -f "$ROOT_DIR/package.json" ]; then
  echo "Error: package.json not found at '$ROOT_DIR/package.json'." >&2
  exit 1
fi

DEPLOY_TOKEN=""
TOKEN_SOURCE=""
if [ -n "${OVSX_PAT:-}" ]; then
  DEPLOY_TOKEN="$OVSX_PAT"
  TOKEN_SOURCE="OVSX_PAT"
elif [ -n "${OPEN_VSX_TOKEN:-}" ]; then
  DEPLOY_TOKEN="$OPEN_VSX_TOKEN"
  TOKEN_SOURCE="OPEN_VSX_TOKEN"
elif [ -n "${OVSX_TOKEN:-}" ]; then
  DEPLOY_TOKEN="$OVSX_TOKEN"
  TOKEN_SOURCE="OVSX_TOKEN"
fi

if [ "$DRY_RUN" -eq 0 ] && [ -z "$DEPLOY_TOKEN" ]; then
  echo "Error: Open VSX access token not found in environment." >&2
  echo "Export OVSX_PAT (or OPEN_VSX_TOKEN / OVSX_TOKEN) in ~/.zshrc, run 'source ~/.zshrc', and try again." >&2
  exit 1
fi

cd "$ROOT_DIR"

PREV_VERSION="$(node -p "require('./package.json').version")"
PKG_NAME="$(node -p "require('./package.json').name")"
PUBLISHER="$(node -p "require('./package.json').publisher")"

if [ -z "$PREV_VERSION" ] || [ "$PREV_VERSION" = "undefined" ]; then
  echo "Error: Could not read version from '$ROOT_DIR/package.json'." >&2
  exit 1
fi

if [ -z "$PKG_NAME" ] || [ "$PKG_NAME" = "undefined" ]; then
  echo "Error: Could not read name from '$ROOT_DIR/package.json'." >&2
  exit 1
fi

if [ -z "$PUBLISHER" ] || [ "$PUBLISHER" = "undefined" ]; then
  echo "Error: Could not read publisher from '$ROOT_DIR/package.json'." >&2
  exit 1
fi

NEXT_VERSION="$(node -e "
  const v = process.argv[1];
  const bump = process.argv[2];
  if (bump === 'none') { console.log(v); process.exit(0); }
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) { console.log(v); process.exit(0); }
  let major = Number(m[1]), minor = Number(m[2]), patch = Number(m[3]);
  if (bump === 'major') { major += 1; minor = 0; patch = 0; }
  else if (bump === 'minor') { minor += 1; patch = 0; }
  else { patch += 1; }
  console.log(major + '.' + minor + '.' + patch);
" "$PREV_VERSION" "$BUMP_TYPE")"

OPEN_VSX_URL="https://open-vsx.org/extension/${PUBLISHER}/${PKG_NAME}"

echo ""
echo "Open VSX Deployment Plan:"
echo "  Extension : ${PUBLISHER}.${PKG_NAME}"
echo "  Registry  : ${OPEN_VSX_URL}"
if [ "$PREV_VERSION" = "$NEXT_VERSION" ]; then
  echo "  Version   : ${PREV_VERSION} (unchanged)"
else
  echo "  Version   : ${PREV_VERSION} -> ${NEXT_VERSION} (${BUMP_TYPE})"
fi
if [ "$RUN_CHECK" -eq 1 ]; then
  echo "  Checks    : typecheck, lint, test"
else
  echo "  Checks    : skipped (pass --check to enable)"
fi
if [ "$DRY_RUN" -eq 1 ]; then
  echo "  Mode      : DRY RUN (build & package only, will NOT publish)"
else
  echo "  Token     : detected (${TOKEN_SOURCE})"
fi
echo ""

if [ "$DRY_RUN" -eq 1 ]; then
  printf "Are you sure you want to proceed with this dry-run build? [y/N]: "
else
  printf "Are you sure you want to build and deploy v%s to Open VSX? [y/N]: " "$NEXT_VERSION"
fi

read -r CONFIRM || CONFIRM=""

case "$CONFIRM" in
  y|Y|yes|YES|Yes)
    echo "Confirmed. Starting build and deployment..."
    ;;
  *)
    echo "Deployment cancelled."
    exit 0
    ;;
esac

if [ "$RUN_CHECK" -eq 1 ]; then
  echo "Running pre-build checks (typecheck, lint, test)..."
  npm run typecheck
  npm run lint
  npm test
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

if [ "$DRY_RUN" -eq 0 ]; then
  echo "Publishing $VSIX_PATH to Open VSX ($OPEN_VSX_URL)..."
  OVSX_PAT="$DEPLOY_TOKEN" npx --yes ovsx publish "$VSIX_PATH"
fi

# Disarm rollback once build, packaging, and publish succeed
BUMPED=0

VSIX_SIZE="$(du -h "$VSIX_PATH" | awk '{print $1}')"

echo ""
echo "Build & Deploy Summary:"
if [ "$PREV_VERSION" = "$NEW_VERSION" ]; then
  echo "  Version : $NEW_VERSION (unchanged)"
else
  echo "  Version : $PREV_VERSION -> $NEW_VERSION"
fi
echo "  Package : $VSIX_PATH ($VSIX_SIZE)"
if [ "$DRY_RUN" -eq 0 ]; then
  echo "  Deploy  : Published to $OPEN_VSX_URL"
else
  echo "  Deploy  : Skipped (--dry-run)"
fi
