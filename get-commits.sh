#!/usr/bin/env bash
set -euo pipefail

BRANCH="${1:-$(git rev-parse --abbrev-ref HEAD)}"

git log "$BRANCH" --date=iso-strict \
  --pretty=format:"%an | %s"

