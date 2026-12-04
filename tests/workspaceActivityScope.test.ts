import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultAlertSettings,
  type ServerConnectionInfo,
  type SubagentActivitySummary,
  type TaskCompletedEvent,
} from '../src/shared/types';
import { isWebviewToHostMessage } from '../src/shared/protocol';
import { RPC_ENDPOINTS } from '../src/extension/services/antigravityClient';
import {
  ActivityListener,
  type ActivityUpdate,
  parseCascadeActivityPayload,
} from '../src/extension/services/activityListener';
import type { QuotaPollerUpdate } from '../src/extension/services/quotaPoller';

vi.mock('vscode', () => ({
  workspace: {
    getConfiguration: vi.fn(() => ({
      get: vi.fn(),
      inspect: vi.fn(),
      update: vi.fn(),
    })),
    onDidChangeConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
  },
  ConfigurationTarget: {
    Global: 1,
    Workspace: 2,
    WorkspaceFolder: 3,
  },
}));

import { normalizeExtensionSettings } from '../src/extension/services/settingsService';

function createConnection(port = 42123): ServerConnectionInfo {
  return {
    pid: 12345,
    port,
    protocol: 'https',
    csrfToken: 'test-csrf-token',
    discoveredAt: '2026-12-03T14:00:00.000Z',
  };
}

