import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActiveChatContext,
  ProviderQuota,
  QuotaBucket,
  QuotaSnapshot,
} from '../src/shared/types';

const vscodeMocks = vi.hoisted(() => {
  class MockThemeColor {
    public readonly id: string;

    public constructor(id: string) {
      this.id = id;
    }
  }

  class MockMarkdownString {
    public value: string;
    public isTrusted?: boolean;

    public constructor(value = '') {
      this.value = value;
    }
  }

  const createStatusBarItem = vi.fn();

  return {
    MockThemeColor,
    MockMarkdownString,
    createStatusBarItem,
    StatusBarAlignment: {
      Left: 1,
      Right: 2,
    } as const,
  };
});

vi.mock('vscode', () => ({
  StatusBarAlignment: vscodeMocks.StatusBarAlignment,
  ThemeColor: vscodeMocks.MockThemeColor,
  MarkdownString: vscodeMocks.MockMarkdownString,
  window: {
    createStatusBarItem: vscodeMocks.createStatusBarItem,
  },
}));

import {
  escapeMarkdown,
  FOCUS_SIDEBAR_COMMAND,
  formatUnifiedStatusBarPresentation,
  sanitizeStatusBarText,
  StatusBarController,
  truncateText,
  type StatusBarActivityUpdate,
  type StatusBarQuotaUpdate,
  type StatusBarVisibilitySettings,
} from '../src/extension/services/statusBarController';

