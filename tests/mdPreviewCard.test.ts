import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isHostToWebviewMessage,
  isMdPreviewState,
  isWebviewToHostMessage,
} from '../src/shared/protocol';
import {
  createInitialMdPreviewState,
  type MdPreviewState,
} from '../src/shared/types';
import {
  MdPreviewCard,
  clampScrollTop,
  resolvePreviewImageSrc,
  sanitizePreviewHref,
  type MdPreviewCardProps,
} from '../src/webview/components/MdPreviewCard';

function makePreviewState(
  overrides: Partial<MdPreviewState> = {},
): MdPreviewState {
  return {
    ...createInitialMdPreviewState(),
    ...overrides,
  };
}

function renderMdPreviewCard(
  previewOverrides: Partial<MdPreviewState> = {},
  propOverrides: Partial<Omit<MdPreviewCardProps, 'preview'>> = {},
): string {
  const props: MdPreviewCardProps = {
    preview: makePreviewState(previewOverrides),
    onSelectFile: () => {},
    onClearFile: () => {},
    onOpenInEditor: () => {},
    onToggleCollapse: () => {},
    onScrollTopChange: () => {},
    ...propOverrides,
  };
  return renderToStaticMarkup(React.createElement(MdPreviewCard, props));
}

beforeEach(() => {
  vi.stubGlobal('React', React);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mdPreview protocol guards', () => {
  it('validates MdPreviewState objects and rejects malformed ones', () => {
    const valid = createInitialMdPreviewState();
    expect(isMdPreviewState(valid)).toBe(true);

    const ready = makePreviewState({
      status: 'ready',
      fileName: 'README.md',
      relativePath: 'docs/README.md',
      mode: 'markdown',
      content: '# Hello',
      resolvedImageMap: { './img.png': 'https://webview/img.png' },
      collapsed: false,
      scrollTop: 120,
      lastUpdatedIso: '2026-12-02T15:00:00.000Z',
    });
    expect(isMdPreviewState(ready)).toBe(true);

    expect(isMdPreviewState(null)).toBe(false);
    expect(isMdPreviewState([])).toBe(false);
    expect(isMdPreviewState({ ...valid, status: 'unknown' })).toBe(false);
    expect(isMdPreviewState({ ...valid, mode: 'html' })).toBe(false);
    expect(isMdPreviewState({ ...valid, scrollTop: -1 })).toBe(false);
    expect(isMdPreviewState({ ...valid, scrollTop: Number.NaN })).toBe(false);
    expect(
      isMdPreviewState({
        ...valid,
        resolvedImageMap: { './img.png': 123 },
      }),
    ).toBe(false);
    expect(
      isMdPreviewState({ ...valid, collapsed: 'false' }),
    ).toBe(false);
  });

  it('validates host-to-webview mdPreview:update messages', () => {
    const payload = makePreviewState({
      status: 'ready',
      fileName: 'notes.md',
      relativePath: 'notes.md',
      collapsed: false,
      content: 'Hello',
    });

    expect(
      isHostToWebviewMessage({
        type: 'mdPreview:update',
        payload,
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'mdPreview:update',
        payload: { ...payload, status: 'bad' },
      }),
    ).toBe(false);
  });

  it('validates webview-to-host mdPreview:* messages and rejects invalid payloads', () => {
    expect(isWebviewToHostMessage({ type: 'mdPreview:selectFile' })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'mdPreview:clearFile' })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'mdPreview:openInEditor' })).toBe(
      true,
    );
    expect(
      isWebviewToHostMessage({
        type: 'mdPreview:setCollapsed',
        payload: { collapsed: true },
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'mdPreview:setScrollTop',
        payload: { scrollTop: 240 },
      }),
    ).toBe(true);

    expect(
      isWebviewToHostMessage({
        type: 'mdPreview:setCollapsed',
        payload: { collapsed: 'yes' },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'mdPreview:setScrollTop',
        payload: { scrollTop: -10 },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'mdPreview:setScrollTop',
        payload: { scrollTop: Number.POSITIVE_INFINITY },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'mdPreview:unknown',
      }),
    ).toBe(false);
  });
});

