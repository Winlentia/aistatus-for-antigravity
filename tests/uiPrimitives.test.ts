import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HeaderBar } from '../src/webview/components/HeaderBar';
import { IconButton } from '../src/webview/components/ui/IconButton';
import { ProgressBar } from '../src/webview/components/ui/ProgressBar';
import { SectionCard } from '../src/webview/components/ui/SectionCard';
import { StatusPill, type StatusPillVariant } from '../src/webview/components/ui/StatusPill';
import { ToggleSwitch } from '../src/webview/components/ui/ToggleSwitch';
import {
  clampPercentage,
  formatPercentage,
  resolveProgressVariant,
} from '../src/webview/components/ui/progressUtils';
import {
  normalizeBodyClasses,
  resolveThemeMode,
} from '../src/webview/hooks/themeModeUtils';

describe('normalizeBodyClasses', () => {
  it('splits space-delimited class strings and trims empty entries', () => {
    expect(normalizeBodyClasses('  vscode-dark   monaco-workbench  ')).toEqual([
      'vscode-dark',
      'monaco-workbench',
    ]);
    expect(normalizeBodyClasses('   ')).toEqual([]);
  });

  it('normalizes array and Set iterables', () => {
    expect(normalizeBodyClasses([' vscode-light ', '', 'custom'])).toEqual([
      'vscode-light',
      'custom',
    ]);
    expect(
      normalizeBodyClasses(new Set(['vscode-high-contrast', '  '])),
    ).toEqual(['vscode-high-contrast']);
  });

  it('handles tabs, newlines, and mixed whitespace while preserving order', () => {
    expect(
      normalizeBodyClasses('\tvscode-dark\n  vscode-high-contrast\r\n'),
    ).toEqual(['vscode-dark', 'vscode-high-contrast']);
    expect(
      normalizeBodyClasses(['\talpha\n', '   ', '\r\n', ' beta ', 'gamma']),
    ).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('handles generator and custom Iterable<string> inputs', () => {
    function* generateClasses(): Generator<string> {
      yield ' vscode-light ';
      yield '\t\n ';
      yield 'monaco-workbench';
      yield '';
      yield ' custom-token ';
    }

    const customIterable: Iterable<string> = {
      *[Symbol.iterator]() {
        yield 'first';
        yield '   ';
        yield 'second\t';
      },
    };

    expect(normalizeBodyClasses(generateClasses())).toEqual([
      'vscode-light',
      'monaco-workbench',
      'custom-token',
    ]);
    expect(normalizeBodyClasses(customIterable)).toEqual(['first', 'second']);
  });
});

describe('resolveThemeMode', () => {
  it('always resolves to dark regardless of explicit themeMode override or body classes', () => {
    expect(resolveThemeMode('light', ['vscode-dark'])).toBe('dark');
    expect(resolveThemeMode('light', 'vscode-high-contrast')).toBe('dark');
    expect(resolveThemeMode('light', ['vscode-light'])).toBe('dark');
    expect(resolveThemeMode('light', 'vscode-high-contrast-light')).toBe('dark');
    expect(resolveThemeMode('light', [])).toBe('dark');
    expect(resolveThemeMode('light', '')).toBe('dark');

    expect(resolveThemeMode('dark', ['vscode-light'])).toBe('dark');
    expect(resolveThemeMode('dark', 'vscode-high-contrast-light')).toBe('dark');
    expect(resolveThemeMode('dark', [])).toBe('dark');
    expect(resolveThemeMode('dark', '')).toBe('dark');
  });

  it('always resolves to dark in auto mode across all VS Code body classes', () => {
    expect(resolveThemeMode('auto', 'vscode-dark')).toBe('dark');
    expect(resolveThemeMode('auto', 'vscode-high-contrast')).toBe('dark');
    expect(resolveThemeMode('auto', 'vscode-light')).toBe('dark');
    expect(resolveThemeMode('auto', 'vscode-high-contrast-light')).toBe('dark');
    expect(
      resolveThemeMode('auto', ['vscode-high-contrast-light', 'vscode-dark']),
    ).toBe('dark');
    expect(resolveThemeMode('auto', ['monaco-workbench', 'vscode-light'])).toBe(
      'dark',
    );
    expect(resolveThemeMode('auto', new Set(['vscode-light']))).toBe('dark');
    expect(resolveThemeMode('auto', [])).toBe('dark');
    expect(resolveThemeMode('auto', '')).toBe('dark');
  });
});

describe('clampPercentage', () => {
  it('keeps finite values within 0..100', () => {
    expect(clampPercentage(0)).toBe(0);
    expect(Object.is(clampPercentage(-0), 0)).toBe(true);
    expect(clampPercentage(0.001)).toBe(0.001);
    expect(clampPercentage(42.5)).toBe(42.5);
    expect(clampPercentage(99.999)).toBe(99.999);
    expect(clampPercentage(100)).toBe(100);
  });

  it('clamps out-of-range and non-finite values safely', () => {
    expect(clampPercentage(-12)).toBe(0);
    expect(clampPercentage(150)).toBe(100);
    expect(clampPercentage(Number.MAX_SAFE_INTEGER)).toBe(100);
    expect(clampPercentage(-Number.MAX_SAFE_INTEGER)).toBe(0);
    expect(clampPercentage(Number.NaN)).toBe(0);
    expect(clampPercentage(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampPercentage(Number.POSITIVE_INFINITY)).toBe(100);
  });
});

describe('formatPercentage', () => {
  it('formats integer percentages by default and supports decimals', () => {
    expect(formatPercentage(71.4)).toBe('71%');
    expect(formatPercentage(6.42, 1)).toBe('6.4%');
    expect(formatPercentage(99.95, 1)).toBe('100.0%');
  });

  it('clamps out-of-range values before formatting', () => {
    expect(formatPercentage(-5)).toBe('0%');
    expect(formatPercentage(140)).toBe('100%');
    expect(formatPercentage(Number.NaN, 1)).toBe('0.0%');
    expect(formatPercentage(Number.POSITIVE_INFINITY, 2)).toBe('100.00%');
    expect(formatPercentage(Number.NEGATIVE_INFINITY, 2)).toBe('0.00%');
  });

  it('clamps, truncates, and sanitizes decimals precision', () => {
    expect(formatPercentage(50, -2)).toBe('50%');
    expect(formatPercentage(12.34567, 10)).toBe('12.3457%');
    expect(formatPercentage(6.42, 1.9)).toBe('6.4%');
    expect(formatPercentage(42.8, Number.NaN)).toBe('43%');
    expect(formatPercentage(42.8, Number.POSITIVE_INFINITY)).toBe('43%');
    expect(formatPercentage(42.8, Number.NEGATIVE_INFINITY)).toBe('43%');
  });
});

describe('resolveProgressVariant', () => {
  it('returns default variant when below threshold or when no threshold is provided', () => {
    expect(resolveProgressVariant(40, 80)).toBe('primary');
    expect(resolveProgressVariant(79.9, 80, 'secondary')).toBe('secondary');
    expect(resolveProgressVariant(95, undefined, 'tertiary')).toBe('tertiary');
  });

  it('returns error at or above threshold while respecting custom default variants', () => {
    expect(resolveProgressVariant(80, 80)).toBe('error');
    expect(resolveProgressVariant(92, 80, 'secondary')).toBe('error');
    expect(resolveProgressVariant(120, 80, 'tertiary')).toBe('error');
    expect(resolveProgressVariant(50, 80, 'tertiary')).toBe('tertiary');
  });

  it('ignores non-finite warning thresholds and returns defaultVariant', () => {
    expect(resolveProgressVariant(95, Number.NaN)).toBe('primary');
    expect(
      resolveProgressVariant(100, Number.POSITIVE_INFINITY, 'secondary'),
    ).toBe('secondary');
    expect(
      resolveProgressVariant(0, Number.NEGATIVE_INFINITY, 'tertiary'),
    ).toBe('tertiary');
  });

  it('handles boundary thresholds of 0 and 100 and NaN percentages', () => {
    expect(resolveProgressVariant(0, 0)).toBe('error');
    expect(resolveProgressVariant(-10, 0, 'secondary')).toBe('error');
    expect(resolveProgressVariant(Number.NaN, 0)).toBe('error');

    expect(resolveProgressVariant(99.9, 100, 'secondary')).toBe('secondary');
    expect(resolveProgressVariant(100, 100, 'secondary')).toBe('error');
    expect(resolveProgressVariant(150, 100)).toBe('error');

    expect(resolveProgressVariant(Number.NaN, 80)).toBe('primary');
    expect(resolveProgressVariant(Number.NaN, 80, 'tertiary')).toBe('tertiary');
  });
});

describe('StatusPill SSR contracts', () => {
  it('renders translucent tinted background, border, and foreground tokens for each variant', () => {
    const cases: Array<{
      variant: StatusPillVariant;
      label: string;
      bg: string;
      border: string;
      fg: string;
      hasSpinner: boolean;
    }> = [
      {
        variant: 'listening',
        label: 'Listening',
        bg: 'var(--color-pill-listening-bg)',
        border: '1px solid var(--color-pill-listening-border)',
        fg: 'var(--color-pill-listening-fg)',
        hasSpinner: false,
      },
      {
        variant: 'thinking',
        label: 'Thinking...',
        bg: 'var(--color-pill-thinking-bg)',
        border: '1px solid var(--color-pill-thinking-border)',
        fg: 'var(--color-pill-thinking-fg)',
        hasSpinner: true,
      },
      {
        variant: 'waiting',
        label: 'Needs Input',
        bg: 'var(--color-pill-waiting-bg)',
        border: '1px solid var(--color-pill-waiting-border)',
        fg: 'var(--color-pill-waiting-fg)',
        hasSpinner: false,
      },
      {
        variant: 'waiting_subagent',
        label: 'Waiting Subagent',
        bg: 'var(--color-pill-waiting-bg)',
        border: '1px solid var(--color-pill-waiting-border)',
        fg: 'var(--color-pill-waiting-fg)',
        hasSpinner: true,
      },
      {
        variant: 'connecting',
        label: 'Connecting...',
        bg: 'var(--color-pill-thinking-bg)',
        border: '1px solid var(--color-pill-thinking-border)',
        fg: 'var(--color-pill-thinking-fg)',
        hasSpinner: true,
      },
      {
        variant: 'idle',
        label: 'Idle',
        bg: 'var(--color-surface-container-high)',
        border: '1px solid var(--color-border-subtle)',
        fg: 'var(--color-on-surface-variant)',
        hasSpinner: false,
      },
      {
        variant: 'disconnected',
        label: 'Disconnected',
        bg: 'var(--color-pill-error-bg)',
        border: '1px solid var(--color-pill-error-border)',
        fg: 'var(--color-pill-error-fg)',
        hasSpinner: false,
      },
      {
        variant: 'error',
        label: 'Error',
        bg: 'var(--color-pill-error-bg)',
        border: '1px solid var(--color-pill-error-border)',
        fg: 'var(--color-pill-error-fg)',
        hasSpinner: false,
      },
    ];

    for (const entry of cases) {
      const html = renderToStaticMarkup(
        React.createElement(StatusPill, { variant: entry.variant }),
      );
      expect(html).toContain(entry.label);
      expect(html).toContain('type-label-md');
      expect(html).toContain(`background-color:${entry.bg}`);
      expect(html).toContain(`border:${entry.border}`);
      expect(html).toContain(`color:${entry.fg}`);
      expect(html.includes('ag-spin')).toBe(entry.hasSpinner);
    }
  });

  it('supports custom labels and hides indicator when showIndicator is false', () => {
    const html = renderToStaticMarkup(
      React.createElement(StatusPill, {
        variant: 'thinking',
        label: 'Processing',
        showIndicator: false,
      }),
    );

    expect(html).toContain('Processing');
    expect(html).not.toContain('ag-spin');
  });
});

describe('ProgressBar SSR contracts', () => {
  it('renders borderless recessed track and Sky Cyan / Soft Indigo / Mint Teal fills', () => {
    const primaryHtml = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        value: 71,
        variant: 'primary',
        ariaLabel: 'Daily Limit',
      }),
    );
    expect(primaryHtml).toContain('role="progressbar"');
    expect(primaryHtml).toContain('aria-label="Daily Limit"');
    expect(primaryHtml).toContain('aria-valuenow="71"');
    expect(primaryHtml).toContain(
      'background-color:var(--color-surface-container-lowest)',
    );
    expect(primaryHtml).toContain('border:none');
    expect(primaryHtml).toContain(
      'background-color:var(--color-primary-container)',
    );
    expect(primaryHtml).toContain('width:71%');

    const secondaryHtml = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        value: 70,
        variant: 'secondary',
        ariaLabel: 'Weekly Limit',
      }),
    );
    expect(secondaryHtml).toContain('background-color:var(--color-secondary)');

    const tertiaryHtml = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        value: 6.4,
        variant: 'tertiary',
        ariaLabel: 'Active Chat Context',
      }),
    );
    expect(tertiaryHtml).toContain('background-color:var(--color-tertiary)');
    expect(tertiaryHtml).not.toContain('var(--color-tertiary-container)');
  });

  it('switches to error fill when warningThresholdPct is met', () => {
    const html = renderToStaticMarkup(
      React.createElement(ProgressBar, {
        value: 85,
        variant: 'primary',
        warningThresholdPct: 80,
        ariaLabel: 'Daily Limit',
      }),
    );

    expect(html).toContain('background-color:var(--color-error)');
  });
});