interface MockStatusBarItem {
  id: string;
  alignment: number;
  priority: number | undefined;
  name: string | undefined;
  text: string;
  tooltip: unknown;
  command: string | undefined;
  color: unknown;
  backgroundColor: unknown;
  show: ReturnType<typeof vi.fn>;
  hide: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

function createBucket(overrides?: Partial<QuotaBucket>): QuotaBucket {
  return {
    remainingFraction: 0.75,
    remainingPercent: 75,
    used: 25,
    limit: 100,
    resetAt: '2026-12-03T00:00:00.000Z',
    resetsInLabel: '5h 20m',
    available: true,
    ...overrides,
  };
}

function createProvider(
  provider: 'gemini' | 'claude',
  overrides?: {
    daily?: Partial<QuotaBucket>;
    weekly?: Partial<QuotaBucket>;
  },
): ProviderQuota {
  return {
    provider,
    daily: createBucket(overrides?.daily),
    weekly: createBucket({
      remainingFraction: 0.8,
      remainingPercent: 80,
      used: 200,
      limit: 1000,
      resetsInLabel: '4d 2h',
      ...overrides?.weekly,
    }),
    models: [],
  };
}

function createSnapshot(overrides?: {
  planName?: string;
  gemini?: { daily?: Partial<QuotaBucket>; weekly?: Partial<QuotaBucket> };
  claude?: { daily?: Partial<QuotaBucket>; weekly?: Partial<QuotaBucket> };
}): QuotaSnapshot {
  return {
    gemini: createProvider('gemini', {
      daily: {
        remainingFraction: 0.71,
        remainingPercent: 71,
        used: 29,
        limit: 100,
        resetsInLabel: '3h 15m',
        ...overrides?.gemini?.daily,
      },
      weekly: {
        remainingFraction: 0.85,
        remainingPercent: 85,
        used: 150,
        limit: 1000,
        resetsInLabel: '5d 1h',
        ...overrides?.gemini?.weekly,
      },
    }),
    claude: createProvider('claude', {
      daily: {
        remainingFraction: 0.84,
        remainingPercent: 84,
        used: 16,
        limit: 100,
        resetsInLabel: '4h 10m',
        ...overrides?.claude?.daily,
      },
      weekly: {
        remainingFraction: 0.9,
        remainingPercent: 90,
        used: 100,
        limit: 1000,
        resetsInLabel: '6d 2h',
        ...overrides?.claude?.weekly,
      },
    }),
    fetchedAt: '2026-12-02T14:00:00.000Z',
    sourceEndpoint: 'https://127.0.0.1:42000/GetUserStatus',
    planName: overrides && 'planName' in overrides ? overrides.planName : 'Pro',
  };
}

function createConnectedUpdate(
  snapshotOverrides?: Parameters<typeof createSnapshot>[0],
): StatusBarQuotaUpdate {
  return {
    connectionStatus: 'connected',
    connectionMessage: 'Connected',
    snapshot: createSnapshot(snapshotOverrides),
  };
}

function createActiveChat(
  overrides?: Partial<ActiveChatContext>,
): ActiveChatContext {
  return {
    usedTokens: 42000,
    maxTokens: 200000,
    percentage: 21,
    formattedUsage: '42k / 200k',
    title: 'Phase 20 Status Bar',
    modelLabel: 'Claude Opus',
    ...overrides,
  };
}

const ALL_VISIBLE: StatusBarVisibilitySettings = {
  statusBarShowConnection: true,
  statusBarShowActivity: true,
  statusBarShowContext: true,
  statusBarShowQuota: true,
  statusBarShowWorkspace: true,
};

function createIdleActivity(
  overrides?: Partial<StatusBarActivityUpdate>,
): StatusBarActivityUpdate {
  return {
    agentStatus: 'idle',
    activeChat: null,
    activities: [],
    ...overrides,
  };
}

function createMockStatusBarItem(
  id: string,
  alignment: number,
  priority?: number,
): MockStatusBarItem {
  return {
    id,
    alignment,
    priority,
    name: undefined,
    text: '',
    tooltip: undefined,
    command: undefined,
    color: undefined,
    backgroundColor: undefined,
    show: vi.fn(),
    hide: vi.fn(),
    dispose: vi.fn(),
  };
}

describe('FOCUS_SIDEBAR_COMMAND', () => {
  it('exposes the expected VS Code sidebar focus command ID', () => {
    expect(FOCUS_SIDEBAR_COMMAND).toBe('aiStatus.sidebarView.focus');
  });
});

describe('sanitization, truncation, and markdown escaping helpers', () => {
  it('strips ASCII control chars, collapses whitespace, and escapes codicon openers', () => {
    expect(sanitizeStatusBarText('  $(sync~spin)  my\u0007\napp\t$(alert)  ')).toBe(
      '\\$(sync~spin) my app \\$(alert)',
    );
  });

  it('truncates long strings with an ellipsis and trims trailing whitespace before ellipsis', () => {
    expect(truncateText('short-name', 28)).toBe('short-name');
    expect(truncateText('a'.repeat(28), 28)).toBe('a'.repeat(28));
    expect(truncateText('alpha beta gamma delta epsilon', 12)).toBe('alpha beta…');
    expect(truncateText('x'.repeat(40), 28)).toBe(`${'x'.repeat(27)}…`);
  });

  it('escapes markdown metacharacters and collapses newlines/control chars', () => {
    expect(
      escapeMarkdown('my_app_v2\n[click](https://evil.test) *bold* `code` #h >q <t \\s'),
    ).toBe(
      'my\\_app\\_v2 \\[click\\]\\(https://evil.test\\) \\*bold\\* \\`code\\` \\#h \\>q \\<t \\\\s',
    );
  });
});

describe('formatUnifiedStatusBarPresentation', () => {
  it('formats unified bar with " | " separator, git emoji, and complete tooltip when all segments are active', () => {
    const result = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: {
        agentStatus: 'thinking',
        activeChat: createActiveChat(),
        activities: [
          {
            id: 'step-1',
            kind: 'thinking',
            message: 'Updating unified status bar',
            timestamp: 1_700_000_000_000,
          },
        ],
      },
      selectedProvider: 'gemini',
      workspaceInfo: { folderName: 'aistatus', branch: 'feat/status-bar' },
      visibility: ALL_VISIBLE,
      warningUsageThresholdPct: 80,
    });

    expect(result.visible).toBe(true);
    expect(result.text).toBe(
      '$(circle-filled) ai: Listening | $(loading~spin) Thinking... | Ctx 42k / 200k | D 71% · W 85% | 🔀 aistatus - feat/status-bar',
    );
    expect(result.color).toBe('#8ED5FF');
    expect(result.backgroundColorId).toBeUndefined();

    expect(result.tooltipMarkdown).toContain('**AIStatus for Antigravity** (Pro)');
    expect(result.tooltipMarkdown).toContain('Status: Connected');
    expect(result.tooltipMarkdown).toContain('Activity: Thinking');
    expect(result.tooltipMarkdown).toContain(
      'Latest step: Updating unified status bar',
    );
    expect(result.tooltipMarkdown).toContain('**Active Chat Context**');
    expect(result.tooltipMarkdown).toContain('Chat: Phase 20 Status Bar');
    expect(result.tooltipMarkdown).toContain('Model: Claude Opus');
    expect(result.tooltipMarkdown).toContain('Usage: 42k / 200k (21%)');
    expect(result.tooltipMarkdown).toContain('**Gemini (Active)**');
    expect(result.tooltipMarkdown).toContain(
      '- Daily: 71% remaining · (71 / 100) · Resets in 3h 15m',
    );
    expect(result.tooltipMarkdown).toContain('**Claude**');
    expect(result.tooltipMarkdown).toContain(
      '- Weekly: 90% remaining · (900 / 1000) · Resets in 6d 2h',
    );
    expect(result.tooltipMarkdown).toContain('Project: aistatus');
    expect(result.tooltipMarkdown).toContain('Branch: feat/status-bar');
    expect(result.tooltipMarkdown).toContain('_Click to open AIStatus sidebar_');
  });

