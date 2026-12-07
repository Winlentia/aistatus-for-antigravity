import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const vscodeApiMock = vi.hoisted(() => {
  let state: unknown = undefined;
  const getState = vi.fn(() => state);
  const setState = vi.fn((next: unknown) => {
    state = next;
  });
  const postMessage = vi.fn();

  return {
    getState,
    setState,
    postMessage,
    readRawState: () => state,
    reset(initialState: unknown = undefined) {
      state = initialState;
      getState.mockClear();
      setState.mockClear();
      postMessage.mockClear();
    },
    api: {
      getState,
      setState,
      postMessage,
    },
  };
});

vi.mock('../src/webview/vscodeApi', () => ({
  getVsCodeApi: () => vscodeApiMock.api,
}));

import {
  ACTIVE_CHAT_COLLAPSED_DEFAULT,
  ACTIVITY_HEIGHT_DEFAULT,
  ACTIVITY_HEIGHT_MAX,
  ACTIVITY_HEIGHT_MIN,
  ALERTS_COLLAPSED_DEFAULT,
  LIMITS_COLLAPSED_DEFAULT,
  MD_PREVIEW_HEIGHT_DEFAULT,
  MD_PREVIEW_HEIGHT_MAX,
  MD_PREVIEW_HEIGHT_MIN,
  clampSectionHeight,
  patchPersistedWebviewState,
  readPersistedLayoutState,
} from '../src/webview/utils/layoutPersistence';
import {
  ResizeHandle,
  computeNextKeyboardHeight,
  type ResizeHandleProps,
} from '../src/webview/components/ui/ResizeHandle';
import { ResizeHandle as UiBarrelResizeHandle } from '../src/webview/components/ui';
import { ActivityThinksCard } from '../src/webview/components/ActivityThinksCard';
import { MdPreviewCard } from '../src/webview/components/MdPreviewCard';
import { AlertsSoundCard } from '../src/webview/components/AlertsSoundCard';
import {
  createDefaultAlertSettings,
  createInitialMdPreviewState,
} from '../src/shared/types';

function renderResizeHandle(overrides: Partial<ResizeHandleProps> = {}): string {
  const props: ResizeHandleProps = {
    ariaLabel: 'Resize Activity feed section',
    currentHeight: ACTIVITY_HEIGHT_DEFAULT,
    minHeight: ACTIVITY_HEIGHT_MIN,
    maxHeight: ACTIVITY_HEIGHT_MAX,
    defaultHeight: ACTIVITY_HEIGHT_DEFAULT,
    onResize: () => {},
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(ResizeHandle, props));
}

beforeEach(() => {
  vscodeApiMock.reset();
});

describe('clampSectionHeight', () => {
  it('returns valid finite numbers within range', () => {
    expect(clampSectionHeight(240, 100, 600, 220)).toBe(240);
    expect(clampSectionHeight(100, 100, 600, 220)).toBe(100);
    expect(clampSectionHeight(600, 100, 600, 220)).toBe(600);
  });

  it('clamps below min and above max', () => {
    expect(clampSectionHeight(40, 100, 600, 220)).toBe(100);
    expect(clampSectionHeight(-50, 100, 600, 220)).toBe(100);
    expect(clampSectionHeight(999, 100, 600, 220)).toBe(600);
  });

  it('rounds fractional finite numbers before clamping', () => {
    expect(clampSectionHeight(220.4, 100, 600, 220)).toBe(220);
    expect(clampSectionHeight(220.6, 100, 600, 220)).toBe(221);
    expect(clampSectionHeight(99.6, 100, 600, 220)).toBe(100);
    expect(clampSectionHeight(600.4, 100, 600, 220)).toBe(600);
  });

  it('returns fallback for NaN, Infinity, and non-number inputs', () => {
    expect(clampSectionHeight(Number.NaN, 100, 600, 220)).toBe(220);
    expect(clampSectionHeight(Number.POSITIVE_INFINITY, 100, 600, 220)).toBe(220);
    expect(clampSectionHeight(Number.NEGATIVE_INFINITY, 100, 600, 220)).toBe(220);
    expect(clampSectionHeight('250', 100, 600, 220)).toBe(220);
    expect(clampSectionHeight(null, 100, 600, 220)).toBe(220);
    expect(clampSectionHeight(undefined, 100, 600, 220)).toBe(220);
    expect(clampSectionHeight({}, 100, 600, 220)).toBe(220);
  });
});

