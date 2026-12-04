#!/usr/bin/env bash
set -euo pipefail

COMMIT_DATE="${1:-}"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"

COMMIT_MSG=$(cat <<'EOF'
feat: initial release (AIStatus for Antigravity)

- chore(release): add license, docs, marketplace metadata, icon, and publish prep tests
- feat!: rebrand extension to AIStatus for Antigravity
- docs(winai): add phase 17 rebrand and phase 18 publish prep specs
- chore(build): prefer Antigravity CLI over code and bump to 0.1.9
- fix: force-rediscover and prefer active language_server instances on refresh and idle failover
- feat: add sound volume boost, multi-instance failover, and active subagent UI
- fix: improve live RPC active chat discovery and needs-input detection
- fix(activity): resolve chat selection, timestamp, URI, and validation bugs (v0.1.6)
- feat(active-chat): improve active chat scoring and add refresh and recent chat switcher
- feat: add resizable sections, sticky alerts dock, and workspace activity filtering
- chore: bump version to 0.1.5 and add phase 16 active chat spec
- feat: separate root and subagent activity with dropdown and alert gating
- feat(alerts): split finish vs input sound presets and add macOS native notifications
- feat: add active chat preview, workspace-aware chat routing, and bump version to 0.1.4
- feat(ui): enforce dark-only theme tokens and polish dashboard views
- fix(quota): parse RetrieveUserQuotaSummary buckets and enrich missing weekly limits
- fix(discovery): support Antigravity 2.x language server discovery and CSRF headers
- feat(build): add VSIX build, version bump, and install script
- feat(md-preview): add MD Previewer sidebar card for workspace files
- feat: add alerts, sound engine, and in-panel settings
- feat(activity): add ActivityListener service and live feed wiring
- feat: add ActivityThinksCard UI, activity types, and cascade trajectory RPCs
- feat: add limits and active chat telemetry UI with status bar controller
- docs(winai): add phase 03 review findings to suggestions
- feat(quota): wire quota poller into sidebar with tests and phase 07 spec
- feat: implement design system UI shell and Antigravity quota polling services
- first commit with p1 done
EOF
)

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