  it('uses folder emoji for non-Git workspace and truncates long folder/branch names while keeping full tooltip', () => {
    const noGit = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: {
        folderName: 'very-long-non-git-workspace-folder-name-exceeding-limit',
        branch: null,
      },
      visibility: ALL_VISIBLE,
    });

    expect(noGit.text).toBe(
      `$(circle-filled) ai: Listening | D 71% · W 85% | 📁 ${'very-long-non-git-workspace-folder-name-exceeding-limit'.slice(0, 35)}…`,
    );
    expect(noGit.color).toBe('#45E3CE');
    expect(noGit.tooltipMarkdown).toContain(
      'Project: very-long-non-git-workspace-folder-name-exceeding-limit',
    );
    expect(noGit.tooltipMarkdown).toContain('Branch: No Git repository');

    const longGit = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: {
        folderName: 'super-long-repository-folder-name',
        branch: 'feature/super-long-branch-name-for-phase-20',
      },
      visibility: ALL_VISIBLE,
    });

    expect(longGit.text).toContain(
      `🔀 ${'super-long-repository-folder-name'.slice(0, 27)}… - ${'feature/super-long-branch-name-for-phase-20'.slice(0, 27)}…`,
    );
    expect(longGit.tooltipMarkdown).toContain(
      'Project: super-long-repository-folder-name',
    );
    expect(longGit.tooltipMarkdown).toContain(
      'Branch: feature/super-long-branch-name-for-phase-20',
    );
  });

  it('applies all state accent colors and native warning/error backgrounds with proper precedence', () => {
    // Connected idle -> #45E3CE
    const connectedIdle = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        activeChat: createActiveChat({ percentage: 84.9 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(connectedIdle.color).toBe('#45E3CE');
    expect(connectedIdle.backgroundColorId).toBeUndefined();

    // Connecting -> #8ED5FF
    const connecting = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'connecting',
        connectionMessage: 'Probing...',
        snapshot: null,
      },
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(connecting.color).toBe('#8ED5FF');
    expect(connecting.backgroundColorId).toBeUndefined();
    expect(connecting.text).toBe('$(sync~spin) ai: Connecting... | D -- · W --');

    // Connected thinking -> #8ED5FF
    const thinking = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        agentStatus: 'thinking',
        activeChat: createActiveChat({ percentage: 88 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(thinking.color).toBe('#8ED5FF');
    expect(thinking.backgroundColorId).toBeUndefined();

    // Connected waiting_for_input -> #BDC2FF
    const waiting = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        agentStatus: 'waiting_for_input',
        activeChat: createActiveChat({ percentage: 88 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(waiting.color).toBe('#BDC2FF');
    expect(waiting.text).toContain('$(comment-discussion) Waiting...');
    expect(waiting.tooltipMarkdown).toContain('Activity: Waiting for input');

    // Context >= 85% while idle -> #F59E0B
    const contextAmber = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        activeChat: createActiveChat({ percentage: 85 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(contextAmber.color).toBe('#F59E0B');
    expect(contextAmber.backgroundColorId).toBeUndefined();

    // Context >= 95% -> warningBackground and color undefined
    const contextCritical = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        agentStatus: 'thinking',
        activeChat: createActiveChat({ percentage: 95 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(contextCritical.backgroundColorId).toBe(
      'statusBarItem.warningBackground',
    );
    expect(contextCritical.color).toBeUndefined();

    // Context >= 95% does NOT trigger warningBackground when context segment is hidden
    const hiddenCriticalContext = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        activeChat: createActiveChat({ percentage: 98 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: { ...ALL_VISIBLE, statusBarShowContext: false },
    });
    expect(hiddenCriticalContext.backgroundColorId).toBeUndefined();
    expect(hiddenCriticalContext.color).toBe('#45E3CE');

    // Error -> errorBackground and color undefined
    const errored = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'error',
        connectionMessage: 'Language server unreachable',
        snapshot: null,
      },
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(errored.backgroundColorId).toBe('statusBarItem.errorBackground');
    expect(errored.color).toBeUndefined();
    expect(errored.text).toBe('$(circle-slash) ai: Offline | D -- · W --');

    // Disconnected -> color undefined and no background
    const disconnected = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'disconnected',
        connectionMessage: '   ',
        snapshot: null,
      },
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(disconnected.color).toBeUndefined();
    expect(disconnected.backgroundColorId).toBeUndefined();
    expect(disconnected.tooltipMarkdown).toContain('Status: Disconnected');
  });

  it('auto-hides Ctx when offline or agentStatus is disconnected even if activeChat is non-null', () => {
    const offlineWithChat = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'disconnected',
        connectionMessage: 'Disconnected',
        snapshot: null,
      },
      activityUpdate: {
        agentStatus: 'idle',
        activeChat: createActiveChat({ percentage: 97, formattedUsage: '194k / 200k' }),
      },
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });

    expect(offlineWithChat.text).toBe('$(circle-slash) ai: Offline | D -- · W --');
    expect(offlineWithChat.text).not.toContain('Ctx');
    expect(offlineWithChat.backgroundColorId).toBeUndefined();
    expect(offlineWithChat.tooltipMarkdown).not.toContain('Active Chat Context');

    const connectedAgentDisconnected = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: {
        agentStatus: 'disconnected',
        activeChat: createActiveChat({ percentage: 97, formattedUsage: '194k / 200k' }),
      },
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });

    expect(connectedAgentDisconnected.text).toBe(
      '$(circle-filled) ai: Listening | D 71% · W 85%',
    );
    expect(connectedAgentDisconnected.text).not.toContain('Ctx');
    expect(connectedAgentDisconnected.backgroundColorId).toBeUndefined();
    expect(connectedAgentDisconnected.tooltipMarkdown).not.toContain(
      'Active Chat Context',
    );
  });

  it('handles reconnect with retained snapshot without duplicate spinners and restores metrics once connected', () => {
    const retainedSnapshot = createSnapshot();

    const reconnectingConnShown = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'connecting',
        connectionMessage: 'Reconnecting...',
        snapshot: retainedSnapshot,
      },
      activityUpdate: {
        agentStatus: 'thinking',
        activeChat: createActiveChat(),
      },
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });

    expect(reconnectingConnShown.text).toBe(
      '$(sync~spin) ai: Connecting... | D -- · W --',
    );
    expect(reconnectingConnShown.color).toBe('#8ED5FF');
    expect(reconnectingConnShown.tooltipMarkdown).toContain(
      'Connecting to Antigravity language server...',
    );

    const reconnectingConnHidden = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'connecting',
        connectionMessage: 'Reconnecting...',
        snapshot: retainedSnapshot,
      },
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: { ...ALL_VISIBLE, statusBarShowConnection: false },
    });

    expect(reconnectingConnHidden.text).toBe('$(sync~spin) D -- · W --');

    const reconnected = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'connected',
        connectionMessage: 'Connected',
        snapshot: retainedSnapshot,
      },
      activityUpdate: {
        agentStatus: 'idle',
        activeChat: createActiveChat(),
      },
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });

    expect(reconnected.text).toBe(
      '$(circle-filled) ai: Listening | Ctx 42k / 200k | D 71% · W 85%',
    );
    expect(reconnected.color).toBe('#45E3CE');

    const connectedLoadingSnapshot = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'connected',
        connectionMessage: 'Connected',
        snapshot: null,
      },
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(connectedLoadingSnapshot.text).toBe(
      '$(circle-filled) ai: Listening | D -- · W --',
    );
    expect(connectedLoadingSnapshot.tooltipMarkdown).toContain('Loading quota...');
  });

  it('switches quota metrics and warning trigger by selectedProvider', () => {
    const lowGeminiUpdate = createConnectedUpdate({
      gemini: { daily: { remainingPercent: 15, available: true } },
      claude: {
        daily: { remainingPercent: 84, available: true },
        weekly: { remainingPercent: 90, available: true },
      },
    });

    const geminiSelected = formatUnifiedStatusBarPresentation({
      quotaUpdate: lowGeminiUpdate,
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
      warningUsageThresholdPct: 80,
    });
    expect(geminiSelected.text).toBe(
      '$(circle-filled) ai: Listening | D 15% · W 85%',
    );
    expect(geminiSelected.backgroundColorId).toBe(
      'statusBarItem.warningBackground',
    );
    expect(geminiSelected.color).toBeUndefined();
    expect(geminiSelected.tooltipMarkdown).toContain('**Gemini (Active)**');
    expect(geminiSelected.tooltipMarkdown).toContain('**Claude**');

    const claudeSelected = formatUnifiedStatusBarPresentation({
      quotaUpdate: lowGeminiUpdate,
      activityUpdate: createIdleActivity(),
      selectedProvider: 'claude',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
      warningUsageThresholdPct: 80,
    });
    expect(claudeSelected.text).toBe(
      '$(circle-filled) ai: Listening | D 84% · W 90%',
    );
    expect(claudeSelected.backgroundColorId).toBeUndefined();
    expect(claudeSelected.color).toBe('#45E3CE');
    expect(claudeSelected.tooltipMarkdown).toContain('**Gemini**');
    expect(claudeSelected.tooltipMarkdown).toContain('**Claude (Active)**');
  });

  it('escapes $(...) codicons in status bar text and markdown metacharacters in tooltips', () => {
    const result = formatUnifiedStatusBarPresentation({
      quotaUpdate: {
        connectionStatus: 'connected',
        connectionMessage: 'Connected via [proxy](https://evil.test)',
        snapshot: createSnapshot({ planName: 'Team_Pro*2' }),
      },
      activityUpdate: {
        agentStatus: 'thinking',
        activeChat: createActiveChat({
          title: 'Fix [bug](https://evil.test) in my_app_v2',
          modelLabel: 'claude_3_5',
          formattedUsage: '$(alert) 42k / 200k',
        }),
        activities: [
          {
            id: 'step-1',
            kind: 'thinking',
            message: 'Checking `src_file`\nand #1 <tag>',
            timestamp: 1_700_000_000_000,
          },
        ],
      },
      selectedProvider: 'gemini',
      workspaceInfo: {
        folderName: '$(flame) my_app_v2',
        branch: '$(git-branch) feat_x_[1]',
      },
      visibility: ALL_VISIBLE,
    });

    expect(result.text).toContain('Ctx \\$(alert) 42k / 200k');
    expect(result.text).toContain('🔀 \\$(flame) my_app_v2 - \\$(git-branch) feat_x_[1]');

    expect(result.tooltipMarkdown).toContain(
      '**AIStatus for Antigravity** (Team\\_Pro\\*2)',
    );
    expect(result.tooltipMarkdown).toContain(
      'Status: Connected via \\[proxy\\]\\(https://evil.test\\)',
    );
    expect(result.tooltipMarkdown).toContain(
      'Latest step: Checking \\`src\\_file\\` and \\#1 \\<tag\\>',
    );
    expect(result.tooltipMarkdown).toContain(
      'Chat: Fix \\[bug\\]\\(https://evil.test\\) in my\\_app\\_v2',
    );
    expect(result.tooltipMarkdown).toContain('Model: claude\\_3\\_5');
    expect(result.tooltipMarkdown).toContain(
      'Usage: $\\(alert\\) 42k / 200k (21%)',
    );
    expect(result.tooltipMarkdown).toContain('Project: $\\(flame\\) my\\_app\\_v2');
    expect(result.tooltipMarkdown).toContain(
      'Branch: $\\(git-branch\\) feat\\_x\\_\\[1\\]',
    );
  });

  it('returns visible: false when all 5 visibility toggles are disabled', () => {
    const hidden = formatUnifiedStatusBarPresentation({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        agentStatus: 'thinking',
        activeChat: createActiveChat(),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: { folderName: 'notes', branch: 'main' },
      visibility: {
        statusBarShowConnection: false,
        statusBarShowActivity: false,
        statusBarShowContext: false,
        statusBarShowQuota: false,
        statusBarShowWorkspace: false,
      },
    });

    expect(hidden).toEqual({
      visible: false,
      text: '',
      tooltipMarkdown: '',
    });
  });
});

