import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isWebviewToHostMessage,
  type WebviewToHostMessage,
} from '../src/shared/protocol';
import type {
  ActiveChatContext,
  ActivityItem,
  ServerConnectionInfo,
} from '../src/shared/types';

const vscodeMocks = vi.hoisted(() => ({
  getCommands: vi.fn(async () => [] as string[]),
  executeCommand: vi.fn(async () => undefined),
  setStatusBarMessage: vi.fn(),
}));

vi.mock('vscode', () => ({
  commands: {
    getCommands: vscodeMocks.getCommands,
    executeCommand: vscodeMocks.executeCommand,
  },
  window: {
    setStatusBarMessage: vscodeMocks.setStatusBarMessage,
  },
}));

import {
  ActivityListener,
  parseCascadeActivityPayload,
} from '../src/extension/services/activityListener';
import { RPC_ENDPOINTS } from '../src/extension/services/antigravityClient';
import {
  ChatRouter,
  type ChatRouteResult,
  type ChatRouterOptions,
} from '../src/extension/services/chatRouter';
import {
  ActiveChatCard,
  type ActiveChatCardProps,
} from '../src/webview/components/ActiveChatCard';
import {
  ActivityThinksCard,
  type ActivityThinksCardProps,
} from '../src/webview/components/ActivityThinksCard';

function createConnection(port = 43210): ServerConnectionInfo {
  return {
    pid: 9876,
    port,
    protocol: 'https',
    csrfToken: 'test-csrf',
    discoveredAt: '2026-12-03T22:00:00.000Z',
  };
}

describe('chat:open protocol validation', () => {
  it('accepts valid chat:open messages with or without payload and cascadeId', () => {
    const validTyped: WebviewToHostMessage[] = [
      { type: 'chat:open' },
      { type: 'chat:open', payload: {} },
      { type: 'chat:open', payload: { cascadeId: undefined } },
      { type: 'chat:open', payload: { cascadeId: 'abc-123' } },
    ];

    for (const message of validTyped) {
      expect(isWebviewToHostMessage(message)).toBe(true);
    }
  });

  it('rejects non-object payloads, empty/whitespace cascadeId, and non-string cascadeId', () => {
    const invalidMessages: unknown[] = [
      { type: 'chat:open', payload: null },
      { type: 'chat:open', payload: [] },
      { type: 'chat:open', payload: 'abc-123' },
      { type: 'chat:open', payload: 123 },
      { type: 'chat:open', payload: true },
      { type: 'chat:open', payload: { cascadeId: '' } },
      { type: 'chat:open', payload: { cascadeId: '   ' } },
      { type: 'chat:open', payload: { cascadeId: '\t\n' } },
      { type: 'chat:open', payload: { cascadeId: 123 } },
      { type: 'chat:open', payload: { cascadeId: null } },
      { type: 'chat:open', payload: { cascadeId: true } },
      { type: 'chat:open', payload: { cascadeId: {} } },
      { type: 'chat:open', payload: { cascadeId: [] } },
    ];

    for (const message of invalidMessages) {
      expect(isWebviewToHostMessage(message)).toBe(false);
    }
  });
});