describe('readPersistedLayoutState', () => {
  it('returns defaults when state is empty or non-record', () => {
    const expectedDefaults = {
      activityFeedHeight: ACTIVITY_HEIGHT_DEFAULT,
      mdPreviewHeight: MD_PREVIEW_HEIGHT_DEFAULT,
      alertsCollapsed: ALERTS_COLLAPSED_DEFAULT,
      limitsCollapsed: LIMITS_COLLAPSED_DEFAULT,
      activeChatCollapsed: ACTIVE_CHAT_COLLAPSED_DEFAULT,
    };

    expect(readPersistedLayoutState()).toEqual(expectedDefaults);
    expect(readPersistedLayoutState(null)).toEqual(expectedDefaults);
    expect(readPersistedLayoutState([])).toEqual(expectedDefaults);
    expect(readPersistedLayoutState('invalid')).toEqual(expectedDefaults);
    expect(readPersistedLayoutState(42)).toEqual(expectedDefaults);
  });

  it('reads valid persisted values from explicit raw payload or vscode state', () => {
    expect(
      readPersistedLayoutState({
        activityFeedHeight: 340,
        mdPreviewHeight: 480,
        alertsCollapsed: false,
        limitsCollapsed: true,
        activeChatCollapsed: true,
      }),
    ).toEqual({
      activityFeedHeight: 340,
      mdPreviewHeight: 480,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: true,
    });

    vscodeApiMock.reset({
      selectedProvider: 'claude',
      activityFeedHeight: 180,
      mdPreviewHeight: 260,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: false,
    });

    expect(readPersistedLayoutState()).toEqual({
      activityFeedHeight: 180,
      mdPreviewHeight: 260,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: false,
    });
    expect(vscodeApiMock.getState).toHaveBeenCalledTimes(1);
  });

  it('clamps out-of-range dimensions and falls back for invalid collapsed booleans', () => {
    expect(
      readPersistedLayoutState({
        activityFeedHeight: 10,
        mdPreviewHeight: 5000,
        alertsCollapsed: 'false',
        limitsCollapsed: 'true',
        activeChatCollapsed: 1,
      }),
    ).toEqual({
      activityFeedHeight: ACTIVITY_HEIGHT_MIN,
      mdPreviewHeight: MD_PREVIEW_HEIGHT_MAX,
      alertsCollapsed: ALERTS_COLLAPSED_DEFAULT,
      limitsCollapsed: LIMITS_COLLAPSED_DEFAULT,
      activeChatCollapsed: ACTIVE_CHAT_COLLAPSED_DEFAULT,
    });

    expect(
      readPersistedLayoutState({
        activityFeedHeight: 900,
        mdPreviewHeight: 50,
        alertsCollapsed: true,
        limitsCollapsed: true,
        activeChatCollapsed: true,
      }),
    ).toEqual({
      activityFeedHeight: ACTIVITY_HEIGHT_MAX,
      mdPreviewHeight: MD_PREVIEW_HEIGHT_MIN,
      alertsCollapsed: true,
      limitsCollapsed: true,
      activeChatCollapsed: true,
    });
  });
});