describe('ToggleSwitch SSR contracts', () => {
  it('renders Sky Cyan checked track and active white thumb token', () => {
    const html = renderToStaticMarkup(
      React.createElement(ToggleSwitch, {
        checked: true,
        onChange: vi.fn(),
        ariaLabel: 'Desktop Notifications',
      }),
    );

    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-label="Desktop Notifications"');
    expect(html).toContain('background-color:var(--color-primary-container)');
    expect(html).toContain('border:1px solid var(--color-primary-container)');
    expect(html).toContain(
      'background-color:var(--color-toggle-thumb-active)',
    );
    expect(html).toContain('transform:translateX(16px)');
  });

  it('renders elevated dark unchecked track with subtle border and muted thumb', () => {
    const html = renderToStaticMarkup(
      React.createElement(ToggleSwitch, {
        checked: false,
        onChange: vi.fn(),
        ariaLabel: 'Sound Alerts',
      }),
    );

    expect(html).toContain('aria-checked="false"');
    expect(html).toContain(
      'background-color:var(--color-surface-container-highest)',
    );
    expect(html).toContain('border:1px solid var(--color-border-subtle)');
    expect(html).toContain('background-color:var(--color-on-surface-variant)');
    expect(html).toContain('transform:translateX(0px)');
  });
});

