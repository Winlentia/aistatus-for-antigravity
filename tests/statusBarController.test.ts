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
  FOCUS_SIDEBAR_COMMAND,
  formatStatusBarItems,
  StatusBarController,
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
    title: 'Phase 19 Status Bar',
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

describe('formatStatusBarItems', () => {
  it('formats all 5 items when connected, active, chat context present, and workspace resolved', () => {
    const result = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: {
        agentStatus: 'thinking',
        activeChat: createActiveChat(),
        activities: [
          {
            id: 'step-1',
            kind: 'thinking',
            message: 'Updating status bar controller',
            timestamp: 1_700_000_000_000,
          },
        ],
      },
      selectedProvider: 'gemini',
      workspaceInfo: { folderName: 'aistatus', branch: 'feat/status-bar' },
      visibility: ALL_VISIBLE,
      warningUsageThresholdPct: 80,
    });

    expect(result.connection).toEqual({
      visible: true,
      text: '$(circle-filled) ai: Listening',
      color: '#45E3CE',
      tooltipMarkdown:
        '**AIStatus for Antigravity** (Pro)\n\nConnected\n\n_Click to open AIStatus sidebar_',
    });

    expect(result.activity).toEqual({
      visible: true,
      text: '$(loading~spin) Thinking...',
      color: '#8ED5FF',
      tooltipMarkdown:
        '**Agent Activity**\n\nStatus: Thinking\nLatest step: Updating status bar controller\n\n_Click to open AIStatus sidebar_',
    });

    expect(result.context).toEqual({
      visible: true,
      text: '$(circle-filled) Ctx 42k / 200k',
      color: '#45E3CE',
      backgroundColorId: undefined,
      tooltipMarkdown:
        '**Active Chat Context**\n\nChat: Phase 19 Status Bar\nModel: Claude Opus\nUsage: 42k / 200k (21%)\n\n_Click to open AIStatus sidebar_',
    });

    expect(result.quota.visible).toBe(true);
    expect(result.quota.text).toBe('D 71% · W 85%');
    expect(result.quota.color).toBe('#8ED5FF');
    expect(result.quota.backgroundColorId).toBeUndefined();
    expect(result.quota.tooltipMarkdown).toContain(
      '**AIStatus for Antigravity** (Pro · Gemini)',
    );
    expect(result.quota.tooltipMarkdown).toContain(
      '- Daily: 71% remaining · (71 / 100) · Resets in 3h 15m',
    );
    expect(result.quota.tooltipMarkdown).toContain(
      '- Weekly: 90% remaining · (900 / 1000) · Resets in 6d 2h',
    );

    expect(result.workspace).toEqual({
      visible: true,
      text: '$(git-branch) aistatus - feat/status-bar',
      color: '#E4E1E6',
      tooltipMarkdown:
        '**Workspace**\n\nProject: aistatus\nBranch: feat/status-bar\n\n_Click to open AIStatus sidebar_',
    });
  });

  it('formats connection connecting, error, and disconnected states accurately', () => {
    const connecting = formatStatusBarItems({
      quotaUpdate: {
        connectionStatus: 'connecting',
        connectionMessage: 'Probing port...',
        snapshot: null,
      },
      activityUpdate: createIdleActivity({ agentStatus: 'thinking' }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });

    expect(connecting.connection).toMatchObject({
      visible: true,
      text: '$(sync~spin) ai: Connecting...',
      color: '#8ED5FF',
    });
    expect(connecting.connection.backgroundColorId).toBeUndefined();
    expect(connecting.activity.visible).toBe(false);
    expect(connecting.quota).toMatchObject({
      visible: true,
      text: '$(sync~spin) D -- · W --',
      color: '#8ED5FF',
    });

    const errored = formatStatusBarItems({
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

    expect(errored.connection).toMatchObject({
      visible: true,
      text: '$(circle-slash) ai: Offline',
      backgroundColorId: 'statusBarItem.errorBackground',
    });
    expect(errored.connection.color).toBeUndefined();
    expect(errored.quota).toMatchObject({
      visible: true,
      text: 'D -- · W --',
    });
    expect(errored.quota.color).toBeUndefined();
    expect(errored.quota.backgroundColorId).toBeUndefined();

    const disconnected = formatStatusBarItems({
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

    expect(disconnected.connection).toMatchObject({
      visible: true,
      text: '$(circle-slash) ai: Offline',
    });
    expect(disconnected.connection.backgroundColorId).toBeUndefined();
    expect(disconnected.connection.tooltipMarkdown).toContain('Disconnected');
  });

  it('formats waiting_for_input activity and auto-hides when idle or disconnected', () => {
    const waiting = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({ agentStatus: 'waiting_for_input' }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });

    expect(waiting.activity).toMatchObject({
      visible: true,
      text: '$(comment-discussion) Waiting...',
      color: '#BDC2FF',
    });
    expect(waiting.activity.tooltipMarkdown).toContain('Status: Waiting for input');

    const idle = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({ agentStatus: 'idle' }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(idle.activity.visible).toBe(false);
  });

  it('applies amber and warning background thresholds to context usage and auto-hides when missing', () => {
    const normal = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        activeChat: createActiveChat({ percentage: 84.9 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(normal.context.color).toBe('#45E3CE');
    expect(normal.context.backgroundColorId).toBeUndefined();

    const amber = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        activeChat: createActiveChat({ percentage: 85 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(amber.context.color).toBe('#F59E0B');
    expect(amber.context.backgroundColorId).toBeUndefined();

    const critical = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        activeChat: createActiveChat({ percentage: 95 }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(critical.context.color).toBeUndefined();
    expect(critical.context.backgroundColorId).toBe(
      'statusBarItem.warningBackground',
    );

    const hiddenBlank = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        activeChat: createActiveChat({ formattedUsage: '   ' }),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
    });
    expect(hiddenBlank.context.visible).toBe(false);
  });

  it('switches quota metrics by selectedProvider and triggers warning background from active provider', () => {
    const lowGeminiUpdate = createConnectedUpdate({
      gemini: { daily: { remainingPercent: 15, available: true } },
      claude: {
        daily: { remainingPercent: 84, available: true },
        weekly: { remainingPercent: 90, available: true },
      },
    });

    const geminiSelected = formatStatusBarItems({
      quotaUpdate: lowGeminiUpdate,
      activityUpdate: createIdleActivity(),
      selectedProvider: 'gemini',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
      warningUsageThresholdPct: 80,
    });
    expect(geminiSelected.quota.text).toBe('D 15% · W 85%');
    expect(geminiSelected.quota.backgroundColorId).toBe(
      'statusBarItem.warningBackground',
    );
    expect(geminiSelected.quota.color).toBeUndefined();

    const claudeSelected = formatStatusBarItems({
      quotaUpdate: lowGeminiUpdate,
      activityUpdate: createIdleActivity(),
      selectedProvider: 'claude',
      workspaceInfo: null,
      visibility: ALL_VISIBLE,
      warningUsageThresholdPct: 80,
    });
    expect(claudeSelected.quota.text).toBe('D 84% · W 90%');
    expect(claudeSelected.quota.backgroundColorId).toBeUndefined();
    expect(claudeSelected.quota.color).toBe('#8ED5FF');
    expect(claudeSelected.quota.tooltipMarkdown).toContain('(Pro · Claude)');
  });

  it('renders folder without git repo using folder icon and respects visibility flags', () => {
    const noGit = formatStatusBarItems({
      quotaUpdate: createConnectedUpdate(),
      activityUpdate: createIdleActivity({
        agentStatus: 'thinking',
        activeChat: createActiveChat(),
      }),
      selectedProvider: 'gemini',
      workspaceInfo: { folderName: 'notes', branch: null },
      visibility: ALL_VISIBLE,
    });

    expect(noGit.workspace).toEqual({
      visible: true,
      text: '$(folder) notes',
      color: '#E4E1E6',
      tooltipMarkdown:
        '**Workspace**\n\nProject: notes\nBranch: No Git repository\n\n_Click to open AIStatus sidebar_',
    });

    const allHidden = formatStatusBarItems({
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

    expect(allHidden.connection.visible).toBe(false);
    expect(allHidden.activity.visible).toBe(false);
    expect(allHidden.context.visible).toBe(false);
    expect(allHidden.quota.visible).toBe(false);
    expect(allHidden.workspace.visible).toBe(false);
  });
});

describe('StatusBarController', () => {
  let createdItems: MockStatusBarItem[];

  function getItemById(id: string): MockStatusBarItem {
    const found = createdItems.find((item) => item.id === id);
    if (!found) {
      throw new Error(`Missing status bar item ${id}`);
    }
    return found;
  }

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

  it('creates all 5 right-aligned status bar items in priority order 105..101', () => {
    const controller = new StatusBarController();

    expect(vscodeMocks.createStatusBarItem).toHaveBeenCalledTimes(5);
    expect(
      createdItems.map((item) => ({
        id: item.id,
        name: item.name,
        alignment: item.alignment,
        priority: item.priority,
        command: item.command,
      })),
    ).toEqual([
      {
        id: 'aiStatus.statusBar.connection',
        name: 'AIStatus: Connection',
        alignment: vscodeMocks.StatusBarAlignment.Right,
        priority: 105,
        command: FOCUS_SIDEBAR_COMMAND,
      },
      {
        id: 'aiStatus.statusBar.activity',
        name: 'AIStatus: Activity',
        alignment: vscodeMocks.StatusBarAlignment.Right,
        priority: 104,
        command: FOCUS_SIDEBAR_COMMAND,
      },
      {
        id: 'aiStatus.statusBar.context',
        name: 'AIStatus: Context',
        alignment: vscodeMocks.StatusBarAlignment.Right,
        priority: 103,
        command: FOCUS_SIDEBAR_COMMAND,
      },
      {
        id: 'aiStatus.statusBar.quota',
        name: 'AIStatus: Quota',
        alignment: vscodeMocks.StatusBarAlignment.Right,
        priority: 102,
        command: FOCUS_SIDEBAR_COMMAND,
      },
      {
        id: 'aiStatus.statusBar.workspace',
        name: 'AIStatus: Project & Branch',
        alignment: vscodeMocks.StatusBarAlignment.Right,
        priority: 101,
        command: FOCUS_SIDEBAR_COMMAND,
      },
    ]);

    // Initially disconnected: connection and quota are shown, others hidden
    expect(getItemById('aiStatus.statusBar.connection').show).toHaveBeenCalledTimes(1);
    expect(getItemById('aiStatus.statusBar.quota').show).toHaveBeenCalledTimes(1);
    expect(getItemById('aiStatus.statusBar.activity').hide).toHaveBeenCalledTimes(1);
    expect(getItemById('aiStatus.statusBar.context').hide).toHaveBeenCalledTimes(1);
    expect(getItemById('aiStatus.statusBar.workspace').hide).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('updates all 5 items via updateQuota, updateActivity, setSelectedProvider, setWorkspaceInfo, and applySettings', () => {
    const controller = new StatusBarController({
      warningUsageThresholdPct: 80,
      selectedProvider: 'gemini',
    });

    const conn = getItemById('aiStatus.statusBar.connection');
    const act = getItemById('aiStatus.statusBar.activity');
    const ctx = getItemById('aiStatus.statusBar.context');
    const quota = getItemById('aiStatus.statusBar.quota');
    const ws = getItemById('aiStatus.statusBar.workspace');

    controller.updateQuota(createConnectedUpdate());
    controller.updateActivity({
      agentStatus: 'thinking',
      activeChat: createActiveChat({ percentage: 96 }),
      activities: [],
    });
    controller.setWorkspaceInfo({ folderName: 'my-app', branch: 'main' });

    expect(conn.text).toBe('$(circle-filled) ai: Listening');
    expect(conn.color).toBe('#45E3CE');
    expect(conn.tooltip).toBeInstanceOf(vscodeMocks.MockMarkdownString);
    expect(
      (conn.tooltip as InstanceType<typeof vscodeMocks.MockMarkdownString>).isTrusted,
    ).toBe(false);

    expect(act.text).toBe('$(loading~spin) Thinking...');
    expect(act.show).toHaveBeenCalled();

    expect(ctx.text).toBe('$(circle-filled) Ctx 42k / 200k');
    expect(ctx.backgroundColor).toBeInstanceOf(vscodeMocks.MockThemeColor);
    expect(
      (ctx.backgroundColor as InstanceType<typeof vscodeMocks.MockThemeColor>).id,
    ).toBe('statusBarItem.warningBackground');

    expect(quota.text).toBe('D 71% · W 85%');
    expect(ws.text).toBe('$(git-branch) my-app - main');

    // Switch provider to claude
    controller.setSelectedProvider('claude');
    expect(quota.text).toBe('D 84% · W 90%');

    // Live visibility toggles via applySettings
    const prevHideCount = ws.hide.mock.calls.length;
    controller.applySettings({
      statusBarShowWorkspace: false,
      statusBarShowContext: false,
      quotaWarningThresholdPct: 10, // usedPct >= 10% -> claude 16% used triggers warning
    });

    expect(ws.hide.mock.calls.length).toBeGreaterThan(prevHideCount);
    expect(ctx.hide).toHaveBeenCalled();
    expect(quota.backgroundColor).toBeInstanceOf(vscodeMocks.MockThemeColor);
    expect(
      (quota.backgroundColor as InstanceType<typeof vscodeMocks.MockThemeColor>).id,
    ).toBe('statusBarItem.warningBackground');

    // Re-enable workspace
    const prevShowCount = ws.show.mock.calls.length;
    controller.applySettings({ statusBarShowWorkspace: true });
    expect(ws.show.mock.calls.length).toBeGreaterThan(prevShowCount);

    controller.dispose();
  });

  it('supports numeric constructor threshold and updates warning state on setWarningThresholdPct()', () => {
    const controller = new StatusBarController(90);
    const quota = getItemById('aiStatus.statusBar.quota');

    controller.update(
      createConnectedUpdate({
        gemini: { daily: { remainingPercent: 15, available: true } },
      }),
    );
    expect(quota.backgroundColor).toBeUndefined();
    expect(quota.color).toBe('#8ED5FF');

    controller.setWarningThresholdPct(80);
    expect(quota.backgroundColor).toBeInstanceOf(vscodeMocks.MockThemeColor);
    expect(
      (quota.backgroundColor as InstanceType<typeof vscodeMocks.MockThemeColor>).id,
    ).toBe('statusBarItem.warningBackground');
    expect(quota.color).toBeUndefined();

    controller.dispose();
  });

  it('disposes all 5 items once and ignores subsequent calls', () => {
    const controller = new StatusBarController();
    const quota = getItemById('aiStatus.statusBar.quota');

    controller.update(createConnectedUpdate());
    expect(quota.text).toBe('D 71% · W 85%');

    controller.dispose();
    controller.dispose();

    for (const item of createdItems) {
      expect(item.dispose).toHaveBeenCalledTimes(1);
    }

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

    expect(quota.text).toBe('D 71% · W 85%');
  });
});