describe('MdPreviewCard pure helpers', () => {
  it('sanitizes href values allowing https, http, mailto, and # fragments only', () => {
    expect(sanitizePreviewHref('https://example.com/docs?a=1#top')).toBe(
      'https://example.com/docs?a=1#top',
    );
    expect(sanitizePreviewHref('  http://localhost:3000/test  ')).toBe(
      'http://localhost:3000/test',
    );
    expect(sanitizePreviewHref('mailto:dev@example.com')).toBe(
      'mailto:dev@example.com',
    );
    expect(sanitizePreviewHref('#section-2')).toBe('#section-2');

    expect(sanitizePreviewHref('javascript:alert(1)')).toBeUndefined();
    expect(sanitizePreviewHref('  JAVASCRIPT:void(0) ')).toBeUndefined();
    expect(sanitizePreviewHref('vbscript:msgbox(1)')).toBeUndefined();
    expect(sanitizePreviewHref('data:text/html,<script>1</script>')).toBeUndefined();
    expect(sanitizePreviewHref('')).toBeUndefined();
    expect(sanitizePreviewHref('   ')).toBeUndefined();
    expect(sanitizePreviewHref('https://')).toBeUndefined();
    expect(sanitizePreviewHref('./relative.md')).toBeUndefined();
    expect(sanitizePreviewHref(undefined)).toBeUndefined();
  });

  it('resolves mapped webview image URIs and safe image sources while rejecting unsafe or unmapped local paths', () => {
    const map = {
      './diagram.png': 'https://file+.vscode-resource.vscode-cdn.net/diagram.png',
      'assets/logo.svg': 'vscode-webview://host/assets/logo.svg',
    };

    expect(resolvePreviewImageSrc('./diagram.png', map)).toBe(
      'https://file+.vscode-resource.vscode-cdn.net/diagram.png',
    );
    expect(resolvePreviewImageSrc('assets/logo.svg', map)).toBe(
      'vscode-webview://host/assets/logo.svg',
    );
    expect(
      resolvePreviewImageSrc('https://cdn.example.com/pic.png', map),
    ).toBe('https://cdn.example.com/pic.png');
    expect(
      resolvePreviewImageSrc('http://localhost:8080/pic.png', map),
    ).toBe('http://localhost:8080/pic.png');
    expect(
      resolvePreviewImageSrc('data:image/png;base64,iVBORw0KGgo=', map),
    ).toBe('data:image/png;base64,iVBORw0KGgo=');

    expect(resolvePreviewImageSrc('./missing.png', map)).toBeUndefined();
    expect(resolvePreviewImageSrc('/etc/passwd', map)).toBeUndefined();
    expect(resolvePreviewImageSrc('javascript:alert(1)', map)).toBeUndefined();
    expect(
      resolvePreviewImageSrc('data:text/html,<script>1</script>', map),
    ).toBeUndefined();
    expect(resolvePreviewImageSrc('toString', map)).toBeUndefined();
    expect(resolvePreviewImageSrc(undefined, map)).toBeUndefined();
  });

  it('clamps scrollTop targets within viewport bounds and handles non-finite/non-positive inputs', () => {
    expect(clampScrollTop(0, 1000, 320)).toBe(0);
    expect(clampScrollTop(-40, 1000, 320)).toBe(0);
    expect(clampScrollTop(Number.NaN, 1000, 320)).toBe(0);
    expect(clampScrollTop(Number.POSITIVE_INFINITY, 1000, 320)).toBe(0);

    expect(clampScrollTop(150.4, 1000, 320)).toBe(150);
    expect(clampScrollTop(900, 1000, 320)).toBe(680);
    expect(clampScrollTop(100, 200, 320)).toBe(0);
    expect(clampScrollTop(145.6, 0, 0)).toBe(146);
  });
});