describe('ChatRouter', () => {
  beforeEach(() => {
    vscodeMocks.getCommands.mockReset();
    vscodeMocks.executeCommand.mockReset();
    vscodeMocks.setStatusBarMessage.mockReset();
  });

  it('gates routing on workspace membership for explicit cascadeId and active chat', async () => {
    const getCommands = vi.fn(async () => [
      'antigravity.openConversation',
      'antigravity.focusChat',
    ]);
    const executeCommand = vi.fn(async () => undefined);
    const onStatusMessage = vi.fn();

    const options: ChatRouterOptions = {
      getCommands,
      executeCommand,
      getAllowedCascadeIds: () => new Set(['cascade-in-ws']),
      isActiveChatInWorkspace: () => false,
      onStatusMessage,
    };
    const router = new ChatRouter(options);

    const rejectedId: ChatRouteResult = await router.openChat('cascade-other');
    expect(rejectedId).toEqual({ routed: false, reason: 'not_in_workspace' });
    expect(executeCommand).not.toHaveBeenCalled();

    const rejectedActive = await router.openChat();
    expect(rejectedActive).toEqual({ routed: false, reason: 'not_in_workspace' });
    expect(executeCommand).not.toHaveBeenCalled();

    const allowedId = await router.openChat('cascade-in-ws');
    expect(allowedId).toEqual({
      routed: true,
      command: 'antigravity.openConversation',
    });
    expect(executeCommand).toHaveBeenCalledWith(
      'antigravity.openConversation',
      'cascade-in-ws',
    );
  });

  it('prefers conversation-open commands with cascadeId and falls back to openCascade or focusChat', async () => {
    const executeCommand = vi.fn(async () => undefined);

    const openCascadeRouter = new ChatRouter({
      getCommands: async () => ['antigravity.openCascade', 'antigravity.focusChat'],
      executeCommand,
      getAllowedCascadeIds: () => new Set(['cascade-2']),
    });

    await expect(openCascadeRouter.openChat('cascade-2')).resolves.toEqual({
      routed: true,
      command: 'antigravity.openCascade',
    });
    expect(executeCommand).toHaveBeenCalledWith(
      'antigravity.openCascade',
      'cascade-2',
    );

    executeCommand.mockClear();

    const focusOnlyRouter = new ChatRouter({
      getCommands: async () => ['antigravity.chat.focus'],
      executeCommand,
      isActiveChatInWorkspace: () => true,
    });

    await expect(focusOnlyRouter.openChat()).resolves.toEqual({
      routed: true,
      command: 'antigravity.chat.focus',
    });
    expect(executeCommand).toHaveBeenCalledTimes(1);
    expect(executeCommand).toHaveBeenCalledWith('antigravity.chat.focus');
  });

  it('falls back to focusing the chat panel when conversation-open command throws', async () => {
    const executeCommand = vi.fn(async (command: string) => {
      if (command === 'antigravity.openConversation') {
        throw new Error('Conversation command rejected');
      }
      return undefined;
    });
    const onStatusMessage = vi.fn();

    const router = new ChatRouter({
      getCommands: async () => [
        'antigravity.openConversation',
        'antigravity.focusChat',
      ],
      executeCommand,
      getAllowedCascadeIds: () => new Set(['cascade-3']),
      onStatusMessage,
    });

    const result = await router.openChat('cascade-3');
    expect(result).toEqual({
      routed: true,
      command: 'antigravity.focusChat',
    });
    expect(executeCommand).toHaveBeenNthCalledWith(
      1,
      'antigravity.openConversation',
      'cascade-3',
    );
    expect(executeCommand.mock.calls[1]?.[0]).toBe('antigravity.focusChat');
  });

  it('returns no_command_found when no Antigravity chat commands are registered', async () => {
    const executeCommand = vi.fn(async () => undefined);
    const onStatusMessage = vi.fn();

    const router = new ChatRouter({
      getCommands: async () => ['workbench.action.files.save'],
      executeCommand,
      isActiveChatInWorkspace: () => true,
      onStatusMessage,
    });

    await expect(router.openChat()).resolves.toEqual({
      routed: false,
      reason: 'no_command_found',
    });
    expect(executeCommand).not.toHaveBeenCalled();
  });

  it('returns command_failed without throwing when every matching command throws', async () => {
    const executeCommand = vi.fn(async () => {
      throw new Error('Command execution failed');
    });
    const onStatusMessage = vi.fn();

    const router = new ChatRouter({
      getCommands: async () => [
        'antigravity.openConversation',
        'antigravity.focusChat',
      ],
      executeCommand,
      getAllowedCascadeIds: () => new Set(['cascade-err']),
      onStatusMessage,
    });

    await expect(router.openChat('cascade-err')).resolves.toEqual({
      routed: false,
      reason: 'command_failed',
    });
    expect(executeCommand).toHaveBeenCalledTimes(2);
  });
});

