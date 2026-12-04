import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultAlertSettings,
  type AlertSettings,
} from '../src/shared/types';

const hookRuntime = vi.hoisted(() => {
  interface HookCell {
    state?: unknown;
    ref?: { current: unknown };
    memo?: { deps: readonly unknown[] | undefined; value: unknown };
    id?: string;
  }

  let active = false;
  let instancePath = 'root';
  let hookIndex = 0;
  let idCounter = 0;
  const store = new Map<string, HookCell[]>();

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
      idCounter = 0;
    },
    endSession() {
      store.clear();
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
    useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
      const cell = nextCell();
      const prev = cell.memo;
      const same =
        prev !== undefined &&
        deps !== undefined &&
        prev.deps !== undefined &&
        deps.length === prev.deps.length &&
        deps.every((val, idx) => Object.is(val, prev.deps![idx]));
      if (!same) {
        cell.memo = { deps, value: factory() };
      }
      return cell.memo!.value as T;
    },
    useEffect(): void {},
    useId(): string {
      const cell = nextCell();
      if (!cell.id) {
        idCounter += 1;
        cell.id = `:scope-ui-id-${idCounter}:`;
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
      hookRuntime.isActive()
        ? hookRuntime.useState(initial)
        : actual.useState(initial)) as typeof actual.useState,
    useRef: ((initial: unknown) =>
      hookRuntime.isActive()
        ? hookRuntime.useRef(initial)
        : actual.useRef(initial)) as typeof actual.useRef,
    useMemo: ((factory: () => unknown, deps: readonly unknown[]) =>
      hookRuntime.isActive()
        ? hookRuntime.useMemo(factory, deps)
        : actual.useMemo(factory, deps)) as typeof actual.useMemo,
    useEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) =>
      hookRuntime.isActive()
        ? hookRuntime.useEffect()
        : actual.useEffect(effect, deps)) as typeof actual.useEffect,
    useId: (() =>
      hookRuntime.isActive() ? hookRuntime.useId() : actual.useId()) as typeof actual.useId,
  };
});

import {
  ActivityThinksCard,
  type ActivityThinksCardProps,
} from '../src/webview/components/ActivityThinksCard';
import {
  SettingsView,
  type SettingsViewProps,
} from '../src/webview/components/SettingsView';

type AnyElement = React.ReactElement<Record<string, unknown>>;

function expandTree(node: React.ReactNode, path = 'root'): React.ReactNode {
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
    return node.map((child, idx) => expandTree(child, `${path}[${idx}]`));
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) {
    return node;
  }
  if (typeof node.type === 'function') {
    const comp = node.type as (props: Record<string, unknown>) => React.ReactNode;
    const compName = comp.name || 'Component';
    const nextPath = `${path}/${compName}`;
    const rendered = hookRuntime.enterInstance(nextPath, () => comp(node.props));
    return expandTree(rendered, nextPath);
  }
  if (node.props.children === undefined) {
    return node;
  }
  return React.cloneElement(node, {
    ...node.props,
    children: expandTree(node.props.children as React.ReactNode, `${path}/${String(node.type)}`),
  });
}

function findElements(
  node: React.ReactNode,
  predicate: (el: AnyElement) => boolean,
): AnyElement[] {
  const matches: AnyElement[] = [];
  const walk = (cur: React.ReactNode): void => {
    if (cur === null || cur === undefined || typeof cur === 'boolean') {
      return;
    }
    if (Array.isArray(cur)) {
      for (const child of cur) {
        walk(child);
      }
      return;
    }
    if (React.isValidElement<Record<string, unknown>>(cur)) {
      if (predicate(cur)) {
        matches.push(cur);
      }
      if (cur.props.children !== undefined) {
        walk(cur.props.children as React.ReactNode);
      }
    }
  };
  walk(node);
  return matches;
}