describe('MdPreviewCard rendering', () => {
  it('renders empty state with MD PREVIEWER header, Select file hint, and no viewport body', () => {
    const html = renderMdPreviewCard({ status: 'empty', collapsed: true });

    expect(html).toContain('id="section-md-preview"');
    expect(html).toContain('>MD PREVIEWER</span>');
    expect(html).toContain('>Select file</span>');
    expect(html).not.toContain('md-preview-viewport');
    expect(html).not.toContain('aria-label="Change file"');
    expect(html).not.toContain('aria-label="Clear"');
  });

  it('renders no-workspace hint when no folder is open', () => {
    const html = renderMdPreviewCard({
      status: 'no-workspace',
      collapsed: true,
    });

    expect(html).toContain('>MD PREVIEWER</span>');
    expect(html).toContain('>No folder</span>');
    expect(html).not.toContain('md-preview-viewport');
  });

  it('renders GFM markdown safely with wrapped tables, disabled task checkboxes, resolved images, blocked javascript links, and escaped raw HTML', () => {
    const markdownContent = [
      '# Project Plan',
      '',
      '- [x] Completed task',
      '- [ ] Pending task',
      '',
      '| Name | Status |',
      '| --- | --- |',
      '| Preview | Ready |',
      '',
      '![Architecture](./arch.png)',
      '',
      '[Safe Link](https://example.com)',
      '[Unsafe Link](javascript:alert(1))',
      '',
      '<script>alert("xss")</script>',
    ].join('\n');

    const html = renderMdPreviewCard({
      status: 'ready',
      fileName: 'PLAN.md',
      relativePath: 'docs/PLAN.md',
      mode: 'markdown',
      content: markdownContent,
      resolvedImageMap: {
        './arch.png': 'https://file+.vscode-resource.vscode-cdn.net/arch.png',
      },
      collapsed: false,
    });

    expect(html).toContain('md-preview-viewport');
    expect(html).toContain('md-preview-prose');
    expect(html).toContain('docs/PLAN.md');
    expect(html).toContain('<h1>Project Plan</h1>');

    // GFM table wrapped for horizontal scroll
    expect(html).toContain('<div class="md-preview-table-wrap"><table>');

    // Read-only disabled task list checkboxes
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*disabled=""/);
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked=""/);

    // Resolved image src
    expect(html).toContain(
      'src="https://file+.vscode-resource.vscode-cdn.net/arch.png"',
    );
    expect(html).toContain('alt="Architecture"');

    // Safe link preserved, javascript: link neutralized to <span>
    expect(html).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">Safe Link</a>',
    );
    expect(html).toContain('<span>Unsafe Link</span>');
    expect(html).not.toContain('javascript:');

    // Raw HTML is escaped as text rather than rendered as a <script> tag
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders plaintext mode inside <pre class="md-preview-plaintext"> without Markdown parsing', () => {
    const html = renderMdPreviewCard({
      status: 'ready',
      fileName: 'notes.txt',
      relativePath: 'notes.txt',
      mode: 'plaintext',
      content: '# Not a heading\n**raw text**',
      collapsed: false,
    });

    expect(html).toContain('md-preview-viewport');
    expect(html).toContain('<pre class="md-preview-plaintext">');
    expect(html).toContain('# Not a heading');
    expect(html).not.toContain('<h1>');
    expect(html).not.toContain('<strong>');
  });

  it('renders missing and error states when expanded', () => {
    const missingHtml = renderMdPreviewCard({
      status: 'missing',
      fileName: 'GONE.md',
      relativePath: 'GONE.md',
      collapsed: false,
    });

    expect(missingHtml).toContain('Pinned file was moved or deleted.');
    expect(missingHtml).toContain('>Select another file</button>');
    expect(missingHtml).not.toContain('md-preview-viewport');

    const errorHtml = renderMdPreviewCard({
      status: 'error',
      fileName: 'BIG.md',
      relativePath: 'BIG.md',
      errorMessage: 'File exceeds preview limit (512 KB).',
      collapsed: false,
    });

    expect(errorHtml).toContain('File exceeds preview limit (512 KB).');
    expect(errorHtml).toContain('>Open in Editor</button>');
    expect(errorHtml).not.toContain('md-preview-viewport');
  });

  it('renders header actions when pinned and collapsed while hiding viewport body', () => {
    const html = renderMdPreviewCard({
      status: 'ready',
      fileName: 'README.md',
      relativePath: 'README.md',
      mode: 'markdown',
      content: '# Hidden when collapsed',
      collapsed: true,
    });

    expect(html).toContain('aria-label="Change file"');
    expect(html).toContain('aria-label="Open in Editor"');
    expect(html).toContain('aria-label="Clear"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('md-preview-viewport');
    expect(html).not.toContain('Hidden when collapsed');
  });
});
