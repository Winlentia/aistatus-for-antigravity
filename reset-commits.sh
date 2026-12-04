#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 \"<commit message>\" [\"YYYY-MM-DDTHH:MM:SS+03:00\"]"
  exit 1
fi

COMMIT_MSG="$1"
COMMIT_DATE="${2:-}"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"

git checkout --orphan temp_clean
git add -A

if [ -n "$COMMIT_DATE" ]; then
  GIT_AUTHOR_DATE="$COMMIT_DATE" \
  GIT_COMMITTER_DATE="$COMMIT_DATE" \
  git commit -m "$COMMIT_MSG"
else
  git commit -m "$COMMIT_MSG"
fi

git branch -D "$BRANCH"
git branch -m "$BRANCH"

git reflog expire --expire=now --all
git gc --prune=now --aggressive