describe('SectionCard SSR contracts', () => {
  it('renders dark card container with flexShrink: 0, --color-border-subtle, and uppercase header', () => {
    const html = renderToStaticMarkup(
      React.createElement(SectionCard, {
        title: 'Limits',
        id: 'limits-card',
        collapsible: true,
        rightSlot: React.createElement('span', null, '71%'),
        children: React.createElement('div', null, 'Body content'),
      }),
    );

    expect(html).toContain('flex-shrink:0');
    expect(html).toContain('background-color:var(--color-surface-container)');
    expect(html).toContain('border:1px solid var(--color-border-subtle)');
    expect(html).toContain('class="type-title-sm"');
    expect(html).toContain('text-overflow:ellipsis');
    expect(html).toContain('Limits');
    expect(html).toContain('71%');
    expect(html).toContain('Body content');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-controls="limits-card-body"');
    expect(html).toContain('aria-label="Collapse Limits"');
  });

  it('hides body and updates aria-expanded when collapsed', () => {
    const html = renderToStaticMarkup(
      React.createElement(SectionCard, {
        title: 'Alerts & Sound',
        collapsible: true,
        collapsed: true,
        children: React.createElement('div', null, 'Hidden settings'),
      }),
    );

    expect(html).toContain('flex-shrink:0');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Expand Alerts &amp; Sound"');
    expect(html).not.toContain('Hidden settings');
  });

  it('renders headerMiddleSlot beside the non-truncating title in both collapsed and expanded states', () => {
    const middleSlot = React.createElement(
      'div',
      { 'data-testid': 'middle-summary' },
      '194.8k/512k 38.1%',
    );

    const collapsedHtml = renderToStaticMarkup(
      React.createElement(SectionCard, {
        title: 'Active Chat',
        id: 'active-chat-card',
        collapsible: true,
        collapsed: true,
        headerMiddleSlot: middleSlot,
        rightSlot: React.createElement('button', { type: 'button' }, 'Switch'),
        children: React.createElement('div', null, 'Expanded body'),
      }),
    );

    expect(collapsedHtml).toContain('flex-shrink:0');
    expect(collapsedHtml).toContain('data-testid="middle-summary"');
    expect(collapsedHtml).toContain('194.8k/512k 38.1%');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain('Expanded body');
    expect(collapsedHtml).toContain('min-width:0;flex:1');
    expect(collapsedHtml).toContain('white-space:nowrap');
    expect(collapsedHtml).not.toContain('text-overflow:ellipsis');
    expect(collapsedHtml.indexOf('Active Chat')).toBeLessThan(
      collapsedHtml.indexOf('data-testid="middle-summary"'),
    );
    expect(collapsedHtml.indexOf('data-testid="middle-summary"')).toBeLessThan(
      collapsedHtml.indexOf('Switch'),
    );

    const expandedHtml = renderToStaticMarkup(
      React.createElement(SectionCard, {
        title: 'Active Chat',
        id: 'active-chat-card',
        collapsible: true,
        collapsed: false,
        headerMiddleSlot: middleSlot,
        children: React.createElement('div', null, 'Expanded body'),
      }),
    );

    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('data-testid="middle-summary"');
    expect(expandedHtml).toContain('Expanded body');
  });
});

