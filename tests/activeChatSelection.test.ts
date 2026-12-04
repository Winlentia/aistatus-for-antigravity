import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isHostToWebviewMessage,
  isWebviewToHostMessage,
} from '../src/shared/protocol';
import {
  createInitialExtensionState,
  MAX_RECENT_CHATS,
  type ActiveChatContext,
  type RecentChatSummary,
  type ServerConnectionInfo,
  type TaskCompletedEvent,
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
        cell.id = `:active-chat-ui-id-${idCounter}:`;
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
  ActivityListener,
  extractRecentChats,
  parseCascadeActivityPayload,
  RECENT_ACTIVE_BOOST_WINDOW_MS,
  scoreCandidate,
} from '../src/extension/services/activityListener';
import {
  AntigravityClient,
  RPC_ENDPOINTS,
  type RpcTransportFn,
} from '../src/extension/services/antigravityClient';
import {
  ActiveChatCard,
  type ActiveChatCardProps,
} from '../src/webview/components/ActiveChatCard';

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
    children: expandTree(
      node.props.children as React.ReactNode,
      `${path}/${String(node.type)}`,
    ),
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

function createConnection(port = 43123): ServerConnectionInfo {
  return {
    pid: 5555,
    port,
    protocol: 'https',
    csrfToken: 'test-csrf-token',
    discoveredAt: '2026-12-03T20:00:00.000Z',
  };
}

describe('active chat selection shared types and protocol', () => {
  it('defines MAX_RECENT_CHATS === 8 and defaults recentChats and pinnedCascadeId in initial state', () => {
    expect(MAX_RECENT_CHATS).toBe(8);
    const state = createInitialExtensionState();
    expect(state.recentChats).toEqual([]);
    expect(state.pinnedCascadeId).toBeNull();
  });

  it('validates chat:refresh and chat:select webview-to-host messages', () => {
    expect(isWebviewToHostMessage({ type: 'chat:refresh' })).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: 'abc' },
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: null },
      }),
    ).toBe(true);

    const invalidChatSelects: unknown[] = [
      { type: 'chat:select' },
      { type: 'chat:select', payload: null },
      { type: 'chat:select', payload: [] },
      { type: 'chat:select', payload: {} },
      { type: 'chat:select', payload: { cascadeId: undefined } },
      { type: 'chat:select', payload: { cascadeId: '' } },
      { type: 'chat:select', payload: { cascadeId: '   ' } },
      { type: 'chat:select', payload: { cascadeId: '\t\n' } },
      { type: 'chat:select', payload: { cascadeId: 123 } },
      { type: 'chat:select', payload: { cascadeId: true } },
      { type: 'chat:select', payload: { cascadeId: {} } },
    ];

    for (const msg of invalidChatSelects) {
      expect(isWebviewToHostMessage(msg)).toBe(false);
    }
  });

  it('validates recentChats and pinnedCascadeId on host-to-webview state:update messages', () => {
    const baseState = createInitialExtensionState();
    const validRecentChats: RecentChatSummary[] = [
      {
        cascadeId: 'chat-1',
        title: 'Debug active chat',
        status: 'thinking',
        updatedAt: 1_764_792_000_000,
        matchesWorkspace: true,
      },
      {
        cascadeId: 'chat-2',
        title: 'Docs cleanup',
        status: 'idle',
        updatedAt: 1_764_791_000_000,
        matchesWorkspace: false,
      },
    ];

    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: {
          ...baseState,
          recentChats: validRecentChats,
          pinnedCascadeId: 'chat-1',
        },
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: {
          ...baseState,
          recentChats: validRecentChats,
          pinnedCascadeId: null,
        },
      }),
    ).toBe(true);

    const invalidPayloads: unknown[] = [
      {
        ...baseState,
        pinnedCascadeId: '',
      },
      {
        ...baseState,
        pinnedCascadeId: '   ',
      },
      {
        ...baseState,
        pinnedCascadeId: 42,
      },
      {
        ...baseState,
        recentChats: 'not-an-array',
      },
      {
        ...baseState,
        recentChats: [
          {
            cascadeId: '',
            title: 'Bad id',
            status: 'idle',
            updatedAt: 1000,
            matchesWorkspace: true,
          },
        ],
      },
      {
        ...baseState,
        recentChats: [
          {
            cascadeId: 'chat-1',
            title: 'Bad status',
            status: 'running',
            updatedAt: 1000,
            matchesWorkspace: true,
          },
        ],
      },
      {
        ...baseState,
        recentChats: [
          {
            cascadeId: 'chat-1',
            title: 'Negative time',
            status: 'idle',
            updatedAt: -1,
            matchesWorkspace: true,
          },
        ],
      },
      {
        ...baseState,
        recentChats: [
          {
            cascadeId: 'chat-1',
            title: 123,
            status: 'idle',
            updatedAt: 1000,
            matchesWorkspace: true,
          },
        ],
      },
      {
        ...baseState,
        recentChats: [
          {
            cascadeId: 'chat-1',
            title: 'Non-boolean match',
            status: 'idle',
            updatedAt: 1000,
            matchesWorkspace: 'yes',
          },
        ],
      },
    ];

    for (const payload of invalidPayloads) {
      expect(
        isHostToWebviewMessage({
          type: 'state:update',
          payload,
        }),
      ).toBe(false);
    }
  });
});

describe('scoreCandidate and active chat scoring rules', () => {
  const workspaceA = 'file:///Users/dev/project-a';
  const workspaceB = 'file:///Users/dev/project-b';
  const nowMs = Date.parse('2026-12-03T20:10:00.000Z');

  it('exports RECENT_ACTIVE_BOOST_WINDOW_MS as 5 minutes', () => {
    expect(RECENT_ACTIVE_BOOST_WINDOW_MS).toBe(5 * 60 * 1000);
  });

  it('ranks workspace-matched root chat (+100) ahead of non-workspace chat even if non-workspace is active and thinking', () => {
    const workspaceIdle = {
      cascadeId: 'ws-idle',
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: new Date(nowMs - 60 * 60_000).toISOString(),
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };
    const otherActiveThinking = {
      cascadeId: 'other-thinking',
      isActive: true,
      status: 'CASCADE_RUN_STATUS_RUNNING',
      lastModifiedTime: new Date(nowMs - 5_000).toISOString(),
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
    };

    expect(
      scoreCandidate(workspaceIdle, [workspaceA], nowMs),
    ).toBeGreaterThan(scoreCandidate(otherActiveThinking, [workspaceA], nowMs));

    const parsed = parseCascadeActivityPayload(
      {
        trajectorySummaries: {
          'other-thinking': otherActiveThinking,
          'ws-idle': workspaceIdle,
        },
      },
      nowMs,
      [workspaceA],
      undefined,
      false,
    );
    expect(parsed?.cascadeId).toBe('ws-idle');
  });

  it('boosts recently modified (<= 5 min) thinking (+30) or isActive (+40) chat over an older idle chat in the same workspace', () => {
    const boundaryTs = new Date(
      nowMs - RECENT_ACTIVE_BOOST_WINDOW_MS,
    ).toISOString();
    const newerIdleTs = new Date(nowMs - 10_000).toISOString();

    const recentThinking = {
      cascadeId: 'recent-thinking',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      lastModifiedTime: boundaryTs,
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };
    const recentIsActive = {
      cascadeId: 'recent-active',
      isActive: true,
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: boundaryTs,
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };
    const newerIdle = {
      cascadeId: 'newer-idle',
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: newerIdleTs,
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };

    expect(
      scoreCandidate(recentThinking, [workspaceA], nowMs),
    ).toBeGreaterThan(scoreCandidate(newerIdle, [workspaceA], nowMs));
    expect(
      scoreCandidate(recentIsActive, [workspaceA], nowMs),
    ).toBeGreaterThan(scoreCandidate(newerIdle, [workspaceA], nowMs));
    expect(
      scoreCandidate(recentIsActive, [workspaceA], nowMs),
    ).toBeGreaterThan(scoreCandidate(recentThinking, [workspaceA], nowMs));
  });

  it('does NOT let stale (> 5 min) thinking, stale waiting_for_input, or stale isActive beat a more recently updated idle chat in the same workspace', () => {
    const staleTs = new Date(
      nowMs - RECENT_ACTIVE_BOOST_WINDOW_MS - 1,
    ).toISOString();
    const recentIdleTs = new Date(nowMs - 30_000).toISOString();

    const staleThinking = {
      cascadeId: 'stale-thinking',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      lastModifiedTime: staleTs,
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };
    const staleWaiting = {
      cascadeId: 'stale-waiting',
      status: 'CASCADE_RUN_STATUS_WAITING_FOR_USER',
      lastModifiedTime: staleTs,
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };
    const staleIsActive = {
      cascadeId: 'stale-active',
      isActive: true,
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: staleTs,
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };
    const recentIdle = {
      cascadeId: 'recent-idle',
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: recentIdleTs,
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };

    expect(scoreCandidate(recentIdle, [workspaceA], nowMs)).toBeGreaterThan(
      scoreCandidate(staleThinking, [workspaceA], nowMs),
    );
    expect(scoreCandidate(recentIdle, [workspaceA], nowMs)).toBeGreaterThan(
      scoreCandidate(staleWaiting, [workspaceA], nowMs),
    );
    expect(scoreCandidate(recentIdle, [workspaceA], nowMs)).toBeGreaterThan(
      scoreCandidate(staleIsActive, [workspaceA], nowMs),
    );

    const parsed = parseCascadeActivityPayload(
      {
        trajectorySummaries: {
          'stale-waiting': staleWaiting,
          'stale-thinking': staleThinking,
          'recent-idle': recentIdle,
        },
      },
      nowMs,
      [workspaceA],
      undefined,
      true,
    );
    expect(parsed?.cascadeId).toBe('recent-idle');
    expect(parsed?.agentState).toBe('idle');
  });

  it('does NOT let inline activeChat metadata on an older chat beat a more recently updated chat', () => {
    const olderWithMetadata = {
      cascadeId: 'older-with-meta',
      status: 'CASCADE_RUN_STATUS_IDLE',
      summary: 'Old chat with inline context',
      lastModifiedTime: new Date(nowMs - 600_000).toISOString(),
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
      contextUsage: { usedTokens: 50_000, maxTokens: 200_000 },
    };
    const newerPlain = {
      cascadeId: 'newer-plain',
      status: 'CASCADE_RUN_STATUS_IDLE',
      summary: 'Newer chat without inline context',
      lastModifiedTime: new Date(nowMs - 10_000).toISOString(),
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };

    expect(scoreCandidate(newerPlain, [workspaceA], nowMs)).toBeGreaterThan(
      scoreCandidate(olderWithMetadata, [workspaceA], nowMs),
    );

    const parsed = parseCascadeActivityPayload(
      {
        trajectorySummaries: {
          'older-with-meta': olderWithMetadata,
          'newer-plain': newerPlain,
        },
      },
      nowMs,
      [workspaceA],
      undefined,
      true,
    );
    expect(parsed?.cascadeId).toBe('newer-plain');
  });

  it('honors pinnedCascadeId in parseCascadeActivityPayload when present in the candidate pool', () => {
    const payload = {
      trajectorySummaries: {
        'newer-chat': {
          status: 'CASCADE_RUN_STATUS_RUNNING',
          summary: 'Newer running chat',
          lastModifiedTime: new Date(nowMs - 5_000).toISOString(),
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
        },
        'older-chat': {
          status: 'CASCADE_RUN_STATUS_IDLE',
          summary: 'Older pinned chat',
          lastModifiedTime: new Date(nowMs - 3_600_000).toISOString(),
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
        },
      },
    };

    const parsedPinned = parseCascadeActivityPayload(
      payload,
      nowMs,
      [workspaceA],
      undefined,
      true,
      'older-chat',
    );
    expect(parsedPinned?.cascadeId).toBe('older-chat');
    expect(parsedPinned?.agentState).toBe('idle');
  });
});