describe('patchPersistedWebviewState', () => {
  it('preserves existing selectedProvider and sibling keys across layout updates', () => {
    vscodeApiMock.reset({ selectedProvider: 'claude', customKey: 'keep-me' });

    patchPersistedWebviewState({ activityFeedHeight: 280 });
    expect(vscodeApiMock.readRawState()).toEqual({
      selectedProvider: 'claude',
      customKey: 'keep-me',
      activityFeedHeight: 280,
    });

    patchPersistedWebviewState({ mdPreviewHeight: 410 });
    expect(vscodeApiMock.readRawState()).toEqual({
      selectedProvider: 'claude',
      customKey: 'keep-me',
      activityFeedHeight: 280,
      mdPreviewHeight: 410,
    });

    patchPersistedWebviewState({ alertsCollapsed: false });
    expect(vscodeApiMock.readRawState()).toEqual({
      selectedProvider: 'claude',
      customKey: 'keep-me',
      activityFeedHeight: 280,
      mdPreviewHeight: 410,
      alertsCollapsed: false,
    });

    patchPersistedWebviewState({ limitsCollapsed: true });
    expect(vscodeApiMock.readRawState()).toEqual({
      selectedProvider: 'claude',
      customKey: 'keep-me',
      activityFeedHeight: 280,
      mdPreviewHeight: 410,
      alertsCollapsed: false,
      limitsCollapsed: true,
    });

    patchPersistedWebviewState({ activeChatCollapsed: true });
    expect(vscodeApiMock.readRawState()).toEqual({
      selectedProvider: 'claude',
      customKey: 'keep-me',
      activityFeedHeight: 280,
      mdPreviewHeight: 410,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: true,
    });
  });

  it('writes a clean state object when existing persisted state is non-object', () => {
    vscodeApiMock.reset(null);

    patchPersistedWebviewState({ activityFeedHeight: 250 });

    expect(vscodeApiMock.setState).toHaveBeenCalledWith({
      activityFeedHeight: 250,
    });
  });
});

describe('computeNextKeyboardHeight', () => {
  it('increases height on ArrowDown and decreases on ArrowUp', () => {
    expect(computeNextKeyboardHeight('ArrowDown', 220, 100, 600, 220)).toBe(240);
    expect(computeNextKeyboardHeight('ArrowUp', 220, 100, 600, 220)).toBe(200);
    expect(computeNextKeyboardHeight('ArrowDown', 220, 100, 600, 220, 15)).toBe(235);
    expect(computeNextKeyboardHeight('ArrowUp', 220, 100, 600, 220, 15)).toBe(205);
  });

  it('clamps ArrowDown at maxHeight and ArrowUp at minHeight', () => {
    expect(computeNextKeyboardHeight('ArrowDown', 590, 100, 600, 220)).toBe(600);
    expect(computeNextKeyboardHeight('ArrowUp', 110, 100, 600, 220)).toBe(100);
  });

  it('resets to defaultHeight on Home', () => {
    expect(computeNextKeyboardHeight('Home', 450, 100, 600, 220)).toBe(220);
  });

  it('returns null for unrecognized keys', () => {
    expect(computeNextKeyboardHeight('Enter', 220, 100, 600, 220)).toBeNull();
    expect(computeNextKeyboardHeight('ArrowLeft', 220, 100, 600, 220)).toBeNull();
    expect(computeNextKeyboardHeight('Escape', 220, 100, 600, 220)).toBeNull();
  });
});

describe('ResizeHandle', () => {
  it('is re-exported from src/webview/components/ui/index.ts', () => {
    expect(UiBarrelResizeHandle).toBe(ResizeHandle);
  });

  it('renders accessible separator attributes and tabIndex', () => {
    const html = renderResizeHandle({
      ariaLabel: 'Resize MD Previewer section',
      currentHeight: 360,
      minHeight: MD_PREVIEW_HEIGHT_MIN,
      maxHeight: MD_PREVIEW_HEIGHT_MAX,
      defaultHeight: MD_PREVIEW_HEIGHT_DEFAULT,
    });

    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-orientation="horizontal"');
    expect(html).toContain('aria-label="Resize MD Previewer section"');
    expect(html).toContain('aria-valuenow="360"');
    expect(html).toContain(`aria-valuemin="${MD_PREVIEW_HEIGHT_MIN}"`);
    expect(html).toContain(`aria-valuemax="${MD_PREVIEW_HEIGHT_MAX}"`);
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('title="Drag to resize (double-click to reset)"');
  });
});