describe('IconButton SSR contracts', () => {
  it('renders translucent cyan active styling and transparent default styling', () => {
    const activeHtml = renderToStaticMarkup(
      React.createElement(IconButton, {
        icon: React.createElement('span', null, 'S'),
        label: 'Settings',
        active: true,
      }),
    );

    expect(activeHtml).toContain('aria-label="Settings"');
    expect(activeHtml).toContain('background-color:var(--color-pill-thinking-bg)');
    expect(activeHtml).toContain('color:var(--color-primary)');
    expect(activeHtml).toContain(
      'border:1px solid var(--color-pill-thinking-border)',
    );

    const defaultHtml = renderToStaticMarkup(
      React.createElement(IconButton, {
        icon: React.createElement('span', null, 'R'),
        label: 'Refresh',
      }),
    );

    expect(defaultHtml).toContain('background-color:transparent');
    expect(defaultHtml).toContain('color:var(--color-on-surface-variant)');
    expect(defaultHtml).toContain('border:1px solid transparent');
  });

  it('renders spinning animation class and disabled styling when requested', () => {
    const html = renderToStaticMarkup(
      React.createElement(IconButton, {
        icon: React.createElement('span', null, 'R'),
        label: 'Refreshing',
        spinning: true,
        disabled: true,
      }),
    );

    expect(html).toContain('class="ag-spin"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('cursor:not-allowed');
    expect(html).toContain('opacity:0.5');
  });
});

describe('package.json dark-only themeMode schema contract', () => {
  it('defaults themeMode to dark, marks it deprecated, and retains legacy enum values', () => {
    const repoRoot = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
    );
    const pkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'),
    ) as {
      contributes: {
        configuration: {
          properties: Record<
            string,
            {
              default?: string;
              enum?: string[];
              deprecationMessage?: string;
            }
          >;
        };
      };
    };

    const themeModeProp =
      pkg.contributes.configuration.properties['aiStatus.themeMode'];
    expect(themeModeProp).toBeDefined();
    expect(themeModeProp.default).toBe('dark');
    expect(themeModeProp.enum).toEqual(['auto', 'light', 'dark']);
    expect(themeModeProp.deprecationMessage).toBeTruthy();
  });
});