describe('extractRecentChats', () => {
  const workspaceA = 'file:///Users/dev/project-a';
  const workspaceB = 'file:///Users/dev/project-b';

  it('extracts root chats only, deduplicates by cascadeId, filters by workspace, derives titles, sorts descending, and caps at MAX_RECENT_CHATS', () => {
    const trajectorySummaries: Record<string, Record<string, unknown>> = {};

    // 10 valid workspace-A root chats
    for (let i = 1; i <= 10; i += 1) {
      trajectorySummaries[`ws-a-${i}`] = {
        status: i === 10 ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE',
        summary: `Root Chat ${i}`,
        lastModifiedTime: new Date(1_764_790_000_000 + i * 10_000).toISOString(),
        workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
      };
    }

    // Subagent by parentCascadeId (must be excluded)
    trajectorySummaries['subagent-parent-link'] = {
      status: 'CASCADE_RUN_STATUS_RUNNING',
      summary: 'Subagent worker',
      parentCascadeId: 'ws-a-10',
      lastModifiedTime: new Date(1_764_790_999_000).toISOString(),
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };

    // Subagent by referencedSubagentIds (must be excluded)
    trajectorySummaries['subagent-referenced'] = {
      status: 'CASCADE_RUN_STATUS_IDLE',
      summary: 'Referenced subagent',
      lastModifiedTime: new Date(1_764_790_998_000).toISOString(),
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
    };

    // Other workspace chat (excluded when currentWorkspaceOnly=true)
    trajectorySummaries['ws-b-chat'] = {
      status: 'CASCADE_RUN_STATUS_RUNNING',
      summary: 'Project B chat',
      lastModifiedTime: new Date(1_764_790_997_000).toISOString(),
      workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
    };

    const referencedIds = new Set(['subagent-referenced']);
    const scoped = extractRecentChats(
      { trajectorySummaries },
      [workspaceA],
      referencedIds,
      true,
    );

    expect(scoped).toHaveLength(MAX_RECENT_CHATS);
    expect(scoped.map((c) => c.cascadeId)).toEqual([
      'ws-a-10',
      'ws-a-9',
      'ws-a-8',
      'ws-a-7',
      'ws-a-6',
      'ws-a-5',
      'ws-a-4',
      'ws-a-3',
    ]);
    expect(scoped[0]).toEqual({
      cascadeId: 'ws-a-10',
      title: 'Root Chat 10',
      status: 'thinking',
      updatedAt: 1_764_790_100_000,
      matchesWorkspace: true,
    });

    // When currentWorkspaceOnly=false, Project B chat is included at the top
    const unscoped = extractRecentChats(
      { trajectorySummaries },
      [workspaceA],
      referencedIds,
      false,
    );
    expect(unscoped).toHaveLength(MAX_RECENT_CHATS);
    expect(unscoped[0]).toMatchObject({
      cascadeId: 'ws-b-chat',
      title: 'Project B chat',
      matchesWorkspace: false,
    });
    expect(unscoped.some((c) => c.cascadeId === 'subagent-parent-link')).toBe(false);
    expect(unscoped.some((c) => c.cascadeId === 'subagent-referenced')).toBe(false);
  });

  it('deduplicates duplicate cascadeIds keeping newer updatedAt and resolves title fallback order summary ?? title ?? name ?? cascadeId.slice(0, 8)', () => {
    const payload = {
      trajectories: [
        {
          cascadeId: 'dup-id-1234',
          title: 'Older Duplicate',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: '2026-12-03T19:00:00.000Z',
        },
        {
          cascadeId: 'dup-id-1234',
          title: 'Newer Duplicate',
          status: 'CASCADE_RUN_STATUS_RUNNING',
          lastModifiedTime: '2026-12-03T19:05:00.000Z',
        },
        {
          cascadeId: 'name-only-9999',
          name: 'Named Chat',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: '2026-12-03T19:03:00.000Z',
        },
        {
          cascadeId: 'abcdefgh-1234-5678',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: '2026-12-03T19:01:00.000Z',
        },
      ],
    };

    const result = extractRecentChats(payload, [], undefined, false);
    expect(result).toHaveLength(3);
    expect(result[0]).toMatchObject({
      cascadeId: 'dup-id-1234',
      title: 'Newer Duplicate',
      status: 'thinking',
    });
    expect(result[1]).toMatchObject({
      cascadeId: 'name-only-9999',
      title: 'Named Chat',
    });
    expect(result[2]).toMatchObject({
      cascadeId: 'abcdefgh-1234-5678',
      title: 'abcdefgh',
    });
  });
});