function createPollerUpdate(
  connectionStatus: QuotaPollerUpdate['connectionStatus'],
): QuotaPollerUpdate {
  return {
    connectionStatus,
    connectionMessage:
      connectionStatus === 'connected'
        ? 'Connected to Antigravity language server'
        : 'Disconnected',
    snapshot: null,
    limits: null,
    lastUpdatedIso: null,
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

describe('parseCascadeActivityPayload workspace scoping', () => {
  const workspaceA = 'file:///Users/dev/project-a';
  const workspaceB = 'file:///Users/dev/project-b';

  it('returns matching workspace trajectory when present and ignores newer/thinking other-workspace trajectory when currentWorkspaceOnly=true', () => {
    const payload = {
      trajectorySummaries: {
        'other-thinking': {
          isActive: true,
          status: 'CASCADE_RUN_STATUS_RUNNING',
          summary: 'Working in Project B',
          lastModifiedTime: '2026-12-03T20:05:00.000Z',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
          contextUsage: { usedTokens: 90_000, maxTokens: 200_000 },
        },
        'current-idle': {
          status: 'CASCADE_RUN_STATUS_IDLE',
          summary: 'Idle in Project A',
          lastModifiedTime: '2026-12-03T20:00:00.000Z',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
          contextUsage: { usedTokens: 12_000, maxTokens: 100_000 },
        },
      },
    };

    const scoped = parseCascadeActivityPayload(
      payload,
      1_764_792_300_000,
      [workspaceA],
      undefined,
      true,
    );
    expect(scoped).toMatchObject({
      agentState: 'idle',
      cascadeId: 'current-idle',
      matchesWorkspace: true,
      activeChat: {
        cascadeId: 'current-idle',
        title: 'Idle in Project A',
        matchesWorkspace: true,
      },
    });

    const unscopedWithWorkspace = parseCascadeActivityPayload(
      payload,
      Date.parse('2026-12-03T20:05:30.000Z'),
      [workspaceA],
      undefined,
      false,
    );
    expect(unscopedWithWorkspace).toMatchObject({
      agentState: 'idle',
      cascadeId: 'current-idle',
      matchesWorkspace: true,
      activeChat: {
        cascadeId: 'current-idle',
        title: 'Idle in Project A',
        matchesWorkspace: true,
      },
    });

    const unscopedOtherOnly = parseCascadeActivityPayload(
      {
        trajectorySummaries: {
          'other-thinking': payload.trajectorySummaries['other-thinking'],
        },
      },
      Date.parse('2026-12-03T20:05:30.000Z'),
      [workspaceA],
      undefined,
      false,
    );
    expect(unscopedOtherOnly).toMatchObject({
      agentState: 'thinking',
      cascadeId: 'other-thinking',
      matchesWorkspace: false,
      activeChat: {
        cascadeId: 'other-thinking',
        title: 'Working in Project B',
        matchesWorkspace: false,
      },
    });
  });

  it('returns clean empty workspace-scoped snapshot when only other-workspace trajectories exist and workspaceUris is non-empty', () => {
    const payload = {
      trajectorySummaries: {
        'other-only': {
          isActive: true,
          status: 'CASCADE_RUN_STATUS_RUNNING',
          summary: 'Editing Project B',
          lastModifiedTime: '2026-12-03T20:05:00.000Z',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
          contextUsage: { usedTokens: 50_000, maxTokens: 100_000 },
        },
      },
    };

    const result = parseCascadeActivityPayload(
      payload,
      1_764_792_300_000,
      [workspaceA],
      undefined,
      true,
    );

    expect(result).toEqual({
      agentState: 'idle',
      activeChat: null,
      subagents: [],
      recentChats: [],
      pinnedCascadeId: null,
      matchesWorkspace: false,
      clearWorkspaceFeed: true,
    });
  });

  it('falls back to showing all projects when workspaceUris is empty even with currentWorkspaceOnly=true', () => {
    const payload = {
      trajectorySummaries: {
        'other-only': {
          status: 'CASCADE_RUN_STATUS_RUNNING',
          summary: 'Editing Project B',
          workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
        },
      },
    };

    const result = parseCascadeActivityPayload(
      payload,
      1_764_792_300_000,
      [],
      undefined,
      true,
    );

    expect(result).toMatchObject({
      agentState: 'thinking',
      activeStepLabel: 'Editing Project B',
      cascadeId: 'other-only',
      matchesWorkspace: false,
    });
  });

  it('supports multi-root workspaces and normalizes case, trailing slashes, and URL encoding', () => {
    const multiRoots = [
      'file:///Users/dev/root-one/',
      'file:///Users/Dev/My%20Workspace%20Two',
    ];

    const payload = {
      trajectorySummaries: {
        'root-two-chat': {
          status: 'CASCADE_RUN_STATUS_RUNNING',
          summary: 'Working in root two',
          trajectoryMetadata: {
            workspaceUris: ['file:///users/dev/my workspace two///'],
          },
        },
      },
    };

    const result = parseCascadeActivityPayload(
      payload,
      1_764_792_300_000,
      multiRoots,
      undefined,
      true,
    );

    expect(result).toMatchObject({
      agentState: 'thinking',
      cascadeId: 'root-two-chat',
      matchesWorkspace: true,
    });
  });
});

describe('ActivityListener strict workspace filtering', () => {
  const listeners: ActivityListener[] = [];
  const workspaceA = 'file:///Users/dev/project-a';
  const workspaceB = 'file:///Users/dev/project-b';

  function track(listener: ActivityListener): ActivityListener {
    listeners.push(listener);
    return listener;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T18:00:00.000Z'));
  });

  afterEach(() => {
    while (listeners.length > 0) {
      listeners.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  it('defaults currentWorkspaceOnly to true and exposes isCurrentWorkspaceOnly()', () => {
    const defaultListener = track(new ActivityListener({ brainRootDir: null }));
    expect(defaultListener.isCurrentWorkspaceOnly()).toBe(true);

    const allProjectsListener = track(
      new ActivityListener({ brainRootDir: null, currentWorkspaceOnly: false }),
    );
    expect(allProjectsListener.isCurrentWorkspaceOnly()).toBe(false);
  });

  it('hides other-workspace thinking trajectory and suppresses onTaskCompleted on thinking -> idle when currentWorkspaceOnly=true', async () => {
    let remoteStatus = 'CASCADE_RUN_STATUS_RUNNING';
    const completedEvents: TaskCompletedEvent[] = [];

    const callRpc = vi.fn(async (_conn, endpoint: string) => {
      if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
        return {
          trajectorySummaries: {
            'project-b-chat': {
              isActive: true,
              status: remoteStatus,
              summary: 'Refactoring Project B',
              stepCount: 4,
              lastModifiedTime: '2026-12-03T18:00:00.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
              contextUsage: { usedTokens: 64_000, maxTokens: 128_000 },
              steps: [
                {
                  status:
                    remoteStatus === 'CASCADE_RUN_STATUS_RUNNING'
                      ? 'CORTEX_STEP_STATUS_RUNNING'
                      : 'CORTEX_STEP_STATUS_DONE',
                  summary: 'Editing B files',
                },
              ],
            },
          },
        };
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(51001),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 1000,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    await listener.refresh();
    expect(listener.getState()).toEqual({
      agentStatus: 'idle',
      activities: [],
      activeChat: null,
      subagents: [],
      recentChats: [],
      pinnedCascadeId: null,
    });

    vi.advanceTimersByTime(2500);
    remoteStatus = 'CASCADE_RUN_STATUS_IDLE';
    await listener.refresh();

    expect(listener.getState()).toEqual({
      agentStatus: 'idle',
      activities: [],
      activeChat: null,
      subagents: [],
      recentChats: [],
      pinnedCascadeId: null,
    });
    expect(completedEvents).toHaveLength(0);
  });

  it('filters out subagents from other workspaces and suppresses their onTaskCompleted alerts', async () => {
    let foreignSubagentStatus = 'CASCADE_RUN_STATUS_RUNNING';
    let localSubagentStatus = 'CASCADE_RUN_STATUS_RUNNING';
    const completedEvents: TaskCompletedEvent[] = [];

    const callRpc = vi.fn(async (_conn, endpoint: string, body: Record<string, unknown>) => {
      if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
        return {
          trajectorySummaries: {
            'root-a': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              summary: 'Project A Root',
              stepCount: 2,
              lastModifiedTime: '2026-12-03T17:55:00.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
            },
            'sub-a': {
              parentCascadeId: 'root-a',
              role: 'local-worker',
              status: localSubagentStatus,
              summary: 'Local subagent step',
              stepCount: 2,
              lastModifiedTime: '2026-12-03T18:00:00.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
            },
            'sub-foreign-unparented': {
              isSubagent: true,
              role: 'foreign-worker',
              status: foreignSubagentStatus,
              summary: 'Foreign subagent step',
              stepCount: 2,
              lastModifiedTime: '2026-12-03T18:00:01.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
            },
            'sub-foreign-other-root': {
              parentCascadeId: 'root-b',
              role: 'foreign-child',
              status: foreignSubagentStatus,
              summary: 'Foreign child step',
              stepCount: 2,
              lastModifiedTime: '2026-12-03T18:00:02.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
            },
          },
        };
      }
      if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
        const id = String(body.cascadeId);
        if (id === 'sub-foreign-unparented' || id === 'sub-foreign-other-root') {
          throw new Error(`Should not fetch foreign subagent ${id}`);
        }
        return {
          trajectory: {
            cascadeId: id,
            steps: [
              {
                status:
                  id === 'sub-a' && localSubagentStatus === 'CASCADE_RUN_STATUS_RUNNING'
                    ? 'CORTEX_STEP_STATUS_RUNNING'
                    : 'CORTEX_STEP_STATUS_DONE',
                summary: `Step for ${id}`,
              },
            ],
          },
        };
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(51002),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 1000,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    await listener.refresh();
    expect(listener.getState().subagents.map((s) => s.cascadeId)).toEqual(['sub-a']);

    // Also verify direct applySignal filters foreign subagents and gates alerts
    const foreignSub: SubagentActivitySummary = {
      id: 'direct-foreign',
      cascadeId: 'direct-foreign',
      parentCascadeId: 'other-root',
      role: 'foreign-direct',
      status: 'thinking',
      currentStep: 'Foreign work',
      updatedAt: Date.now(),
      matchesWorkspace: false,
      activities: [],
    };
    listener.applySignal({
      cascadeId: 'root-a',
      matchesWorkspace: true,
      agentState: 'idle',
      subagents: [...listener.getState().subagents, foreignSub],
    });
    expect(listener.getState().subagents.map((s) => s.cascadeId)).toEqual(['sub-a']);

    vi.advanceTimersByTime(2000);
    foreignSubagentStatus = 'CASCADE_RUN_STATUS_IDLE';
    localSubagentStatus = 'CASCADE_RUN_STATUS_IDLE';
    await listener.refresh();

    expect(completedEvents).toHaveLength(1);
    expect(completedEvents[0]).toMatchObject({
      isSubagent: true,
      cascadeId: 'sub-a',
      subagentRole: 'local-worker',
    });
  });

  it('toggling setCurrentWorkspaceOnly(true) mid-thinking clears stale state without firing spurious alerts, and toggling false re-polls immediately', async () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const updates: ActivityUpdate[] = [];
    const connection = createConnection(51003);

    const callRpc = vi.fn(async (_conn, endpoint: string) => {
      if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
        return {
          trajectorySummaries: {
            'project-b-chat': {
              isActive: true,
              status: 'CASCADE_RUN_STATUS_RUNNING',
              summary: 'Project B Running Task',
              stepCount: 3,
              lastModifiedTime: '2026-12-03T18:00:00.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
              contextUsage: { usedTokens: 45_000, maxTokens: 100_000 },
              steps: [
                {
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  summary: 'Running Project B step',
                },
              ],
            },
          },
        };
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => connection,
        },
        brainRootDir: null,
        pollIntervalMs: 30_000,
        minThinkingDurationMs: 1000,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: false,
        onUpdate: (update) => updates.push(update),
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    listener.handlePollerUpdate(createPollerUpdate('connected'), connection);
    await flushMicrotasks();

    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('project-b-chat');
    expect(
      listener.getState().activities.some((a) => a.message === 'Running Project B step'),
    ).toBe(true);

    // Advance past minThinkingDurationMs, then toggle workspace filtering ON
    vi.advanceTimersByTime(3000);
    const rpcCallsBeforeEnable = callRpc.mock.calls.length;
    listener.setCurrentWorkspaceOnly(true);

    // Immediately cleared before poll resolves, and no spurious TaskCompletedEvent
    const immediateState = listener.getState();
    expect(immediateState.agentStatus).toBe('idle');
    expect(immediateState.activeChat).toBeNull();
    expect(immediateState.activities).toEqual([]);
    expect(immediateState.subagents).toEqual([]);
    expect(completedEvents).toHaveLength(0);

    await flushMicrotasks();
    expect(callRpc.mock.calls.length).toBeGreaterThan(rpcCallsBeforeEnable);
    expect(listener.getState().agentStatus).toBe('idle');
    expect(listener.getState().activeChat).toBeNull();
    expect(completedEvents).toHaveLength(0);

    // Toggle back to All Projects (false) -> immediately re-polls without waiting 30s
    const rpcCallsBeforeDisable = callRpc.mock.calls.length;
    listener.setCurrentWorkspaceOnly(false);
    await flushMicrotasks();

    expect(callRpc.mock.calls.length).toBeGreaterThan(rpcCallsBeforeDisable);
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('project-b-chat');
    expect(completedEvents).toHaveLength(0);
    expect(updates.length).toBeGreaterThan(0);
  });

  it('invalidates caches and re-evaluates workspace scope cleanly on handleWorkspaceFoldersChanged() without spurious alerts', async () => {
    let activeWorkspaceUris: string[] = [workspaceA];
    const completedEvents: TaskCompletedEvent[] = [];
    const connection = createConnection(51004);
    let detailCallCount = 0;

    const callRpc = vi.fn(async (_conn, endpoint: string, body: Record<string, unknown>) => {
      if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
        return {
          trajectorySummaries: {
            'chat-a': {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              summary: 'Project A Chat',
              stepCount: 2,
              lastModifiedTime: '2026-12-03T18:00:00.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceA }],
            },
            'chat-b': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              summary: 'Project B Chat',
              stepCount: 2,
              lastModifiedTime: '2026-12-03T17:59:00.000Z',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
            },
          },
        };
      }
      if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
        detailCallCount += 1;
        const id = String(body.cascadeId);
        return {
          trajectory: {
            cascadeId: id,
            steps: [
              {
                status:
                  id === 'chat-a'
                    ? 'CORTEX_STEP_STATUS_RUNNING'
                    : 'CORTEX_STEP_STATUS_DONE',
                summary: `Step for ${id}`,
              },
            ],
            generatorMetadata: [
              {
                chatModel: {
                  modelDisplayName: 'Claude Sonnet 4',
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      estimatedTokensUsed: id === 'chat-a' ? 10_000 : 25_000,
                      maxContextTokens: 100_000,
                    },
                  },
                },
              },
            ],
          },
        };
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => connection,
        },
        brainRootDir: null,
        pollIntervalMs: 30_000,
        minThinkingDurationMs: 1000,
        getWorkspaceUris: () => activeWorkspaceUris,
        currentWorkspaceOnly: true,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    listener.handlePollerUpdate(createPollerUpdate('connected'), connection);
    await flushMicrotasks();

    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-a');
    expect(detailCallCount).toBe(1);

    // Switch workspace folders from A to B while chat-a was thinking
    vi.advanceTimersByTime(3000);
    activeWorkspaceUris = [workspaceB];
    listener.handleWorkspaceFoldersChanged();

    // Immediately clears stale Project A state without emitting spurious completion
    expect(listener.getState().agentStatus).toBe('idle');
    expect(listener.getState().activeChat).toBeNull();
    expect(listener.getState().activities).toEqual([]);
    expect(completedEvents).toHaveLength(0);

    await flushMicrotasks();
    expect(detailCallCount).toBe(2);
    expect(listener.getState().agentStatus).toBe('idle');
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-b');
    expect(completedEvents).toHaveLength(0);

    // Switching back to A should re-fetch because caches were invalidated (not stale)
    activeWorkspaceUris = [workspaceA];
    listener.handleWorkspaceFoldersChanged();
    await flushMicrotasks();
    expect(detailCallCount).toBe(3);
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-a');

    // Closing all folders ([]): falls back gracefully to showing all projects
    activeWorkspaceUris = [];
    listener.handleWorkspaceFoldersChanged();
    await flushMicrotasks();
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.cascadeId).toBe('chat-a');
  });

  it('falls back to showing all projects when getWorkspaceUris returns [] even with currentWorkspaceOnly=true', async () => {
    const callRpc = vi.fn(async (_conn, endpoint: string) => {
      if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
        return {
          trajectorySummaries: {
            'chat-b': {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              summary: 'Project B Chat',
              workspaces: [{ workspaceFolderAbsoluteUri: workspaceB }],
              steps: [
                {
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  summary: 'Working in B',
                },
              ],
            },
          },
        };
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    });

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(51005),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [],
        currentWorkspaceOnly: true,
      }),
    );

    await listener.refresh();
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activities[0]?.message).toBe('Working in B');
  });

  it('suppresses readBrainFallback when currentWorkspaceOnly=true and workspace folders are open', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-brain-scope-'));
    try {
      const convDir = path.join(tempRoot, 'conv-other');
      await fs.mkdir(convDir);
      const initialSeconds = Date.now() / 1000;
      await fs.utimes(convDir, initialSeconds, initialSeconds);

      const scopedListener = track(
        new ActivityListener({
          brainRootDir: tempRoot,
          getWorkspaceUris: () => [workspaceA],
          currentWorkspaceOnly: true,
        }),
      );

      await scopedListener.refresh();

      vi.advanceTimersByTime(1000);
      const logsDir = path.join(convDir, '.system_generated', 'logs');
      await fs.mkdir(logsDir, { recursive: true });
      const transcriptFile = path.join(logsDir, 'transcript.jsonl');
      await fs.writeFile(transcriptFile, '{"step":1}\n', 'utf8');
      const nowSeconds = Date.now() / 1000;
      await fs.utimes(transcriptFile, nowSeconds, nowSeconds);
      await fs.utimes(convDir, nowSeconds, nowSeconds);

      await scopedListener.refresh();
      expect(scopedListener.getState().agentStatus).toBe('idle');
      expect(scopedListener.getState().activities).toEqual([]);

      // When toggled to false, brain fallback works normally
      scopedListener.setCurrentWorkspaceOnly(false);
      await scopedListener.refresh();
      vi.advanceTimersByTime(1000);
      await fs.writeFile(transcriptFile, '{"step":1}\n{"step":2}\n', 'utf8');
      const nextSeconds = Date.now() / 1000;
      await fs.utimes(transcriptFile, nextSeconds, nextSeconds);
      await fs.utimes(convDir, nextSeconds, nextSeconds);

      await scopedListener.refresh();
      expect(scopedListener.getState().agentStatus).toBe('thinking');
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('ignores direct applySignal with matchesWorkspace=false and suppresses alerts on clearWorkspaceFeed=true', () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceA],
        currentWorkspaceOnly: true,
        minThinkingDurationMs: 1000,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    listener.applySignal({
      cascadeId: 'other-chat',
      matchesWorkspace: false,
      agentState: 'thinking',
      activeStepLabel: 'Foreign step',
      activeChat: {
        usedTokens: 1000,
        maxTokens: 10_000,
        percentage: 10,
        formattedUsage: '1k/10k',
        cascadeId: 'other-chat',
        matchesWorkspace: false,
      },
    });

    expect(listener.getState()).toEqual({
      agentStatus: 'idle',
      activities: [],
      activeChat: null,
      subagents: [],
      recentChats: [],
      pinnedCascadeId: null,
    });

    // Seed matching activity, then simulate clearWorkspaceFeed
    listener.applySignal({
      cascadeId: 'chat-a',
      matchesWorkspace: true,
      agentState: 'thinking',
      activeStepLabel: 'Local step',
    });
    expect(listener.getState().agentStatus).toBe('thinking');

    vi.advanceTimersByTime(2500);
    listener.applySignal({
      agentState: 'idle',
      activeChat: null,
      subagents: [],
      matchesWorkspace: false,
      clearWorkspaceFeed: true,
    });

    expect(listener.getState()).toEqual({
      agentStatus: 'idle',
      activities: [],
      activeChat: null,
      subagents: [],
      recentChats: [],
      pinnedCascadeId: null,
    });
    expect(completedEvents).toHaveLength(0);
  });
});