describe('Phase 15 workspace activity scope UI controls', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hookRuntime.endSession();
    vi.unstubAllGlobals();
  });

  function renderActivityCard(
    overrides: Partial<ActivityThinksCardProps> = {},
  ): string {
    const props: ActivityThinksCardProps = {
      agentStatus: 'idle',
      activities: [],
      ...overrides,
    };
    return renderToStaticMarkup(React.createElement(ActivityThinksCard, props));
  }

  function renderSettingsView(
    settingsOverrides: Partial<AlertSettings> = {},
    overrides: Partial<SettingsViewProps> = {},
  ): string {
    const props: SettingsViewProps = {
      settings: createDefaultAlertSettings(settingsOverrides),
      onUpdateSettings: vi.fn(),
      onClose: vi.fn(),
      onOpenVscodeSettings: vi.fn(),
      ...overrides,
    };
    return renderToStaticMarkup(React.createElement(SettingsView, props));
  }

  it('renders inline "Only this project" toggle and workspace-scoped empty state in ActivityThinksCard when currentWorkspaceOnly=true', () => {
    const html = renderActivityCard({
      currentWorkspaceOnly: true,
      onToggleCurrentWorkspaceOnly: vi.fn(),
    });

    expect(html).toContain('Only this project');
    expect(html).toContain('aria-label="Only show activity for this project"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('No activity for this project yet...');
    expect(html).not.toContain('Listening for Antigravity activity...');
  });

  it('renders all-projects empty state and unchecked toggle in ActivityThinksCard when currentWorkspaceOnly=false', () => {
    const html = renderActivityCard({
      currentWorkspaceOnly: false,
      onToggleCurrentWorkspaceOnly: vi.fn(),
    });

    expect(html).toContain('Only this project');
    expect(html).toContain('aria-label="Only show activity for this project"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('Listening for Antigravity activity...');
    expect(html).not.toContain('No activity for this project yet...');
  });

  it('invokes onToggleCurrentWorkspaceOnly when clicking the inline toggle in ActivityThinksCard', () => {
    hookRuntime.beginSession();
    const onToggle = vi.fn();
    const tree = expandTree(
      React.createElement(ActivityThinksCard, {
        agentStatus: 'idle',
        activities: [],
        currentWorkspaceOnly: true,
        onToggleCurrentWorkspaceOnly: onToggle,
      }),
    );

    const switches = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        el.props.role === 'switch' &&
        el.props['aria-label'] === 'Only show activity for this project',
    );
    expect(switches).toHaveLength(1);
    expect(switches[0].props['aria-checked']).toBe(true);

    (switches[0].props.onClick as () => void)();
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it('renders ACTIVITY SCOPE section and invokes onUpdateSettings when toggling "Current project only" in SettingsView', () => {
    const htmlOn = renderSettingsView({ activityCurrentWorkspaceOnly: true });
    expect(htmlOn).toContain('ACTIVITY SCOPE');
    expect(htmlOn).toContain('Current project only');
    expect(htmlOn).toContain(
      'Filter Activity &amp; Thinks, Active Chat, Subagents, and task alerts to the open workspace',
    );

    hookRuntime.beginSession();
    const onUpdateSettings = vi.fn();
    const tree = expandTree(
      React.createElement(SettingsView, {
        settings: createDefaultAlertSettings({
          activityCurrentWorkspaceOnly: true,
        }),
        onUpdateSettings,
        onClose: vi.fn(),
        onOpenVscodeSettings: vi.fn(),
      }),
    );

    const switches = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        el.props.role === 'switch' &&
        el.props['aria-label'] === 'Current project only',
    );
    expect(switches).toHaveLength(1);
    expect(switches[0].props['aria-checked']).toBe(true);

    (switches[0].props.onClick as () => void)();
    expect(onUpdateSettings).toHaveBeenCalledTimes(1);
    expect(onUpdateSettings).toHaveBeenCalledWith({
      activityCurrentWorkspaceOnly: false,
    });
  });
});