describe('ActivityListener and parseCascadeActivityPayload workspace metadata', () => {
  const listeners: ActivityListener[] = [];

  function track(listener: ActivityListener): ActivityListener {
    listeners.push(listener);
    return listener;
  }

  afterEach(() => {
    while (listeners.length > 0) {
      listeners.pop()?.dispose();
    }
  });

  it('populates cascadeId and matchesWorkspace on snapshot and activeChat in parseCascadeActivityPayload', () => {
    const matched = parseCascadeActivityPayload(
      {
        trajectorySummaries: {
          'ws-chat-1': {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            summary: 'Implementing phase 11',
            modelName: 'Claude Sonnet 4',
            workspaces: [
              { workspaceFolderAbsoluteUri: 'file:///Users/dev/my-workspace' },
            ],
            contextUsage: {
              usedTokens: 40_000,
              maxTokens: 200_000,
            },
          },
        },
      },
      1_764_800_000_000,
      ['file:///Users/dev/my-workspace'],
    );

    expect(matched).toMatchObject({
      cascadeId: 'ws-chat-1',
      matchesWorkspace: true,
      activeChat: {
        cascadeId: 'ws-chat-1',
        matchesWorkspace: true,
        title: 'Implementing phase 11',
        modelLabel: 'Claude Sonnet 4',
      },
    });

    const unmatched = parseCascadeActivityPayload(
      {
        trajectorySummaries: {
          'other-chat-9': {
            status: 'CASCADE_RUN_STATUS_RUNNING',
            summary: 'Working in other repo',
            workspaces: [
              { workspaceFolderAbsoluteUri: 'file:///Users/dev/other-repo' },
            ],
            contextUsage: {
              usedTokens: 10_000,
              maxTokens: 100_000,
            },
          },
        },
      },
      1_764_800_000_000,
      ['file:///Users/dev/my-workspace'],
    );

    expect(unmatched).toMatchObject({
      cascadeId: 'other-chat-9',
      matchesWorkspace: false,
      activeChat: {
        cascadeId: 'other-chat-9',
        matchesWorkspace: false,
      },
    });
  });

  it('propagates cascadeId and matchesWorkspace onto ActivityItems and tracks workspace-matched cascade IDs', async () => {
    const callRpc = vi.fn(async (_conn, endpoint: string) => {
      if (endpoint === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
        return {
          trajectorySummaries: {
            'other-repo-chat': {
              summary: 'Unrelated workspace',
              stepCount: 5,
              status: 'CASCADE_RUN_STATUS_IDLE',
              lastModifiedTime: '2026-12-03T22:01:00.000Z',
              workspaces: [
                { workspaceFolderAbsoluteUri: 'file:///Users/dev/other-repo' },
              ],
            },
            'matched-repo-chat': {
              summary: 'Current workspace task',
              stepCount: 12,
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-03T22:05:00.000Z',
              workspaces: [
                { workspaceFolderAbsoluteUri: 'file:///Users/dev/target-repo' },
              ],
            },
          },
        };
      }
      if (endpoint === RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY) {
        return {
          status: 'CASCADE_RUN_STATUS_RUNNING',
          trajectory: {
            cascadeId: 'matched-repo-chat',
            generatorMetadata: [
              {
                chatModel: {
                  modelDisplayName: 'Gemini 4 Neon (Medium)',
                  chatStartMetadata: {
                    contextWindowMetadata: {
                      estimatedTokensUsed: 32900,
                      maxContextTokens: 512000,
                    },
                  },
                },
              },
            ],
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_GENERIC',
                status: 'CORTEX_STEP_STATUS_RUNNING',
                metadata: {
                  createdAt: '2026-12-03T22:05:00.000Z',
                  toolCall: { name: 'run_command' },
                },
                generic: {
                  args: { toolSummary: 'Verify routing tests' },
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
          getCachedConnection: () => createConnection(),
        },
        brainRootDir: null,
        currentWorkspaceOnly: false,
        getWorkspaceUris: () => ['file:///Users/dev/target-repo'],
      }),
    );

    await listener.refresh();

    const state = listener.getState();
    expect(state.activeChat).toMatchObject({
      cascadeId: 'matched-repo-chat',
      matchesWorkspace: true,
    });
    expect(state.activities[0]).toMatchObject({
      kind: 'thinking',
      message: 'Verify routing tests',
      cascadeId: 'matched-repo-chat',
      matchesWorkspace: true,
    });

    const allowedIds = listener.getWorkspaceMatchedCascadeIds();
    expect(allowedIds.has('matched-repo-chat')).toBe(true);
    expect(allowedIds.has('other-repo-chat')).toBe(false);

    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'External signal',
      cascadeId: 'external-chat',
      matchesWorkspace: false,
    });
    expect(listener.getState().activities[0]).toMatchObject({
      kind: 'thinking',
      message: 'External signal',
      cascadeId: 'external-chat',
      matchesWorkspace: false,
    });
    expect(listener.getWorkspaceMatchedCascadeIds().has('external-chat')).toBe(
      false,
    );
  });
});

