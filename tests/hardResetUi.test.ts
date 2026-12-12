import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/webview/App';
import {
  HardResetDialog,
  type HardResetDialogProps,
} from '../src/webview/components/HardResetDialog';
import {
  HeaderBar,
  type HeaderBarProps,
} from '../src/webview/components/HeaderBar';

function renderHeaderBar(overrides: Partial<HeaderBarProps> = {}): string {
  const props: HeaderBarProps = {
    connectionStatus: 'connected',
    agentStatus: 'idle',
    onRefresh: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(HeaderBar, props));
}

function renderHardResetDialog(
  overrides: Partial<HardResetDialogProps> = {},
): string {
  const props: HardResetDialogProps = {
    open: true,
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(HardResetDialog, props));
}

function extractButtonAriaLabels(html: string): string[] {
  return Array.from(html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)).map(
    (match) => match[1],
  );
}

beforeEach(() => {
  vi.stubGlobal('React', React);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HeaderBar Hard Reset control', () => {
  it('renders Hard reset AIStatus strictly to the left of Refresh telemetry in sidebar mode', () => {
    const html = renderHeaderBar({
      windowMode: 'sidebar',
      onHardReset: vi.fn(),
      onPopOut: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Hard reset AIStatus',
      'Refresh telemetry',
      'Pop out to floating window',
      'Open settings',
    ]);
  });

  it('renders Hard reset AIStatus strictly to the left of Refresh telemetry in floating mode', () => {
    const html = renderHeaderBar({
      windowMode: 'floating',
      alwaysOnTop: true,
      onHardReset: vi.fn(),
      onToggleAlwaysOnTop: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Hard reset AIStatus',
      'Refresh telemetry',
      'Disable always on top',
      'Open settings',
    ]);
  });

  it('renders Hard reset AIStatus strictly to the left of Refresh telemetry in floating mode with alwaysOnTop false', () => {
    const html = renderHeaderBar({
      windowMode: 'floating',
      alwaysOnTop: false,
      onHardReset: vi.fn(),
      onToggleAlwaysOnTop: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Hard reset AIStatus',
      'Refresh telemetry',
      'Enable always on top',
      'Open settings',
    ]);
  });

  it('disables and spins only the Hard reset AIStatus button when isHardResetting is true', () => {
    const html = renderHeaderBar({
      onHardReset: vi.fn(),
      isHardResetting: true,
      isRefreshing: false,
    });

    expect(html).toMatch(
      /<button[^>]*aria-label="Hard reset AIStatus"[^>]*disabled=""[^>]*>[\s\S]*?<span[^>]*class="ag-spin"/,
    );
    expect(html).not.toMatch(
      /<button[^>]*aria-label="Refresh telemetry"[^>]*disabled=""/,
    );
  });

  it('omits Hard reset AIStatus when onHardReset is omitted for backwards compatibility', () => {
    const html = renderHeaderBar({
      windowMode: 'sidebar',
      onPopOut: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Refresh telemetry',
      'Pop out to floating window',
      'Open settings',
    ]);
    expect(html).not.toContain('Hard reset AIStatus');
  });
});

describe('HardResetDialog', () => {
  it('renders nothing when open is false', () => {
    const html = renderHardResetDialog({ open: false });
    expect(html).toBe('');
  });

  it('renders accessible alertdialog with reassuring copy and Cancel/Confirm buttons when open is true', () => {
    const html = renderHardResetDialog({ open: true });

    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="hard-reset-dialog-title"');
    expect(html).toContain('aria-describedby="hard-reset-dialog-desc"');
    expect(html).toContain('data-testid="hard-reset-dialog"');
    expect(html).toContain('Hard Reset AIStatus?');
    expect(html).toContain(
      'AIStatus will refresh its local listener, reconnect to Antigravity, and reload this panel.',
    );
    expect(html).toContain(
      'Your AIStatus settings and Antigravity chats will not be lost',
    );
    expect(html).toContain('only the AIStatus extension will refresh.');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('>Confirm</button>');
    expect(html).not.toContain('disabled=""');
  });

  it('disables buttons and displays Resetting... label when isResetting is true', () => {
    const html = renderHardResetDialog({ open: true, isResetting: true });

    expect(html).toContain('>Resetting...</button>');
    expect(html).not.toContain('>Confirm</button>');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Cancel<\/button>/);
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>Resetting\.\.\.<\/button>/,
    );
  });

  it('uses AIStatus Dark design-system CSS tokens and no light-theme #ffffff surfaces', () => {
    const html = renderHardResetDialog({ open: true });

    expect(html).toContain('var(--color-surface-container)');
    expect(html).toContain('var(--color-surface-container-low)');
    expect(html).toContain('var(--color-surface-container-high)');
    expect(html).toContain('var(--color-primary)');
    expect(html).toContain('var(--color-on-primary)');
    expect(html).toContain('var(--color-tertiary)');
    expect(html).toContain('var(--color-border-subtle)');
    expect(html).toContain('var(--radius-md)');
    expect(html.toLowerCase()).not.toContain('#ffffff');
    expect(html).not.toMatch(/#fff(?:fff)?\b/i);
  });
});

describe('App Hard Reset SSR wiring', () => {
  it('renders Hard reset AIStatus strictly before Refresh telemetry, hides dialog initially, and leaves button enabled', () => {
    const html = renderToStaticMarkup(React.createElement(App));
    const labels = extractButtonAriaLabels(html);
    const hardResetIndex = labels.indexOf('Hard reset AIStatus');
    const refreshIndex = labels.indexOf('Refresh telemetry');

    expect(hardResetIndex).toBeGreaterThanOrEqual(0);
    expect(refreshIndex).toBeGreaterThan(hardResetIndex);
    expect(labels.slice(0, 4)).toEqual([
      'Hard reset AIStatus',
      'Refresh telemetry',
      'Pop out to floating window',
      'Open settings',
    ]);
    expect(html).not.toContain('data-testid="hard-reset-dialog"');
    const hardResetButtonMatch = html.match(
      /<button[^>]*aria-label="Hard reset AIStatus"[\s\S]*?<\/button>/,
    );
    expect(hardResetButtonMatch).not.toBeNull();
    const hardResetButtonHtml = hardResetButtonMatch?.[0] ?? '';
    expect(hardResetButtonHtml).not.toContain('disabled=""');
    expect(hardResetButtonHtml).not.toContain('ag-spin');
  });
});
