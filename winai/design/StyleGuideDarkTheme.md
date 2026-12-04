---
name: "AIStatus Dark"
description: "A whole-dark developer style guide for the AIStatus for Antigravity VS Code extension, pairing deep neutral charcoal surfaces with crisp cyan, indigo, and teal telemetry accents."
---

## Overview

**AIStatus Dark** is a dark-only developer style guide built for high-density VS Code sidebars and status bars (featuring the `ai` rounded-square header monogram and `AIStatus` brand title). Deep neutral charcoal surfaces (`#131316` and `#1F1F22`) eliminate pure-black halation while keeping quota meters, context usage, and live thinking feeds crisp and effortless to scan during long coding sessions.

## Colors

The system operates exclusively in **dark mode**, anchoring on neutral zinc-charcoal surfaces with semantic telemetry accents: **Sky Cyan** (`#8ED5FF` / `#38BDF8`) for primary actions, active thinking states, and daily limits; **Soft Indigo** (`#BDC2FF` / `#2F3AA3`) for weekly quota pools; and **Mint Teal** (`#45E3CE` / `#07C7B2`) for live connection badges and active chat context meters.

- **Primary:** Sky Cyan (`#8ED5FF`) for active thinking indicators, toggles, and daily limit fills.
- **Secondary:** Soft Indigo (`#BDC2FF`) for weekly quota pools and secondary badges.
- **Tertiary:** Mint Teal (`#45E3CE`) for live IPC listening status, completed steps, and context window bars.
- **Neutrals:** Deep charcoal surfaces stepping outward from `#0E0E11` (tracks and inputs) to `#131316` (sidebar base) and `#1F1F22` (section cards), with `#E4E1E6` primary ink.

```yaml
colors:
  dark:
    primary: "#8ED5FF"
    on-primary: "#00354A"
    primary-container: "#38BDF8"
    on-primary-container: "#004965"
    secondary: "#BDC2FF"
    on-secondary: "#131E8C"
    secondary-container: "#2F3AA3"
    on-secondary-container: "#A8AFFF"
    tertiary: "#45E3CE"
    on-tertiary: "#003731"
    tertiary-container: "#07C7B2"
    on-tertiary-container: "#004D44"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#131316"
    on-background: "#E4E1E6"
    surface: "#131316"
    surface-dim: "#131316"
    surface-bright: "#39393C"
    surface-container-lowest: "#0E0E11"
    surface-container-low: "#1B1B1E"
    surface-container: "#1F1F22"
    surface-container-high: "#2A2A2D"
    surface-container-highest: "#353438"
    on-surface: "#E4E1E6"
    surface-variant: "#3E484F"
    on-surface-variant: "#BDC8D1"
    outline: "#87929A"
    outline-variant: "#3E484F"
    inverse-surface: "#E4E1E6"
    inverse-on-surface: "#303033"
    inverse-primary: "#00668A"
    shadow: "#000000"
    scrim: "#000000"
  semantic:
    border-subtle: "rgba(255, 255, 255, 0.08)"
    divider-subtle: "rgba(255, 255, 255, 0.06)"
    pill-listening-bg: "rgba(16, 185, 129, 0.14)"
    pill-listening-border: "rgba(52, 211, 153, 0.32)"
    pill-listening-fg: "#34D399"
    pill-thinking-bg: "rgba(56, 189, 248, 0.14)"
    pill-thinking-border: "rgba(56, 189, 248, 0.35)"
    pill-thinking-fg: "#38BDF8"
    pill-waiting-bg: "rgba(189, 194, 255, 0.14)"
    pill-waiting-border: "rgba(189, 194, 255, 0.32)"
    pill-waiting-fg: "#BDC2FF"
    pill-error-bg: "rgba(255, 180, 171, 0.14)"
    pill-error-border: "rgba(255, 180, 171, 0.32)"
    pill-error-fg: "#FFB4AB"
    row-active-bg: "rgba(56, 189, 248, 0.08)"
    warning: "#F59E0B"
    toggle-thumb-active: "#FFFFFF"
```

## Typography

**Nunito Sans** carries headlines, body copy, and UI labels with soft, rounded terminals that match the friendly pastel palette, while **Red Hat Mono** handles tabular quota numbers, countdown timers, and feed timestamps so numeric columns never jitter.

```yaml
typography:
  display-lg:
    fontFamily: "Nunito Sans"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Nunito Sans"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Nunito Sans"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.2px
  title-sm:
    fontFamily: "Nunito Sans"
    fontSize: 13px
    fontWeight: 700
    lineHeight: 18px
    letterSpacing: 0.4px
  body-md:
    fontFamily: "Nunito Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Nunito Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  label-md:
    fontFamily: "Nunito Sans"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Red Hat Mono"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0px
```

## Layout & Spacing

Designed around a narrow 340px vertical sidebar column with a strict 4px base unit. Section cards stack vertically with 12px gaps, 12px internal card padding, and 8px spacing between stacked meters or feed rows so high-density telemetry remains breathable.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 12px
  page-margin: 12px
```

## Elevation & Depth

Hierarchy relies on **tonal surface layering** rather than heavy drop shadows. Section cards sit on `surface-container` over `surface`, framed by subtle 1px `outline-variant` hairlines, while recessed progress tracks and inputs step down to `surface-container-lowest` or `surface-dim`.

## Shapes

Generous, friendly corner radii define the playful character: pill-shaped buttons, status badges, and progress tracks (`full`), paired with soft 16px section cards (`md`) and 12px inner controls (`DEFAULT`).

```yaml
rounded:
  sm: 6px
  DEFAULT: 12px
  md: 16px
  lg: 20px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Interactions feel snappy and springy without distracting from active coding. Toggles, chevrons, and hover highlights complete in 150ms, while progress bar fills glide smoothly over 300ms. All animations respect `prefers-reduced-motion`.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  meter-fill:
    duration: 300ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

Copy is concise, encouraging, and developer-direct: sentence case for UI labels, uppercase tracked headers for section titles (`LIMITS`, `ACTIVE CHAT`, `ACTIVITY & THINKS`, `ALERTS & SOUND`), and compact tabular units (`142 / 200`, `32.9k/512k`, `Resets in 4h 12m`) for instant scanning.
