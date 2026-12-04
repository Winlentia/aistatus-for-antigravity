import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SUBAGENTS,
  type ServerConnectionInfo,
  type SubagentActivitySummary,
  type TaskCompletedEvent,
  formatActivityTimestamp,
} from '../src/shared/types';
import {
  AntigravityClientError,
  RPC_ENDPOINTS,
} from '../src/extension/services/antigravityClient';
import {
  ActivityListener,
  type ActivitySignalSnapshot,
  type ActivityUpdate,
  MAX_ACTIVITY_ITEMS,
  extractParentCascadeId,
  extractReferencedSubagentIds,
  isSubagentCandidate,
  parseCascadeActivityPayload,
} from '../src/extension/services/activityListener';
import type { QuotaPollerUpdate } from '../src/extension/services/quotaPoller';

function createConnection(port = 42123): ServerConnectionInfo {
  return {
    pid: 12345,
    port,
    protocol: 'https',
    csrfToken: 'test-csrf-token',
    discoveredAt: '2026-12-02T14:00:00.000Z',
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
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('ActivityListener', () => {
  const listeners: ActivityListener[] = [];

  function track(listener: ActivityListener): ActivityListener {
    listeners.push(listener);
    return listener;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T15:00:00.000Z'));
  });

  afterEach(() => {
    while (listeners.length > 0) {
      listeners.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  it('caps the activity ring buffer at 50 items with newest first and oldest evicted', () => {
    const listener = track(new ActivityListener({ brainRootDir: null }));

    for (let i = 1; i <= 65; i += 1) {
      listener.recordActivity('info', `Event ${i}`, 1_700_000_000_000 + i * 100);
    }

    const state = listener.getState();
    expect(state.activities).toHaveLength(MAX_ACTIVITY_ITEMS);
    expect(state.activities).toHaveLength(50);
    expect(state.activities[0]?.message).toBe('Event 65');
    expect(state.activities[49]?.message).toBe('Event 16');
  });

  it('emits exactly one TaskCompletedEvent on thinking -> idle when duration >= 1500ms', () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const updates: ActivityUpdate[] = [];

    const listener = track(
      new ActivityListener({
        brainRootDir: null,
        onUpdate: (update) => updates.push(update),
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    const startedAt = Date.now();
    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Analyzing codebase structure',
    });

    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activities[0]).toMatchObject({
      kind: 'thinking',
      message: 'Analyzing codebase structure',
    });
    expect(completedEvents).toHaveLength(0);

    vi.advanceTimersByTime(1600);
    const completedAt = Date.now();
    listener.applySignal({ agentState: 'idle' });

    expect(listener.getState().agentStatus).toBe('idle');
    expect(listener.getState().activities[0]).toMatchObject({
      kind: 'completed',
      message: 'Analyzing codebase structure',
    });

    expect(completedEvents).toHaveLength(1);
    expect(completedEvents[0]).toEqual({
      previousState: 'thinking',
      nextState: 'idle',
      startedAt,
      completedAt,
      durationMs: 1600,
      lastStepMessage: 'Analyzing codebase structure',
      isSubagent: false,
    });
    expect(updates.length).toBeGreaterThanOrEqual(2);
  });

  it('emits TaskCompletedEvent with nextState waiting_for_input on thinking -> waiting_for_input', () => {
    const subscribedEvents: TaskCompletedEvent[] = [];
    const listener = track(new ActivityListener({ brainRootDir: null }));
    const unsubscribe = listener.onTaskCompleted((event) => {
      subscribedEvents.push(event);
    });

    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Drafting migration plan',
    });
    vi.advanceTimersByTime(2200);
    listener.applySignal({ agentState: 'waiting_for_input' });

    expect(listener.getState().agentStatus).toBe('waiting_for_input');
    expect(subscribedEvents).toHaveLength(1);
    expect(subscribedEvents[0]?.nextState).toBe('waiting_for_input');
    expect(subscribedEvents[0]?.durationMs).toBe(2200);
    expect(subscribedEvents[0]?.lastStepMessage).toBe('Drafting migration plan');

    unsubscribe();
    listener.applySignal({ agentState: 'thinking', activeStepLabel: 'Second' });
    vi.advanceTimersByTime(3000);
    listener.applySignal({ agentState: 'idle' });
    expect(subscribedEvents).toHaveLength(1);
  });

  it('suppresses TaskCompletedEvent on sub-1.5s status flickers', () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        brainRootDir: null,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Quick check',
    });
    vi.advanceTimersByTime(500);
    listener.applySignal({ agentState: 'idle' });

    expect(listener.getState().agentStatus).toBe('idle');
    expect(completedEvents).toHaveLength(0);
  });

  it('debounces duplicate/burst completion transitions within the cooldown window', () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        brainRootDir: null,
        minThinkingDurationMs: 1500,
        completionCooldownMs: 2000,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    // First valid completion
    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Step 1',
    });
    vi.advanceTimersByTime(1600);
    listener.applySignal({ agentState: 'idle' });
    expect(completedEvents).toHaveLength(1);

    // Second completion 1500ms later (still within 2000ms cooldown from first completedAt)
    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Step 2',
    });
    vi.advanceTimersByTime(1500);
    listener.applySignal({ agentState: 'idle' });
    expect(completedEvents).toHaveLength(1);

    // Advance past cooldown and complete a third task
    vi.advanceTimersByTime(600);
    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Step 3',
    });
    vi.advanceTimersByTime(1600);
    listener.applySignal({ agentState: 'idle' });
    expect(completedEvents).toHaveLength(2);
    expect(completedEvents[1]?.lastStepMessage).toBe('Step 3');
  });

  it('pauses polling on disconnect without emitting taskCompleted and resumes on reconnect', async () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const connection = createConnection(45678);
    let currentSignal: ActivitySignalSnapshot = {
      agentState: 'thinking',
      activeStepLabel: 'Running tests',
    };

    const callRpc = vi.fn(async () => ({
      activeCascade: {
        status:
          currentSignal.agentState === 'thinking'
            ? 'CASCADE_RUN_STATUS_RUNNING'
            : 'CASCADE_RUN_STATUS_IDLE',
        activeStepLabel: currentSignal.activeStepLabel,
      },
    }));

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => connection,
        },
        pollIntervalMs: 3000,
        brainRootDir: null,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    // Initial connection attaches and runs first poll
    listener.handlePollerUpdate(createPollerUpdate('connected'), connection);
    await flushMicrotasks();

    expect(callRpc).toHaveBeenCalledTimes(1);
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activities.some((item) =>
      item.message.includes('Attached to local server :45678'),
    )).toBe(true);

    // Advance enough time for thinking > 1500ms, then disconnect
    vi.advanceTimersByTime(2000);
    listener.handlePollerUpdate(createPollerUpdate('disconnected'), null);

    expect(listener.getState().agentStatus).toBe('disconnected');
    expect(completedEvents).toHaveLength(0);
    expect(listener.getState().activities[0]).toMatchObject({
      kind: 'warning',
      message: 'Disconnected from Antigravity server',
    });

    // Polling must remain paused while disconnected
    const callCountAtDisconnect = callRpc.mock.calls.length;
    vi.advanceTimersByTime(12_000);
    await flushMicrotasks();
    expect(callRpc).toHaveBeenCalledTimes(callCountAtDisconnect);

    // Reconnect resumes polling automatically
    currentSignal = { agentState: 'idle' };
    listener.handlePollerUpdate(createPollerUpdate('connected'), connection);
    await flushMicrotasks();

    expect(callRpc.mock.calls.length).toBeGreaterThan(callCountAtDisconnect);
    expect(listener.getState().activities.some((item) =>
      item.message.includes('Reconnected to local server :45678'),
    )).toBe(true);
    expect(completedEvents).toHaveLength(0);
  });

  it('falls back gracefully to readLocalState when local RPC returns 404/501', async () => {
    const connection = createConnection(49999);
    const callRpc = vi.fn(async () => {
      throw new AntigravityClientError('http_error', 'Not implemented', 501);
    });
    const readLocalState = vi.fn(async (): Promise<ActivitySignalSnapshot> => ({
      agentState: 'thinking',
      activeStepLabel: 'Reading workspace files',
      activeChat: {
        usedTokens: 32_900,
        maxTokens: 512_000,
        percentage: 6.4,
        formattedUsage: '32.9k/512k',
      },
    }));

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => connection,
        },
        brainRootDir: null,
        readLocalState,
      }),
    );

    await listener.refresh();

    expect(callRpc).toHaveBeenCalledTimes(1);
    expect(readLocalState).toHaveBeenCalledTimes(1);
    expect(listener.getState().agentStatus).toBe('thinking');
    expect(listener.getState().activeChat?.formattedUsage).toBe('32.9k/512k');
  });

  it('reads brain directory metadata read-only without failing when directory is absent', async () => {
    const missingDir = path.join(os.tmpdir(), `ag-missing-${Date.now()}`);
    const listener = track(
      new ActivityListener({
        brainRootDir: missingDir,
      }),
    );

    await expect(listener.refresh()).resolves.toBeUndefined();

    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-brain-test-'));
    try {
      const convDir = path.join(tempRoot, 'conv-1');
      await fs.mkdir(convDir);

      const brainListener = track(
        new ActivityListener({
          brainRootDir: tempRoot,
        }),
      );
      await brainListener.refresh();

      // Advance time and touch a transcript file to simulate active session
      vi.advanceTimersByTime(1000);
      const logsDir = path.join(convDir, '.system_generated', 'logs');
      await fs.mkdir(logsDir, { recursive: true });
      const transcriptFile = path.join(logsDir, 'transcript.jsonl');
      await fs.writeFile(transcriptFile, '{"step":1}\n', 'utf8');
      const nowSeconds = Date.now() / 1000;
      await fs.utimes(transcriptFile, nowSeconds, nowSeconds);

      await brainListener.refresh();
      expect(brainListener.getState().agentStatus).toBe('thinking');
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('marks previous thinking item as completed when a new thinking step starts', () => {
    const listener = track(new ActivityListener({ brainRootDir: null }));

    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Step A',
    });
    vi.advanceTimersByTime(500);
    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Step B',
    });

    const { activities } = listener.getState();
    expect(activities).toHaveLength(2);
    expect(activities[0]).toMatchObject({ kind: 'thinking', message: 'Step B' });
    expect(activities[1]).toMatchObject({ kind: 'completed', message: 'Step A' });
  });

  it('does not invoke callbacks or timers after dispose', async () => {
    const updates: ActivityUpdate[] = [];
    const listener = track(
      new ActivityListener({
        brainRootDir: null,
        onUpdate: (update) => updates.push(update),
      }),
    );

    listener.dispose();
    listener.applySignal({ agentState: 'thinking', activeStepLabel: 'Ignored' });
    listener.handlePollerUpdate(createPollerUpdate('connected'), createConnection());
    await listener.refresh();

    expect(updates).toHaveLength(0);
  });
});

