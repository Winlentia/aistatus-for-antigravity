import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  createInitialExtensionState,
  type WorkspaceUiLayoutState,
} from '../src/shared/types';
import type { HostToWebviewMessage } from '../src/shared/protocol';

const appHookRuntime = vi.hoisted(() => {
  interface HookCell {
    state?: unknown;
    ref?: { current: unknown };
    memo?: { deps: readonly unknown[] | undefined; value: unknown };
    id?: string;
    effectDeps?: readonly unknown[];
    cleanup?: (() => void) | void;
  }

  let active = false;
  let instancePath = 'root';
  let hookIndex = 0;
  let idCounter = 0;
  const store = new Map<string, HookCell[]>();
  const pendingEffects: Array<{
    cell: HookCell;
    deps: readonly unknown[] | undefined;
    effect: () => void | (() => void);
  }> = [];

  function depsEqual(
    a: readonly unknown[] | undefined,
    b: readonly unknown[] | undefined,
  ): boolean {
    if (!a || !b || a.length !== b.length) {
      return false;
    }
    return a.every((val, idx) => Object.is(val, b[idx]));
  }

  function nextCell(): HookCell {
    let cells = store.get(instancePath);
    if (!cells) {
      cells = [];
      store.set(instancePath, cells);
    }
    let cell = cells[hookIndex];
    if (!cell) {
      cell = {};
      cells[hookIndex] = cell;
    }
    hookIndex += 1;
    return cell;
  }

  return {
    isActive: () => active,
    beginSession() {
      active = true;
      store.clear();
      pendingEffects.length = 0;
      idCounter = 0;
    },
    endSession() {
      for (const cells of store.values()) {
        for (const cell of cells) {
          if (typeof cell.cleanup === 'function') {
            cell.cleanup();
          }
        }
      }
      store.clear();
      pendingEffects.length = 0;
      active = false;
    },
    enterInstance<T>(path: string, fn: () => T): T {
      const prevPath = instancePath;
      const prevIdx = hookIndex;
      instancePath = path;
      hookIndex = 0;
      try {
        return fn();
      } finally {
        instancePath = prevPath;
        hookIndex = prevIdx;
      }
    },
    flushEffects(): boolean {
      if (pendingEffects.length === 0) {
        return false;
      }
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const item of batch) {
        if (!depsEqual(item.cell.effectDeps, item.deps)) {
          if (typeof item.cell.cleanup === 'function') {
            item.cell.cleanup();
          }
          item.cell.effectDeps = item.deps;
          item.cell.cleanup = item.effect();
        }
      }
      return true;
    },
    useState<S>(
      initial: S | (() => S),
    ): [S, (next: S | ((prev: S) => S)) => void] {
      const cell = nextCell();
      if (!('state' in cell)) {
        cell.state =
          typeof initial === 'function' ? (initial as () => S)() : initial;
      }
      const setState = (next: S | ((prev: S) => S)): void => {
        cell.state =
          typeof next === 'function'
            ? (next as (prev: S) => S)(cell.state as S)
            : next;
      };
      return [cell.state as S, setState];
    },
    useRef<T>(initial: T): { current: T } {
      const cell = nextCell();
      if (!cell.ref) {
        cell.ref = { current: initial };
      }
      return cell.ref as { current: T };
    },
    useMemo<T>(factory: () => T, deps: readonly unknown[] | undefined): T {
      const cell = nextCell();
      if (!cell.memo || !depsEqual(cell.memo.deps, deps)) {
        cell.memo = { deps, value: factory() };
      }
      return cell.memo.value as T;
    },
    useCallback<T extends (...args: never[]) => unknown>(
      callback: T,
      deps: readonly unknown[] | undefined,
    ): T {
      const cell = nextCell();
      if (!cell.memo || !depsEqual(cell.memo.deps, deps)) {
        cell.memo = { deps, value: callback };
      }
      return cell.memo.value as T;
    },
    useEffect(
      effect: () => void | (() => void),
      deps?: readonly unknown[],
    ): void {
      const cell = nextCell();
      pendingEffects.push({ cell, deps, effect });
    },
    useId(): string {
      const cell = nextCell();
      if (!cell.id) {
        idCounter += 1;
        cell.id = `:layout-persistence-id-${idCounter}:`;
      }
      return cell.id;
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: ((initial: unknown) =>
      appHookRuntime.isActive()
        ? appHookRuntime.useState(initial)
        : actual.useState(initial)) as typeof actual.useState,
    useRef: ((initial: unknown) =>
      appHookRuntime.isActive()
        ? appHookRuntime.useRef(initial)
        : actual.useRef(initial)) as typeof actual.useRef,
    useMemo: ((factory: () => unknown, deps: readonly unknown[]) =>
      appHookRuntime.isActive()
        ? appHookRuntime.useMemo(factory, deps)
        : actual.useMemo(factory, deps)) as typeof actual.useMemo,
    useCallback: ((
      callback: (...args: never[]) => unknown,
      deps: readonly unknown[],
    ) =>
      appHookRuntime.isActive()
        ? appHookRuntime.useCallback(callback, deps)
        : actual.useCallback(callback, deps)) as typeof actual.useCallback,
    useEffect: ((
      effect: () => void | (() => void),
      deps?: readonly unknown[],
    ) =>
      appHookRuntime.isActive()
        ? appHookRuntime.useEffect(effect, deps)
        : actual.useEffect(effect, deps)) as typeof actual.useEffect,
    useLayoutEffect: ((
      effect: () => void | (() => void),
      deps?: readonly unknown[],
    ) =>
      appHookRuntime.isActive()
        ? appHookRuntime.useEffect(effect, deps)
        : actual.useLayoutEffect(effect, deps)) as typeof actual.useLayoutEffect,
    useId: (() =>
      appHookRuntime.isActive()
        ? appHookRuntime.useId()
        : actual.useId()) as typeof actual.useId,
  };
});