describe('HeaderBar workspace project name SSR contracts', () => {
  it('renders muted wrapping project name with title tooltip next to non-truncating AIStatus', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeaderBar, {
        workspaceName: 'aistatus-for-antigravity',
        connectionStatus: 'connected',
        agentStatus: 'thinking',
        onRefresh: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(html).toContain('flex-wrap:wrap');
    expect(html).toContain('margin-left:auto');
    expect(html).toContain('AIStatus');
    expect(html).toContain('flex-shrink:0');
    expect(html).toContain('data-testid="header-workspace-name"');
    expect(html).toContain('title="aistatus-for-antigravity"');
    expect(html).toContain('>aistatus-for-antigravity<');
    expect(html).toContain('color:var(--color-on-surface-variant)');
    expect(html).toContain('white-space:normal');
    expect(html).toContain('overflow-wrap:anywhere');
    expect(html).not.toContain('text-overflow:ellipsis');
    expect(html).toContain('>-<');
  });

  it('trims whitespace around workspaceName and preserves wrapping styles in floating mode with long unbroken names', () => {
    const longName = 'super-long-monorepo-workspace-folder-name-without-spaces';
    const html = renderToStaticMarkup(
      React.createElement(HeaderBar, {
        workspaceName: `  ${longName}  `,
        connectionStatus: 'connected',
        agentStatus: 'idle',
        windowMode: 'floating',
        alwaysOnTop: true,
        onRefresh: vi.fn(),
        onToggleAlwaysOnTop: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(html).toContain(`title="${longName}"`);
    expect(html).toContain(`>${longName}<`);
    expect(html).toContain('flex:0 1 auto');
    expect(html).toContain('max-width:100%');
    expect(html).toContain('flex-wrap:wrap');
    expect(html).toContain('overflow-wrap:anywhere');
    expect(html).not.toContain('text-overflow:ellipsis');
  });

  it('omits separator and project name when workspaceName is null, undefined, or blank', () => {
    for (const workspaceName of [null, undefined, '   ']) {
      const html = renderToStaticMarkup(
        React.createElement(HeaderBar, {
          workspaceName,
          connectionStatus: 'connected',
          agentStatus: 'idle',
          onRefresh: vi.fn(),
          onOpenSettings: vi.fn(),
        }),
      );

      expect(html).toContain('AIStatus');
      expect(html).not.toContain('data-testid="header-workspace-name"');
      expect(html).not.toContain('>-<');
    }
  });
});