describe('ActivityListener selectChat, forceRefresh, and auto-unpin behavior', () => {
  const workspaceA = 'file:///Users/dev/project-a';
  const listeners: ActivityListener[] = [];

  function track(listener: ActivityListener): ActivityListener {
    listeners.push(listener);
    return listener;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T20:10:00.000Z'));
  });

  afterEach(() => {
    while (listeners.length > 0) {
      listeners.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  it('pins selected chat via selectChat, suppresses spurious onTaskCompleted across chat switches, and clears pin with null or missing chat', async () => {
    const now = Date.now();
    let includeChatB = true;

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          const summaries: Record<string, Record<string, unknown>> = {
            'chat-a': {
              summary: 'Active Thinking Chat',
              stepCount: 5,
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: new Date(now - 5_000).toISOString(),
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
            },
          };
          if (includeChatB) {
            summaries['chat-b'] = {
              summary: 'Older Idle Chat',
              stepCount: 12,
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: new Date(now - 600_000).toISOString(),
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
            };
          }
          return { trajectorySummaries: summaries };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const cascadeId = String(body.cascadeId);
          if (cascadeId === 'chat-a') {
            return {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              trajectory: {
                cascadeId: 'chat-a',
                steps: [
                  {
                    type: 'CORTEX_STEP_TYPE_GENERIC',
                    status: 'CORTEX_STEP_STATUS_RUNNING',
                    summary: 'Running Chat A step',
                  },
                ],
                generatorMetadata: [
                  {
                    chatModel: {
                      modelDisplayName: 'Gemini 4',
                      chatStartMetadata: {
                        contextWindowMetadata: {
                          estimatedTokensUsed: 10_000,
                          maxContextTokens: 100_000,
                        },
                      },
                    },
                  },
                ],
              },
            };
          }
          if (cascadeId === 'chat-b') {
            return {
              status: 'CASCADE_RUN_STATUS_IDLE',
              trajectory: {
                cascadeId: 'chat-b',
                steps: [
                  {
                    type: 'CORTEX_STEP_TYPE_GENERIC',
                    status: 'CORTEX_STEP_STATUS_DONE',
                    summary: 'Finished Chat B step',
                  },
                ],
                generatorMetadata: [
                  {
                    chatModel: {
                      modelDisplayName: 'Claude Opus',
                      chatStartMetadata: {
                        contextWindowMetadata: {
                          estimatedTokensUsed: 42_000,
                          maxContextTokens: 200_000,
                        },
                      },
                    },
                  },
                ],
              },
            };
          }
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 0,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    await listener.refresh();
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState()).toMatchObject({
      agentStatus: 'thinking',
      pinnedCascadeId: null,
      activeChat: {
        cascadeId: 'chat-a',
        title: 'Active Thinking Chat',
      },
    });
    expect(listener.getState().recentChats.map((c) => c.cascadeId)).toEqual([
      'chat-a',
      'chat-b',
    ]);

    vi.advanceTimersByTime(5_000);

    // Switch to idle chat-b: MUST NOT trigger onTaskCompleted!
    await listener.selectChat('chat-b');
    expect(listener.getPinnedCascadeId()).toBe('chat-b');
    expect(listener.getState()).toMatchObject({
      agentStatus: 'idle',
      pinnedCascadeId: 'chat-b',
      activeChat: {
        cascadeId: 'chat-b',
        title: 'Older Idle Chat',
        modelLabel: 'Claude Opus',
      },
    });
    expect(completedEvents).toHaveLength(0);

    // Switch back to Auto (Latest) via selectChat(null): must NOT trigger completion
    await listener.selectChat(null);
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-a');
    expect(completedEvents).toHaveLength(0);

    // Pin chat-b again, then remove chat-b from trajectories -> auto-unpins to chat-a
    await listener.selectChat('chat-b');
    expect(listener.getPinnedCascadeId()).toBe('chat-b');
    includeChatB = false;
    await listener.refresh();
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState().pinnedCascadeId).toBeNull();
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-a');

    // Pin chat-a, then enforce workspace filter when only other workspace chats exist -> auto-unpins
    await listener.selectChat('chat-a');
    expect(listener.getPinnedCascadeId()).toBe('chat-a');
    listener.setCurrentWorkspaceOnly(false);
    listener.setCurrentWorkspaceOnly(true);
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState().pinnedCascadeId).toBeNull();
  });

  it('forceRefresh({ clearPin: true }) clears manual pin, busts trajectory cache, and re-fetches even when metadata is unchanged', async () => {
    const now = Date.now();
    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-latest': {
                summary: 'Latest Chat',
                stepCount: 5,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 5_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
              'chat-pinned': {
                summary: 'Pinned Chat',
                stepCount: 8,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 600_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const id = String(body.cascadeId);
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: id,
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  summary: `Step for ${id}`,
                },
              ],
              generatorMetadata: [
                {
                  chatModel: {
                    modelDisplayName: 'Gemini 4',
                    chatStartMetadata: {
                      contextWindowMetadata: {
                        estimatedTokensUsed: 15_000,
                        maxContextTokens: 100_000,
                      },
                    },
                  },
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
      }),
    );

    await listener.refresh();
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-latest');

    // Second regular refresh with unchanged metadata hits cache (still 1 GetCascadeTrajectory call)
    await listener.refresh();
    expect(
      callRpc.mock.calls.filter(
        (c) => c[1] === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
      ),
    ).toHaveLength(1);

    // Pin chat-pinned (2nd detail fetch)
    await listener.selectChat('chat-pinned');
    expect(listener.getPinnedCascadeId()).toBe('chat-pinned');
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-pinned');
    expect(
      callRpc.mock.calls.filter(
        (c) => c[1] === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
      ),
    ).toHaveLength(2);

    // forceRefresh({ clearPin: false }) keeps pin and still forces a fresh GetCascadeTrajectory call
    await listener.forceRefresh({ clearPin: false });
    expect(listener.getPinnedCascadeId()).toBe('chat-pinned');
    expect(
      callRpc.mock.calls.filter(
        (c) => c[1] === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
      ),
    ).toHaveLength(3);

    // forceRefresh({ clearPin: true }) clears pin, busts cache, and re-fetches chat-latest
    await listener.forceRefresh({ clearPin: true });
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState().pinnedCascadeId).toBeNull();
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-latest');
    const detailCalls = callRpc.mock.calls.filter(
      (c) => c[1] === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
    );
    expect(detailCalls).toHaveLength(4);
    expect(detailCalls[3]?.[2]).toEqual({ cascadeId: 'chat-latest' });
  });
});

describe('ActiveChatCard refresh and recent chat switcher UI', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    hookRuntime.endSession();
    vi.unstubAllGlobals();
  });

  const sampleRecentChats: RecentChatSummary[] = [
    {
      cascadeId: 'chat-1',
      title: 'Fix active chat scoring',
      status: 'thinking',
      updatedAt: 1_764_792_000_000,
      matchesWorkspace: true,
    },
    {
      cascadeId: 'chat-2',
      title: 'Review protocol schemas',
      status: 'waiting_for_input',
      updatedAt: 1_764_791_500_000,
      matchesWorkspace: true,
    },
    {
      cascadeId: 'chat-3',
      title: 'Older completed session',
      status: 'idle',
      updatedAt: 1_764_791_000_000,
      matchesWorkspace: false,
    },
  ];

  const sampleActiveChat: ActiveChatContext = {
    usedTokens: 64_000,
    maxTokens: 200_000,
    percentage: 32,
    formattedUsage: '64k/200k',
    title: 'Fix active chat scoring',
    modelLabel: 'Gemini 4 Neon',
    cascadeId: 'chat-1',
    matchesWorkspace: true,
  };

  function renderCard(overrides: Partial<ActiveChatCardProps> = {}): string {
    const props: ActiveChatCardProps = {
      activeChat: sampleActiveChat,
      recentChats: sampleRecentChats,
      pinnedCascadeId: null,
      onRefreshChat: vi.fn(),
      onSelectChat: vi.fn(),
      ...overrides,
    };
    return renderToStaticMarkup(React.createElement(ActiveChatCard, props));
  }

  it('renders Refresh active chat button in both populated and empty states and invokes onRefreshChat', () => {
    const populatedHtml = renderCard({ isRefreshing: true });
    expect(populatedHtml).toContain('aria-label="Refresh active chat"');
    expect(populatedHtml).toContain('ag-spin');

    const emptyHtml = renderCard({ activeChat: null, recentChats: [] });
    expect(emptyHtml).toContain('No active chat session');
    expect(emptyHtml).toContain('aria-label="Refresh active chat"');

    hookRuntime.beginSession();
    const onRefreshChat = vi.fn();
    const tree = expandTree(
      React.createElement(ActiveChatCard, {
        activeChat: null,
        recentChats: [],
        onRefreshChat,
      }),
    );

    const refreshButtons = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        el.props['aria-label'] === 'Refresh active chat',
    );
    expect(refreshButtons).toHaveLength(1);
    (refreshButtons[0].props.onClick as () => void)();
    expect(onRefreshChat).toHaveBeenCalledTimes(1);
  });

  it('renders Switcher button when recentChats or pinnedCascadeId is present, opens menu with Auto (Latest) + recent chats, and dispatches onSelectChat', () => {
    const htmlWithChats = renderCard({
      pinnedCascadeId: 'chat-2',
    });
    expect(htmlWithChats).toContain('aria-label="Switch active chat"');
    expect(htmlWithChats).toContain('Pinned');

    const htmlWithOnlyPinInEmptyState = renderCard({
      activeChat: null,
      recentChats: [],
      pinnedCascadeId: 'chat-99',
    });
    expect(htmlWithOnlyPinInEmptyState).toContain(
      'aria-label="Switch active chat"',
    );
    expect(htmlWithOnlyPinInEmptyState).toContain('Pinned');

    const htmlWithoutChatsOrPin = renderCard({
      recentChats: [],
      pinnedCascadeId: null,
    });
    expect(htmlWithoutChatsOrPin).not.toContain(
      'aria-label="Switch active chat"',
    );

    hookRuntime.beginSession();
    const onSelectChat = vi.fn();
    const renderInteractive = (pinnedCascadeId: string | null = null) =>
      expandTree(
        React.createElement(ActiveChatCard, {
          activeChat: sampleActiveChat,
          recentChats: sampleRecentChats,
          pinnedCascadeId,
          onRefreshChat: vi.fn(),
          onSelectChat,
        }),
      );

    // Initially menu is closed
    let tree = renderInteractive(null);
    expect(
      findElements(tree, (el) => el.props.role === 'menu'),
    ).toHaveLength(0);

    // Click switcher button to open menu
    const switcherBtn = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        el.props['aria-label'] === 'Switch active chat',
    );
    expect(switcherBtn).toHaveLength(1);
    expect(switcherBtn[0].props['aria-expanded']).toBe(false);
    (switcherBtn[0].props.onClick as () => void)();

    // Re-render to observe open menu
    tree = renderInteractive(null);
    const menus = findElements(tree, (el) => el.props.role === 'menu');
    expect(menus).toHaveLength(1);

    const menuItems = findElements(
      tree,
      (el) => el.type === 'button' && el.props.role === 'menuitemradio',
    );
    expect(menuItems).toHaveLength(4); // Auto (Latest) + 3 recent chats
    expect(menuItems[0].props['aria-checked']).toBe(true); // Auto (Latest) selected
    expect(menuItems[1].props['aria-checked']).toBe(true); // Active chat-1 highlighted

    // Click chat-2 -> calls onSelectChat('chat-2') and closes menu
    (menuItems[2].props.onClick as () => void)();
    expect(onSelectChat).toHaveBeenCalledTimes(1);
    expect(onSelectChat).toHaveBeenCalledWith('chat-2');

    tree = renderInteractive('chat-2');
    expect(
      findElements(tree, (el) => el.props.role === 'menu'),
    ).toHaveLength(0);

    // Re-open menu and click Auto (Latest) -> calls onSelectChat(null)
    const switcherBtn2 = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        el.props['aria-label'] === 'Switch active chat',
    );
    (switcherBtn2[0].props.onClick as () => void)();

    tree = renderInteractive('chat-2');
    const menuItems2 = findElements(
      tree,
      (el) => el.type === 'button' && el.props.role === 'menuitemradio',
    );
    expect(menuItems2[0].props['aria-checked']).toBe(false);
    expect(menuItems2[2].props['aria-checked']).toBe(true); // Pinned chat-2 checked

    (menuItems2[0].props.onClick as () => void)();
    expect(onSelectChat).toHaveBeenCalledTimes(2);
    expect(onSelectChat).toHaveBeenLastCalledWith(null);

    // Re-open menu and click Refresh -> calls onRefreshChat and closes menu
    const onRefreshChat = vi.fn();
    const renderWithRefresh = () =>
      expandTree(
        React.createElement(ActiveChatCard, {
          activeChat: sampleActiveChat,
          recentChats: sampleRecentChats,
          pinnedCascadeId: null,
          onRefreshChat,
          onSelectChat,
        }),
      );
    tree = renderWithRefresh();
    const switcherBtn3 = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        el.props['aria-label'] === 'Switch active chat',
    );
    (switcherBtn3[0].props.onClick as () => void)();
    tree = renderWithRefresh();
    expect(findElements(tree, (el) => el.props.role === 'menu')).toHaveLength(1);

    const refreshBtn = findElements(
      tree,
      (el) =>
        el.type === 'button' &&
        el.props['aria-label'] === 'Refresh active chat',
    );
    (refreshBtn[0].props.onClick as () => void)();
    expect(onRefreshChat).toHaveBeenCalledTimes(1);
    tree = renderWithRefresh();
    expect(findElements(tree, (el) => el.props.role === 'menu')).toHaveLength(0);
  });
});