const hostBridgeMock = vi.hoisted(() => {
  let state: unknown = undefined;
  let hostListener: ((message: HostToWebviewMessage) => void) | null = null;
  const getState = vi.fn(() => state);
  const setState = vi.fn((next: unknown) => {
    state = next;
  });
  const postMessage = vi.fn();
  const postToHost = vi.fn();
  const onHostMessage = vi.fn(
    (cb: (message: HostToWebviewMessage) => void): (() => void) => {
      hostListener = cb;
      return () => {
        if (hostListener === cb) {
          hostListener = null;
        }
      };
    },
  );

  return {
    api: {
      getState,
      setState,
      postMessage,
    },
    getState,
    setState,
    postMessage,
    postToHost,
    onHostMessage,
    readRawState: () => state,
    emitHostMessage(message: HostToWebviewMessage) {
      hostListener?.(message);
    },
    reset(initialState: unknown = undefined) {
      state = initialState;
      hostListener = null;
      getState.mockClear();
      setState.mockClear();
      postMessage.mockClear();
      postToHost.mockClear();
      onHostMessage.mockClear();
    },
  };
});

vi.mock('../src/webview/vscodeApi', () => ({
  getVsCodeApi: () => hostBridgeMock.api,
  onHostMessage: hostBridgeMock.onHostMessage,
  postToHost: hostBridgeMock.postToHost,
}));

vi.mock('../src/webview/hooks/useThemeMode', () => ({
  useThemeMode: vi.fn(),
}));

vi.mock('../src/webview/utils/soundEngine', () => ({
  soundEngine: {
    unlock: vi.fn(async () => true),
    play: vi.fn(async () => ({ played: true, blocked: false })),
    dispose: vi.fn(),
  },
}));

import { App } from '../src/webview/App';
import { ActiveChatCard } from '../src/webview/components/ActiveChatCard';
import { ActivityThinksCard } from '../src/webview/components/ActivityThinksCard';
import { AlertsSoundCard } from '../src/webview/components/AlertsSoundCard';
import { LimitsCard } from '../src/webview/components/LimitsCard';
import { MdPreviewCard } from '../src/webview/components/MdPreviewCard';
import * as layoutPersistence from '../src/webview/utils/layoutPersistence';

function expandAndCapture(
  node: React.ReactNode,
  captured: Map<unknown, Record<string, unknown>>,
  path = '0',
): React.ReactNode {
  if (
    node === null ||
    node === undefined ||
    typeof node === 'boolean' ||
    typeof node === 'string' ||
    typeof node === 'number'
  ) {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((child, idx) =>
      expandAndCapture(child, captured, `${path}.${idx}`),
    );
  }
  if (React.isValidElement(node)) {
    const element = node as React.ReactElement<Record<string, unknown>>;
    if (typeof element.type === 'function') {
      captured.set(element.type, element.props);
      const rendered = appHookRuntime.enterInstance(path, () =>
        (element.type as (props: unknown) => React.ReactNode)(element.props),
      );
      return expandAndCapture(rendered, captured, `${path}.c`);
    }
    const nextChildren = expandAndCapture(
      element.props.children as React.ReactNode,
      captured,
      `${path}.k`,
    );
    return React.cloneElement(element, undefined, nextChildren);
  }
  return node;
}