describe('parseCascadeActivityPayload', () => {
  it('extracts thinking, waiting_for_input, idle states, step labels, and ActiveChatContext', () => {
    const thinkingSignal = parseCascadeActivityPayload(
      {
        trajectorySummaries: {
          'old-id': {
            status: 'CASCADE_RUN_STATUS_IDLE',
            lastModifiedTime: '2026-12-02T12:00:00.000Z',
          },
          'active-id': {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            summary: 'Updating activity listener',
            lastModifiedTime: '2026-12-02T14:55:00.000Z',
            contextUsage: {
              usedTokens: 32_900,
              maxTokens: 512_000,
            },
            modelName: 'Claude Sonnet 4',
          },
        },
      },
      1_764_687_300_000,
    );

    expect(thinkingSignal).toEqual({
      agentState: 'thinking',
      activeStepLabel: 'Updating activity listener',
      cascadeId: 'active-id',
      matchesWorkspace: false,
      activeChat: {
        usedTokens: 32_900,
        maxTokens: 512_000,
        percentage: 6.4,
        formattedUsage: '32.9k/512k',
        title: 'Updating activity listener',
        modelLabel: 'Claude Sonnet 4',
        updatedAt: Date.parse('2026-12-02T14:55:00.000Z'),
        cascadeId: 'active-id',
        matchesWorkspace: false,
      },
    });

    const waitingSignal = parseCascadeActivityPayload({
      activeCascade: {
        state: 'WAITING_FOR_USER',
        activeStep: { label: 'Approve shell command' },
        tokenUsage: {
          inputTokens: 120_000,
          contextWindowSize: 200_000,
        },
      },
    });

    expect(waitingSignal).toMatchObject({
      agentState: 'waiting_for_input',
      activeStepLabel: 'Approve shell command',
      activeChat: {
        usedTokens: 120_000,
        maxTokens: 200_000,
        percentage: 60,
        formattedUsage: '120k/200k',
      },
    });

    const idleSignal = parseCascadeActivityPayload({
      cascades: [
        {
          status: 'COMPLETED',
          steps: [
            { status: 'COMPLETED', summary: 'Edited files' },
            { status: 'DONE', summary: 'Verified tests' },
          ],
        },
      ],
    });

    expect(idleSignal).toEqual({
      agentState: 'idle',
      completedStepLabels: ['Edited files', 'Verified tests'],
      matchesWorkspace: false,
    });
  });

  it('returns null for malformed or empty payloads', () => {
    expect(parseCascadeActivityPayload(null)).toBeNull();
    expect(parseCascadeActivityPayload(undefined)).toBeNull();
    expect(parseCascadeActivityPayload('running')).toBeNull();
    expect(parseCascadeActivityPayload(42)).toBeNull();
    expect(parseCascadeActivityPayload([])).toBeNull();
    expect(parseCascadeActivityPayload({})).toBeNull();
    expect(
      parseCascadeActivityPayload({
        trajectorySummaries: {},
        unknownField: 'noop',
      }),
    ).toBeNull();
  });

  it('fetches GetCascadeTrajectory using cascadeId map keys, extracts contextWindowMetadata and CORTEX_STEP_TYPE_* steps, and caches unchanged trajectories', async () => {
    const callRpc = vi.fn(async (_conn, endpoint: string, body: Record<string, unknown>) => {
      if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
        return {
          trajectorySummaries: {
            'other-workspace-chat': {
              summary: 'Other project',
              stepCount: 20,
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-03T22:10:00.000Z',
              workspaces: [
                { workspaceFolderAbsoluteUri: 'file:///Users/dev/other-repo' },
              ],
            },
            'active-workspace-chat': {
              summary: 'Fix activity listener',
              stepCount: 42,
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-03T22:09:00.000Z',
              workspaces: [
                {
                  workspaceFolderAbsoluteUri:
                    'file:///Users/dev/aistatus-for-antigravity',
                },
              ],
            },
          },
        };
      }
      if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
        expect(body).toEqual({ cascadeId: 'active-workspace-chat' });
        return {
          status: 'CASCADE_RUN_STATUS_RUNNING',
          trajectory: {
            cascadeId: 'active-workspace-chat',
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_USER_INPUT',
                status: 'CORTEX_STEP_STATUS_DONE',
                metadata: { createdAt: '2026-12-03T22:08:00.000Z' },
              },
              {
                type: 'CORTEX_STEP_TYPE_CODE_ACTION',
                status: 'CORTEX_STEP_STATUS_DONE',
                metadata: {
                  createdAt: '2026-12-03T22:08:15.000Z',
                  toolCall: {
                    name: 'edit_file',
                    argumentsJson: JSON.stringify({
                      Path: '/Users/dev/aistatus-for-antigravity/src/activityListener.ts',
                    }),
                  },
                },
              },
              {
                type: 'CORTEX_STEP_TYPE_GENERIC',
                status: 'CORTEX_STEP_STATUS_RUNNING',
                metadata: {
                  createdAt: '2026-12-03T22:08:30.000Z',
                  toolCall: { name: 'run_command' },
                },
                generic: {
                  args: { toolSummary: 'Run unit tests' },
                },
              },
            ],
            generatorMetadata: [
              {
                chatModel: {
                  modelDisplayName: 'Gemini 4 Neon (Medium)',
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      estimatedTokensUsed: 128_400,
                      maxContextTokens: 512_000,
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

    const onTaskCompleted = vi.fn();
    const listener = new ActivityListener({
      client: {
        callRpc,
        getCachedConnection: () => createConnection(54456),
      },
      brainRootDir: null,
      getWorkspaceUris: () => ['file:///Users/dev/aistatus-for-antigravity'],
      onTaskCompleted,
    });

    await listener.refresh();
    const state = listener.getState();

    expect(state.agentStatus).toBe('thinking');
    expect(state.activeChat).toMatchObject({
      usedTokens: 128_400,
      maxTokens: 512_000,
      percentage: 25.1,
      formattedUsage: '128.4k/512k',
      title: 'Fix activity listener',
      modelLabel: 'Gemini 4 Neon (Medium)',
    });
    expect(state.activities[0]).toMatchObject({
      kind: 'thinking',
      message: 'Run unit tests',
    });
    expect(state.activities.some((a) => a.kind === 'completed' && a.message === 'Edited activityListener.ts')).toBe(true);
    expect(onTaskCompleted).not.toHaveBeenCalled();

    // Second refresh with identical summary metadata should reuse cached trajectory
    await listener.refresh();
    const detailCalls = callRpc.mock.calls.filter(
      (call) => call[1] === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
    );
    expect(detailCalls).toHaveLength(1);
    listener.dispose();
  });

  it('maps waiting/approval step and run statuses to waiting_for_input and overrides idle summary status', () => {
    for (const status of [
      'CASCADE_RUN_STATUS_WAITING_FOR_USER',
      'WAITING_FOR_INPUT',
      'CORTEX_STEP_STATUS_WAITING',
      'AWAITING_USER',
      'AWAITING_INPUT',
      'APPROVAL_PENDING',
      'PENDING_APPROVAL',
      'USER_INPUT_REQUIRED',
    ]) {
      const parsed = parseCascadeActivityPayload({ status });
      expect(parsed?.agentState).toBe('waiting_for_input');
    }

    const stepOverridesIdle = parseCascadeActivityPayload({
      status: 'CASCADE_RUN_STATUS_IDLE',
      steps: [
        {
          status: 'CORTEX_STEP_STATUS_DONE',
          summary: 'Checked workspace',
        },
        {
          status: 'CORTEX_STEP_STATUS_WAITING',
          summary: 'Approve command execution',
        },
      ],
    });
    expect(stepOverridesIdle?.agentState).toBe('waiting_for_input');
    expect(stepOverridesIdle?.activeStepLabel).toBe('Approve command execution');
  });

  it('emits TaskCompletedEvent with distinct nextState for waiting_for_input vs idle transitions', () => {
    let nowMs = 10_000;
    const events: TaskCompletedEvent[] = [];
    const listener = new ActivityListener({
      now: () => nowMs,
      minThinkingDurationMs: 1_000,
      completionCooldownMs: 500,
      brainRootDir: null,
      onTaskCompleted: (event) => {
        events.push(event);
      },
    });

    listener.applySignal({ agentState: 'thinking', activeStepLabel: 'Running checks' });
    nowMs += 2_000;
    listener.applySignal({ agentState: 'waiting_for_input' });

    nowMs += 1_000;
    listener.applySignal({ agentState: 'thinking', activeStepLabel: 'Finishing edits' });
    nowMs += 2_000;
    listener.applySignal({ agentState: 'idle' });

    expect(events).toHaveLength(2);
    expect(events[0]?.nextState).toBe('waiting_for_input');
    expect(events[1]?.nextState).toBe('idle');
    listener.dispose();
  });
});

describe('formatActivityTimestamp', () => {
  it('formats epoch milliseconds to HH:MM:SS with zero-padding in local time', () => {
    const sample = new Date(2026, 11, 2, 7, 5, 9, 250).getTime();
    expect(formatActivityTimestamp(sample)).toBe('07:05:09');

    const midnight = new Date(2026, 11, 2, 0, 0, 0, 0).getTime();
    expect(formatActivityTimestamp(midnight)).toBe('00:00:00');
  });

  it('handles NaN and Infinity gracefully', () => {
    expect(formatActivityTimestamp(Number.NaN)).toBe('--:--:--');
    expect(formatActivityTimestamp(Number.POSITIVE_INFINITY)).toBe('--:--:--');
    expect(formatActivityTimestamp(Number.NEGATIVE_INFINITY)).toBe('--:--:--');
  });
});

describe('subagent separation, isolation, 5-item cap, and completion events', () => {
  const listeners: ActivityListener[] = [];

  function track(listener: ActivityListener): ActivityListener {
    listeners.push(listener);
    return listener;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T15:00:00.000Z'));
  });

  afterEach(() => {
    while (listeners.length > 0) {
      listeners.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  it('classifies subagent candidates via parent links, markers, and referenced step IDs', () => {
    expect(
      extractParentCascadeId({
        cascadeId: 'sub-1',
        metadata: { parentCascadeId: 'root-1' },
      }),
    ).toBe('root-1');
    expect(
      extractParentCascadeId({
        cascadeId: 'root-1',
        rootCascadeId: 'root-1',
      }),
    ).toBeUndefined();

    expect(isSubagentCandidate({ cascadeId: 'root-1', title: 'Main chat' })).toBe(
      false,
    );
    expect(
      isSubagentCandidate({
        cascadeId: 'sub-a',
        parentTrajectoryId: 'root-1',
      }),
    ).toBe(true);
    expect(
      isSubagentCandidate({
        cascadeId: 'sub-b',
        annotations: { isSubagent: true },
      }),
    ).toBe(true);
    expect(
      isSubagentCandidate({
        cascadeId: 'sub-c',
        trajectoryMetadata: { isWorker: true },
      }),
    ).toBe(true);
    expect(
      isSubagentCandidate({
        cascadeId: 'sub-d',
        delegatedBy: 'coordinator',
      }),
    ).toBe(true);
    expect(
      isSubagentCandidate({
        cascadeId: 'sub-e',
        agentType: 'CORTEX_TRAJECTORY_TYPE_SUBAGENT',
      }),
    ).toBe(true);

    const referencedIds = extractReferencedSubagentIds(
      [
        {
          metadata: {
            toolCall: {
              name: 'invoke_subagent',
              argumentsJson: JSON.stringify({ conversationId: 'sub-from-args' }),
            },
          },
          output: { cascadeId: 'sub-from-output' },
        },
        {
          metadata: { toolCall: { name: 'swarm' } },
          result: JSON.stringify({ trajectoryId: 'sub-from-swarm' }),
        },
        {
          metadata: {
            toolCall: {
              name: 'read_file',
              argumentsJson: JSON.stringify({ Path: '/tmp/foo.ts' }),
            },
          },
          generic: { cascadeId: 'root-1' },
        },
      ],
      'root-1',
    );

    expect(Array.from(referencedIds).sort()).toEqual([
      'sub-from-args',
      'sub-from-output',
      'sub-from-swarm',
    ]);
    expect(
      isSubagentCandidate({ cascadeId: 'sub-from-args' }, referencedIds),
    ).toBe(true);
    expect(isSubagentCandidate({ cascadeId: 'root-1' }, referencedIds)).toBe(
      false,
    );
  });

  it('keeps ACTIVE CHAT and root activities anchored to root chat when a subagent is running', async () => {
    const workspaceUri = 'file:///Users/dev/aistatus-for-antigravity';
    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'root-chat': {
                summary: 'Implement subagent support',
                stepCount: 12,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-03T14:58:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceUri }],
              },
              'subagent-1': {
                parentCascadeId: 'root-chat',
                role: 'code-reviewer',
                summary: 'Reviewing activityListener.ts',
                stepCount: 5,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:30.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceUri }],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          if (body.cascadeId === 'root-chat') {
            return {
              status: 'CASCADE_RUN_STATUS_IDLE',
              trajectory: {
                cascadeId: 'root-chat',
                steps: [
                  {
                    type: 'CORTEX_STEP_TYPE_CODE_ACTION',
                    status: 'CORTEX_STEP_STATUS_DONE',
                    summary: 'Updated root listener',
                    metadata: { createdAt: '2026-12-03T14:58:00.000Z' },
                  },
                ],
                generatorMetadata: [
                  {
                    chatModel: {
                      modelDisplayName: 'Claude Sonnet 4',
                      chatStartMetadata: {
                        contextWindowMetadata: {
                          estimatedTokensUsed: 40_000,
                          maxContextTokens: 100_000,
                        },
                      },
                    },
                  },
                ],
              },
            };
          }
          if (body.cascadeId === 'subagent-1') {
            return {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              trajectory: {
                cascadeId: 'subagent-1',
                steps: [
                  {
                    status: 'CORTEX_STEP_STATUS_DONE',
                    summary: 'Read shared types',
                    metadata: { createdAt: '2026-12-03T14:59:10.000Z' },
                  },
                  {
                    status: 'CORTEX_STEP_STATUS_RUNNING',
                    summary: 'Auditing unit tests',
                    metadata: { createdAt: '2026-12-03T14:59:30.000Z' },
                  },
                ],
                generatorMetadata: [
                  {
                    chatModel: {
                      modelDisplayName: 'Gemini 4 Flash',
                      chatStartMetadata: {
                        contextWindowMetadata: {
                          estimatedTokensUsed: 90_000,
                          maxContextTokens: 100_000,
                        },
                      },
                    },
                  },
                ],
              },
            };
          }
        }
        throw new Error(`Unexpected RPC call: ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(55111),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceUri],
      }),
    );

    await listener.refresh();
    const state = listener.getState();

    // Root chat stays isolated from the running subagent's 90% usage and steps
    expect(state.agentStatus).toBe('idle');
    expect(state.activeChat).toMatchObject({
      cascadeId: 'root-chat',
      percentage: 40,
      formattedUsage: '40k/100k',
      modelLabel: 'Claude Sonnet 4',
      title: 'Implement subagent support',
    });
    expect(
      state.activities.some((item) => item.message === 'Auditing unit tests'),
    ).toBe(false);
    expect(
      state.activities.some((item) => item.message === 'Updated root listener'),
    ).toBe(true);

    // Subagent appears in state.subagents with its own steps
    expect(state.subagents).toHaveLength(1);
    expect(state.subagents[0]).toMatchObject({
      id: 'subagent-1',
      cascadeId: 'subagent-1',
      parentCascadeId: 'root-chat',
      role: 'code-reviewer',
      title: 'Reviewing activityListener.ts',
      modelLabel: 'Gemini 4 Flash',
      status: 'thinking',
      currentStep: 'Auditing unit tests',
      matchesWorkspace: true,
    });
    expect(state.subagents[0]?.activities.map((a) => a.message)).toEqual([
      'Auditing unit tests',
      'Read shared types',
    ]);

    const matchedIds = listener.getWorkspaceMatchedCascadeIds();
    expect(matchedIds.has('root-chat')).toBe(true);
    expect(matchedIds.has('subagent-1')).toBe(true);

    // Mutating returned getState().subagents must not corrupt internal state
    state.subagents[0]!.role = 'mutated';
    expect(listener.getState().subagents[0]?.role).toBe('code-reviewer');
  });

  it('falls back to subagent-marked candidate if it is the only candidate in payload', () => {
    const signal = parseCascadeActivityPayload({
      trajectorySummaries: {
        'only-chat': {
          isSubagent: true,
          status: 'CASCADE_RUN_STATUS_RUNNING',
          summary: 'Standalone session',
        },
      },
    });
    expect(signal?.agentState).toBe('thinking');
    expect(signal?.cascadeId).toBe('only-chat');
  });

  it('caps active subagents at 5, hides idle subagents, orders running above waiting, and caches detail fetches', async () => {
    const workspaceUri = 'file:///Users/dev/aistatus-for-antigravity';
    const fetchedIds: string[] = [];

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'root-1': {
                summary: 'Coordinator',
                stepCount: 3,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:00.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceUri }],
              },
              'sub-idle-newer': {
                parentCascadeId: 'root-1',
                role: 'idle-newer',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-03T14:59:30.000Z',
              },
              'sub-idle-older': {
                parentCascadeId: 'root-1',
                role: 'idle-older',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-03T14:50:00.000Z',
              },
              'sub-waiting-older': {
                parentCascadeId: 'root-1',
                role: 'waiting-older',
                stepCount: 2,
                status: 'WAITING_FOR_USER',
                lastModifiedTime: '2026-12-03T14:51:00.000Z',
              },
              'sub-waiting-newer': {
                parentCascadeId: 'root-1',
                role: 'waiting-newer',
                stepCount: 2,
                status: 'WAITING_FOR_USER',
                lastModifiedTime: '2026-12-03T14:56:00.000Z',
              },
              'sub-running-4': {
                parentCascadeId: 'root-1',
                role: 'running-4',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:52:00.000Z',
              },
              'sub-running-3': {
                parentCascadeId: 'root-1',
                role: 'running-3',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:54:00.000Z',
              },
              'sub-running-2': {
                parentCascadeId: 'root-1',
                role: 'running-2',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:57:00.000Z',
              },
              'sub-running-1': {
                parentCascadeId: 'root-1',
                role: 'running-1',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:00.000Z',
              },
              'sub-other-root': {
                parentCascadeId: 'different-root',
                role: 'foreign-worker',
                stepCount: 2,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:59.000Z',
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          const id = String(body.cascadeId);
          fetchedIds.push(id);
          return {
            trajectory: {
              cascadeId: id,
              steps: [
                {
                  status: 'CORTEX_STEP_STATUS_DONE',
                  summary: `Step for ${id}`,
                },
              ],
            },
          };
        }
        throw new Error(`Unexpected endpoint: ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(55222),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceUri],
      }),
    );

    await listener.refresh();
    const { subagents } = listener.getState();

    expect(subagents).toHaveLength(MAX_SUBAGENTS);
    expect(subagents.map((s) => s.cascadeId)).toEqual([
      'sub-running-1',
      'sub-running-2',
      'sub-running-3',
      'sub-running-4',
      'sub-waiting-newer',
    ]);
    // Only root + top 5 active subagents should have had details fetched (not sub-waiting-older, idle subagents, or sub-other-root)
    expect(fetchedIds).not.toContain('sub-waiting-older');
    expect(fetchedIds).not.toContain('sub-idle-newer');
    expect(fetchedIds).not.toContain('sub-idle-older');
    expect(fetchedIds).not.toContain('sub-other-root');
    expect(fetchedIds).toHaveLength(6);

    // Refresh again with unchanged metadata -> 0 additional detail RPC calls
    fetchedIds.length = 0;
    await listener.refresh();
    expect(fetchedIds).toHaveLength(0);
  });

  it('emits TaskCompletedEvent with isSubagent=true for subagents and isSubagent=false for root chat, and clears subagents on root switch', () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        brainRootDir: null,
        minThinkingDurationMs: 1500,
        completionCooldownMs: 2000,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    const makeSubagent = (
      cascadeId: string,
      role: string,
      status: SubagentActivitySummary['status'],
      currentStep: string,
      updatedAt: number,
    ): SubagentActivitySummary => ({
      id: cascadeId,
      cascadeId,
      parentCascadeId: 'root-1',
      role,
      status,
      currentStep,
      updatedAt,
      matchesWorkspace: true,
      activities: [
        {
          id: `${cascadeId}-act`,
          kind: status === 'thinking' ? 'thinking' : 'completed',
          message: currentStep,
          timestamp: updatedAt,
          cascadeId,
          matchesWorkspace: true,
        },
      ],
    });

    // Root starts thinking alongside sub-a (thinking) and sub-b (already idle)
    listener.applySignal({
      cascadeId: 'root-1',
      agentState: 'thinking',
      activeStepLabel: 'Coordinating workers',
      subagents: [
        makeSubagent('sub-a', 'researcher', 'thinking', 'Reading docs', Date.now()),
        makeSubagent('sub-b', 'already-done', 'idle', 'Finished earlier', Date.now() - 1000),
      ],
    });
    expect(completedEvents).toHaveLength(0);
    // Idle sub-b is excluded from visible subagents
    expect(listener.getState().subagents.map((s) => s.cascadeId)).toEqual(['sub-a']);

    // Sub-a finishes too quickly (500ms < 1500ms) -> suppressed
    vi.advanceTimersByTime(500);
    listener.applySignal({
      cascadeId: 'root-1',
      agentState: 'thinking',
      activeStepLabel: 'Coordinating workers',
      subagents: [
        makeSubagent('sub-a', 'researcher', 'idle', 'Quick check', Date.now()),
        makeSubagent('sub-c', 'implementer', 'thinking', 'Editing files', Date.now()),
      ],
    });
    expect(completedEvents).toHaveLength(0);

    // Advance 1800ms -> sub-c finishes to idle, root finishes to waiting_for_input
    vi.advanceTimersByTime(1800);
    listener.applySignal({
      cascadeId: 'root-1',
      agentState: 'waiting_for_input',
      subagents: [
        makeSubagent('sub-c', 'implementer', 'idle', 'Editing files', Date.now()),
      ],
    });

    expect(completedEvents).toHaveLength(2);
    const rootEvent = completedEvents.find((e) => e.isSubagent === false);
    const subEvent = completedEvents.find((e) => e.isSubagent === true);

    expect(rootEvent).toMatchObject({
      previousState: 'thinking',
      nextState: 'waiting_for_input',
      isSubagent: false,
      cascadeId: 'root-1',
      lastStepMessage: 'Coordinating workers',
    });
    expect(subEvent).toMatchObject({
      previousState: 'thinking',
      nextState: 'idle',
      isSubagent: true,
      cascadeId: 'sub-c',
      subagentRole: 'implementer',
      durationMs: 1800,
      lastStepMessage: 'Editing files',
    });
    // Completed sub-c is hidden from visible subagents after completion event fires
    expect(listener.getState().subagents).toEqual([]);

    // Sub-c starts thinking again and transitions to waiting_for_input after cooldown
    vi.advanceTimersByTime(2500);
    listener.applySignal({
      cascadeId: 'root-1',
      agentState: 'idle',
      subagents: [
        makeSubagent('sub-c', 'implementer', 'thinking', 'Running tests', Date.now()),
      ],
    });
    vi.advanceTimersByTime(1600);
    listener.applySignal({
      cascadeId: 'root-1',
      agentState: 'idle',
      subagents: [
        makeSubagent('sub-c', 'implementer', 'waiting_for_input', 'Needs approval', Date.now()),
      ],
    });

    expect(completedEvents).toHaveLength(3);
    expect(completedEvents[2]).toMatchObject({
      previousState: 'thinking',
      nextState: 'waiting_for_input',
      isSubagent: true,
      cascadeId: 'sub-c',
      subagentRole: 'implementer',
      lastStepMessage: 'Running tests',
    });
    expect(listener.getState().subagents.map((s) => s.cascadeId)).toEqual(['sub-c']);

    // Switching root chat without signal.subagents clears stale subagents
    listener.applySignal({
      cascadeId: 'root-2',
      agentState: 'idle',
    });
    expect(listener.getState().subagents).toEqual([]);
  });

  it('marks thinking subagents as disconnected on poller disconnect without emitting completion events', () => {
    const completedEvents: TaskCompletedEvent[] = [];
    const listener = track(
      new ActivityListener({
        brainRootDir: null,
        onTaskCompleted: (event) => completedEvents.push(event),
      }),
    );

    listener.handlePollerUpdate(createPollerUpdate('connected'), createConnection(55333));
    listener.applySignal({
      cascadeId: 'root-1',
      agentState: 'thinking',
      activeStepLabel: 'Root working',
      subagents: [
        {
          id: 'sub-1',
          cascadeId: 'sub-1',
          parentCascadeId: 'root-1',
          role: 'worker',
          status: 'thinking',
          currentStep: 'Working',
          updatedAt: Date.now(),
          activities: [
            {
              id: 'a1',
              kind: 'thinking',
              message: 'Working',
              timestamp: Date.now(),
            },
          ],
        },
      ],
    });

    vi.advanceTimersByTime(2500);
    listener.handlePollerUpdate(createPollerUpdate('disconnected'), null);

    expect(completedEvents).toHaveLength(0);
    const state = listener.getState();
    expect(state.agentStatus).toBe('disconnected');
    expect(state.subagents[0]?.status).toBe('disconnected');
    expect(state.subagents[0]?.activities[0]?.kind).toBe('info');
  });

  it('extracts subagent modelLabel and distinct title, and emits updates when either changes', async () => {
    const workspaceUri = 'file:///Users/dev/aistatus-for-antigravity';
    const longTitle =
      'Audit all activity listener subagent title extraction paths and ensure very long titles are truncated cleanly past one hundred twenty characters';

    const callRpc = vi.fn(
      async (_conn, endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          return {
            trajectorySummaries: {
              'root-chat': {
                summary: 'Coordinator',
                stepCount: 1,
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:50.000Z',
                workspaces: [{ workspaceFolderAbsoluteUri: workspaceUri }],
              },
              'sub-requested': {
                parentCascadeId: 'root-chat',
                role: 'architect',
                title: longTitle,
                requestedModel: {
                  modelOrAlias: { model: 'Claude Opus 4.6' },
                },
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:40.000Z',
                steps: [
                  {
                    status: 'CORTEX_STEP_STATUS_RUNNING',
                    summary: 'Reviewing contracts',
                  },
                ],
              },
              'sub-gen-start': {
                parentCascadeId: 'root-chat',
                role: 'verifier',
                annotations: { title: 'Verify state diffs' },
                generatorMetadata: [
                  {
                    chatModel: {
                      chatStartMetadata: { model: 'Gemini 3.1 Pro' },
                    },
                  },
                ],
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:30.000Z',
                steps: [
                  {
                    status: 'CORTEX_STEP_STATUS_RUNNING',
                    summary: 'Running vitest',
                  },
                ],
              },
              'sub-gen-entry': {
                parentCascadeId: 'root-chat',
                role: 'Fallback Title',
                title: '  fallback title  ',
                generatorMetadata: [{ model: 'GPT-5.3 Codex' }],
                status: 'CASCADE_RUN_STATUS_RUNNING',
                lastModifiedTime: '2026-12-03T14:59:20.000Z',
                steps: [
                  {
                    status: 'CORTEX_STEP_STATUS_RUNNING',
                    summary: 'Checking edge cases',
                  },
                ],
              },
              'sub-role-from-summary': {
                parentCascadeId: 'root-chat',
                summary: 'Check edge cases',
                modelLabel: 'Claude Haiku 4.5',
                status: 'WAITING_FOR_USER',
                lastModifiedTime: '2026-12-03T14:59:10.000Z',
                steps: [
                  {
                    status: 'CORTEX_STEP_STATUS_WAITING',
                    summary: 'Awaiting approval',
                  },
                ],
              },
            },
          };
        }
        if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
          return {
            trajectory: {
              cascadeId: String(body.cascadeId),
              steps: [],
            },
          };
        }
        throw new Error(`Unexpected RPC call: ${endpoint}`);
      },
    );

    const listener = track(
      new ActivityListener({
        client: {
          callRpc,
          getCachedConnection: () => createConnection(55444),
        },
        brainRootDir: null,
        getWorkspaceUris: () => [workspaceUri],
      }),
    );

    await listener.refresh();
    const { subagents } = listener.getState();
    expect(subagents).toHaveLength(4);

    const byId = new Map(subagents.map((s) => [s.cascadeId, s]));
    const requestedSub = byId.get('sub-requested');
    expect(requestedSub?.modelLabel).toBe('Claude Opus 4.6');
    expect(requestedSub?.title).toBeDefined();
    expect((requestedSub?.title ?? '').length).toBeLessThanOrEqual(120);
    expect((requestedSub?.title ?? '').length).toBeLessThan(longTitle.length);
    expect(requestedSub?.title?.endsWith('…')).toBe(true);

    expect(byId.get('sub-gen-start')).toMatchObject({
      role: 'verifier',
      title: 'Verify state diffs',
      modelLabel: 'Gemini 3.1 Pro',
    });

    const genEntrySub = byId.get('sub-gen-entry');
    expect(genEntrySub?.role).toBe('Fallback Title');
    expect(genEntrySub?.modelLabel).toBe('GPT-5.3 Codex');
    expect(genEntrySub?.title).toBeUndefined();

    const summaryRoleSub = byId.get('sub-role-from-summary');
    expect(summaryRoleSub?.role).toBe('Check edge cases');
    expect(summaryRoleSub?.modelLabel).toBe('Claude Haiku 4.5');
    expect(summaryRoleSub?.title).toBeUndefined();

    // Verify areSubagentsEqual triggers updates on modelLabel and title changes
    const updates: ActivityUpdate[] = [];
    const equalityListener = track(
      new ActivityListener({
        brainRootDir: null,
        onUpdate: (update) => updates.push(update),
      }),
    );

    const baseSub: SubagentActivitySummary = {
      id: 'sub-eq',
      cascadeId: 'sub-eq',
      parentCascadeId: 'root-eq',
      role: 'worker',
      title: 'Initial title',
      modelLabel: 'Gemini 3 Flash',
      status: 'thinking',
      currentStep: 'Step 1',
      updatedAt: 1000,
      matchesWorkspace: true,
      activities: [],
    };

    equalityListener.applySignal({
      cascadeId: 'root-eq',
      agentState: 'thinking',
      subagents: [baseSub],
    });
    expect(updates).toHaveLength(1);

    // Identical subagent -> no update
    equalityListener.applySignal({
      cascadeId: 'root-eq',
      agentState: 'thinking',
      subagents: [{ ...baseSub }],
    });
    expect(updates).toHaveLength(1);

    // Changed modelLabel -> emits update
    equalityListener.applySignal({
      cascadeId: 'root-eq',
      agentState: 'thinking',
      subagents: [{ ...baseSub, modelLabel: 'Claude Sonnet 4' }],
    });
    expect(updates).toHaveLength(2);
    expect(updates[1]?.subagents[0]?.modelLabel).toBe('Claude Sonnet 4');

    // Changed title -> emits update
    equalityListener.applySignal({
      cascadeId: 'root-eq',
      agentState: 'thinking',
      subagents: [
        { ...baseSub, modelLabel: 'Claude Sonnet 4', title: 'Updated title' },
      ],
    });
    expect(updates).toHaveLength(3);
    expect(updates[2]?.subagents[0]?.title).toBe('Updated title');
  });
});
