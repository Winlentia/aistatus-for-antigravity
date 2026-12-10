import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultAlertSettings,
  createInitialExtensionState,
  type AlertSettings,
  type ExtensionState,
  type SubagentActivitySummary,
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
        cell.id = `:settings-view-id-${idCounter}:`;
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
  let hostListener: ((message: HostToWebviewMessage) => void) | null = null;
  const postToHost = vi.fn();
  const api = {
    getState: vi.fn(() => undefined),
    setState: vi.fn(),
    postMessage: vi.fn(),
  };

  return {
    api,
    postToHost,
    onHostMessage: vi.fn(
      (cb: (message: HostToWebviewMessage) => void): (() => void) => {
        hostListener = cb;
        return () => {
          if (hostListener === cb) {
            hostListener = null;
          }
        };
      },
    ),
    emitHostMessage(message: HostToWebviewMessage) {
      hostListener?.(message);
    },
    reset() {
      hostListener = null;
      postToHost.mockClear();
      api.getState.mockClear();
      api.setState.mockClear();
      api.postMessage.mockClear();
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

import {
  SettingsView,
  type SettingsViewProps,
} from '../src/webview/components/SettingsView';
import {
  App,
  isIdleDisturbActive,
  isTrulyIdle,
} from '../src/webview/App';

function renderSettingsView(
  overrides: Partial<AlertSettings> = {},
  callbacks: Partial<
    Pick<SettingsViewProps, 'onUpdateSettings' | 'onClose' | 'onOpenVscodeSettings'>
  > = {},
): string {
  return renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: createDefaultAlertSettings(overrides),
      onUpdateSettings: callbacks.onUpdateSettings ?? (() => {}),
      onClose: callbacks.onClose ?? (() => {}),
      onOpenVscodeSettings: callbacks.onOpenVscodeSettings ?? (() => {}),
    }),
  );
}

function collectElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') {
    return acc;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectElements(item, predicate, acc);
    }
    return acc;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) {
      acc.push(el);
    }
    collectElements(el.props.children as React.ReactNode, predicate, acc);
  }
  return acc;
}

function expandNode(node: React.ReactNode, path = '0'): React.ReactNode {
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
    return node.map((child, idx) => expandNode(child, `${path}.${idx}`));
  }
  if (React.isValidElement(node)) {
    const element = node as React.ReactElement<{ children?: React.ReactNode }>;
    if (typeof element.type === 'function') {
      const rendered = appHookRuntime.enterInstance(path, () =>
        (element.type as (props: unknown) => React.ReactNode)(element.props),
      );
      return expandNode(rendered, `${path}.c`);
    }
    const nextChildren = expandNode(element.props.children, `${path}.k`);
    return React.cloneElement(element, undefined, nextChildren);
  }
  return node;
}

function makeSubagent(
  status: SubagentActivitySummary['status'],
  id = `sub-${status}`,
): SubagentActivitySummary {
  return {
    id,
    cascadeId: `cascade-${id}`,
    role: 'Worker',
    status,
    updatedAt: Date.UTC(2026, 11, 2, 12, 0, 0),
    activities: [],
  };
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
  appHookRuntime.endSession();
  vi.unstubAllGlobals();
});