function renderAppWithCapturedCards(): Map<unknown, Record<string, unknown>> {
  let captured = new Map<unknown, Record<string, unknown>>();
  expandAndCapture(React.createElement(App), captured);
  for (let i = 0; i < 4; i += 1) {
    if (!appHookRuntime.flushEffects()) {
      break;
    }
    captured = new Map<unknown, Record<string, unknown>>();
    expandAndCapture(React.createElement(App), captured);
  }
  return captured;
}

beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
  });
  hostBridgeMock.reset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('layoutPersistence constants & helpers', () => {
  it('re-exports canonical shared layout defaults and bounds', () => {
    expect(layoutPersistence.ACTIVITY_HEIGHT_DEFAULT).toBe(ACTIVITY_HEIGHT_DEFAULT);
    expect(layoutPersistence.ACTIVITY_HEIGHT_MIN).toBe(ACTIVITY_HEIGHT_MIN);
    expect(layoutPersistence.ACTIVITY_HEIGHT_MAX).toBe(ACTIVITY_HEIGHT_MAX);
    expect(layoutPersistence.MD_PREVIEW_HEIGHT_DEFAULT).toBe(
      MD_PREVIEW_HEIGHT_DEFAULT,
    );
    expect(layoutPersistence.MD_PREVIEW_HEIGHT_MIN).toBe(MD_PREVIEW_HEIGHT_MIN);
    expect(layoutPersistence.MD_PREVIEW_HEIGHT_MAX).toBe(MD_PREVIEW_HEIGHT_MAX);
    expect(layoutPersistence.ALERTS_COLLAPSED_DEFAULT).toBe(
      ALERTS_COLLAPSED_DEFAULT,
    );
    expect(layoutPersistence.LIMITS_COLLAPSED_DEFAULT).toBe(
      LIMITS_COLLAPSED_DEFAULT,
    );
    expect(layoutPersistence.ACTIVE_CHAT_COLLAPSED_DEFAULT).toBe(
      ACTIVE_CHAT_COLLAPSED_DEFAULT,
    );
  });

  it('hydrateLayoutFromHostState normalizes valid host uiLayout and clamps out-of-range heights', () => {
    const hydrated = layoutPersistence.hydrateLayoutFromHostState(
      {
        activityFeedHeight: 40.4,
        mdPreviewHeight: 9999.2,
        limitsCollapsed: true,
        activeChatCollapsed: true,
        alertsCollapsed: false,
        selectedProvider: 'gemini',
      },
      'claude',
    );

    expect(hydrated).toEqual({
      activityFeedHeight: ACTIVITY_HEIGHT_MIN,
      mdPreviewHeight: MD_PREVIEW_HEIGHT_MAX,
      limitsCollapsed: true,
      activeChatCollapsed: true,
      alertsCollapsed: false,
      selectedProvider: 'claude',
    });

    const rounded = layoutPersistence.hydrateLayoutFromHostState(
      {
        activityFeedHeight: 333.6,
        mdPreviewHeight: 444.4,
        limitsCollapsed: false,
        activeChatCollapsed: true,
        alertsCollapsed: false,
        selectedProvider: 'claude',
      },
      'claude',
    );

    expect(rounded).toEqual({
      activityFeedHeight: 334,
      mdPreviewHeight: 444,
      limitsCollapsed: false,
      activeChatCollapsed: true,
      alertsCollapsed: false,
      selectedProvider: 'claude',
    });
  });

  it('hydrateLayoutFromHostState falls back to local fallback or defaults when uiLayout is missing or malformed while preserving host selectedProvider', () => {
    const localFallback: layoutPersistence.PersistedLayoutState = {
      activityFeedHeight: 360,
      mdPreviewHeight: 500,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: true,
    };

    expect(
      layoutPersistence.hydrateLayoutFromHostState(undefined, 'claude', localFallback),
    ).toEqual({
      ...localFallback,
      selectedProvider: 'claude',
    });

    expect(
      layoutPersistence.hydrateLayoutFromHostState(
        {
          activityFeedHeight: 'bad',
          mdPreviewHeight: Number.NaN,
          limitsCollapsed: 'yes',
          activeChatCollapsed: null,
          alertsCollapsed: 0,
          selectedProvider: 'gemini',
        },
        'claude',
        localFallback,
      ),
    ).toEqual({
      ...localFallback,
      selectedProvider: 'claude',
    });

    expect(layoutPersistence.hydrateLayoutFromHostState(null, 'claude')).toEqual({
      activityFeedHeight: ACTIVITY_HEIGHT_DEFAULT,
      mdPreviewHeight: MD_PREVIEW_HEIGHT_DEFAULT,
      limitsCollapsed: LIMITS_COLLAPSED_DEFAULT,
      activeChatCollapsed: ACTIVE_CHAT_COLLAPSED_DEFAULT,
      alertsCollapsed: ALERTS_COLLAPSED_DEFAULT,
      selectedProvider: 'claude',
    });
  });

  it('syncPersistedLayoutCache writes all 6 layout fields while preserving unrelated keys', () => {
    hostBridgeMock.reset({
      customKey: 'keep-me',
      nested: { ok: true },
      activityFeedHeight: 150,
    });

    const layout: WorkspaceUiLayoutState = {
      activityFeedHeight: 310,
      mdPreviewHeight: 420,
      limitsCollapsed: true,
      activeChatCollapsed: true,
      alertsCollapsed: false,
      selectedProvider: 'claude',
    };

    layoutPersistence.syncPersistedLayoutCache(layout);

    expect(hostBridgeMock.readRawState()).toEqual({
      customKey: 'keep-me',
      nested: { ok: true },
      ...layout,
    });
    expect(hostBridgeMock.setState).toHaveBeenCalledTimes(1);
  });

  it('round-trips readPersistedLayoutState and patchPersistedWebviewState warm cache', () => {
    hostBridgeMock.reset({ unrelated: 123 });

    layoutPersistence.patchPersistedWebviewState({
      activityFeedHeight: 295,
      mdPreviewHeight: 410,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: false,
      selectedProvider: 'claude',
    });

    expect(layoutPersistence.readPersistedLayoutState()).toEqual({
      activityFeedHeight: 295,
      mdPreviewHeight: 410,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: false,
    });
    expect(hostBridgeMock.readRawState()).toEqual({
      unrelated: 123,
      activityFeedHeight: 295,
      mdPreviewHeight: 410,
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: false,
      selectedProvider: 'claude',
    });
  });

  it('persistLayoutPatch updates warm cache and emits ui:updateLayout', () => {
    hostBridgeMock.reset({ selectedProvider: 'gemini', keep: 'yes' });

    layoutPersistence.persistLayoutPatch({ activityFeedHeight: 275 });

    expect(hostBridgeMock.readRawState()).toEqual({
      selectedProvider: 'gemini',
      keep: 'yes',
      activityFeedHeight: 275,
    });
    expect(hostBridgeMock.postMessage).toHaveBeenCalledWith({
      type: 'ui:updateLayout',
      payload: { activityFeedHeight: 275 },
    });

    const customPost = vi.fn();
    layoutPersistence.persistLayoutPatch({ alertsCollapsed: false }, customPost);

    expect(hostBridgeMock.readRawState()).toEqual({
      selectedProvider: 'gemini',
      keep: 'yes',
      activityFeedHeight: 275,
      alertsCollapsed: false,
    });
    expect(customPost).toHaveBeenCalledWith({
      type: 'ui:updateLayout',
      payload: { alertsCollapsed: false },
    });
  });
});

