# Changelog

All notable changes to **AIStatus for Antigravity** (`aistatus-for-antigravity`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.9] - 2026-12-04

Initial public release preparation for **AIStatus for Antigravity** (`winlentia.aistatus-for-antigravity`).

### Added

- **Quota Limits & Status Bar**: `Gemini` and `Claude` tabs with Daily and Weekly usage meters, reset countdowns, low-quota thresholds, and a live Status Bar summary pill.
- **Active Chat Context & Recent-Chat Switcher**: Context token meter, active chat title/model display, manual refresh, and workspace-aware click-to-route chat switching.
- **Live Activity & Thinks + Subagents**: Real-time step stream, collapsible Subagents dropdown, inline `"Only this project"` workspace filter, and resizable panel height.
- **Split Sound Alerts & macOS Native Notifications**: Distinct Web Audio chime presets for Task Finished and Question/Approval events, master volume + soft-limited boost (up to 300%), VS Code / macOS Native / Both notification channels, unfocused-only gating, subagent finish-alert suppression, and a sticky collapsible `ALERTS & SOUND` panel.
- **Active Project MD Previewer**: Pin workspace Markdown or text files from the Explorer or Command Palette with live reload on save, scroll persistence, and resizable height.
- **Legal & Storefront Compliance**: Added MIT [`LICENSE`](./LICENSE), bundled [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) (covering SIL OFL-1.1 fonts, MIT/ISC runtime packages, and `n2ns/antigravity-panel` acknowledgment), PNG Marketplace icon, privacy/security disclosure, and trademark disclaimer.

### Changed

- **Full Rebrand**: Renamed package, view container, commands, and configuration namespace from `antigravity-helper` / `antigravityHelper.*` to `AIStatus for Antigravity` (`aistatus-for-antigravity`) and `aiStatus.*`.
- **Dark-Only Theme**: Standardized the sidebar UI exclusively on the dark palette (`aiStatus.themeMode` retained as deprecated for backwards compatibility).
