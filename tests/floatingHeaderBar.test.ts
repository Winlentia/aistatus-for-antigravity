import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HeaderBar,
  type HeaderBarProps,
} from '../src/webview/components/HeaderBar';
import { IconButton } from '../src/webview/components/ui/IconButton';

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

describe('IconButton ariaPressed support', () => {
  it('omits aria-pressed when undefined and sets aria-pressed when boolean', () => {
    const omittedHtml = renderToStaticMarkup(
      React.createElement(IconButton, {
        icon: React.createElement('span', null, 'P'),
        label: 'Pop out to floating window',
      }),
    );
    expect(omittedHtml).not.toContain('aria-pressed');

    const pressedTrueHtml = renderToStaticMarkup(
      React.createElement(IconButton, {
        icon: React.createElement('span', null, 'T'),
        label: 'Disable always on top',
        active: true,
        ariaPressed: true,
      }),
    );
    expect(pressedTrueHtml).toContain('aria-pressed="true"');
    expect(pressedTrueHtml).toContain(
      'background-color:var(--color-pill-thinking-bg)',
    );
    expect(pressedTrueHtml).toContain('color:var(--color-primary)');

    const pressedFalseHtml = renderToStaticMarkup(
      React.createElement(IconButton, {
        icon: React.createElement('span', null, 'F'),
        label: 'Enable always on top',
        active: false,
        ariaPressed: false,
      }),
    );
    expect(pressedFalseHtml).toContain('aria-pressed="false"');
    expect(pressedFalseHtml).toContain('background-color:transparent');
  });
});

describe('HeaderBar floating window and always-on-top controls', () => {
  it('renders Pop out to floating window strictly between Refresh telemetry and Open settings in sidebar mode without aria-pressed', () => {
    const html = renderHeaderBar({
      windowMode: 'sidebar',
      onPopOut: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Refresh telemetry',
      'Pop out to floating window',
      'Open settings',
    ]);
    expect(html).not.toContain('aria-pressed');
    expect(html).not.toContain('Disable always on top');
    expect(html).not.toContain('Enable always on top');
  });

  it('renders Disable always on top with aria-pressed="true" and active styling strictly between Refresh telemetry and Open settings in floating mode when alwaysOnTop is true', () => {
    const html = renderHeaderBar({
      windowMode: 'floating',
      alwaysOnTop: true,
      onPopOut: vi.fn(),
      onToggleAlwaysOnTop: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Refresh telemetry',
      'Disable always on top',
      'Open settings',
    ]);
    expect(html).not.toContain('Pop out to floating window');
    expect(html).toMatch(
      /<button[^>]*aria-label="Disable always on top"[^>]*aria-pressed="true"/,
    );
    expect(html).toMatch(
      /<button[^>]*aria-label="Disable always on top"[^>]*style="[^"]*background-color:var\(--color-pill-thinking-bg\)/,
    );
    expect(html).toMatch(
      /<button[^>]*aria-label="Disable always on top"[^>]*style="[^"]*color:var\(--color-primary\)/,
    );
    expect(html).toMatch(
      /<button[^>]*aria-label="Disable always on top"[^>]*style="[^"]*border:1px solid var\(--color-pill-thinking-border\)/,
    );
  });

  it('renders Enable always on top with aria-pressed="false" and inactive styling strictly between Refresh telemetry and Open settings in floating mode when alwaysOnTop is false', () => {
    const html = renderHeaderBar({
      windowMode: 'floating',
      alwaysOnTop: false,
      onPopOut: vi.fn(),
      onToggleAlwaysOnTop: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Refresh telemetry',
      'Enable always on top',
      'Open settings',
    ]);
    expect(html).not.toContain('Pop out to floating window');
    expect(html).toMatch(
      /<button[^>]*aria-label="Enable always on top"[^>]*aria-pressed="false"/,
    );
    expect(html).toMatch(
      /<button[^>]*aria-label="Enable always on top"[^>]*style="[^"]*background-color:transparent/,
    );
    expect(html).toMatch(
      /<button[^>]*aria-label="Enable always on top"[^>]*style="[^"]*color:var\(--color-on-surface-variant\)/,
    );
    expect(html).toMatch(
      /<button[^>]*aria-label="Enable always on top"[^>]*style="[^"]*border:1px solid transparent/,
    );
  });

  it('remains backwards compatible when windowMode, onPopOut, and onToggleAlwaysOnTop are omitted', () => {
    const html = renderHeaderBar();

    expect(extractButtonAriaLabels(html)).toEqual([
      'Refresh telemetry',
      'Open settings',
    ]);
    expect(html).not.toContain('Pop out to floating window');
    expect(html).not.toContain('always on top');
    expect(html).not.toContain('aria-pressed');
  });

  it('omits toggle button in floating mode when onToggleAlwaysOnTop is omitted', () => {
    const html = renderHeaderBar({
      windowMode: 'floating',
      alwaysOnTop: true,
      onPopOut: vi.fn(),
    });

    expect(extractButtonAriaLabels(html)).toEqual([
      'Refresh telemetry',
      'Open settings',
    ]);
    expect(html).not.toContain('Pop out to floating window');
  });
});