describe('workspace activity scope settings and protocol contracts', () => {
  it('defaults activityCurrentWorkspaceOnly to true in createDefaultAlertSettings', () => {
    expect(createDefaultAlertSettings().activityCurrentWorkspaceOnly).toBe(true);
    expect(
      createDefaultAlertSettings({ activityCurrentWorkspaceOnly: false })
        .activityCurrentWorkspaceOnly,
    ).toBe(false);
  });

  it('validates activityCurrentWorkspaceOnly in settings:update protocol messages', () => {
    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { activityCurrentWorkspaceOnly: false },
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { activityCurrentWorkspaceOnly: true },
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { activityCurrentWorkspaceOnly: 'true' },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { activityCurrentWorkspaceOnly: 1 },
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { activityCurrentWorkspaceOnly: null },
      }),
    ).toBe(false);
  });

  it('preserves and normalizes activityCurrentWorkspaceOnly in normalizeExtensionSettings', () => {
    const defaults = createDefaultAlertSettings();
    expect(normalizeExtensionSettings({}).activityCurrentWorkspaceOnly).toBe(
      true,
    );

    const disabled = normalizeExtensionSettings({
      activityCurrentWorkspaceOnly: false,
    });
    expect(disabled.activityCurrentWorkspaceOnly).toBe(false);

    const preservedFromBase = normalizeExtensionSettings({}, disabled);
    expect(preservedFromBase.activityCurrentWorkspaceOnly).toBe(false);

    const invalidFallback = normalizeExtensionSettings(
      { activityCurrentWorkspaceOnly: 'false' as unknown as boolean },
      defaults,
    );
    expect(invalidFallback.activityCurrentWorkspaceOnly).toBe(true);
  });
});