describe('Phase 14 component integration (resizable cards & sticky dock)', () => {
  it('ActivityThinksCard applies clamped feedHeight and renders its ResizeHandle', () => {
    const html = renderToStaticMarkup(
      React.createElement(ActivityThinksCard, {
        agentStatus: 'thinking',
        activities: [
          {
            id: 'a1',
            kind: 'thinking',
            message: 'Analyzing workspace',
            timestamp: 1_700_000_000_000,
          },
        ],
        feedHeight: 380,
      }),
    );

    expect(html).toContain('height:380px');
    expect(html).toContain('aria-label="Resize Activity and Thinks section"');
    expect(html).toContain('aria-valuenow="380"');

    const clampedHtml = renderToStaticMarkup(
      React.createElement(ActivityThinksCard, {
        agentStatus: 'idle',
        activities: [],
        feedHeight: 9999,
      }),
    );
    expect(clampedHtml).toContain(`height:${ACTIVITY_HEIGHT_MAX}px`);
    expect(clampedHtml).toContain(`aria-valuenow="${ACTIVITY_HEIGHT_MAX}"`);
  });

  it('MdPreviewCard renders dynamic viewportHeight and ResizeHandle only when expanded and ready', () => {
    const readyPreview = {
      ...createInitialMdPreviewState(),
      status: 'ready' as const,
      fileName: 'README.md',
      relativePath: 'README.md',
      content: '# Hello',
      collapsed: false,
    };

    const expandedHtml = renderToStaticMarkup(
      React.createElement(MdPreviewCard, {
        preview: readyPreview,
        onSelectFile: () => {},
        onClearFile: () => {},
        onOpenInEditor: () => {},
        onToggleCollapse: () => {},
        onScrollTopChange: () => {},
        viewportHeight: 450,
      }),
    );

    expect(expandedHtml).toContain('height:450px');
    expect(expandedHtml).toContain('aria-label="Resize MD Previewer section"');
    expect(expandedHtml).toContain('aria-valuenow="450"');

    const collapsedHtml = renderToStaticMarkup(
      React.createElement(MdPreviewCard, {
        preview: { ...readyPreview, collapsed: true },
        onSelectFile: () => {},
        onClearFile: () => {},
        onOpenInEditor: () => {},
        onToggleCollapse: () => {},
        onScrollTopChange: () => {},
        viewportHeight: 450,
      }),
    );
    expect(collapsedHtml).not.toContain('Resize MD Previewer section');

    const missingHtml = renderToStaticMarkup(
      React.createElement(MdPreviewCard, {
        preview: { ...readyPreview, status: 'missing' as const },
        onSelectFile: () => {},
        onClearFile: () => {},
        onOpenInEditor: () => {},
        onToggleCollapse: () => {},
        onScrollTopChange: () => {},
      }),
    );
    expect(missingHtml).not.toContain('Resize MD Previewer section');
  });

  it('AlertsSoundCard respects controlled collapsed state and defaults to collapsed', () => {
    const settings = createDefaultAlertSettings();

    const defaultHtml = renderToStaticMarkup(
      React.createElement(AlertsSoundCard, {
        settings,
        onUpdateSettings: () => {},
        onTestSound: () => {},
      }),
    );
    expect(defaultHtml).toContain('aria-expanded="false"');
    expect(defaultHtml).not.toContain('Desktop Notifications');

    const expandedHtml = renderToStaticMarkup(
      React.createElement(AlertsSoundCard, {
        settings,
        collapsed: false,
        onUpdateSettings: () => {},
        onTestSound: () => {},
      }),
    );
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('Desktop Notifications');
  });
});