describe('StatusBarController', () => {
  let createdItems: MockStatusBarItem[];

  beforeEach(() => {
    createdItems = [];
    vscodeMocks.createStatusBarItem.mockReset();
    vscodeMocks.createStatusBarItem.mockImplementation(
      (id: string, alignment: number, priority?: number) => {
        const item = createMockStatusBarItem(id, alignment, priority);
        createdItems.push(item);
        return item;
      },
    );
  });

  it('creates exactly one right-aligned status bar item with id aiStatus.statusBar and priority 100', () => {
    const controller = new StatusBarController();

    expect(vscodeMocks.createStatusBarItem).toHaveBeenCalledTimes(1);
    expect(vscodeMocks.createStatusBarItem).toHaveBeenCalledWith(
      'aiStatus.statusBar',
      vscodeMocks.StatusBarAlignment.Right,
      100,
    );

    const item = createdItems[0];
    expect(item.name).toBe('AIStatus');
    expect(item.command).toBe(FOCUS_SIDEBAR_COMMAND);
    expect(item.text).toBe('$(circle-slash) ai: Offline | D -- · W --');
    expect(item.show).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('updates unified item across quota, activity, provider, workspace, and visibility toggles including hide()', () => {
    const controller = new StatusBarController({
      warningUsageThresholdPct: 80,
      selectedProvider: 'gemini',
    });
    const item = createdItems[0];

    controller.updateQuota(createConnectedUpdate());
    controller.updateActivity({
      agentStatus: 'thinking',
      activeChat: createActiveChat({ percentage: 96 }),
      activities: [],
    });
    controller.setWorkspaceInfo({ folderName: 'my-app', branch: 'main' });

    expect(item.text).toBe(
      '$(circle-filled) ai: Listening | $(loading~spin) Thinking... | Ctx 42k / 200k | D 71% · W 85% | 🔀 my-app - main',
    );
    expect(item.backgroundColor).toBeInstanceOf(vscodeMocks.MockThemeColor);
    expect(
      (item.backgroundColor as InstanceType<typeof vscodeMocks.MockThemeColor>).id,
    ).toBe('statusBarItem.warningBackground');
    expect(item.color).toBeUndefined();
    expect(item.tooltip).toBeInstanceOf(vscodeMocks.MockMarkdownString);
    expect(
      (item.tooltip as InstanceType<typeof vscodeMocks.MockMarkdownString>).isTrusted,
    ).toBe(false);

    // Switch provider to claude and lower context below critical
    controller.updateActivity({
      agentStatus: 'idle',
      activeChat: createActiveChat({ percentage: 40 }),
      activities: [],
    });
    controller.setSelectedProvider('claude');
    expect(item.text).toBe(
      '$(circle-filled) ai: Listening | Ctx 42k / 200k | D 84% · W 90% | 🔀 my-app - main',
    );
    expect(item.backgroundColor).toBeUndefined();
    expect(item.color).toBe('#45E3CE');

    // Hide all 5 segments via applySettings -> calls hide()
    controller.applySettings({
      statusBarShowConnection: false,
      statusBarShowActivity: false,
      statusBarShowContext: false,
      statusBarShowQuota: false,
      statusBarShowWorkspace: false,
    });
    expect(item.hide).toHaveBeenCalledTimes(1);

    // Re-enable workspace -> calls show()
    const prevShowCalls = item.show.mock.calls.length;
    controller.applySettings({ statusBarShowWorkspace: true });
    expect(item.show.mock.calls.length).toBeGreaterThan(prevShowCalls);
    expect(item.text).toBe('🔀 my-app - main');

    controller.dispose();
  });

  it('supports numeric constructor threshold and updates warning state on setWarningThresholdPct()', () => {
    const controller = new StatusBarController(90);
    const item = createdItems[0];

    controller.update(
      createConnectedUpdate({
        gemini: { daily: { remainingPercent: 15, available: true } },
      }),
    );
    expect(item.backgroundColor).toBeUndefined();
    expect(item.color).toBe('#45E3CE');

    controller.setWarningThresholdPct(80);
    expect(item.backgroundColor).toBeInstanceOf(vscodeMocks.MockThemeColor);
    expect(
      (item.backgroundColor as InstanceType<typeof vscodeMocks.MockThemeColor>).id,
    ).toBe('statusBarItem.warningBackground');
    expect(item.color).toBeUndefined();

    controller.dispose();
  });

  it('disposes the item once and ignores subsequent updates', () => {
    const controller = new StatusBarController();
    const item = createdItems[0];

    controller.update(createConnectedUpdate());
    expect(item.text).toBe('$(circle-filled) ai: Listening | D 71% · W 85%');

    controller.dispose();
    controller.dispose();

    expect(item.dispose).toHaveBeenCalledTimes(1);

    controller.updateQuota(
      createConnectedUpdate({
        gemini: { daily: { remainingPercent: 5, available: true } },
      }),
    );
    controller.updateActivity({
      agentStatus: 'thinking',
      activeChat: createActiveChat(),
    });
    controller.setSelectedProvider('claude');
    controller.setWorkspaceInfo({ folderName: 'ignored', branch: 'main' });
    controller.setWarningThresholdPct(10);
    controller.applySettings({ statusBarShowQuota: false });

    expect(item.text).toBe('$(circle-filled) ai: Listening | D 71% · W 85%');
  });
});