describe('SettingsView Idle Disturb Mode', () => {
  it('renders Idle Disturb Mode toggle and description under ALERT TRIGGERS', () => {
    const offHtml = renderSettingsView({ idleDisturbMode: false });

    expect(offHtml).toContain('id="settings-triggers"');
    expect(offHtml).toContain('>ALERT TRIGGERS</h2>');
    expect(offHtml).toContain('>Idle Disturb Mode</span>');
    expect(offHtml).toContain(
      'Highlight the panel with an animated rainbow gradient when the chat is idle/finished and nothing is running to grab your attention.',
    );
    expect(offHtml).toMatch(
      /<button[^>]*role="switch"[^>]*aria-checked="false"[^>]*aria-label="Idle Disturb Mode"/,
    );

    const onHtml = renderSettingsView({ idleDisturbMode: true });
    expect(onHtml).toMatch(
      /<button[^>]*role="switch"[^>]*aria-checked="true"[^>]*aria-label="Idle Disturb Mode"/,
    );
  });

  it('invokes onUpdateSettings({ idleDisturbMode }) when toggled', () => {
    const onUpdateSettings = vi.fn();
    appHookRuntime.beginSession();
    try {
      const offTree = expandNode(
        React.createElement(SettingsView, {
          settings: createDefaultAlertSettings({
            idleDisturbMode: false,
          }),
          onUpdateSettings,
          onClose: () => {},
          onOpenVscodeSettings: () => {},
        }),
      );

      const offSwitch = collectElements(
        offTree,
        (el) =>
          el.type === 'button' &&
          el.props.role === 'switch' &&
          el.props['aria-label'] === 'Idle Disturb Mode',
      )[0];
      expect(offSwitch).toBeDefined();
      expect(offSwitch.props['aria-checked']).toBe(false);
      (offSwitch.props.onClick as () => void)();
      expect(onUpdateSettings).toHaveBeenCalledWith({ idleDisturbMode: true });

      onUpdateSettings.mockClear();
      const onTree = expandNode(
        React.createElement(SettingsView, {
          settings: createDefaultAlertSettings({
            idleDisturbMode: true,
          }),
          onUpdateSettings,
          onClose: () => {},
          onOpenVscodeSettings: () => {},
        }),
      );

      const onSwitch = collectElements(
        onTree,
        (el) =>
          el.type === 'button' &&
          el.props.role === 'switch' &&
          el.props['aria-label'] === 'Idle Disturb Mode',
      )[0];
      expect(onSwitch.props['aria-checked']).toBe(true);
      (onSwitch.props.onClick as () => void)();
      expect(onUpdateSettings).toHaveBeenCalledWith({ idleDisturbMode: false });
    } finally {
      appHookRuntime.endSession();
    }
  });
});

describe('isTrulyIdle and isIdleDisturbActive', () => {
  function makeState(
    overrides: Partial<ExtensionState> = {},
    settingsOverrides: Partial<AlertSettings> = {},
  ): ExtensionState {
    const base = createInitialExtensionState({
      idleDisturbMode: true,
      ...settingsOverrides,
    });
    return {
      ...base,
      connectionStatus: 'connected',
      agentStatus: 'idle',
      subagents: [],
      ...overrides,
    };
  }

  it('activates only when connected, idle, zero active subagents, settings closed, and idleDisturbMode enabled', () => {
    const trulyIdleState = makeState();
    expect(isTrulyIdle(trulyIdleState, false)).toBe(true);
    expect(isIdleDisturbActive(trulyIdleState, false)).toBe(true);

    // Completed/disconnected subagents do not block idle disturb mode
    const finishedSubagentsState = makeState({
      subagents: [makeSubagent('idle'), makeSubagent('disconnected')],
    });
    expect(isTrulyIdle(finishedSubagentsState, false)).toBe(true);
    expect(isIdleDisturbActive(finishedSubagentsState, false)).toBe(true);

    // Running or waiting subagents block idle disturb mode
    expect(
      isIdleDisturbActive(makeState({ subagents: [makeSubagent('thinking')] }), false),
    ).toBe(false);
    expect(
      isIdleDisturbActive(
        makeState({ subagents: [makeSubagent('waiting_for_input')] }),
        false,
      ),
    ).toBe(false);

    // Non-idle root agent statuses block idle disturb mode
    expect(isIdleDisturbActive(makeState({ agentStatus: 'thinking' }), false)).toBe(false);
    expect(isIdleDisturbActive(makeState({ agentStatus: 'working' }), false)).toBe(false);
    expect(
      isIdleDisturbActive(makeState({ agentStatus: 'waiting_for_input' }), false),
    ).toBe(false);
    expect(isIdleDisturbActive(makeState({ agentStatus: 'disconnected' }), false)).toBe(
      false,
    );

    // Non-connected statuses block idle disturb mode
    expect(
      isIdleDisturbActive(makeState({ connectionStatus: 'disconnected' }), false),
    ).toBe(false);
    expect(
      isIdleDisturbActive(makeState({ connectionStatus: 'connecting' }), false),
    ).toBe(false);
    expect(isIdleDisturbActive(makeState({ connectionStatus: 'error' }), false)).toBe(
      false,
    );

    // Settings view open blocks idle disturb mode
    expect(isTrulyIdle(trulyIdleState, true)).toBe(false);
    expect(isIdleDisturbActive(trulyIdleState, true)).toBe(false);

    // Disabled setting blocks idle disturb mode even when truly idle
    const disabledState = makeState({}, { idleDisturbMode: false });
    expect(isTrulyIdle(disabledState, false)).toBe(true);
    expect(isIdleDisturbActive(disabledState, false)).toBe(false);
  });
});