describe('App host layout hydration & ui:updateLayout sync', () => {
  it('uses local warm cache before first state:update and does NOT post stale provider:select on mount', () => {
    hostBridgeMock.reset({
      selectedProvider: 'claude',
      activityFeedHeight: 345,
      mdPreviewHeight: 515,
      limitsCollapsed: true,
      activeChatCollapsed: true,
      alertsCollapsed: false,
    });

    appHookRuntime.beginSession();
    try {
      const initialCards = renderAppWithCapturedCards();
      expect(hostBridgeMock.postToHost).toHaveBeenCalledWith({
        type: 'webview:ready',
      });
      expect(hostBridgeMock.postToHost).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'provider:select' }),
      );
      expect(initialCards.get(MdPreviewCard)?.viewportHeight).toBe(515);
    } finally {
      appHookRuntime.endSession();
    }
  });

  it('hydrates layout/collapse/provider from host state:update, syncs warm cache, and emits ui:updateLayout on committed changes', () => {
    hostBridgeMock.reset({
      unrelatedKey: 'preserve-me',
      selectedProvider: 'claude',
      activityFeedHeight: 150,
      mdPreviewHeight: 200,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      alertsCollapsed: true,
    });

    const hostLayout: WorkspaceUiLayoutState = {
      activityFeedHeight: 410,
      mdPreviewHeight: 560,
      limitsCollapsed: true,
      activeChatCollapsed: true,
      alertsCollapsed: false,
      selectedProvider: 'gemini',
    };

    appHookRuntime.beginSession();
    try {
      renderAppWithCapturedCards();
      hostBridgeMock.postToHost.mockClear();

      const baseState = createInitialExtensionState();
      hostBridgeMock.emitHostMessage({
        type: 'state:update',
        payload: {
          ...baseState,
          connectionStatus: 'connected',
          selectedProvider: 'gemini',
          uiLayout: hostLayout,
        },
      });

      const hydratedCards = renderAppWithCapturedCards();
      expect(hydratedCards.get(LimitsCard)?.selectedProvider).toBe('gemini');
      expect(hydratedCards.get(LimitsCard)?.collapsed).toBe(true);
      expect(hydratedCards.get(ActiveChatCard)?.collapsed).toBe(true);
      expect(hydratedCards.get(ActivityThinksCard)?.feedHeight).toBe(410);
      expect(hydratedCards.get(MdPreviewCard)?.viewportHeight).toBe(560);
      expect(hydratedCards.get(AlertsSoundCard)?.collapsed).toBe(false);

      expect(hostBridgeMock.readRawState()).toEqual({
        unrelatedKey: 'preserve-me',
        ...hostLayout,
      });

      const limitsToggle = hydratedCards.get(LimitsCard)?.onToggleCollapse as (
        collapsed: boolean,
      ) => void;
      const activeChatToggle = hydratedCards.get(ActiveChatCard)
        ?.onToggleCollapse as (collapsed: boolean) => void;
      const activityCommit = hydratedCards.get(ActivityThinksCard)
        ?.onFeedHeightCommit as (height: number) => void;
      const mdPreviewCommit = hydratedCards.get(MdPreviewCard)
        ?.onViewportHeightCommit as (height: number) => void;
      const alertsToggle = hydratedCards.get(AlertsSoundCard)
        ?.onToggleCollapse as (collapsed: boolean) => void;

      limitsToggle(false);
      activeChatToggle(false);
      activityCommit(290);
      mdPreviewCommit(390);
      alertsToggle(true);

      expect(hostBridgeMock.postToHost.mock.calls).toEqual([
        [{ type: 'ui:updateLayout', payload: { limitsCollapsed: false } }],
        [{ type: 'ui:updateLayout', payload: { activeChatCollapsed: false } }],
        [{ type: 'ui:updateLayout', payload: { activityFeedHeight: 290 } }],
        [{ type: 'ui:updateLayout', payload: { mdPreviewHeight: 390 } }],
        [{ type: 'ui:updateLayout', payload: { alertsCollapsed: true } }],
      ]);

      expect(hostBridgeMock.readRawState()).toEqual({
        unrelatedKey: 'preserve-me',
        selectedProvider: 'gemini',
        limitsCollapsed: false,
        activeChatCollapsed: false,
        activityFeedHeight: 290,
        mdPreviewHeight: 390,
        alertsCollapsed: true,
      });

      const updatedCards = renderAppWithCapturedCards();
      expect(updatedCards.get(LimitsCard)?.collapsed).toBe(false);
      expect(updatedCards.get(ActiveChatCard)?.collapsed).toBe(false);
      expect(updatedCards.get(ActivityThinksCard)?.feedHeight).toBe(290);
      expect(updatedCards.get(MdPreviewCard)?.viewportHeight).toBe(390);
      expect(updatedCards.get(AlertsSoundCard)?.collapsed).toBe(true);
    } finally {
      appHookRuntime.endSession();
    }
  });

  it('patches only selectedProvider into warm cache when state:update omits uiLayout', () => {
    hostBridgeMock.reset({
      activityFeedHeight: 333,
      selectedProvider: 'gemini',
    });

    appHookRuntime.beginSession();
    try {
      renderAppWithCapturedCards();

      const baseState = createInitialExtensionState();
      delete baseState.uiLayout;

      hostBridgeMock.emitHostMessage({
        type: 'state:update',
        payload: {
          ...baseState,
          connectionStatus: 'connected',
          selectedProvider: 'claude',
        },
      });

      const cards = renderAppWithCapturedCards();
      expect(cards.get(LimitsCard)?.selectedProvider).toBe('claude');
      expect(cards.get(ActivityThinksCard)?.feedHeight).toBe(333);
      expect(hostBridgeMock.readRawState()).toEqual({
        activityFeedHeight: 333,
        selectedProvider: 'claude',
      });
    } finally {
      appHookRuntime.endSession();
    }
  });
});
