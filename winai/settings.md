# WinAI Settings

> Project-level settings for WinAI. `/winai-init`, `/winai-spec`, `/winai-bug`, `/winai-status`, `/winai-architect`, `/winai-execute`, `/winai-tests`, and `/winai-reviewer` read this file. Edit the values below; missing keys fall back to the defaults shown.
> If a configured model is unavailable or out of quota, WinAI falls back to `inherit` and tells you.

## Output

- [ ] **summarize_output** — Check (`[x]`) to make every primary WinAI workflow return a short, high-level summary in its chat reply to you. Does **not** apply to subagents, swarm workers, or `winai/` files—the parent/orchestrator always receives full subagent details and writes complete state files.

## Logging

- [x] **hold-log** — Check (`[x]`, default) to automatically log every WinAI turn (timestamp, full verbatim request, attached images saved as JPEGs in `images/`, key commands, and 1–3 sentence response summary) to `winai/logs/YYYY-MM-DD/YYYY-MM-DD.md` (e.g., `winai/logs/2026-12-06/2026-12-06.md`). Uncheck (`[ ]`) to disable daily logging.

## Post-Execute Automation

- [x] **auto_run_tests** — Check (`[x]`) to automatically run `/winai-tests` right after `/winai-execute` finishes a phase or bug, instead of asking first.
- [x] **auto_run_review** — Check (`[x]`) to automatically run `/winai-reviewer` right after `/winai-execute` finishes (after `/winai-tests` if run), instead of asking first.

### Task Execution (`/winai-execute task <ID>` Only)

> These four toggles apply **only** to `/winai-execute task <ID>` and do not affect phases or bugs.

- [ ] **task_auto_run_tests** — Check (`[x]`) to automatically run `/winai-tests` right after `/winai-execute task <ID>` finishes, instead of asking first.
- [ ] **task_auto_run_review** — Check (`[x]`) to automatically run `/winai-reviewer` right after `/winai-execute task <ID>` finishes (after `/winai-tests` if run), instead of asking first.
- [ ] **task_disable_run_tests** — Check (`[x]`) to skip `/winai-tests` completely after `/winai-execute task <ID>` without asking (takes precedence over `task_auto_run_tests`).
- [ ] **task_disable_run_review** — Check (`[x]`) to skip `/winai-reviewer` completely after `/winai-execute task <ID>` without asking (takes precedence over `task_auto_run_review`).

## Execution & Token Efficiency

- **max_workers:** 3 — Soft cap on parallel authoring workers per wave (groups small or coupled files into 2–3 cohesive workstreams instead of spawning 1 worker per small file).
- **swarm_workspace:** inherit — Options: `share` | `inherit`. `share` = write-first in isolated git worktrees (workers never install packages, symlink local dependency/cache folders, or run full build/test suites; coordinator lands files and verifies once in the main workspace). `inherit` = workers edit strictly non-overlapping files directly in the main workspace using existing local toolchains/dependencies with zero copy or landing overhead.
- **dedicated_verifier:** auto — Options: `auto` | `always` | `never`. `auto` = spawn a dedicated `verifier` worker only when 4+ authoring workers exist (for 2–3 workers, the coordinator runs the Verification Gate once directly); `always` = always spawn `verifier` on multi-worker swarms; `never` = coordinator always verifies directly. Whenever spawned, `verifier` is the sole runner of the Verification Gate (no duplicate coordinator run).

## Models

- **worker_model:** gemini-4-hydrogen-high
- **verifier_model:** gemini-4-hydrogen-medium
- **tester_model:** gemini-4-hydrogen-high
- **reviewer_model:** gemini-4-hydrogen-high

## What Each Setting Controls

- **max_workers** — maximum parallel authoring workers per swarm wave in `/winai-execute` and `/winai-tests` (unless a phase spans genuinely large independent subsystems and you raise this cap).
- **swarm_workspace** — workspace isolation mode passed to `swarm` authoring workers in `/winai-execute` and `/winai-tests` (`share` or `inherit`).
- **dedicated_verifier** — whether `/winai-execute` spawns a read-only `verifier` swarm worker (`auto`, `always`, or `never`).
- **worker_model** — authoring swarm workers created by `/winai-execute` (defaults to `gemini-4-hydrogen-high` for strong implementation quality with balanced token usage).
- **verifier_model** — the read-only swarm `verifier` created by `/winai-execute` when enabled by `dedicated_verifier` (defaults to `gemini-4-hydrogen-medium`).
- **tester_model** — test-writing swarm workers created by `/winai-tests` (defaults to `gemini-4-hydrogen-high` for strong test quality with lower token burn).
- **reviewer_model** — `edgecasefinder`, `bughunter`, and `security-checker` in `/winai-reviewer` (defaults to `pro`, running predefined locked read-only subagents instead of spawning a second swarm).

## Valid Models (Copy & Paste)

### Special / Tier Values

- `inherit` — Use the current conversation's active model (works for all 4 model settings)
- `pro` — Subagent Pro tier (`reviewer_model` only; runs predefined read-only subagents)
- `flash` — Subagent Flash tier (`reviewer_model` only; runs predefined read-only subagents)
- `flash_lite` — Subagent Flash Lite tier (`reviewer_model` only; runs predefined read-only subagents)

### Gemini 4 Hydrogen

- `gemini-4-hydrogen-xhigh` — Gemini 4 Hydrogen (XHigh)
- `gemini-4-hydrogen-high` — Gemini 4 Hydrogen (High)
- `gemini-4-hydrogen-medium` — Gemini 4 Hydrogen (Medium)
- `gemini-4-hydrogen-low` — Gemini 4 Hydrogen (Low)

### Gemini 4 Neon

- `gemini-4-neon-xhigh` — Gemini 4 Neon (XHigh)
- `gemini-4-neon-high` — Gemini 4 Neon (High)
- `gemini-4-neon-medium` — Gemini 4 Neon (Medium)
- `gemini-4-neon-low` — Gemini 4 Neon (Low)

### Gemini 4 Carbon

- `gemini-4-carbon-high` — Gemini 4 Carbon (High)
- `gemini-4-carbon-medium` — Gemini 4 Carbon (Medium)
- `gemini-4-carbon-low` — Gemini 4 Carbon (Low)

### Gemini 4 Argon

- `gemini-4-argon-high` — Gemini 4 Argon (High)
- `gemini-4-argon-medium` — Gemini 4 Argon (Medium)
- `gemini-4-argon-low` — Gemini 4 Argon (Low)

### Gemini 3.8 Flash

- `gemini-3.8-flash-high` — Gemini 3.8 Flash (High)
- `gemini-3.8-flash-medium` — Gemini 3.8 Flash (Medium)
- `gemini-3.8-flash-low` — Gemini 3.8 Flash (Low)

### Orchestrator

- `gemini-pro-orchestrator-neon` — Orchestrator (Neon)
- `gemini-pro-orchestrator` — Orchestrator (Carbon)
- `gemini-pro-orchestrator-argon` — Orchestrator (Argon)

### Claude 5.5

- `claude-opus-5-5-high` — Claude Opus 5.5 (High)
- `claude-opus-5-5-medium` — Claude Opus 5.5 (Medium)
- `claude-opus-5-5-low` — Claude Opus 5.5 (Low)
- `claude-sonnet-5-5-high` — Claude Sonnet 5.5 (High)
- `claude-sonnet-5-5-medium` — Claude Sonnet 5.5 (Medium)
- `claude-sonnet-5-5-low` — Claude Sonnet 5.5 (Low)

### Other

- `gpt-oss-120b-medium` — GPT-OSS 120B (Medium)