describe('App .ag-idle-disturb integration & CSS contract', () => {
  it('applies .ag-idle-disturb only on the Idle pill (not the full App background) when truly idle with no active subagents', () => {
    const renderApp = (): React.ReactElement<Record<string, unknown>> => {
      let tree = expandNode(React.createElement(App));
      for (let i = 0; i < 4; i += 1) {
        if (!appHookRuntime.flushEffects()) {
          break;
        }
        tree = expandNode(React.createElement(App));
      }
      return tree as React.ReactElement<Record<string, unknown>>;
    };

    const findIdleDisturbNodes = (tree: React.ReactNode) =>
      collectElements(
        tree,
        (el) =>
          typeof el.props.className === 'string' &&
          el.props.className.includes('ag-idle-disturb'),
      );

    const baseState = createInitialExtensionState({
      idleDisturbMode: true,
    });

    appHookRuntime.beginSession();
    try {
      // Initial disconnected state -> inactive
      const initialTree = renderApp();
      expect(initialTree.props.className).toBeUndefined();
      expect(initialTree.props['data-idle-disturb']).toBe('false');
      expect(findIdleDisturbNodes(initialTree)).toHaveLength(0);

      // Connected + idle + no subagents + idleDisturbMode: true -> active on Idle pill only
      hostBridgeMock.emitHostMessage({
        type: 'state:update',
        payload: {
          ...baseState,
          connectionStatus: 'connected',
          agentStatus: 'idle',
          subagents: [],
        },
      });
      const activeTree = renderApp();
      expect(activeTree.props.className).toBeUndefined();
      expect(activeTree.props['data-idle-disturb']).toBe('true');
      const disturbNodes = findIdleDisturbNodes(activeTree);
      expect(disturbNodes).toHaveLength(1);
      expect(disturbNodes[0].type).toBe('span');

      // Connected + idle + active subagent -> inactive (shows Waiting Subagent instead)
      hostBridgeMock.emitHostMessage({
        type: 'state:update',
        payload: {
          ...baseState,
          connectionStatus: 'connected',
          agentStatus: 'idle',
          subagents: [makeSubagent('thinking')],
        },
      });
      const subagentBusyTree = renderApp();
      expect(subagentBusyTree.props.className).toBeUndefined();
      expect(subagentBusyTree.props['data-idle-disturb']).toBe('false');
      expect(findIdleDisturbNodes(subagentBusyTree)).toHaveLength(0);

      // Truly idle again, then Settings opened -> inactive
      hostBridgeMock.emitHostMessage({
        type: 'state:update',
        payload: {
          ...baseState,
          connectionStatus: 'connected',
          agentStatus: 'idle',
          subagents: [],
        },
      });
      hostBridgeMock.emitHostMessage({ type: 'ui:openSettings' });
      const settingsOpenTree = renderApp();
      expect(settingsOpenTree.props.className).toBeUndefined();
      expect(settingsOpenTree.props['data-idle-disturb']).toBe('false');
      expect(findIdleDisturbNodes(settingsOpenTree)).toHaveLength(0);
    } finally {
      appHookRuntime.endSession();
    }
  });

  it('defines fast 1.2s animated rainbow gradient and reduced-motion fallback for .ag-idle-disturb in base.css', () => {
    const css = readFileSync(
      resolve(__dirname, '../src/webview/styles/base.css'),
      'utf8',
    );
    expect(css).toContain('@keyframes ag-rainbow-shift');
    expect(css).toContain('.ag-idle-disturb');
    expect(css).toContain('linear-gradient(');
    expect(css).toContain('animation: ag-rainbow-shift 1.2s linear infinite');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('animation: none !important;');
  });
});