describe('ActiveChatCard title/model preview and workspace-gated click routing', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderActiveChat(props: ActiveChatCardProps): string {
    return renderToStaticMarkup(React.createElement(ActiveChatCard, props));
  }

  it('renders title and modelLabel above Context when present, and omits identity header when absent', () => {
    const withIdentity = renderActiveChat({
      activeChat: {
        usedTokens: 45_000,
        maxTokens: 200_000,
        percentage: 22.5,
        formattedUsage: '45k/200k',
        title: 'Refactor chat routing',
        modelLabel: 'Claude Opus 4.5',
      },
    });

    expect(withIdentity).toContain('Refactor chat routing');
    expect(withIdentity).toContain('Claude Opus 4.5');
    expect(withIdentity).toContain('>Context</span>');
    expect(withIdentity.indexOf('Refactor chat routing')).toBeLessThan(
      withIdentity.indexOf('>Context</span>'),
    );
    expect(withIdentity.indexOf('Claude Opus 4.5')).toBeLessThan(
      withIdentity.indexOf('>Context</span>'),
    );

    const titleOnly = renderActiveChat({
      activeChat: {
        usedTokens: 10_000,
        maxTokens: 100_000,
        percentage: 10,
        formattedUsage: '10k/100k',
        title: 'Solo title session',
      },
    });
    expect(titleOnly).toContain('Solo title session');
    expect(titleOnly.indexOf('Solo title session')).toBeLessThan(
      titleOnly.indexOf('>Context</span>'),
    );

    const withoutIdentity = renderActiveChat({
      activeChat: {
        usedTokens: 10_000,
        maxTokens: 100_000,
        percentage: 10,
        formattedUsage: '10k/100k',
      },
    });
    expect(withoutIdentity).toContain('>Context</span>');
    expect(withoutIdentity).not.toContain('Refactor chat routing');
    expect(withoutIdentity).not.toMatch(
      /<button[^>]*aria-label="[^"]*Open chat[^"]*"/,
    );
  });

  it('renders an Open chat button only when matchesWorkspace is true and onOpenChat is provided', () => {
    const onOpenChat = vi.fn();
    const matchedChat: ActiveChatContext = {
      usedTokens: 20_000,
      maxTokens: 100_000,
      percentage: 20,
      formattedUsage: '20k/100k',
      title: 'Workspace chat',
      modelLabel: 'Gemini 2.5 Pro',
      cascadeId: 'cascade-ws-1',
      matchesWorkspace: true,
    };

    const interactiveHtml = renderActiveChat({
      activeChat: matchedChat,
      onOpenChat,
    });
    expect(interactiveHtml).toMatch(
      /<button[^>]*type="button"[^>]*aria-label="[^"]*Open chat[^"]*"/,
    );
    expect(interactiveHtml).toContain('Workspace chat');
    expect(interactiveHtml).toContain('Gemini 2.5 Pro');

    // Non-workspace or undefined matchesWorkspace stays non-interactive
    const nonMatchedHtml = renderActiveChat({
      activeChat: { ...matchedChat, matchesWorkspace: false },
      onOpenChat,
    });
    expect(nonMatchedHtml).toContain('Workspace chat');
    expect(nonMatchedHtml).not.toMatch(
      /<button[^>]*aria-label="[^"]*Open chat[^"]*"/,
    );

    const unknownMatchHtml = renderActiveChat({
      activeChat: { ...matchedChat, matchesWorkspace: undefined },
      onOpenChat,
    });
    expect(unknownMatchHtml).toContain('Workspace chat');
    expect(unknownMatchHtml).not.toMatch(
      /<button[^>]*aria-label="[^"]*Open chat[^"]*"/,
    );

    const noHandlerHtml = renderActiveChat({
      activeChat: matchedChat,
    });
    expect(noHandlerHtml).toContain('Workspace chat');
    expect(noHandlerHtml).not.toMatch(
      /<button[^>]*aria-label="[^"]*Open chat[^"]*"/,
    );
  });
});