describe('Phase 16 review regression fixes', () => {
  const workspaceA = 'file:///Users/dev/project-a';
  const workspaceB = 'file:///Users/dev/project-b';
  const listeners: ActivityListener[] = [];

  function track(listener: ActivityListener): ActivityListener {
    listeners.push(listener);
    return listener;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
  });

  afterEach(() => {
    while (listeners.length > 0) {
      listeners.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  it('clamps Go zero and pre-epoch timestamps to 0 so state:update remains valid in protocol', () => {
    const payload = {
      trajectorySummaries: {
        'go-zero-chat': {
          summary: 'Zero Timestamp Chat',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: '0001-01-01T00:00:00Z',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
        },
        'pre-epoch-chat': {
          summary: 'Pre-Epoch Chat',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: '1969-12-31T23:59:59Z',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
        },
      },
    };

    const recentChats = extractRecentChats(payload, [workspaceA], undefined, true);
    expect(recentChats).toHaveLength(2);
    for (const chat of recentChats) {
      expect(chat.updatedAt).toBe(0);
    }

    const state = {
      ...createInitialExtensionState(),
      recentChats,
    };
    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: state,
      }),
    ).toBe(true);
  });

  it('clears stale activeChat on selectChat and auto-switch when the new chat has no token metadata', async () => {
    const now = Date.now();
    let chatBIsNewer = false;

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-with-tokens': {
                summary: 'Chat With Tokens',
                stepCount: 3,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 20_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
              'chat-no-tokens': {
                summary: 'Brand New Chat',
                stepCount: 1,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(
                  chatBIsNewer ? now - 1_000 : now - 60_000,
                ).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const id = String(body.cascadeId);
          if (id === 'chat-with-tokens') {
            return {
              status: 'CASCADE_RUN_STATUS_IDLE',
              trajectory: {
                cascadeId: 'chat-with-tokens',
                steps: [],
                generatorMetadata: [
                  {
                    chatModel: {
                      modelDisplayName: 'Gemini 4',
                      chatStartMetadata: {
                        contextWindowMetadata: {
                          estimatedTokensUsed: 12_000,
                          maxContextTokens: 100_000,
                        },
                      },
                    },
                  },
                ],
              },
            };
          }
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: 'chat-no-tokens',
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
      }),
    );

    await listener.refresh();
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-with-tokens');

    // Manual selectChat to a chat with no token metadata must NOT retain stale chat-with-tokens
    await listener.selectChat('chat-no-tokens');
    expect(listener.getPinnedCascadeId()).toBe('chat-no-tokens');
    expect(listener.getState().activeChat).toMatchObject({
      cascadeId: 'chat-no-tokens',
      title: 'Brand New Chat',
      maxTokens: 0,
      formattedUsage: '—',
    });

    // Unpin back to chat-with-tokens
    await listener.selectChat(null);
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-with-tokens');

    // Auto-switch in applySignal to chat-no-tokens must replace stale activeChat with summary-only context
    chatBIsNewer = true;
    await listener.refresh();
    expect(listener.getState().activeChat).toMatchObject({
      cascadeId: 'chat-no-tokens',
      title: 'Brand New Chat',
      maxTokens: 0,
      formattedUsage: '—',
    });
  });

  it('forceRefresh({ clearPin: true }) prevents spurious completion alerts while forceRefresh({ clearPin: false }) preserves thinkingStartedAt', async () => {
    const now = Date.now();
    let pinnedStatus = 'CASCADE_RUN_STATUS_RUNNING';
    const latestStatus = 'CASCADE_RUN_STATUS_IDLE';

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-latest': {
                summary: 'Latest Idle Chat',
                stepCount: 4,
                status: latestStatus,
                lastModifiedTime: new Date(now - 2_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
              'chat-pinned': {
                summary: 'Pinned Thinking Chat',
                stepCount: 2,
                status: pinnedStatus,
                lastModifiedTime: new Date(now - 600_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const id = String(body.cascadeId);
          if (id === 'chat-latest') {
            return {
              status: latestStatus,
              trajectory: {
                cascadeId: 'chat-latest',
                steps: [
                  {
                    type: 'CORTEX_STEP_TYPE_GENERIC',
                    status: 'CORTEX_STEP_STATUS_DONE',
                    summary: 'Unseen completed step on latest chat',
                  },
                ],
              },
            };
          }
          return {
            status: pinnedStatus,
            trajectory: {
              cascadeId: 'chat-pinned',
              steps:
                pinnedStatus === 'CASCADE_RUN_STATUS_RUNNING'
                  ? [
                      {
                        type: 'CORTEX_STEP_TYPE_GENERIC',
                        status: 'CORTEX_STEP_STATUS_RUNNING',
                        summary: 'Thinking on pinned chat',
                      },
                    ]
                  : [],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 2_000,
        completionCooldownMs: 0,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    await listener.refresh();
    await listener.selectChat('chat-pinned');
    expect(listener.getState().agentStatus).toBe('thinking');

    // Advance past minThinkingDurationMs, then forceRefresh({ clearPin: true }) to idle latest chat
    vi.advanceTimersByTime(5_000);
    await listener.forceRefresh({ clearPin: true });
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState().agentStatus).toBe('idle');
    expect(completedEvents).toHaveLength(0);

    // Now start thinking on chat-pinned again, advance >= minThinkingDurationMs,
    // finish without unseen completed step labels, and call forceRefresh({ clearPin: false })
    await listener.selectChat('chat-pinned');
    expect(listener.getState().agentStatus).toBe('thinking');
    vi.advanceTimersByTime(3_000);
    pinnedStatus = 'CASCADE_RUN_STATUS_IDLE';

    await listener.forceRefresh({ clearPin: false });
    expect(listener.getPinnedCascadeId()).toBe('chat-pinned');
    expect(listener.getState().agentStatus).toBe('idle');
    expect(completedEvents).toHaveLength(1);
    expect(completedEvents[0].durationMs).toBeGreaterThanOrEqual(3_000);
  });

  it('emits onUpdate when a pinned chat disappears and auto-unpins even if no other field changes', async () => {
    const now = Date.now();
    let includePinned = true;

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (!includePinned) {
            return { trajectorySummaries: {} };
          }
          return {
            trajectorySummaries: {
              'chat-only': {
                summary: 'Only Chat',
                stepCount: 1,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 5_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const updates: Array<string | null> = [];
    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        onUpdate: (update) => updates.push(update.pinnedCascadeId),
      }),
    );

    await listener.refresh();
    await listener.selectChat('chat-only');
    expect(listener.getPinnedCascadeId()).toBe('chat-only');
    updates.length = 0;

    // Pinned chat disappears completely -> clearWorkspaceFeed triggers and MUST emit pinnedCascadeId: null
    includePinned = false;
    await listener.refresh();
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(updates).toContain(null);
  });

  it('handles workspace URIs with literal "%" in normalizeWorkspaceUri without breaking RPC polling', async () => {
    const percentWorkspace = 'file:///Users/dev/100%_project';
    const now = Date.now();

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'percent-chat': {
                summary: 'Percent Folder Chat',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 2_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: percentWorkspace }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps: [],
              generatorMetadata: [
                {
                  chatModel: {
                    modelDisplayName: 'Gemini 4',
                    chatStartMetadata: {
                      contextWindowMetadata: {
                        estimatedTokensUsed: 5_000,
                        maxContextTokens: 100_000,
                      },
                    },
                  },
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [percentWorkspace],
        currentWorkspaceOnly: true,
      }),
    );

    await listener.refresh();
    expect(listener.getState().recentChats).toHaveLength(1);
    expect(listener.getState().recentChats[0]).toMatchObject({
      cascadeId: 'percent-chat',
      matchesWorkspace: true,
    });
    expect(listener.getState().activeChat?.cascadeId).toBe('percent-chat');
  });

  it('validates cascadeId in protocol.ts and against recentChats/workspace scope in selectChat()', async () => {
    // Protocol validation: length <= 256 and no control characters
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: 'a'.repeat(256) },
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: 'a'.repeat(257) },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: 'chat-1\nmalicious' },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'chat:open',
        payload: { cascadeId: 'chat-1\x00null' },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'chat:open',
        payload: { cascadeId: 'b'.repeat(257) },
      }),
    ).toBe(false);

    // ActivityListener.selectChat() validation against recentChats & workspace scope
    const now = Date.now();
    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-ws-a': {
                summary: 'Workspace A Chat',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: new Date(now - 2_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
              'chat-ws-b': {
                summary: 'Workspace B Chat',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  summary: 'Working in workspace A',
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
      }),
    );

    await listener.refresh();
    expect(listener.getState().agentStatus).toBe('thinking');
    const callsBeforeInvalid = callRpc.mock.calls.length;

    // Unknown ID, cross-workspace ID, overlong ID, and control-char ID must be rejected without mutating state
    await listener.selectChat('non-existent-id');
    await listener.selectChat('chat-ws-b');
    await listener.selectChat('x'.repeat(257));
    await listener.selectChat('chat-ws-a\n');

    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(callRpc.mock.calls.length).toBe(callsBeforeInvalid);

    // Valid workspace-matched ID from recentChats is accepted
    await listener.selectChat('chat-ws-a');
    expect(listener.getPinnedCascadeId()).toBe('chat-ws-a');
  });

  it('handles epoch-zero, negative numeric timestamps, and mixed valid/zero timestamps cleanly', () => {
    const payload = {
      trajectorySummaries: {
        'neg-num-chat': {
          summary: 'Negative Numeric Timestamp',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: -5_000,
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
        },
        'epoch-zero-chat': {
          summary: 'Epoch Zero String',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: '1970-01-01T00:00:00Z',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
        },
        'valid-chat': {
          summary: 'Valid Timestamp Chat',
          status: 'CASCADE_RUN_STATUS_IDLE',
          lastModifiedTime: '2026-12-04T09:59:00.000Z',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
        },
      },
    };

    const recentChats = extractRecentChats(payload, [workspaceA], undefined, true);
    expect(recentChats).toHaveLength(3);
    expect(recentChats[0].cascadeId).toBe('valid-chat');
    expect(recentChats[0].updatedAt).toBe(Date.parse('2026-12-04T09:59:00.000Z'));
    expect(recentChats[1].updatedAt).toBe(0);
    expect(recentChats[2].updatedAt).toBe(0);
    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: { ...createInitialExtensionState(), recentChats },
      }),
    ).toBe(true);
  });

  it('forceRefresh({ clearPin: true }) when no chat is pinned preserves thinkingStartedAt for legitimate completion alerts', async () => {
    const now = Date.now();
    let chatStatus = 'CASCADE_RUN_STATUS_RUNNING';

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-active': {
                summary: 'Unpinned Thinking Chat',
                stepCount: 2,
                status: chatStatus,
                lastModifiedTime: new Date(now - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: chatStatus,
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps:
                chatStatus === 'CASCADE_RUN_STATUS_RUNNING'
                  ? [
                      {
                        type: 'CORTEX_STEP_TYPE_GENERIC',
                        status: 'CORTEX_STEP_STATUS_RUNNING',
                        summary: 'Thinking step',
                      },
                    ]
                  : [],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 2_000,
        completionCooldownMs: 0,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    await listener.refresh();
    expect(listener.getPinnedCascadeId()).toBeNull();
    expect(listener.getState().agentStatus).toBe('thinking');

    vi.advanceTimersByTime(3_000);
    chatStatus = 'CASCADE_RUN_STATUS_IDLE';

    // clearPin: true with prevPin === null should NOT reset thinkingStartedAt
    await listener.forceRefresh({ clearPin: true });
    expect(listener.getState().agentStatus).toBe('idle');
    expect(completedEvents).toHaveLength(1);
    expect(completedEvents[0].durationMs).toBeGreaterThanOrEqual(3_000);
  });

  it('rejects C1/whitespace control chars in protocol.ts and allows cross-workspace selectChat only when currentWorkspaceOnly is false', async () => {
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: 'chat-1\t' },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: 'chat-1\r' },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'chat:select',
        payload: { cascadeId: 'chat-1\u007f' },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'chat:open',
        payload: { cascadeId: 'chat-1\u0085' },
      }),
    ).toBe(false);

    const now = Date.now();
    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-ws-a': {
                summary: 'Workspace A',
                stepCount: 1,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
              'chat-ws-b': {
                summary: 'Workspace B',
                stepCount: 1,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 5_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
              },
              'chat-malformed-uri': {
                summary: 'Foreign Malformed URI',
                stepCount: 1,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 10_000).toISOString(),
                workspaces: [
                  { workspaceFolderAbsoluteUri: 'file:///Users/dev/bad%ZZ_dir' },
                ],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: false,
      }),
    );

    await listener.refresh();
    expect(listener.getState().recentChats.map((c) => c.cascadeId)).toEqual([
      'chat-ws-a',
      'chat-ws-b',
      'chat-malformed-uri',
    ]);

    // When currentWorkspaceOnly is false, selecting a cross-workspace chat in recentChats succeeds
    await listener.selectChat('chat-ws-b');
    expect(listener.getPinnedCascadeId()).toBe('chat-ws-b');
  });

  it('detects waiting_for_input for active ask_question steps even when trajectory status is RUNNING, and emits waiting_for_input alert', async () => {
    const now = Date.now();
    let askingQuestion = false;

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-ask': {
                summary: 'Interactive Question Chat',
                stepCount: askingQuestion ? 2 : 1,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: new Date(now - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps: askingQuestion
                ? [
                    {
                      type: 'CORTEX_STEP_TYPE_GENERIC',
                      status: 'CORTEX_STEP_STATUS_RUNNING',
                      metadata: {
                        toolCall: {
                          name: 'ask_question',
                          argumentsJson: '{}',
                        },
                      },
                    },
                  ]
                : [
                    {
                      type: 'CORTEX_STEP_TYPE_GENERIC',
                      status: 'CORTEX_STEP_STATUS_RUNNING',
                      summary: 'Analyzing workspace files',
                    },
                  ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 1_000,
        completionCooldownMs: 0,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    await listener.refresh();
    expect(listener.getState().agentStatus).toBe('thinking');

    vi.advanceTimersByTime(2_000);
    askingQuestion = true;
    await listener.refresh();

    expect(listener.getState().agentStatus).toBe('waiting_for_input');
    expect(completedEvents).toHaveLength(1);
    expect(completedEvents[0].nextState).toBe('waiting_for_input');
    expect(
      listener
        .getState()
        .activities.some((item) => item.message.includes('Waiting for your answer')),
    ).toBe(true);
  });

  it('logs diagnostic messages via onDebugLog and retries GetAllCascadeTrajectories with {} on error', async () => {
    const debugLogs: string[] = [];
    const now = Date.now();
    let getAllAttempts = 0;

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          getAllAttempts += 1;
          if (getAllAttempts === 1 && 'metadata' in body) {
            throw new Error('HTTP 400 invalid metadata');
          }
          return {
            trajectorySummaries: {
              'chat-recovered': {
                summary: 'Recovered Chat',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        onDebugLog: (msg) => debugLogs.push(msg),
      }),
    );

    await listener.refresh();
    expect(getAllAttempts).toBe(2);
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-recovered');
    expect(debugLogs.some((line) => line.includes('retrying with {}'))).toBe(true);
  });

  it('renders summary-only ActiveChatCard without 0.0% when maxTokens is 0 and formattedUsage is —', () => {
    const html = renderToStaticMarkup(
      React.createElement(ActiveChatCard, {
        activeChat: {
          usedTokens: 0,
          maxTokens: 0,
          percentage: 0,
          formattedUsage: '—',
          title: 'Summary Only Chat',
          cascadeId: 'summary-only-1',
          matchesWorkspace: true,
        },
      }),
    );
    expect(html).toContain('Summary Only Chat');
    expect(html).toContain('>—</span>');
    expect(html).not.toContain('0.0%');
  });

  it('rejects stringified zero and negative numeric timestamps ("0", "-1") in extractRecentChats', () => {
    const recent = extractRecentChats(
      {
        trajectorySummaries: {
          'zero-str': {
            summary: 'Zero String',
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: '0',
            workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
          },
          'neg-str': {
            summary: 'Negative String',
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: '-1',
            workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
          },
        },
      },
      [workspaceA],
      undefined,
      true,
    );
    expect(recent).toHaveLength(2);
    expect(recent[0].updatedAt).toBe(0);
    expect(recent[1].updatedAt).toBe(0);
  });

  it('suppresses spurious onTaskCompleted when root chat auto-switches from a thinking chat to an idle chat', async () => {
    const now = Date.now();
    let idleChatBecameNewer = false;

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'chat-thinking': {
                summary: 'Thinking Chat',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: new Date(
                  idleChatBecameNewer ? now - 600_000 : now - 1_000,
                ).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
              'chat-idle': {
                summary: 'Newer Idle Chat',
                stepCount: 4,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(
                  idleChatBecameNewer ? now - 500 : now - 900_000,
                ).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const id = String(body.cascadeId);
          return {
            status:
              id === 'chat-thinking'
                ? 'CASCADE_RUN_STATUS_RUNNING'
                : 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: id,
              steps:
                id === 'chat-thinking'
                  ? [
                      {
                        type: 'CORTEX_STEP_TYPE_GENERIC',
                        status: 'CORTEX_STEP_STATUS_RUNNING',
                        summary: 'Still thinking',
                      },
                    ]
                  : [
                      {
                        type: 'CORTEX_STEP_TYPE_GENERIC',
                        status: 'CORTEX_STEP_STATUS_DONE',
                        summary: 'Already finished earlier',
                      },
                    ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 1_000,
        completionCooldownMs: 0,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    await listener.refresh();
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-thinking');

    vi.advanceTimersByTime(3_000);
    idleChatBecameNewer = true;
    await listener.refresh();

    expect(listener.getState().activeChat?.cascadeId).toBe('chat-idle');
    expect(listener.getState().agentStatus).toBe('idle');
    expect(completedEvents).toHaveLength(0);
  });

  it('matches workspace URIs from alternate folderUri/workspaceUri fields in extractRecentChats', () => {
    const recent = extractRecentChats(
      {
        trajectorySummaries: {
          'chat-folder-uri': {
            summary: 'Folder URI Chat',
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: '2026-12-04T09:58:00.000Z',
            workspaces: [{ folderUri: workspaceA }],
          },
          'chat-workspace-uri': {
            summary: 'Workspace URI Chat',
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: '2026-12-04T09:57:00.000Z',
            workspaces: [{ workspaceUri: workspaceA }],
          },
        },
      },
      [workspaceA],
      undefined,
      true,
    );

    expect(recent).toHaveLength(2);
    expect(recent.every((chat) => chat.matchesWorkspace)).toBe(true);
  });
});

describe('Multi-instance server failover', () => {
  const workspaceA = 'file:///Users/dev/project-a';
  const workspaceB = 'file:///Users/dev/project-b';
  const listeners: ActivityListener[] = [];
  const clients: AntigravityClient[] = [];

  function track(listener: ActivityListener): ActivityListener {
    listeners.push(listener);
    return listener;
  }

  function trackClient(client: AntigravityClient): AntigravityClient {
    clients.push(client);
    return client;
  }

  function makeServer(pid: number, port: number): ServerConnectionInfo {
    return {
      ...createConnection(port),
      pid,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
  });

  afterEach(() => {
    while (listeners.length > 0) {
      listeners.pop()?.dispose();
    }
    while (clients.length > 0) {
      clients.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  it('switches to a workspace-matched sibling server when initial server only has trajectories for another workspace', async () => {
    const now = Date.now();
    const wrongServer = makeServer(1001, 43101);
    const activeServer = makeServer(2002, 43102);
    let cachedConn: ServerConnectionInfo | null = wrongServer;
    const debugLogs: string[] = [];

    const callRpc = vi.fn(
      async (
        conn: ServerConnectionInfo,
        endpoint: string,
        body: Record<string, unknown>,
      ) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === wrongServer.port) {
            return {
              trajectorySummaries: {
                'other-ws-chat': {
                  summary: 'Other Workspace Chat',
                  stepCount: 3,
                  status: 'CASCADE_RUN_STATUS_IDLE',
                  lastModifiedTime: new Date(now - 2_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
                },
              },
            };
          }
          if (conn.port === activeServer.port) {
            return {
              trajectorySummaries: {
                'active-ws-chat': {
                  summary: 'Workspace A Active Chat',
                  stepCount: 6,
                  status: 'CASCADE_RUN_STATUS_RUNNING',
                  lastModifiedTime: new Date(now - 1_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          expect(conn.port).toBe(activeServer.port);
          expect(body.cascadeId).toBe('active-ws-chat');
          return {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            trajectory: {
              cascadeId: 'active-ws-chat',
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  summary: 'Working in Workspace A',
                },
              ],
              generatorMetadata: [
                {
                  chatModel: {
                    modelDisplayName: 'Gemini 4',
                    chatStartMetadata: {
                      contextWindowMetadata: {
                        estimatedTokensUsed: 12_000,
                        maxContextTokens: 100_000,
                      },
                    },
                  },
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint} on port ${conn.port}`);
      },
    );

    const selectBestConnection = vi.fn(async () => {
      cachedConn = activeServer;
      return activeServer;
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
          selectBestConnection,
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        onDebugLog: (msg) => debugLogs.push(msg),
      }),
    );

    await listener.refresh();

    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(selectBestConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        forceRediscover: true,
        currentConnection: wrongServer,
      }),
    );
    const state = listener.getState();
    expect(state.agentStatus).toBe('thinking');
    expect(state.activeChat?.cascadeId).toBe('active-ws-chat');
    expect(state.activeChat?.title).toBe('Workspace A Active Chat');
    expect(state.recentChats.map((c) => c.cascadeId)).toEqual(['active-ws-chat']);
    expect(
      debugLogs.some((line) =>
        line.includes(
          `Server pid=${wrongServer.pid} port=${wrongServer.port} returned no workspace-matched trajectories; evaluating sibling language_server instances`,
        ),
      ),
    ).toBe(true);
    expect(
      debugLogs.some((line) =>
        line.includes(
          `Switched active server from pid=${wrongServer.pid} port=${wrongServer.port} to pid=${activeServer.pid} port=${activeServer.port}`,
        ),
      ),
    ).toBe(true);

    // Subsequent refresh stays pinned to the switched server without re-probing wrongServer.
    callRpc.mockClear();
    selectBestConnection.mockClear();
    await listener.refresh();
    expect(selectBestConnection).not.toHaveBeenCalled();
    expect(
      callRpc.mock.calls.every(([conn]) => conn.port === activeServer.port),
    ).toBe(true);
  });

  it('switches to a sibling server when the initial server returns empty trajectorySummaries', async () => {
    const now = Date.now();
    const emptyServer = makeServer(1111, 43111);
    const activeServer = makeServer(2222, 43112);
    let cachedConn: ServerConnectionInfo | null = emptyServer;
    const debugLogs: string[] = [];

    const callRpc = vi.fn(
      async (
        conn: ServerConnectionInfo,
        endpoint: string,
        body: Record<string, unknown>,
      ) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === emptyServer.port) {
            return { trajectorySummaries: {} };
          }
          if (conn.port === activeServer.port) {
            return {
              trajectorySummaries: {
                'sibling-chat': {
                  summary: 'Sibling Server Chat',
                  stepCount: 4,
                  status: 'CASCADE_RUN_STATUS_RUNNING',
                  lastModifiedTime: new Date(now - 500).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          expect(conn.port).toBe(activeServer.port);
          expect(body.cascadeId).toBe('sibling-chat');
          return {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            trajectory: {
              cascadeId: 'sibling-chat',
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  summary: 'Active on sibling',
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint} on port ${conn.port}`);
      },
    );

    const selectBestConnection = vi.fn(async () => {
      cachedConn = activeServer;
      return activeServer;
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
          selectBestConnection,
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        onDebugLog: (msg) => debugLogs.push(msg),
      }),
    );

    await listener.refresh();

    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('sibling-chat');
    expect(listener.getState().recentChats.map((c) => c.cascadeId)).toEqual([
      'sibling-chat',
    ]);
    expect(
      debugLogs.some((line) =>
        line.includes(
          `Server pid=${emptyServer.pid} port=${emptyServer.port} returned empty trajectories; evaluating sibling language_server instances`,
        ),
      ),
    ).toBe(true);
  });

  it('throttles repeated sibling server evaluation within cooldown and resets on cooldown expiry or forceRefresh', async () => {
    const initialServer = makeServer(3001, 43121);
    const siblingServer = makeServer(3002, 43122);
    let cachedConn: ServerConnectionInfo | null = initialServer;
    let switchReady = false;

    const callRpc = vi.fn(
      async (conn: ServerConnectionInfo, endpoint: string) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === initialServer.port) {
            return { trajectorySummaries: {} };
          }
          return {
            trajectorySummaries: {
              'recovered-chat': {
                summary: 'Recovered Chat',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(Date.now() - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: 'recovered-chat',
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  summary: 'Finished',
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const selectBestConnection = vi.fn(async () => {
      if (switchReady) {
        cachedConn = siblingServer;
        return siblingServer;
      }
      return initialServer;
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
          selectBestConnection,
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        multiInstanceFailoverCooldownMs: 10_000,
      }),
    );

    // First refresh evaluates sibling servers (t = 0).
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(listener.getState().activeChat).toBeNull();

    // Within cooldown (t = +5s): does NOT re-evaluate.
    vi.advanceTimersByTime(5_000);
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);

    // After cooldown expires (t = +10s total): DOES re-evaluate.
    vi.advanceTimersByTime(5_000);
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(2);

    // Within cooldown again (t = +12s), forceRefresh() bypasses throttle immediately.
    vi.advanceTimersByTime(2_000);
    switchReady = true;
    await listener.forceRefresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(3);
    expect(listener.getState().activeChat?.cascadeId).toBe('recovered-chat');
  });

  it('recovers cleanly when selectBestConnection throws a non-abort error and resets cooldown on disconnect', async () => {
    const serverA = makeServer(4001, 43131);
    const serverB = makeServer(4002, 43132);
    let cachedConn: ServerConnectionInfo | null = serverA;
    let shouldFailEval = true;
    const debugLogs: string[] = [];

    const callRpc = vi.fn(
      async (conn: ServerConnectionInfo, endpoint: string) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === serverA.port) {
            return { trajectorySummaries: {} };
          }
          return {
            trajectorySummaries: {
              'chat-b': {
                summary: 'Server B Chat',
                stepCount: 1,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(Date.now() - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: 'chat-b',
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint}`);
      },
    );

    const selectBestConnection = vi.fn(async () => {
      if (shouldFailEval) {
        throw new Error('discovery hiccup');
      }
      cachedConn = serverB;
      return serverB;
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
          selectBestConnection,
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        multiInstanceFailoverCooldownMs: 15_000,
        onDebugLog: (msg) => debugLogs.push(msg),
      }),
    );

    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(
      debugLogs.some((line) =>
        line.includes('Multi-instance server evaluation failed: discovery hiccup'),
      ),
    ).toBe(true);

    // Within cooldown, another refresh is throttled.
    vi.advanceTimersByTime(1_000);
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);

    // Disconnect resets cooldown so reconnecting immediately re-evaluates.
    shouldFailEval = false;
    listener.handlePollerUpdate({
      connectionStatus: 'disconnected',
      connectionMessage: 'Disconnected',
      snapshot: null,
      limits: null,
      lastUpdatedIso: null,
    });
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(2);
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-b');
  });

  it('integrates real AntigravityClient and ActivityListener end-to-end to fail over from desktopServer to workspace-matched ideServer', async () => {
    const now = Date.now();
    const desktopServer = makeServer(1010, 43201);
    const ideServer = makeServer(2020, 43202);
    let discoveredServers: ServerConnectionInfo[] = [desktopServer];

    const transport = vi.fn<RpcTransportFn>(
      async (conn, endpoint, body) => {
        if (endpoint === RPC_ENDPOINTS.GET_USER_STATUS) {
          return {
            userStatus: {
              cascadeModelConfigData: {
                clientModelConfigs: [
                  {
                    modelOrAlias: { model: 'gemini-2.5-pro' },
                    label: 'Gemini 2.5 Pro',
                    quotaInfo: {
                      remainingFraction: 0.9,
                      resetTime: '2026-12-05T10:00:00.000Z',
                    },
                  },
                  {
                    modelOrAlias: { model: 'gemini-weekly' },
                    label: 'Gemini Weekly',
                    quotaInfo: {
                      window: 'weekly',
                      remainingFraction: 0.9,
                      resetTime: '2026-12-10T10:00:00.000Z',
                    },
                  },
                  {
                    modelOrAlias: { model: 'claude-sonnet-4' },
                    label: 'Claude Sonnet 4',
                    quotaInfo: {
                      remainingFraction: 0.8,
                      resetTime: '2026-12-05T10:00:00.000Z',
                    },
                  },
                  {
                    modelOrAlias: { model: 'claude-weekly' },
                    label: 'Claude Weekly',
                    quotaInfo: {
                      window: 'weekly',
                      remainingFraction: 0.8,
                      resetTime: '2026-12-10T10:00:00.000Z',
                    },
                  },
                ],
              },
            },
          };
        }

        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === desktopServer.port) {
            return {
              trajectorySummaries: {
                'desktop-other-ws-chat': {
                  summary: 'Desktop Other Workspace Chat',
                  stepCount: 3,
                  status: 'CASCADE_RUN_STATUS_RUNNING',
                  lastModifiedTime: new Date(now - 2_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
                },
              },
            };
          }
          if (conn.port === ideServer.port) {
            return {
              trajectorySummaries: {
                'ide-ws-a-chat': {
                  summary: 'IDE Workspace A Chat',
                  stepCount: 4,
                  status: 'CASCADE_RUN_STATUS_RUNNING',
                  lastModifiedTime: new Date(now - 1_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
        }

        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          expect(conn.port).toBe(ideServer.port);
          expect(body.cascadeId).toBe('ide-ws-a-chat');
          return {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            trajectory: {
              cascadeId: 'ide-ws-a-chat',
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  summary: 'Editing workspace A file',
                },
              ],
            },
          };
        }

        throw new Error(`Unexpected RPC ${endpoint} on port ${conn.port}`);
      },
    );

    const antigravityClient = trackClient(
      new AntigravityClient({
        discoverAll: async () => discoveredServers,
        getWorkspaceUris: () => [workspaceA],
        transport,
      }),
    );

    // Seed client cache with desktopServer initially.
    await antigravityClient.fetchQuotaSnapshot();
    expect(antigravityClient.getCachedConnection()).toEqual(desktopServer);

    // Now ideServer is also running with the current workspace's chat.
    discoveredServers = [desktopServer, ideServer];
    const selectBestSpy = vi.spyOn(antigravityClient, 'selectBestConnection');

    const listener = track(
      new ActivityListener({
        client: antigravityClient,
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
      }),
    );

    await listener.refresh();

    expect(selectBestSpy).toHaveBeenCalledTimes(1);
    expect(selectBestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        forceRediscover: true,
        currentConnection: desktopServer,
      }),
    );
    expect(antigravityClient.getCachedConnection()).toEqual(ideServer);

    const state = listener.getState();
    expect(state.agentStatus).toBe('thinking');
    expect(state.activeChat?.cascadeId).toBe('ide-ws-a-chat');
    expect(state.activeChat?.title).toBe('IDE Workspace A Chat');
    expect(state.recentChats).toHaveLength(1);
    expect(state.recentChats[0]).toMatchObject({
      cascadeId: 'ide-ws-a-chat',
      title: 'IDE Workspace A Chat',
      status: 'thinking',
      matchesWorkspace: true,
    });
  });

  it('resets failover cooldown on handleWorkspaceFoldersChanged() so the next refresh switches to the new workspace server', async () => {
    const now = Date.now();
    const initialServer = makeServer(5001, 43211);
    const serverA = makeServer(5002, 43212);
    const serverB = makeServer(5003, 43213);
    let cachedConn: ServerConnectionInfo | null = initialServer;
    let activeWorkspaceUris: string[] = [workspaceA];

    const callRpc = vi.fn(
      async (
        conn: ServerConnectionInfo,
        endpoint: string,
        body: Record<string, unknown>,
      ) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === initialServer.port) {
            return { trajectorySummaries: {} };
          }
          if (conn.port === serverA.port) {
            return {
              trajectorySummaries: {
                'chat-ws-a': {
                  summary: 'Workspace A Chat',
                  stepCount: 2,
                  status: 'CASCADE_RUN_STATUS_IDLE',
                  lastModifiedTime: new Date(now - 2_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
          if (conn.port === serverB.port) {
            return {
              trajectorySummaries: {
                'chat-ws-b': {
                  summary: 'Workspace B Chat',
                  stepCount: 3,
                  status: 'CASCADE_RUN_STATUS_RUNNING',
                  lastModifiedTime: new Date(now - 1_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
                },
              },
            };
          }
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const cascadeId = String(body.cascadeId);
          return {
            status:
              cascadeId === 'chat-ws-b'
                ? 'CASCADE_RUN_STATUS_RUNNING'
                : 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId,
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status:
                    cascadeId === 'chat-ws-b'
                      ? 'CORTEX_STEP_STATUS_RUNNING'
                      : 'CORTEX_STEP_STATUS_DONE',
                  summary: `Step for ${cascadeId}`,
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint} on port ${conn.port}`);
      },
    );

    const selectBestConnection = vi.fn(async () => {
      const target = activeWorkspaceUris.includes(workspaceB)
        ? serverB
        : serverA;
      cachedConn = target;
      return target;
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
          selectBestConnection,
        },
        brainRootDir: null,
        getWorkspaceUris: () => activeWorkspaceUris,
        currentWorkspaceOnly: true,
        multiInstanceFailoverCooldownMs: 15_000,
      }),
    );

    // Initial failover evaluation on workspace A switches to serverA.
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-ws-a');

    // Switch workspace URIs to workspace B while still within failover cooldown.
    vi.advanceTimersByTime(3_000);
    activeWorkspaceUris = [workspaceB];

    // Before handleWorkspaceFoldersChanged(), cooldown throttles re-evaluation.
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(listener.getState().activeChat).toBeNull();

    // handleWorkspaceFoldersChanged() resets failover cooldown immediately.
    listener.handleWorkspaceFoldersChanged();
    vi.advanceTimersByTime(1_000);
    await listener.refresh();

    expect(selectBestConnection).toHaveBeenCalledTimes(2);
    expect(selectBestConnection).toHaveBeenLastCalledWith(
      expect.objectContaining({
        forceRediscover: true,
        currentConnection: serverA,
      }),
    );
    expect(cachedConn).toEqual(serverB);
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-ws-b');
    expect(
      listener.getState().recentChats.map((chat) => chat.cascadeId),
    ).toEqual(['chat-ws-b']);
  });

  it('forceRefresh() re-discovers sibling servers even when stale server still has idle workspace trajectories and switches to the active server', async () => {
    const now = Date.now();
    const staleServer = makeServer(6001, 43301);
    const activeServer = makeServer(6002, 43302);
    let cachedConn: ServerConnectionInfo | null = staleServer;
    let newServerSpawned = false;
    const debugLogs: string[] = [];

    const callRpc = vi.fn(
      async (
        conn: ServerConnectionInfo,
        endpoint: string,
        body: Record<string, unknown>,
      ) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === staleServer.port) {
            return {
              trajectorySummaries: {
                'stale-idle-chat': {
                  summary: 'Old Idle Workspace Chat',
                  stepCount: 4,
                  status: 'CASCADE_RUN_STATUS_IDLE',
                  lastModifiedTime: new Date(now - 60_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
          if (conn.port === activeServer.port) {
            return {
              trajectorySummaries: {
                'new-active-chat': {
                  summary: 'New Hub Active Chat',
                  stepCount: 2,
                  status: 'CASCADE_RUN_STATUS_RUNNING',
                  lastModifiedTime: new Date(now - 500).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const cascadeId = String(body.cascadeId);
          if (conn.port === staleServer.port && cascadeId === 'stale-idle-chat') {
            return {
              status: 'CASCADE_RUN_STATUS_IDLE',
              trajectory: {
                cascadeId: 'stale-idle-chat',
                steps: [
                  {
                    type: 'CORTEX_STEP_TYPE_GENERIC',
                    status: 'CORTEX_STEP_STATUS_DONE',
                    summary: 'Finished earlier',
                  },
                ],
              },
            };
          }
          if (conn.port === activeServer.port && cascadeId === 'new-active-chat') {
            return {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              trajectory: {
                cascadeId: 'new-active-chat',
                steps: [
                  {
                    type: 'CORTEX_STEP_TYPE_GENERIC',
                    status: 'CORTEX_STEP_STATUS_RUNNING',
                    summary: 'Running on new server',
                  },
                ],
              },
            };
          }
        }
        throw new Error(`Unexpected RPC ${endpoint} on port ${conn.port}`);
      },
    );

    const selectBestConnection = vi.fn(async () => {
      if (newServerSpawned) {
        cachedConn = activeServer;
        return activeServer;
      }
      return staleServer;
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
          selectBestConnection,
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        multiInstanceFailoverCooldownMs: 30_000,
        onDebugLog: (msg) => debugLogs.push(msg),
      }),
    );

    // Initial poll attaches to staleServer while it is the only server.
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(listener.getState().activeChat?.cascadeId).toBe('stale-idle-chat');
    expect(listener.getState().agentStatus).toBe('idle');

    // A newer sibling server spawns with an active workspace trajectory while still within cooldown.
    vi.advanceTimersByTime(2_000);
    newServerSpawned = true;
    selectBestConnection.mockClear();
    callRpc.mockClear();

    await listener.forceRefresh({ clearPin: true });

    // forceRefresh triggers exactly one selectBestConnection({ forceRediscover: true }) and does not double-probe in probeLocalRpc.
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(selectBestConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        forceRediscover: true,
        currentConnection: staleServer,
      }),
    );
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('new-active-chat');
    expect(listener.getState().activeChat?.title).toBe('New Hub Active Chat');
    expect(
      debugLogs.some((line) =>
        line.includes(
          `Force-refresh switched active server from pid=${staleServer.pid} port=${staleServer.port} to pid=${activeServer.pid} port=${activeServer.port}`,
        ),
      ),
    ).toBe(true);
  });

  it('fails over from an idle workspace server after cooldown elapses, throttles within cooldown, and stops checking once active', async () => {
    const now = Date.now();
    const idleServer = makeServer(6101, 43311);
    const activeServer = makeServer(6102, 43312);
    let cachedConn: ServerConnectionInfo | null = idleServer;
    let activeSiblingAvailable = false;
    const debugLogs: string[] = [];

    const callRpc = vi.fn(
      async (
        conn: ServerConnectionInfo,
        endpoint: string,
        body: Record<string, unknown>,
      ) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.port === idleServer.port) {
            return {
              trajectorySummaries: {
                'idle-chat': {
                  summary: 'Old Idle Chat',
                  stepCount: 3,
                  status: 'CASCADE_RUN_STATUS_IDLE',
                  lastModifiedTime: new Date(now - 30_000).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
          if (conn.port === activeServer.port) {
            return {
              trajectorySummaries: {
                'active-chat': {
                  summary: 'Sibling Active Chat',
                  stepCount: 5,
                  status: 'CASCADE_RUN_STATUS_RUNNING',
                  lastModifiedTime: new Date(now - 500).toISOString(),
                  workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
                },
              },
            };
          }
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const cascadeId = String(body.cascadeId);
          return {
            status:
              cascadeId === 'active-chat'
                ? 'CASCADE_RUN_STATUS_RUNNING'
                : 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId,
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status:
                    cascadeId === 'active-chat'
                      ? 'CORTEX_STEP_STATUS_RUNNING'
                      : 'CORTEX_STEP_STATUS_DONE',
                  summary: `Step for ${cascadeId}`,
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint} on port ${conn.port}`);
      },
    );

    const selectBestConnection = vi.fn(async () => {
      if (activeSiblingAvailable) {
        cachedConn = activeServer;
        return activeServer;
      }
      return idleServer;
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
          selectBestConnection,
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        multiInstanceFailoverCooldownMs: 10_000,
        onDebugLog: (msg) => debugLogs.push(msg),
      }),
    );

    // t = 0: idle workspace trajectories trigger initial sibling evaluation.
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(listener.getState().activeChat?.cascadeId).toBe('idle-chat');
    expect(
      debugLogs.some((line) =>
        line.includes(
          `Server pid=${idleServer.pid} port=${idleServer.port} returned all workspace trajectories idle; evaluating sibling language_server instances`,
        ),
      ),
    ).toBe(true);

    // t = +5s (within cooldown): sibling becomes available, but cooldown prevents failover.
    vi.advanceTimersByTime(5_000);
    activeSiblingAvailable = true;
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(1);
    expect(listener.getState().activeChat?.cascadeId).toBe('idle-chat');

    // t = +10s (cooldown elapsed): automatic idle-server failover switches to activeServer.
    vi.advanceTimersByTime(5_000);
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(2);
    expect(selectBestConnection).toHaveBeenLastCalledWith(
      expect.objectContaining({
        forceRediscover: true,
        currentConnection: idleServer,
      }),
    );
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('active-chat');

    // t = +30s (well past cooldown): activeServer has an active thinking workspace trajectory, so failover is NOT triggered.
    vi.advanceTimersByTime(20_000);
    await listener.refresh();
    expect(selectBestConnection).toHaveBeenCalledTimes(2);
  });

  it('invalidates trajectory caches in handlePollerUpdate() when quotaPoller switches to a different server', async () => {
    const now = Date.now();
    const serverA = makeServer(6201, 43321);
    const serverB = makeServer(6202, 43322);
    let cachedConn: ServerConnectionInfo | null = serverA;

    const callRpc = vi.fn(
      async (
        conn: ServerConnectionInfo,
        endpoint: string,
        body: Record<string, unknown>,
      ) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'shared-id': {
                summary: conn.port === serverA.port ? 'Server A Chat' : 'Server B Chat',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: new Date(now - 1_000).toISOString(),
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          expect(body.cascadeId).toBe('shared-id');
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            trajectory: {
              cascadeId: 'shared-id',
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_GENERIC',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  summary:
                    conn.port === serverA.port
                      ? 'Detail from server A'
                      : 'Detail from server B',
                },
              ],
              generatorMetadata: [
                {
                  chatModel: {
                    modelDisplayName:
                      conn.port === serverA.port ? 'Model A' : 'Model B',
                    chatStartMetadata: {
                      contextWindowMetadata: {
                        estimatedTokensUsed: conn.port === serverA.port ? 1_000 : 2_000,
                        maxContextTokens: 100_000,
                      },
                    },
                  },
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected RPC ${endpoint} on port ${conn.port}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => cachedConn,
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
      }),
    );

    listener.handlePollerUpdate(
      {
        connectionStatus: 'connected',
        connectionMessage: 'Connected',
        snapshot: null,
        limits: null,
        lastUpdatedIso: null,
      },
      serverA,
    );
    await listener.refresh();
    expect(listener.getState().activeChat?.modelLabel).toBe('Model A');
    expect(
      callRpc.mock.calls.filter(
        (c) => c[1] === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
      ),
    ).toHaveLength(1);

    // Poller switches to serverB even though cascadeId/stepCount/status look identical.
    cachedConn = serverB;
    listener.handlePollerUpdate(
      {
        connectionStatus: 'connected',
        connectionMessage: 'Connected',
        snapshot: null,
        limits: null,
        lastUpdatedIso: null,
      },
      serverB,
    );
    await listener.refresh();

    expect(listener.getState().activeChat?.modelLabel).toBe('Model B');
    const detailCalls = callRpc.mock.calls.filter(
      (c) => c[1] === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
    );
    expect(detailCalls).toHaveLength(2);
    expect(detailCalls[1]?.[0]).toEqual(serverB);
  });
});
