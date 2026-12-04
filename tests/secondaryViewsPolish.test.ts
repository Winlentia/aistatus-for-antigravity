import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DisconnectedState,
  type DisconnectedStateProps,
} from '../src/webview/components/DisconnectedState';

function renderDisconnectedState(
  overrides: Partial<DisconnectedStateProps> = {},
): string {
  const props: DisconnectedStateProps = {
    status: 'disconnected',
    message: 'Language server unreachable.',
    onRetry: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(DisconnectedState, props));
}

beforeEach(() => {
  vi.stubGlobal('React', React);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DisconnectedState dark-palette contracts', () => {
  it('renders subtle card border, translucent waiting badge for disconnected state, and Sky Cyan retry button', () => {
    const html = renderDisconnectedState({
      status: 'disconnected',
      message: 'Local server offline.',
    });

    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Antigravity Offline');
    expect(html).toContain('Local server offline.');
    expect(html).toContain('border:1px solid var(--color-border-subtle)');
    expect(html).toContain('background-color:var(--color-pill-waiting-bg)');
    expect(html).toContain(
      'border:1px solid var(--color-pill-waiting-border)',
    );
    expect(html).toContain('color:var(--color-pill-waiting-fg)');
    expect(html).toContain('background-color:var(--color-primary-container)');
    expect(html).toContain('color:var(--color-on-primary)');
    expect(html).toContain(
      'border:1px solid var(--color-pill-thinking-border)',
    );
    expect(html).toContain('>Retry Connection</button>');
    expect(html).not.toContain('Open Extension Settings');
  });

  it('renders translucent thinking badge, spinner, and disabled Connecting... button when connecting', () => {
    const html = renderDisconnectedState({
      status: 'connecting',
      message: '   ',
    });

    expect(html).toContain('Connecting to Antigravity...');
    expect(html).toContain(
      'Unable to reach the local Antigravity language server.',
    );
    expect(html).toContain('background-color:var(--color-pill-thinking-bg)');
    expect(html).toContain(
      'border:1px solid var(--color-pill-thinking-border)',
    );
    expect(html).toContain('color:var(--color-pill-thinking-fg)');
    expect(html).toContain('ag-spin');
    expect(html).toContain('disabled=""');
    expect(html).toContain('>Connecting...</button>');
  });

  it('renders translucent error badge and Sky Cyan Open Extension Settings link when onOpenSettings is provided', () => {
    const html = renderDisconnectedState({
      status: 'error',
      message: 'TLS handshake failed.',
      onOpenSettings: vi.fn(),
    });

    expect(html).toContain('Connection Error');
    expect(html).toContain('TLS handshake failed.');
    expect(html).toContain('background-color:var(--color-pill-error-bg)');
    expect(html).toContain('border:1px solid var(--color-pill-error-border)');
    expect(html).toContain('color:var(--color-pill-error-fg)');
    expect(html).toContain('color:var(--color-primary)');
    expect(html).toContain('>Open Extension Settings</button>');
  });
});

describe('mdPreview.css dark-palette harmonization', () => {
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
  );
  const css = fs.readFileSync(
    path.join(repoRoot, 'src/webview/styles/mdPreview.css'),
    'utf8',
  );

  it('uses subtle dark borders and dividers instead of harsh outline-variant borders', () => {
    expect(css).toContain('border: 1px solid var(--color-border-subtle);');
    expect(css).toContain('border-bottom: 1px solid var(--color-divider-subtle);');
    expect(css).toContain('border-top: 1px solid var(--color-divider-subtle);');
    expect(css).toContain('border: 1px solid var(--color-divider-subtle);');
  });

  it('uses Sky Cyan and Mint Teal accents for links, checkboxes, blockquotes, and inline code', () => {
    expect(css).toContain('accent-color: var(--color-primary-container);');
    expect(css).toContain('color: var(--color-primary);');
    expect(css).toContain(
      'border-left: 3px solid var(--color-primary-container);',
    );
    expect(css).toContain('color: var(--color-tertiary);');
    expect(css).toContain('color: var(--color-on-surface);');
  });
});
