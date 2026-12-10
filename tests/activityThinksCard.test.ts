import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SUBAGENTS,
  formatActivityTimestamp,
  type ActivityItem,
  type AgentActivityStatus,
  type SubagentActivitySummary,
} from '../src/shared/types';

const hookRuntime = vi.hoisted(() => {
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
    useState<S>(initial: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
      const cell = nextCell();
      if (!('state' in cell)) {
        cell.state = typeof initial === 'function' ? (initial as () => S)() : initial;
      }
      const setState = (next: S | ((prev: S) => S)): void => {
        cell.state =
          typeof next === 'function' ? (next as (prev: S) => S)(cell.state as S) : next;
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
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
      const cell = nextCell();
      pendingEffects.push({ cell, deps, effect });
    },
    useId(): string {
      const cell = nextCell();
      if (!cell.id) {
        idCounter += 1;
        cell.id = `:test-id-${idCounter}:`;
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
        ? hookRuntime.useEffect(effect, deps)
        : actual.useEffect(effect, deps)) as typeof actual.useEffect,
    useId: (() =>
      hookRuntime.isActive() ? hookRuntime.useId() : actual.useId()) as typeof actual.useId,
  };
});

import {
  ActivityThinksCard,
  mapActivityBadgeVariant,
  normalizeVisibleSubagents,
  type ActivityThinksCardProps,
} from '../src/webview/components/ActivityThinksCard';
import { mapHeaderStatusPillVariant } from '../src/webview/components/HeaderBar';
import { StatusPill } from '../src/webview/components/ui/StatusPill';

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

beforeEach(() => {
  vi.stubGlobal('React', React);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mapActivityBadgeVariant', () => {
  it('maps every AgentActivityStatus to the expected StatusPillVariant', () => {
    const cases: ReadonlyArray<[AgentActivityStatus, string]> = [
      ['thinking', 'thinking'],
      ['working', 'thinking'],
      ['waiting_for_input', 'waiting'],
      ['disconnected', 'disconnected'],
      ['idle', 'idle'],
      ['error', 'idle'],
    ];

    for (const [status, expected] of cases) {
      expect(mapActivityBadgeVariant(status)).toBe(expected);
    }

    expect(mapActivityBadgeVariant('idle', true)).toBe('waiting_subagent');
    expect(mapActivityBadgeVariant('idle', false)).toBe('idle');
    expect(mapActivityBadgeVariant('thinking', true)).toBe('thinking');
    expect(mapActivityBadgeVariant('working', true)).toBe('thinking');
    expect(mapActivityBadgeVariant('waiting_for_input', true)).toBe('waiting');
    expect(mapActivityBadgeVariant('disconnected', true)).toBe('disconnected');
  });
});

describe('mapHeaderStatusPillVariant', () => {
  it('maps connected agent statuses and non-connected connection statuses accurately', () => {
    expect(mapHeaderStatusPillVariant('connected', 'thinking')).toBe('thinking');
    expect(mapHeaderStatusPillVariant('connected', 'working')).toBe('thinking');
    expect(mapHeaderStatusPillVariant('connected', 'waiting_for_input')).toBe(
      'waiting',
    );
    expect(mapHeaderStatusPillVariant('connected', 'disconnected')).toBe(
      'disconnected',
    );
    expect(mapHeaderStatusPillVariant('connected', 'idle')).toBe('listening');
    expect(mapHeaderStatusPillVariant('connected', 'error')).toBe('listening');

    expect(mapHeaderStatusPillVariant('connecting', 'thinking')).toBe(
      'connecting',
    );
    expect(mapHeaderStatusPillVariant('disconnected', 'thinking')).toBe(
      'disconnected',
    );
    expect(mapHeaderStatusPillVariant('error', 'idle')).toBe('error');
  });
});

describe('StatusPill waiting and idle variants', () => {
  it('renders Waiting in translucent pill-waiting tokens and Idle in surface-container-high', () => {
    const waitingHtml = renderToStaticMarkup(
      React.createElement(StatusPill, { variant: 'waiting' }),
    );
    expect(waitingHtml).toContain('>Needs Input</span>');
    expect(waitingHtml).toContain(
      'background-color:var(--color-pill-waiting-bg)',
    );
    expect(waitingHtml).toContain('color:var(--color-pill-waiting-fg)');

    const idleHtml = renderToStaticMarkup(
      React.createElement(StatusPill, { variant: 'idle' }),
    );
    expect(idleHtml).toContain('>Idle</span>');
    expect(idleHtml).toContain(
      'background-color:var(--color-surface-container-high)',
    );
    expect(idleHtml).toContain('color:var(--color-on-surface-variant)');

    const waitingSubagentHtml = renderToStaticMarkup(
      React.createElement(StatusPill, { variant: 'waiting_subagent' }),
    );
    expect(waitingSubagentHtml).toContain('>Waiting Subagent</span>');
    expect(waitingSubagentHtml).toContain('ag-spin');
    expect(waitingSubagentHtml).toContain(
      'background-color:var(--color-pill-waiting-bg)',
    );
    expect(waitingSubagentHtml).toContain(
      'border:1px solid var(--color-pill-waiting-border)',
    );
    expect(waitingSubagentHtml).toContain('color:var(--color-pill-waiting-fg)');
  });
});

describe('ActivityThinksCard', () => {
  it('renders ACTIVITY & THINKS header, Idle badge, and empty state when activities is empty', () => {
    const html = renderActivityCard({ agentStatus: 'idle', activities: [] });

    expect(html).toContain('id="section-activity"');
    expect(html).toContain('>ACTIVITY &amp; THINKS</h2>');
    expect(html).toContain('>Idle</span>');
    expect(html).toContain('Listening for Antigravity activity...');
    expect(html).not.toContain('role="list"');
  });

  it('renders Thinking... badge with spinner when agentStatus is thinking or working', () => {
    const thinkingHtml = renderActivityCard({ agentStatus: 'thinking' });
    expect(thinkingHtml).toContain('>Thinking...</span>');
    expect(thinkingHtml).toContain('ag-spin');
    expect(thinkingHtml).toContain(
      'background-color:var(--color-pill-thinking-bg)',
    );

    const workingHtml = renderActivityCard({ agentStatus: 'working' });
    expect(workingHtml).toContain('>Thinking...</span>');
  });

  it('renders Waiting badge when agentStatus is waiting_for_input and Disconnected when disconnected', () => {
    const waitingHtml = renderActivityCard({ agentStatus: 'waiting_for_input' });
    expect(waitingHtml).toContain('>Needs Input</span>');
    expect(waitingHtml).toContain(
      'background-color:var(--color-pill-waiting-bg)',
    );

    const disconnectedHtml = renderActivityCard({ agentStatus: 'disconnected' });
    expect(disconnectedHtml).toContain('>Disconnected</span>');
    expect(disconnectedHtml).toContain(
      'background-color:var(--color-pill-error-bg)',
    );
  });

  it('renders Waiting Subagent pill when root is idle with active subagents and Idle when none are active', () => {
    const t1 = new Date(2026, 11, 2, 10, 5, 0).getTime();

    const activeSubagentHtml = renderActivityCard({
      agentStatus: 'idle',
      activities: [],
      subagents: [
        {
          id: 'sub-run',
          cascadeId: 'cascade-sub-run',
          role: 'Verifier',
          status: 'thinking',
          currentStep: 'Running tests',
          updatedAt: t1,
          activities: [],
        },
      ],
    });
    expect(activeSubagentHtml).toContain('>Waiting Subagent</span>');
    expect(activeSubagentHtml).toContain('ag-spin');
    expect(activeSubagentHtml).toContain(
      'background-color:var(--color-pill-waiting-bg)',
    );
    expect(activeSubagentHtml).not.toContain('>Idle</span>');

    const waitingInputSubagentHtml = renderActivityCard({
      agentStatus: 'idle',
      activities: [],
      subagents: [
        {
          id: 'sub-wait',
          cascadeId: 'cascade-sub-wait',
          role: 'Planner',
          status: 'waiting_for_input',
          currentStep: 'Needs confirmation',
          updatedAt: t1,
          activities: [],
        },
      ],
    });
    expect(waitingInputSubagentHtml).toContain('>Waiting Subagent</span>');
    expect(waitingInputSubagentHtml).not.toContain('>Idle</span>');

    const completedOnlyHtml = renderActivityCard({
      agentStatus: 'idle',
      activities: [],
      subagents: [
        {
          id: 'sub-done',
          cascadeId: 'cascade-sub-done',
          role: 'Documenter',
          status: 'idle',
          updatedAt: t1,
          activities: [],
        },
        {
          id: 'sub-lost',
          cascadeId: 'cascade-sub-lost',
          role: 'Offline Worker',
          status: 'disconnected',
          updatedAt: t1,
          activities: [],
        },
      ],
    });
    expect(completedOnlyHtml).toContain('>Idle</span>');
    expect(completedOnlyHtml).not.toContain('>Waiting Subagent</span>');
  });

  it('renders scrollable feed rows with bare colored icons, cyan-tinted active thinking row, subtle dividers, tooltips, and HH:MM:SS timestamps', () => {
    const ts1 = new Date(2026, 11, 2, 4, 34, 21).getTime();
    const ts2 = new Date(2026, 11, 2, 4, 34, 18).getTime();
    const ts3 = new Date(2026, 11, 2, 4, 32, 44).getTime();
    const ts4 = new Date(2026, 11, 2, 4, 30, 4).getTime();
    const ts5 = new Date(2026, 11, 2, 4, 29, 0).getTime();

    const activities: ActivityItem[] = [
      {
        id: '1',
        kind: 'thinking',
        message: 'Synthesizing quota-tracker.ts diff',
        timestamp: ts1,
      },
      {
        id: '2',
        kind: 'completed',
        message: 'Analyzed workspace AST & imports',
        timestamp: ts2,
      },
      {
        id: '3',
        kind: 'warning',
        message: 'Context window trimmed (14.2k tok)',
        timestamp: ts3,
      },
      {
        id: '4',
        kind: 'connection',
        message: 'Attached to local server :49152',
        timestamp: ts4,
      },
      {
        id: '5',
        kind: 'error',
        message: 'RPC stream interrupted',
        timestamp: ts5,
      },
    ];

    const html = renderActivityCard({
      agentStatus: 'thinking',
      activities,
    });

    expect(html).toContain('role="list"');
    expect(html).toContain('aria-label="Activity and thinking feed"');
    expect(html).toContain('height:220px');
    expect(html).toContain('overflow-y:auto');

    // Highlighted active thinking row uses subtle cyan tint & bold label
    expect(html).toContain('title="Synthesizing quota-tracker.ts diff"');
    expect(html).toContain('background-color:var(--color-row-active-bg)');
    expect(html).not.toContain(
      'background-color:var(--color-surface-container-high)',
    );
    expect(html).toContain('font-weight:600');

    // Subtle row dividers
    expect(html).toContain('border-bottom:1px solid var(--color-divider-subtle)');
    expect(html).not.toContain('1px solid var(--color-outline-variant)');

    // Bare colored icons (16x16 wrapper, no filled circle backings)
    expect(html).toContain('width:16px;height:16px;color:var(--color-primary-container)');
    expect(html).toContain('width:16px;height:16px;color:var(--color-tertiary)');
    expect(html).toContain('width:16px;height:16px;color:var(--color-warning)');
    expect(html).toContain(
      'width:16px;height:16px;color:var(--color-on-surface-variant)',
    );
    expect(html).toContain('width:16px;height:16px;color:var(--color-error)');

    expect(html).not.toContain('var(--color-secondary-container)');
    expect(html).not.toContain('var(--color-tertiary-container)');
    expect(html).not.toContain('var(--color-error-container)');
    expect(html).not.toContain('width:20px;height:20px');

    const listMatch = html.match(/<ul[^>]*>.*<\/ul>/);
    expect(listMatch).not.toBeNull();
    expect(listMatch?.[0]).not.toContain('border-radius:var(--radius-full)');

    // Tabular HH:MM:SS timestamps
    expect(html).toContain(`>${formatActivityTimestamp(ts1)}</time>`);
    expect(html).toContain(`>${formatActivityTimestamp(ts2)}</time>`);
    expect(html).toContain(`>${formatActivityTimestamp(ts3)}</time>`);
    expect(html).toContain(`>${formatActivityTimestamp(ts4)}</time>`);
    expect(html).toContain(`>${formatActivityTimestamp(ts5)}</time>`);
  });

  it('handles non-finite timestamps gracefully without crashing and renders muted bare info icon', () => {
    const html = renderActivityCard({
      agentStatus: 'idle',
      activities: [
        {
          id: 'bad-ts',
          kind: 'info',
          message: 'Legacy event without timestamp',
          timestamp: Number.NaN,
        },
      ],
    });

    expect(html).toContain('Legacy event without timestamp');
    expect(html).toContain(
      'width:16px;height:16px;color:var(--color-on-surface-variant)',
    );
    expect(html).toContain('>--:--:--</time>');
    expect(html).not.toContain('dateTime=');
  });

  it('hides Subagents dropdown when subagents is omitted or empty', () => {
    const omittedHtml = renderActivityCard({
      agentStatus: 'idle',
      activities: [
        {
          id: 'root-1',
          kind: 'completed',
          message: 'Root step complete',
          timestamp: Date.UTC(2026, 11, 2, 10, 0, 0),
        },
      ],
    });
    expect(omittedHtml).not.toContain('>Subagents</span>');
    expect(omittedHtml).not.toContain('aria-label="Subagents"');

    const emptyHtml = renderActivityCard({
      agentStatus: 'idle',
      activities: [],
      subagents: [],
    });
    expect(emptyHtml).not.toContain('>Subagents</span>');
    expect(emptyHtml).not.toContain('aria-label="Subagents"');
    expect(emptyHtml).not.toContain('role="list"');
  });

  it('auto-opens Subagents dropdown when active subagents exist, filters out idle/disconnected rows, and hides container when none are active', () => {
    const t1 = new Date(2026, 11, 2, 10, 1, 0).getTime();
    const t2 = new Date(2026, 11, 2, 10, 2, 0).getTime();
    const t3 = new Date(2026, 11, 2, 10, 3, 0).getTime();

    const subagents: SubagentActivitySummary[] = [
      {
        id: 'sub-idle',
        cascadeId: 'cascade-idle',
        role: 'Verifier',
        status: 'idle',
        currentStep: 'All checks passed',
        updatedAt: t3,
        activities: [],
      },
      {
        id: 'sub-disconnected',
        cascadeId: 'cascade-disconnected',
        role: 'Lost Worker',
        status: 'disconnected',
        currentStep: 'Connection dropped',
        updatedAt: t3 + 1_000,
        activities: [],
      },
      {
        id: 'sub-waiting',
        cascadeId: 'cascade-waiting',
        role: 'Planner',
        status: 'waiting_for_input',
        currentStep: 'Awaiting approval',
        updatedAt: t1,
        activities: [],
      },
      {
        id: 'sub-thinking',
        cascadeId: 'cascade-thinking',
        role: 'Parser Worker',
        status: 'thinking',
        currentStep: 'Inspecting AST nodes',
        updatedAt: t2,
        activities: [],
      },
    ];

    expect(normalizeVisibleSubagents(subagents).map((s) => s.id)).toEqual([
      'sub-thinking',
      'sub-waiting',
    ]);

    const html = renderActivityCard({
      agentStatus: 'thinking',
      activities: [],
      subagents,
    });

    expect(html).toContain('>Subagents</span>');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Subagents"');
    expect(html).toContain('>2 active</span>');
    expect(html).toContain('background-color:var(--color-pill-thinking-bg)');
    expect(html).toContain('border:1px solid var(--color-pill-thinking-border)');
    expect(html).toContain('color:var(--color-pill-thinking-fg)');
    expect(html).toContain('background-color:var(--color-surface-container-low)');

    // Running (thinking) -> waiting_for_input; idle and disconnected are filtered out
    const parserIdx = html.indexOf('title="Parser Worker"');
    const plannerIdx = html.indexOf('title="Planner"');
    expect(parserIdx).toBeGreaterThan(-1);
    expect(plannerIdx).toBeGreaterThan(parserIdx);
    expect(html).not.toContain('title="Verifier"');
    expect(html).not.toContain('All checks passed');
    expect(html).not.toContain('title="Lost Worker"');
    expect(html).not.toContain('Connection dropped');

    // Subagents container is completely hidden when only idle/disconnected subagents exist
    const finishedHtml = renderActivityCard({
      agentStatus: 'idle',
      activities: [],
      subagents: [
        { ...subagents[0], id: 'f1', role: 'Documenter', status: 'idle' },
        { ...subagents[0], id: 'f2', role: 'Linter', status: 'disconnected' },
      ],
    });
    expect(finishedHtml).not.toContain('>Subagents</span>');
    expect(finishedHtml).not.toContain('aria-label="Subagents"');
    expect(finishedHtml).not.toContain('Documenter');
    expect(finishedHtml).not.toContain('Linter');
  });

  it('caps rendered active subagents at MAX_SUBAGENTS (5) keeping thinking above waiting_for_input and newest first', () => {
    const baseTime = new Date(2026, 11, 2, 11, 0, 0).getTime();
    const nineSubagents: SubagentActivitySummary[] = [
      {
        id: 'idle-newest',
        cascadeId: 'c1',
        role: 'Newest Idle',
        status: 'idle',
        updatedAt: baseTime + 9_000,
        activities: [],
      },
      {
        id: 'disconnected-newest',
        cascadeId: 'c2',
        role: 'Disconnected Agent',
        status: 'disconnected',
        updatedAt: baseTime + 10_000,
        activities: [],
      },
      {
        id: 'thinking-1',
        cascadeId: 'c3',
        role: 'Active One',
        status: 'thinking',
        updatedAt: baseTime + 1_000,
        activities: [],
      },
      {
        id: 'thinking-2',
        cascadeId: 'c4',
        role: 'Active Two',
        status: 'thinking',
        updatedAt: baseTime + 3_000,
        activities: [],
      },
      {
        id: 'thinking-3',
        cascadeId: 'c5',
        role: 'Active Three',
        status: 'thinking',
        updatedAt: baseTime + 2_000,
        activities: [],
      },
      {
        id: 'waiting-1',
        cascadeId: 'c6',
        role: 'Waiting Oldest',
        status: 'waiting_for_input',
        updatedAt: baseTime + 400,
        activities: [],
      },
      {
        id: 'waiting-2',
        cascadeId: 'c7',
        role: 'Waiting Middle',
        status: 'waiting_for_input',
        updatedAt: baseTime + 4_000,
        activities: [],
      },
      {
        id: 'waiting-3',
        cascadeId: 'c8',
        role: 'Waiting Newest',
        status: 'waiting_for_input',
        updatedAt: baseTime + 5_000,
        activities: [],
      },
      {
        id: 'thinking-nonfinite',
        cascadeId: 'c9',
        role: 'Active NonFinite',
        status: 'thinking',
        updatedAt: Number.NaN,
        activities: [],
      },
    ];

    const normalized = normalizeVisibleSubagents(nineSubagents);
    expect(normalized).toHaveLength(MAX_SUBAGENTS);
    expect(normalized.map((s) => s.id)).toEqual([
      'thinking-2',
      'thinking-3',
      'thinking-1',
      'thinking-nonfinite',
      'waiting-3',
    ]);

    const html = renderActivityCard({
      agentStatus: 'thinking',
      activities: [],
      subagents: nineSubagents,
    });
    expect(html).toContain('Active Two');
    expect(html).toContain('Active Three');
    expect(html).toContain('Active One');
    expect(html).toContain('Active NonFinite');
    expect(html).toContain('Waiting Newest');
    expect(html).not.toContain('Waiting Middle');
    expect(html).not.toContain('Waiting Oldest');
    expect(html).not.toContain('Newest Idle');
    expect(html).not.toContain('Disconnected Agent');
  });

  it('renders running modelLabel pill and subtle single-line title readout without duplicating role or currentStep', () => {
    const t1 = new Date(2026, 11, 2, 11, 30, 0).getTime();
    const html = renderActivityCard({
      agentStatus: 'thinking',
      activities: [],
      subagents: [
        {
          id: 'sub-rich',
          cascadeId: 'c-rich',
          role: 'UI Worker',
          title: 'Build dark subagent rows',
          modelLabel: 'Claude Sonnet 4',
          status: 'thinking',
          currentStep: 'Editing ActivityThinksCard.tsx',
          updatedAt: t1,
          activities: [],
        },
        {
          id: 'sub-dup-title',
          cascadeId: 'c-dup',
          role: 'Planner',
          title: ' planner ',
          modelLabel: 'Gemini 2.5 Pro',
          status: 'waiting_for_input',
          currentStep: 'Awaiting plan approval',
          updatedAt: t1 - 1_000,
          activities: [],
        },
        {
          id: 'sub-same-step',
          cascadeId: 'c-same-step',
          role: 'Verifier',
          title: 'Run vitest suite',
          status: 'thinking',
          currentStep: '  Run vitest suite  ',
          updatedAt: t1 - 2_000,
          activities: [],
        },
      ],
    });

    // Model pill styling and content
    expect(html).toContain('class="type-mono-sm"');
    expect(html).toContain('title="Claude Sonnet 4"');
    expect(html).toContain('>Claude Sonnet 4</span>');
    expect(html).toContain('background-color:var(--color-surface-container-high)');
    expect(html).toContain('border:1px solid var(--color-border-subtle)');
    expect(html).toContain('color:var(--color-on-surface-variant)');

    // Light single-line title readout styling & tooltip
    expect(html).toContain('title="Build dark subagent rows"');
    expect(html).toContain('>Build dark subagent rows</span>');
    expect(html).toContain('font-weight:400');
    expect(html).toContain('>Editing ActivityThinksCard.tsx</span>');

    // Title equal to role (case-insensitive) is omitted, while model pill & step remain
    expect(html).toContain('title="Planner"');
    expect(html).not.toContain('title="planner"');
    expect(html).toContain('>Gemini 2.5 Pro</span>');
    expect(html).toContain('>Awaiting plan approval</span>');

    // Identical currentStep to title is not duplicated back-to-back
    const titleMatches = html.match(/Run vitest suite/g) ?? [];
    // Appears twice in the single title span (title="..." attribute + inner text)
    expect(titleMatches).toHaveLength(2);
  });

  it('supports collapsing Subagents, click-to-inspect subagent steps, empty subagent fallback, and returning/falling back to root chat', () => {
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
          const rendered = hookRuntime.enterInstance(path, () =>
            (element.type as (props: unknown) => React.ReactNode)(element.props),
          );
          return expandNode(rendered, `${path}.c`);
        }
        const nextChildren = expandNode(element.props.children, `${path}.k`);
        return React.cloneElement(element, undefined, nextChildren);
      }
      return node;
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

    function extractText(node: React.ReactNode): string {
      if (node === null || node === undefined || typeof node === 'boolean') {
        return '';
      }
      if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
      }
      if (Array.isArray(node)) {
        return node.map(extractText).join('');
      }
      if (React.isValidElement(node)) {
        return extractText((node as React.ReactElement<{ children?: React.ReactNode }>).props.children);
      }
      return '';
    }

    function renderInteractive(props: ActivityThinksCardProps) {
      let tree = expandNode(React.createElement(ActivityThinksCard, props));
      for (let i = 0; i < 6; i += 1) {
        if (!hookRuntime.flushEffects()) {
          break;
        }
        tree = expandNode(React.createElement(ActivityThinksCard, props));
      }
      return tree;
    }

    const onOpenChat = vi.fn();
    const rootActivities: ActivityItem[] = [
      {
        id: 'root-step',
        kind: 'completed',
        message: 'Root orchestration step',
        timestamp: new Date(2026, 11, 2, 12, 0, 0).getTime(),
        cascadeId: 'root-cascade',
        matchesWorkspace: true,
      },
    ];
    const subagents: SubagentActivitySummary[] = [
      {
        id: 'sub-alpha',
        cascadeId: 'cascade-alpha',
        role: 'Code Reviewer',
        status: 'thinking',
        currentStep: 'Reading diff',
        updatedAt: new Date(2026, 11, 2, 12, 1, 0).getTime(),
        matchesWorkspace: true,
        activities: [
          {
            id: 'alpha-step-1',
            kind: 'thinking',
            message: 'Checking edge cases in parser',
            timestamp: new Date(2026, 11, 2, 12, 1, 0).getTime(),
            cascadeId: 'cascade-alpha',
            matchesWorkspace: true,
          },
        ],
      },
      {
        id: 'sub-beta',
        cascadeId: 'cascade-beta',
        role: 'Empty Worker',
        status: 'waiting_for_input',
        updatedAt: new Date(2026, 11, 2, 12, 0, 30).getTime(),
        activities: [],
      },
    ];

    hookRuntime.beginSession();
    try {
      let tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents,
        onOpenChat,
      });

      // Initially expanded with root feed visible
      expect(extractText(tree)).toContain('Root orchestration step');
      expect(extractText(tree)).not.toContain('Checking edge cases in parser');

      // Click Code Reviewer row to inspect its steps
      const alphaButton = collectElements(
        tree,
        (el) => el.type === 'button' && extractText(el).includes('Code Reviewer'),
      )[0];
      expect(alphaButton).toBeDefined();
      expect(alphaButton.props['aria-pressed']).toBe(false);
      (alphaButton.props.onClick as () => void)();

      tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents,
        onOpenChat,
      });

      const selectedAlphaButton = collectElements(
        tree,
        (el) => el.type === 'button' && extractText(el).includes('Code Reviewer'),
      )[0];
      expect(selectedAlphaButton.props['aria-pressed']).toBe(true);
      expect(extractText(tree)).toContain('Viewing: Code Reviewer');
      expect(extractText(tree)).toContain('Checking edge cases in parser');
      expect(extractText(tree)).not.toContain('Root orchestration step');

      // Clicking subagent step opens its cascadeId
      const subStepBtn = collectElements(
        tree,
        (el) =>
          el.type === 'button' &&
          el.props['aria-label'] === 'Open chat for Checking edge cases in parser',
      )[0];
      expect(subStepBtn).toBeDefined();
      (subStepBtn.props.onClick as () => void)();
      expect(onOpenChat).toHaveBeenCalledWith('cascade-alpha');

      // Click Empty Worker shows fallback empty text
      const betaButton = collectElements(
        tree,
        (el) => el.type === 'button' && extractText(el).includes('Empty Worker'),
      )[0];
      (betaButton.props.onClick as () => void)();
      tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents,
        onOpenChat,
      });
      expect(extractText(tree)).toContain('Viewing: Empty Worker');
      expect(extractText(tree)).toContain('No steps recorded yet');

      // Click "Root Chat" quick-return button restores root feed
      const rootChatBtn = collectElements(
        tree,
        (el) =>
          el.type === 'button' &&
          el.props['aria-label'] === 'Return to root chat feed',
      )[0];
      expect(rootChatBtn).toBeDefined();
      (rootChatBtn.props.onClick as () => void)();
      tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents,
        onOpenChat,
      });
      expect(extractText(tree)).toContain('Root orchestration step');
      expect(extractText(tree)).not.toContain('Viewing:');

      // Select Code Reviewer again, then transition it to idle -> clears selection and falls back to root chat
      const alphaButtonAgain = collectElements(
        tree,
        (el) => el.type === 'button' && extractText(el).includes('Code Reviewer'),
      )[0];
      (alphaButtonAgain.props.onClick as () => void)();
      tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents,
        onOpenChat,
      });
      expect(extractText(tree)).toContain('Viewing: Code Reviewer');

      tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents: [
          { ...subagents[0], status: 'idle' },
          subagents[1],
        ],
        onOpenChat,
      });
      expect(extractText(tree)).toContain('Root orchestration step');
      expect(extractText(tree)).not.toContain('Viewing:');
      expect(extractText(tree)).not.toContain('Code Reviewer');
      expect(extractText(tree)).toContain('Empty Worker');

      // When remaining subagents also transition to idle, Subagents container hides completely
      tree = renderInteractive({
        agentStatus: 'idle',
        activities: rootActivities,
        subagents: subagents.map((s) => ({ ...s, status: 'idle' })),
        onOpenChat,
      });
      expect(extractText(tree)).toContain('Root orchestration step');
      expect(extractText(tree)).not.toContain('Subagents');

      // Subagents reappearing auto-opens the dropdown again, and header toggle collapses it
      tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents,
        onOpenChat,
      });
      const headerToggle = collectElements(
        tree,
        (el) => el.type === 'button' && el.props['aria-expanded'] !== undefined,
      )[0];
      expect(headerToggle.props['aria-expanded']).toBe(true);
      (headerToggle.props.onClick as () => void)();
      tree = renderInteractive({
        agentStatus: 'thinking',
        activities: rootActivities,
        subagents,
        onOpenChat,
      });
      const collapsedHeader = collectElements(
        tree,
        (el) => el.type === 'button' && el.props['aria-expanded'] !== undefined,
      )[0];
      expect(collapsedHeader.props['aria-expanded']).toBe(false);
      expect(
        collectElements(
          tree,
          (el) => el.type === 'ul' && el.props['aria-label'] === 'Subagents',
        ),
      ).toHaveLength(0);
    } finally {
      hookRuntime.endSession();
    }
  });
});