describe('ActivityThinksCard workspace-gated click routing', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderActivityCard(props: ActivityThinksCardProps): string {
    return renderToStaticMarkup(React.createElement(ActivityThinksCard, props));
  }

  const baseTimestamp = new Date(2026, 11, 3, 22, 15, 0).getTime();

  it('renders button rows only for workspace-matched non-connection items when onOpenChat is provided', () => {
    const onOpenChat = vi.fn();
    const activities: ActivityItem[] = [
      {
        id: 'row-matched-thinking',
        kind: 'thinking',
        message: 'Analyzing workspace routes',
        timestamp: baseTimestamp,
        cascadeId: 'cascade-ws-a',
        matchesWorkspace: true,
      },
      {
        id: 'row-matched-connection',
        kind: 'connection',
        message: 'Attached to local server :43210',
        timestamp: baseTimestamp - 1000,
        cascadeId: 'cascade-ws-a',
        matchesWorkspace: true,
      },
      {
        id: 'row-other-workspace',
        kind: 'completed',
        message: 'Edited foreign repo file',
        timestamp: baseTimestamp - 2000,
        cascadeId: 'cascade-other-b',
        matchesWorkspace: false,
      },
      {
        id: 'row-unknown-workspace',
        kind: 'info',
        message: 'Legacy info event',
        timestamp: baseTimestamp - 3000,
      },
    ];

    const html = renderActivityCard({
      agentStatus: 'thinking',
      activities,
      onOpenChat,
    });

    const listItems = html.match(/<li[\s\S]*?<\/li>/g) ?? [];
    expect(listItems).toHaveLength(4);
    expect(listItems[0]).toMatch(
      /<button[^>]*type="button"[^>]*aria-label="[^"]*Open chat[^"]*"/,
    );
    expect(listItems[1]).not.toContain('<button');
    expect(listItems[2]).not.toContain('<button');
    expect(listItems[3]).not.toContain('<button');
  });

  it('renders all rows as static non-clickable markup when onOpenChat is omitted', () => {
    const html = renderActivityCard({
      agentStatus: 'idle',
      activities: [
        {
          id: 'row-1',
          kind: 'completed',
          message: 'Finished local build',
          timestamp: baseTimestamp,
          cascadeId: 'cascade-ws-a',
          matchesWorkspace: true,
        },
      ],
    });

    expect(html).toContain('Finished local build');
    expect(html).not.toContain('<button');
  });
});

describe('Phase 11 additional edge cases', () => {
  it('ChatRouter trims cascadeId, accepts array allow-lists, supports regex commands, and catches getCommands errors', async () => {
    const executeCommand = vi.fn(async () => undefined);
    const router = new ChatRouter({
      getCommands: async () => ['antigravity.showConversation'],
      executeCommand,
      getAllowedCascadeIds: () => ['chat-trimmed-1'],
    });

    await expect(router.openChat('  chat-trimmed-1  ')).resolves.toEqual({
      routed: true,
      command: 'antigravity.showConversation',
    });
    expect(executeCommand).toHaveBeenCalledWith(
      'antigravity.showConversation',
      'chat-trimmed-1',
    );

    const failingDiscoveryRouter = new ChatRouter({
      getCommands: async () => {
        throw new Error('command registry unavailable');
      },
      executeCommand,
      isActiveChatInWorkspace: () => true,
    });

    await expect(failingDiscoveryRouter.openChat()).resolves.toEqual({
      routed: false,
      reason: 'command_failed',
    });
  });

  it('ActivityListener emits update when cascadeId or matchesWorkspace changes and preserves metadata on thinking -> completed', () => {
    const updates: Array<{ activeChat: ActiveChatContext | null; activities: ActivityItem[] }> = [];
    const listener = new ActivityListener({
      brainRootDir: null,
      onUpdate: (update) => {
        updates.push({
          activeChat: update.activeChat,
          activities: update.activities,
        });
      },
    });

    const baseChat: ActiveChatContext = {
      usedTokens: 10_000,
      maxTokens: 100_000,
      percentage: 10,
      formattedUsage: '10k/100k',
      title: 'Shared title',
      modelLabel: 'Gemini 4 Neon (Medium)',
      cascadeId: 'chat-a',
      matchesWorkspace: true,
    };

    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Inspecting files',
      activeChat: baseChat,
    });
    const countAfterFirst = updates.length;

    // Only matchesWorkspace flips from true -> false (same tokens/title)
    listener.applySignal({
      agentState: 'thinking',
      activeStepLabel: 'Inspecting files',
      activeChat: { ...baseChat, matchesWorkspace: false },
    });
    expect(updates.length).toBeGreaterThan(countAfterFirst);

    // Promote thinking -> completed preserves cascadeId
    listener.applySignal({
      agentState: 'idle',
      completedStepLabels: ['Inspecting files'],
      cascadeId: 'chat-a',
      matchesWorkspace: true,
    });
    const top = listener.getState().activities[0];
    expect(top).toMatchObject({
      kind: 'completed',
      message: 'Inspecting files',
      cascadeId: 'chat-a',
    });

    listener.dispose();
  });
});
