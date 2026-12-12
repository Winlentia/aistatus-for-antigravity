import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import {
  createDefaultAlertSettings,
  createInitialMdPreviewState,
  type ExtensionSettings,
  type MdPreviewState,
  type WorkspaceUiLayoutState,
} from '../src/shared/types';
import type { ActivityListenerOptions } from '../src/extension/services/activityListener';
import type { AlertDispatcherDeps } from '../src/extension/services/alertDispatcher';
import type { AntigravityClientOptions } from '../src/extension/services/antigravityClient';
import type { ChatRouterOptions } from '../src/extension/services/chatRouter';
import type { MdPreviewService } from '../src/extension/services/mdPreviewService';
import type { QuotaPollerOptions } from '../src/extension/services/quotaPoller';
import type { SettingsService } from '../src/extension/services/settingsService';
import { ExtensionRuntimeCoordinator } from '../src/extension/services/runtimeCoordinator';
import {
  SidebarViewProvider,
  WORKSPACE_LAYOUT_STORAGE_KEY,
} from '../src/extension/sidebarProvider';
import { activate } from '../src/extension/extension';

interface MockWebviewPanelHandle {
  panel: vscode.WebviewPanel;
  webview: {
    options: vscode.WebviewOptions;
    html: string;
    cspSource: string;
    postMessage: ReturnType<typeof vi.fn>;
    asWebviewUri: ReturnType<typeof vi.fn>;
    onDidReceiveMessage: ReturnType<typeof vi.fn>;
  };
  emitMessage: (msg: unknown) => Promise<void>;
  emitDispose: () => void;
}

const vscodeMocks = vi.hoisted(() => {
  class MockUri {
    public readonly scheme: string;
    public readonly fsPath: string;
    public readonly path: string;

    private constructor(scheme: string, fsPath: string) {
      this.scheme = scheme;
      this.fsPath = fsPath;
      this.path = fsPath.replace(/\\/g, '/');
    }

    public static file(filePath: string): MockUri {
      return new MockUri('file', filePath);
    }

    public static joinPath(base: MockUri, ...segments: string[]): MockUri {
      const joined = [base.path, ...segments].join('/').replace(/\/+/g, '/');
      return new MockUri(base.scheme, joined);
    }

    public toString(): string {
      return `${this.scheme}://${this.path}`;
    }
  }

  const workspaceState = {
    workspaceFolders: undefined as
      | Array<{ uri: MockUri; name: string; index: number }>
      | undefined,
  };

  const executeCommand = vi.fn<
    (command: string, ...args: unknown[]) => Promise<unknown>
  >(async () => undefined);
  const showInformationMessage = vi.fn<
    (...args: unknown[]) => Promise<string | undefined>
  >(async () => undefined);
  const showWarningMessage = vi.fn<
    (...args: unknown[]) => Promise<string | undefined>
  >(async () => undefined);
  const registeredCommands = new Map<string, (...args: unknown[]) => unknown>();
  const createdPanels: MockWebviewPanelHandle[] = [];

  const createWebviewPanel = vi.fn(
    (
      viewType: string,
      title: string,
      _showOptions: unknown,
      options: vscode.WebviewPanelOptions & vscode.WebviewOptions,
    ) => {
      let messageHandler: ((raw: unknown) => void) | undefined;
      let disposeHandler: (() => void) | undefined;
      const postMessage = vi.fn(async () => true);
      const reveal = vi.fn();
      const asWebviewUri = vi.fn((uri: vscode.Uri) =>
        MockUri.file(`/webview${uri.path}`),
      );
      const onDidReceiveMessage = vi.fn((cb: (raw: unknown) => void) => {
        messageHandler = cb;
        return { dispose: vi.fn() };
      });
      const onDidDispose = vi.fn((cb: () => void) => {
        disposeHandler = cb;
        return { dispose: vi.fn() };
      });

      const webview = {
        options: { ...options } as vscode.WebviewOptions,
        html: '',
        cspSource: 'vscode-webview:',
        postMessage,
        asWebviewUri,
        onDidReceiveMessage,
      };

      const emitDispose = () => {
        disposeHandler?.();
      };

      const panel = {
        viewType,
        title,
        webview,
        options,
        iconPath: undefined as unknown,
        reveal,
        dispose: vi.fn(() => {
          emitDispose();
        }),
        onDidDispose,
      } as unknown as vscode.WebviewPanel;

      createdPanels.push({
        panel,
        webview,
        emitMessage: async (msg: unknown) => {
          messageHandler?.(msg);
          await Promise.resolve();
          await Promise.resolve();
        },
        emitDispose,
      });

      return panel;
    },
  );

  const createStatusBarItem = vi.fn(() => ({
    name: '',
    command: undefined as string | undefined,
    text: '',
    color: undefined as unknown,
    backgroundColor: undefined as unknown,
    tooltip: undefined as unknown,
    show: vi.fn(),
    hide: vi.fn(),
    dispose: vi.fn(),
  }));

  const createOutputChannel = vi.fn(() => ({
    appendLine: vi.fn(),
    dispose: vi.fn(),
  }));

  return {
    MockUri,
    workspaceState,
    executeCommand,
    showInformationMessage,
    showWarningMessage,
    registeredCommands,
    createdPanels,
    createWebviewPanel,
    createStatusBarItem,
    createOutputChannel,
  };
});

vi.mock('vscode', () => ({
  Uri: vscodeMocks.MockUri,
  ViewColumn: {
    Active: -1,
    Beside: -2,
    One: 1,
  },
  StatusBarAlignment: {
    Left: 1,
    Right: 2,
  },
  ThemeColor: class ThemeColor {
    public constructor(public readonly id: string) {}
  },
  MarkdownString: class MarkdownString {
    public isTrusted = false;
    public constructor(public readonly value: string) {}
  },
  extensions: {
    getExtension: vi.fn(() => undefined),
  },
  window: {
    state: { focused: true },
    activeTextEditor: undefined,
    createWebviewPanel: vscodeMocks.createWebviewPanel,
    createStatusBarItem: vscodeMocks.createStatusBarItem,
    createOutputChannel: vscodeMocks.createOutputChannel,
    registerWebviewViewProvider: vi.fn(() => ({ dispose: vi.fn() })),
    showInformationMessage: vscodeMocks.showInformationMessage,
    showWarningMessage: vscodeMocks.showWarningMessage,
  },
  commands: {
    registerCommand: vi.fn((id: string, cb: (...args: unknown[]) => unknown) => {
      vscodeMocks.registeredCommands.set(id, cb);
      return { dispose: vi.fn() };
    }),
    executeCommand: vscodeMocks.executeCommand,
    getCommands: vi.fn(async () => []),
  },
  workspace: {
    get workspaceFolders() {
      return vscodeMocks.workspaceState.workspaceFolders;
    },
    getConfiguration: vi.fn(() => ({
      get: vi.fn((_key: string, defaultValue: unknown) => defaultValue),
      update: vi.fn(async () => undefined),
    })),
    onDidChangeConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
    onDidChangeWorkspaceFolders: vi.fn(() => ({ dispose: vi.fn() })),
  },
}));

function createMockMemento(initial: Record<string, unknown> = {}): vscode.Memento & {
  store: Map<string, unknown>;
} {
  const store = new Map<string, unknown>(Object.entries(initial));
  return {
    store,
    keys: () => Array.from(store.keys()),
    get: <T>(key: string, defaultValue?: T): T =>
      (store.has(key) ? store.get(key) : defaultValue) as T,
    update: vi.fn(async (key: string, value: unknown) => {
      if (value === undefined) {
        store.delete(key);
      } else {
        store.set(key, value);
      }
    }),
  };
}

function createMockWebviewView() {
  let messageHandler: ((raw: unknown) => void) | undefined;
  let disposeHandler: (() => void) | undefined;
  const postMessage = vi.fn(async () => true);
  const asWebviewUri = vi.fn((uri: vscode.Uri) =>
    vscodeMocks.MockUri.file(`/webview${uri.path}`),
  );
  const onDidReceiveMessage = vi.fn((cb: (raw: unknown) => void) => {
    messageHandler = cb;
    return { dispose: vi.fn() };
  });
  const onDidDispose = vi.fn((cb: () => void) => {
    disposeHandler = cb;
    return { dispose: vi.fn() };
  });

  const webview = {
    options: {} as vscode.WebviewOptions,
    html: '',
    cspSource: 'vscode-webview:',
    postMessage,
    asWebviewUri,
    onDidReceiveMessage,
  };

  const view = {
    webview,
    onDidDispose,
  } as unknown as vscode.WebviewView;

  return {
    view,
    webview,
    postMessage,
    onDidReceiveMessage,
    onDidDispose,
    emitMessage: async (msg: unknown) => {
      messageHandler?.(msg);
      await Promise.resolve();
      await Promise.resolve();
    },
    emitDispose: () => {
      disposeHandler?.();
    },
  };
}

function extractCspNonce(html: string): string | null {
  const match = /script-src 'nonce-([a-f0-9]+)'/i.exec(html);
  return match?.[1] ?? null;
}

describe('Extension Hard Reset (Host)', () => {
  beforeEach(() => {
    vscodeMocks.workspaceState.workspaceFolders = [
      {
        uri: vscodeMocks.MockUri.file('/workspace/alpha') as never,
        name: 'alpha',
        index: 0,
      },
    ];
    vscodeMocks.executeCommand.mockReset();
    vscodeMocks.executeCommand.mockResolvedValue(undefined);
    vscodeMocks.showInformationMessage.mockReset();
    vscodeMocks.showInformationMessage.mockResolvedValue(undefined);
    vscodeMocks.showWarningMessage.mockReset();
    vscodeMocks.registeredCommands.clear();
    vscodeMocks.createdPanels.length = 0;
    vscodeMocks.createWebviewPanel.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('ExtensionRuntimeCoordinator', () => {
    function setupCoordinator(options?: {
      initialSettings?: ExtensionSettings;
      syncedSettings?: ExtensionSettings;
      resetForHardResetImpl?: (next: ExtensionSettings) => Promise<void>;
    }) {
      const initialSettings =
        options?.initialSettings ??
        createDefaultAlertSettings({ pollingIntervalSec: 30 });
      const syncedSettings =
        options?.syncedSettings ??
        createDefaultAlertSettings({ pollingIntervalSec: 45, soundVolumePct: 120 });

      const clients: Array<{
        options: AntigravityClientOptions;
        dispose: ReturnType<typeof vi.fn>;
        getCachedConnection: ReturnType<typeof vi.fn>;
      }> = [];
      const alertDispatchers: Array<{
        deps: AlertDispatcherDeps;
        handleTaskCompleted: ReturnType<typeof vi.fn>;
        handleQuotaUpdate: ReturnType<typeof vi.fn>;
      }> = [];
      const activityListeners: Array<{
        options: ActivityListenerOptions;
        handlePollerUpdate: ReturnType<typeof vi.fn>;
        forceRefresh: ReturnType<typeof vi.fn>;
        selectChat: ReturnType<typeof vi.fn>;
        handleWorkspaceFoldersChanged: ReturnType<typeof vi.fn>;
        setCurrentWorkspaceOnly: ReturnType<typeof vi.fn>;
        getWorkspaceMatchedCascadeIds: ReturnType<typeof vi.fn>;
        getState: ReturnType<typeof vi.fn>;
        dispose: ReturnType<typeof vi.fn>;
      }> = [];
      const quotaPollers: Array<{
        options: QuotaPollerOptions;
        start: ReturnType<typeof vi.fn>;
        refresh: ReturnType<typeof vi.fn>;
        setPollingIntervalSec: ReturnType<typeof vi.fn>;
        dispose: ReturnType<typeof vi.fn>;
      }> = [];
      const chatRouters: Array<{
        options: ChatRouterOptions;
        openChat: ReturnType<typeof vi.fn>;
      }> = [];

      const settingsService = {
        getSettings: vi.fn(() => initialSettings),
        syncFromConfig: vi.fn(() => syncedSettings),
      };

      const sidebarCallbacks = {
        onRefreshRequested: undefined as (() => Promise<void> | void) | undefined,
        onPollingIntervalChanged: undefined as
          | ((sec: number) => void)
          | undefined,
        onOpenChatRequested: undefined as
          | ((id?: string) => Promise<void> | void)
          | undefined,
        onRefreshChatRequested: undefined as
          | (() => Promise<void> | void)
          | undefined,
        onSelectChatRequested: undefined as
          | ((id: string | null) => Promise<void> | void)
          | undefined,
      };

      const sidebarProvider = {
        applyActivityUpdate: vi.fn(),
        applyPollerUpdate: vi.fn(),
        playAlertSound: vi.fn(),
        resetForHardReset: vi.fn(
          options?.resetForHardResetImpl ?? (async () => undefined),
        ),
        setOnRefreshRequested: vi.fn((h) => {
          sidebarCallbacks.onRefreshRequested = h;
        }),
        setOnPollingIntervalChanged: vi.fn((h) => {
          sidebarCallbacks.onPollingIntervalChanged = h;
        }),
        setOnOpenChatRequested: vi.fn((h) => {
          sidebarCallbacks.onOpenChatRequested = h;
        }),
        setOnRefreshChatRequested: vi.fn((h) => {
          sidebarCallbacks.onRefreshChatRequested = h;
        }),
        setOnSelectChatRequested: vi.fn((h) => {
          sidebarCallbacks.onSelectChatRequested = h;
        }),
      };

      const statusBarController = {
        updateQuota: vi.fn(),
        updateActivity: vi.fn(),
        applySettings: vi.fn(),
      };
      const workspaceInfoResolver = {
        refresh: vi.fn(async () => null),
      };
      const nativeNotificationService = {
        notify: vi.fn(async () => true),
      };
      const logs: string[] = [];

      const coordinator = new ExtensionRuntimeCoordinator({
        settingsService,
        sidebarProvider,
        statusBarController,
        workspaceInfoResolver,
        nativeNotificationService,
        getWorkspaceUris: () => ['file:///workspace/alpha'],
        onDebugLog: (msg) => logs.push(msg),
        createClient: (opts) => {
          const instance = {
            options: opts,
            getCachedConnection: vi.fn(() => null),
            fetchQuotaSnapshot: vi.fn(),
            callRpc: vi.fn(),
            selectBestConnection: vi.fn(),
            dispose: vi.fn(),
          };
          clients.push(instance);
          return instance;
        },
        createAlertDispatcher: (deps) => {
          const instance = {
            deps,
            handleTaskCompleted: vi.fn(),
            handleQuotaUpdate: vi.fn(),
          };
          alertDispatchers.push(instance);
          return instance;
        },
        createActivityListener: (opts) => {
          const instance = {
            options: opts,
            handlePollerUpdate: vi.fn(),
            forceRefresh: vi.fn(async () => undefined),
            selectChat: vi.fn(async () => undefined),
            handleWorkspaceFoldersChanged: vi.fn(),
            setCurrentWorkspaceOnly: vi.fn(),
            getWorkspaceMatchedCascadeIds: vi.fn(() => new Set(['cascade-1'])),
            getState: vi.fn(() => ({
              agentStatus: 'idle' as const,
              activities: [],
              activeChat: {
                usedTokens: 0,
                maxTokens: 100,
                percentage: 0,
                formattedUsage: '0 / 100',
                matchesWorkspace: true,
              },
              subagents: [],
              recentChats: [],
              pinnedCascadeId: null,
            })),
            dispose: vi.fn(),
          };
          activityListeners.push(instance);
          return instance;
        },
        createQuotaPoller: (opts) => {
          const instance = {
            options: opts,
            start: vi.fn(),
            refresh: vi.fn(async () => undefined),
            setPollingIntervalSec: vi.fn(),
            dispose: vi.fn(),
          };
          quotaPollers.push(instance);
          return instance;
        },
        createChatRouter: (opts) => {
          const instance = {
            options: opts,
            openChat: vi.fn(async () => ({ routed: true })),
          };
          chatRouters.push(instance);
          return instance;
        },
      });

      return {
        coordinator,
        clients,
        alertDispatchers,
        activityListeners,
        quotaPollers,
        chatRouters,
        settingsService,
        sidebarProvider,
        sidebarCallbacks,
        statusBarController,
        workspaceInfoResolver,
        logs,
        syncedSettings,
      };
    }

    it('disposes old runtime instances, syncs settings, resets status bar & sidebar, and recreates fresh instances', async () => {
      const ctx = setupCoordinator();
      ctx.coordinator.start();

      expect(ctx.coordinator.getGeneration()).toBe(1);
      expect(ctx.clients).toHaveLength(1);
      expect(ctx.quotaPollers).toHaveLength(1);
      expect(ctx.activityListeners).toHaveLength(1);
      expect(ctx.quotaPollers[0].start).toHaveBeenCalledTimes(1);

      await ctx.coordinator.hardReset();

      expect(ctx.coordinator.getGeneration()).toBe(2);

      // Old instances disposed cleanly
      expect(ctx.quotaPollers[0].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.activityListeners[0].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.clients[0].dispose).toHaveBeenCalledTimes(1);

      // Settings synced and applied; status bar reset to connecting & empty activity
      expect(ctx.settingsService.syncFromConfig).toHaveBeenCalledTimes(1);
      expect(ctx.statusBarController.applySettings).toHaveBeenCalledWith(
        ctx.syncedSettings,
      );
      expect(ctx.statusBarController.updateQuota).toHaveBeenCalledWith({
        connectionStatus: 'connecting',
        connectionMessage: 'Resetting AIStatus...',
        snapshot: null,
      });
      expect(ctx.statusBarController.updateActivity).toHaveBeenCalledWith({
        agentStatus: 'idle',
        activeChat: null,
        activities: [],
      });

      // Sidebar and workspace info refreshed
      expect(ctx.sidebarProvider.resetForHardReset).toHaveBeenCalledWith(
        ctx.syncedSettings,
      );
      expect(ctx.workspaceInfoResolver.refresh).toHaveBeenCalledTimes(1);

      // Fresh instances created and started
      expect(ctx.clients).toHaveLength(2);
      expect(ctx.alertDispatchers).toHaveLength(2);
      expect(ctx.activityListeners).toHaveLength(2);
      expect(ctx.quotaPollers).toHaveLength(2);
      expect(ctx.chatRouters).toHaveLength(2);
      expect(ctx.quotaPollers[1].options.pollingIntervalSec).toBe(
        ctx.syncedSettings.pollingIntervalSec,
      );
      expect(ctx.quotaPollers[1].start).toHaveBeenCalledTimes(1);

      // Forwarding methods hit the new active instances, never disposed ones
      ctx.coordinator.handleWorkspaceFoldersChanged();
      expect(
        ctx.activityListeners[0].handleWorkspaceFoldersChanged,
      ).not.toHaveBeenCalled();
      expect(
        ctx.activityListeners[1].handleWorkspaceFoldersChanged,
      ).toHaveBeenCalledTimes(1);

      const updatedSettings = createDefaultAlertSettings({
        activityCurrentWorkspaceOnly: false,
        pollingIntervalSec: 90,
      });
      ctx.coordinator.applySettings(updatedSettings);
      expect(
        ctx.activityListeners[0].setCurrentWorkspaceOnly,
      ).not.toHaveBeenCalled();
      expect(
        ctx.activityListeners[1].setCurrentWorkspaceOnly,
      ).toHaveBeenCalledWith(false);
      expect(ctx.quotaPollers[0].setPollingIntervalSec).not.toHaveBeenCalled();
      expect(ctx.quotaPollers[1].setPollingIntervalSec).toHaveBeenCalledWith(90);

      // Sidebar callbacks delegate to the new runtime generation
      await ctx.sidebarCallbacks.onRefreshRequested?.();
      expect(ctx.quotaPollers[0].refresh).not.toHaveBeenCalled();
      expect(ctx.quotaPollers[1].refresh).toHaveBeenCalledTimes(1);
      expect(ctx.activityListeners[1].forceRefresh).toHaveBeenCalledWith({
        clearPin: false,
      });

      await ctx.sidebarCallbacks.onOpenChatRequested?.('cascade-1');
      expect(ctx.chatRouters[0].openChat).not.toHaveBeenCalled();
      expect(ctx.chatRouters[1].openChat).toHaveBeenCalledWith('cascade-1');

      expect(ctx.logs).toEqual([
        '[AIStatus] Hard reset initiated (generation 1 -> 2)',
        '[AIStatus] Hard reset completed (generation 2)',
      ]);

      ctx.coordinator.dispose();
      expect(ctx.quotaPollers[1].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.activityListeners[1].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.clients[1].dispose).toHaveBeenCalledTimes(1);
    });

    it('ignores stale callbacks from disposed generations after hardReset', async () => {
      const ctx = setupCoordinator();
      ctx.coordinator.start();

      const oldPollerUpdate = ctx.quotaPollers[0].options.onUpdate;
      const oldActivityUpdate = ctx.activityListeners[0].options.onUpdate!;
      const oldTaskCompleted = ctx.activityListeners[0].options.onTaskCompleted!;
      const oldPlaySound = ctx.alertDispatchers[0].deps.playSound;
      const oldChatAllowed = ctx.chatRouters[0].options.getAllowedCascadeIds!;
      const oldChatInWorkspace =
        ctx.chatRouters[0].options.isActiveChatInWorkspace!;

      await ctx.coordinator.hardReset();

      ctx.sidebarProvider.applyPollerUpdate.mockClear();
      ctx.sidebarProvider.applyActivityUpdate.mockClear();
      ctx.sidebarProvider.playAlertSound.mockClear();
      ctx.statusBarController.updateQuota.mockClear();
      ctx.statusBarController.updateActivity.mockClear();

      // Emit stale events from generation 1
      oldPollerUpdate({
        connectionStatus: 'connected',
        connectionMessage: 'Connected (stale)',
        snapshot: null,
        limits: null,
        lastUpdatedIso: null,
      });
      oldActivityUpdate({
        agentStatus: 'waiting_for_input',
        activities: [],
        activeChat: null,
        subagents: [],
        recentChats: [],
        pinnedCascadeId: null,
      });
      oldTaskCompleted({
        previousState: 'thinking',
        nextState: 'idle',
        startedAt: 1000,
        completedAt: 2000,
        durationMs: 1000,
      });
      oldPlaySound('chime-subtle', 'task-complete');

      expect(ctx.sidebarProvider.applyPollerUpdate).not.toHaveBeenCalled();
      expect(ctx.sidebarProvider.applyActivityUpdate).not.toHaveBeenCalled();
      expect(ctx.sidebarProvider.playAlertSound).not.toHaveBeenCalled();
      expect(ctx.statusBarController.updateQuota).not.toHaveBeenCalled();
      expect(ctx.statusBarController.updateActivity).not.toHaveBeenCalled();
      expect(ctx.alertDispatchers[0].handleQuotaUpdate).not.toHaveBeenCalled();
      expect(
        ctx.alertDispatchers[0].handleTaskCompleted,
      ).not.toHaveBeenCalled();
      expect(Array.from(oldChatAllowed() ?? [])).toEqual([]);
      expect(oldChatInWorkspace()).toBe(false);
    });

    it('coalesces concurrent hardReset() calls into a single reset execution', async () => {
      let releaseReset!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseReset = resolve;
      });
      const ctx = setupCoordinator({
        resetForHardResetImpl: () => gate,
      });
      ctx.coordinator.start();

      const p1 = ctx.coordinator.hardReset();
      const p2 = ctx.coordinator.hardReset();
      const p3 = ctx.coordinator.hardReset();

      expect(p1).toBe(p2);
      expect(p2).toBe(p3);

      releaseReset();
      await Promise.all([p1, p2, p3]);

      expect(ctx.coordinator.getGeneration()).toBe(2);
      expect(ctx.sidebarProvider.resetForHardReset).toHaveBeenCalledTimes(1);
      expect(ctx.clients).toHaveLength(2);
      expect(ctx.quotaPollers).toHaveLength(2);
      expect(ctx.activityListeners).toHaveLength(2);
    });

    it('aborts bundle creation when dispose() is called mid-reset while awaiting sidebarProvider.resetForHardReset()', async () => {
      let releaseReset!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseReset = resolve;
      });
      const ctx = setupCoordinator({
        resetForHardResetImpl: () => gate,
      });
      ctx.coordinator.start();

      expect(ctx.coordinator.getGeneration()).toBe(1);
      expect(ctx.clients).toHaveLength(1);

      const resetPromise = ctx.coordinator.hardReset();
      expect(ctx.coordinator.getGeneration()).toBe(2);
      expect(ctx.quotaPollers[0].dispose).toHaveBeenCalledTimes(1);

      // Dispose coordinator while resetForHardReset() is still pending
      ctx.coordinator.dispose();
      expect(ctx.coordinator.getGeneration()).toBe(3);

      releaseReset();
      await expect(resetPromise).resolves.toBeUndefined();

      expect(ctx.workspaceInfoResolver.refresh).not.toHaveBeenCalled();
      expect(ctx.clients).toHaveLength(1);
      expect(ctx.alertDispatchers).toHaveLength(1);
      expect(ctx.activityListeners).toHaveLength(1);
      expect(ctx.quotaPollers).toHaveLength(1);
      expect(ctx.chatRouters).toHaveLength(1);
      expect(ctx.logs).toEqual([
        '[AIStatus] Hard reset initiated (generation 1 -> 2)',
      ]);
    });

    it('treats hardReset(), start(), handleWorkspaceFoldersChanged(), and applySettings() as no-ops after dispose()', async () => {
      const ctx = setupCoordinator();
      ctx.coordinator.start();
      ctx.coordinator.dispose();

      const genAfterDispose = ctx.coordinator.getGeneration();
      ctx.settingsService.getSettings.mockClear();
      ctx.settingsService.syncFromConfig.mockClear();
      ctx.statusBarController.applySettings.mockClear();
      ctx.statusBarController.updateQuota.mockClear();
      ctx.statusBarController.updateActivity.mockClear();

      expect(() => ctx.coordinator.start()).not.toThrow();
      await expect(ctx.coordinator.hardReset()).resolves.toBeUndefined();
      expect(() =>
        ctx.coordinator.handleWorkspaceFoldersChanged(),
      ).not.toThrow();
      expect(() =>
        ctx.coordinator.applySettings(
          createDefaultAlertSettings({
            activityCurrentWorkspaceOnly: false,
            pollingIntervalSec: 120,
          }),
        ),
      ).not.toThrow();

      expect(ctx.coordinator.getGeneration()).toBe(genAfterDispose);
      expect(ctx.clients).toHaveLength(1);
      expect(ctx.quotaPollers).toHaveLength(1);
      expect(ctx.activityListeners).toHaveLength(1);
      expect(ctx.settingsService.getSettings).not.toHaveBeenCalled();
      expect(ctx.settingsService.syncFromConfig).not.toHaveBeenCalled();
      expect(ctx.sidebarProvider.resetForHardReset).not.toHaveBeenCalled();
      expect(ctx.statusBarController.applySettings).not.toHaveBeenCalled();
      expect(ctx.statusBarController.updateQuota).not.toHaveBeenCalled();
      expect(ctx.statusBarController.updateActivity).not.toHaveBeenCalled();
      expect(
        ctx.activityListeners[0].handleWorkspaceFoldersChanged,
      ).not.toHaveBeenCalled();
      expect(
        ctx.activityListeners[0].setCurrentWorkspaceOnly,
      ).not.toHaveBeenCalled();
      expect(ctx.quotaPollers[0].setPollingIntervalSec).not.toHaveBeenCalled();
    });

    it('resiliently logs quotaPoller.dispose() throw and workspaceInfoResolver.refresh() rejection while starting the new generation cleanly', async () => {
      const ctx = setupCoordinator();
      ctx.coordinator.start();

      ctx.quotaPollers[0].dispose.mockImplementation(() => {
        throw new Error('poller dispose failed');
      });
      ctx.workspaceInfoResolver.refresh.mockRejectedValueOnce(
        new Error('workspace refresh failed'),
      );

      await expect(ctx.coordinator.hardReset()).resolves.toBeUndefined();
      // Flush microtask so void Promise.resolve(workspaceInfoResolver.refresh()).catch(...) runs
      await Promise.resolve();

      expect(ctx.quotaPollers[0].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.activityListeners[0].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.clients[0].dispose).toHaveBeenCalledTimes(1);

      expect(ctx.coordinator.getGeneration()).toBe(2);
      expect(ctx.clients).toHaveLength(2);
      expect(ctx.quotaPollers).toHaveLength(2);
      expect(ctx.quotaPollers[1].start).toHaveBeenCalledTimes(1);
      expect(ctx.logs).toEqual([
        '[AIStatus] Hard reset initiated (generation 1 -> 2)',
        '[AIStatus] Failed to dispose quotaPoller: poller dispose failed',
        '[AIStatus] Hard reset completed (generation 2)',
        '[AIStatus] Workspace info refresh failed during hard reset: workspace refresh failed',
      ]);
    });

    it('keeps start() idempotent and advances generations cleanly across sequential hard resets', async () => {
      const ctx = setupCoordinator();
      ctx.coordinator.start();
      ctx.coordinator.start();

      expect(ctx.coordinator.getGeneration()).toBe(1);
      expect(ctx.clients).toHaveLength(1);
      expect(ctx.quotaPollers).toHaveLength(1);
      expect(ctx.quotaPollers[0].start).toHaveBeenCalledTimes(1);

      await ctx.coordinator.hardReset();
      expect(ctx.coordinator.getGeneration()).toBe(2);
      expect(ctx.quotaPollers[0].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.activityListeners[0].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.clients[0].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.quotaPollers[1].start).toHaveBeenCalledTimes(1);

      await ctx.coordinator.hardReset();
      expect(ctx.coordinator.getGeneration()).toBe(3);
      expect(ctx.quotaPollers[1].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.activityListeners[1].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.clients[1].dispose).toHaveBeenCalledTimes(1);
      expect(ctx.clients).toHaveLength(3);
      expect(ctx.activityListeners).toHaveLength(3);
      expect(ctx.quotaPollers).toHaveLength(3);
      expect(ctx.quotaPollers[2].start).toHaveBeenCalledTimes(1);
      expect(ctx.logs).toEqual([
        '[AIStatus] Hard reset initiated (generation 1 -> 2)',
        '[AIStatus] Hard reset completed (generation 2)',
        '[AIStatus] Hard reset initiated (generation 2 -> 3)',
        '[AIStatus] Hard reset completed (generation 3)',
      ]);
    });

    it('re-binds polling interval, refresh chat, and select chat callbacks to generation 2 and ignores them after dispose()', async () => {
      const ctx = setupCoordinator();
      ctx.coordinator.start();

      await ctx.coordinator.hardReset();

      ctx.sidebarCallbacks.onPollingIntervalChanged?.(60);
      await ctx.sidebarCallbacks.onRefreshChatRequested?.();
      await ctx.sidebarCallbacks.onSelectChatRequested?.('c-2');

      expect(
        ctx.quotaPollers[0].setPollingIntervalSec,
      ).not.toHaveBeenCalled();
      expect(ctx.quotaPollers[1].setPollingIntervalSec).toHaveBeenCalledWith(
        60,
      );

      expect(ctx.activityListeners[0].forceRefresh).not.toHaveBeenCalled();
      expect(ctx.activityListeners[1].forceRefresh).toHaveBeenCalledWith({
        clearPin: true,
      });

      expect(ctx.activityListeners[0].selectChat).not.toHaveBeenCalled();
      expect(ctx.activityListeners[1].selectChat).toHaveBeenCalledWith('c-2');

      ctx.coordinator.dispose();
      ctx.quotaPollers[1].setPollingIntervalSec.mockClear();
      ctx.activityListeners[1].forceRefresh.mockClear();
      ctx.activityListeners[1].selectChat.mockClear();

      ctx.sidebarCallbacks.onPollingIntervalChanged?.(90);
      await ctx.sidebarCallbacks.onRefreshChatRequested?.();
      await ctx.sidebarCallbacks.onSelectChatRequested?.('c-3');

      expect(
        ctx.quotaPollers[1].setPollingIntervalSec,
      ).not.toHaveBeenCalled();
      expect(ctx.activityListeners[1].forceRefresh).not.toHaveBeenCalled();
      expect(ctx.activityListeners[1].selectChat).not.toHaveBeenCalled();
    });
  });

  describe('SidebarViewProvider hard reset behavior', () => {
    function createSidebarProvider(options?: {
      storedLayout?: Partial<WorkspaceUiLayoutState>;
      mdPreviewState?: MdPreviewState;
      onHardResetRequested?: () => Promise<void> | void;
      omitWorkspaceState?: boolean;
      onDebugLog?: (message: string) => void;
    }) {
      const workspaceState = options?.omitWorkspaceState
        ? undefined
        : createMockMemento(
            options?.storedLayout
              ? { [WORKSPACE_LAYOUT_STORAGE_KEY]: options.storedLayout }
              : {},
          );
      const settings = createDefaultAlertSettings({
        pollingIntervalSec: 45,
        soundPreset: 'bell-soft',
      });
      const settingsService = {
        getSettings: vi.fn(() => settings),
        syncFromConfig: vi.fn(() => settings),
        updateSettings: vi.fn(async () => settings),
        dispose: vi.fn(),
      } as unknown as SettingsService;

      const mdState: MdPreviewState =
        options?.mdPreviewState ?? {
          ...createInitialMdPreviewState(),
          status: 'ready',
          fileName: 'README.md',
          relativePath: 'README.md',
          content: '# Hello',
        };
      const mdPreviewService = {
        getState: vi.fn(() => mdState),
        initialize: vi.fn(async () => mdState),
        setWebviewUriResolver: vi.fn(),
        handleWorkspaceFoldersChanged: vi.fn(async () => undefined),
        dispose: vi.fn(),
      } as unknown as MdPreviewService;

      const provider = new SidebarViewProvider(
        vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
        {
          settingsService,
          workspaceState,
          mdPreviewService,
          onHardResetRequested: options?.onHardResetRequested,
          onDebugLog: options?.onDebugLog,
        },
      );

      return {
        provider,
        workspaceState,
        settingsService,
        mdPreviewService,
        settings,
      };
    }

    it('resets transient state while preserving uiLayout, selectedProvider, workspaceName, and mdPreview', async () => {
      const savedLayout: WorkspaceUiLayoutState = {
        activityFeedHeight: 340,
        mdPreviewHeight: 410,
        limitsCollapsed: true,
        activeChatCollapsed: true,
        alertsCollapsed: false,
        selectedProvider: 'claude',
      };
      const { provider, mdPreviewService, settings } = createSidebarProvider({
        storedLayout: savedLayout,
      });

      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);

      // Populate transient telemetry and pendingOpenSettings
      provider.applyPollerUpdate({
        connectionStatus: 'connected',
        connectionMessage: 'Connected',
        snapshot: null,
        limits: null,
        lastUpdatedIso: '2026-01-01T00:00:00.000Z',
      });
      provider.applyActivityUpdate({
        agentStatus: 'waiting_for_input',
        activities: [
          {
            id: 'act-1',
            kind: 'thinking',
            message: 'Stuck step',
            timestamp: 123,
          },
        ],
        activeChat: {
          usedTokens: 100,
          maxTokens: 200,
          percentage: 50,
          formattedUsage: '100 / 200',
          cascadeId: 'c-1',
        },
        subagents: [
          {
            id: 'sub-1',
            cascadeId: 'c-sub',
            role: 'reviewer',
            status: 'thinking',
            updatedAt: 123,
            activities: [],
          },
        ],
        recentChats: [
          {
            cascadeId: 'c-1',
            title: 'Old chat',
            status: 'waiting_for_input',
            updatedAt: 123,
            matchesWorkspace: true,
          },
        ],
        pinnedCascadeId: 'c-1',
      });
      // Simulate pendingOpenSettings while view absent, then resolve
      (provider as unknown as { pendingOpenSettings: boolean }).pendingOpenSettings =
        true;

      await provider.resetForHardReset(settings);

      expect(mdPreviewService.initialize).toHaveBeenCalledTimes(1);
      expect(mdPreviewService.setWebviewUriResolver).toHaveBeenCalled();

      // Reloaded webview sends webview:ready and receives clean reset state without ui:openSettings
      mockView.postMessage.mockClear();
      await mockView.emitMessage({ type: 'webview:ready' });

      expect(mockView.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'state:update',
          payload: expect.objectContaining({
            connectionStatus: 'connecting',
            connectionMessage: 'Resetting AIStatus...',
            agentStatus: 'idle',
            selectedProvider: 'claude',
            uiLayout: savedLayout,
            workspaceName: 'alpha',
            activities: [],
            activeChat: null,
            subagents: [],
            recentChats: [],
            pinnedCascadeId: null,
            lastUpdatedIso: null,
            mdPreview: expect.objectContaining({
              status: 'ready',
              fileName: 'README.md',
            }),
          }),
        }),
      );
      expect(mockView.postMessage).not.toHaveBeenCalledWith({
        type: 'ui:openSettings',
      });
    });

    it('reloads webview.html on both sidebar view and floatingPanel with fresh CSP nonces and incremented data-reset-epoch without duplicating listeners', async () => {
      const { provider, settings } = createSidebarProvider();
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);
      await provider.openFloatingWindow();

      const panelHandle = vscodeMocks.createdPanels[0];
      expect(panelHandle).toBeDefined();

      const initialSidebarHtml = mockView.webview.html;
      const initialFloatingHtml = panelHandle.webview.html;
      const initialSidebarNonce = extractCspNonce(initialSidebarHtml);
      const initialFloatingNonce = extractCspNonce(initialFloatingHtml);

      expect(mockView.onDidReceiveMessage).toHaveBeenCalledTimes(1);
      expect(mockView.onDidDispose).toHaveBeenCalledTimes(1);
      expect(panelHandle.webview.onDidReceiveMessage).toHaveBeenCalledTimes(1);
      expect(panelHandle.panel.onDidDispose).toHaveBeenCalledTimes(1);

      await provider.resetForHardReset(settings);

      const reset1SidebarHtml = mockView.webview.html;
      const reset1FloatingHtml = panelHandle.webview.html;
      expect(reset1SidebarHtml).toContain(
        '<div id="root" data-window-mode="sidebar" data-reset-epoch="1"></div>',
      );
      expect(reset1FloatingHtml).toContain(
        '<div id="root" data-window-mode="floating" data-reset-epoch="1"></div>',
      );
      expect(extractCspNonce(reset1SidebarHtml)).not.toBeNull();
      expect(extractCspNonce(reset1SidebarHtml)).not.toBe(initialSidebarNonce);
      expect(extractCspNonce(reset1FloatingHtml)).not.toBeNull();
      expect(extractCspNonce(reset1FloatingHtml)).not.toBe(
        initialFloatingNonce,
      );

      // Listeners must NOT be duplicated across reloads
      expect(mockView.onDidReceiveMessage).toHaveBeenCalledTimes(1);
      expect(mockView.onDidDispose).toHaveBeenCalledTimes(1);
      expect(panelHandle.webview.onDidReceiveMessage).toHaveBeenCalledTimes(1);
      expect(panelHandle.panel.onDidDispose).toHaveBeenCalledTimes(1);

      // Preserves floatingAlwaysOnTop on reloaded floating webview's webview:ready
      panelHandle.webview.postMessage.mockClear();
      await panelHandle.emitMessage({ type: 'webview:ready' });
      expect(panelHandle.webview.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: true },
      });

      // Second hard reset increments epoch again
      await provider.resetForHardReset(settings);
      expect(mockView.webview.html).toContain('data-reset-epoch="2"');
      expect(panelHandle.webview.html).toContain('data-reset-epoch="2"');
    });

    it('invokes onHardResetRequested when webview sends action:hardReset', async () => {
      const onHardResetRequested = vi.fn(async () => undefined);
      const { provider } = createSidebarProvider({ onHardResetRequested });
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);

      await mockView.emitMessage({ type: 'action:hardReset' });
      expect(onHardResetRequested).toHaveBeenCalledTimes(1);

      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];
      await panelHandle.emitMessage({ type: 'action:hardReset' });
      expect(onHardResetRequested).toHaveBeenCalledTimes(2);
    });

    it('succeeds without active views or workspaceState while preserving in-memory selectedProvider and uiLayout and clearing transient state', async () => {
      const { provider, mdPreviewService, settings } = createSidebarProvider({
        omitWorkspaceState: true,
      });

      const customLayout: WorkspaceUiLayoutState = {
        activityFeedHeight: 280,
        mdPreviewHeight: 360,
        limitsCollapsed: true,
        activeChatCollapsed: false,
        alertsCollapsed: true,
        selectedProvider: 'claude',
      };
      await (
        provider as unknown as {
          handleWebviewMessage: (raw: unknown) => Promise<void>;
        }
      ).handleWebviewMessage({
        type: 'ui:updateLayout',
        payload: customLayout,
      });

      provider.applyPollerUpdate({
        connectionStatus: 'connected',
        connectionMessage: 'Connected',
        snapshot: null,
        limits: null,
        lastUpdatedIso: '2026-01-01T00:00:00.000Z',
      });
      provider.applyActivityUpdate({
        agentStatus: 'thinking',
        activities: [
          {
            id: 'act-2',
            kind: 'thinking',
            message: 'In-memory step',
            timestamp: 456,
          },
        ],
        activeChat: {
          usedTokens: 50,
          maxTokens: 100,
          percentage: 50,
          formattedUsage: '50 / 100',
          cascadeId: 'c-mem',
        },
        subagents: [],
        recentChats: [],
        pinnedCascadeId: 'c-mem',
      });

      await expect(
        provider.resetForHardReset(settings),
      ).resolves.toBeUndefined();

      expect(provider.getSelectedProvider()).toBe('claude');
      expect(mdPreviewService.initialize).toHaveBeenCalledTimes(1);
      expect(mdPreviewService.setWebviewUriResolver).toHaveBeenCalledWith(
        undefined,
      );

      // Resolving the sidebar view afterward shows clean transient state and preserved in-memory layout
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);
      await mockView.emitMessage({ type: 'webview:ready' });

      expect(mockView.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'state:update',
          payload: expect.objectContaining({
            connectionStatus: 'connecting',
            connectionMessage: 'Resetting AIStatus...',
            agentStatus: 'idle',
            selectedProvider: 'claude',
            uiLayout: customLayout,
            activities: [],
            activeChat: null,
            subagents: [],
            recentChats: [],
            pinnedCascadeId: null,
            lastUpdatedIso: null,
          }),
        }),
      );
    });

    it('catches rejected onHardResetRequested and logs it via onDebugLog', async () => {
      const logs: string[] = [];
      const onHardResetRequested = vi.fn(async () => {
        throw new Error('hard reset exploded');
      });
      const { provider } = createSidebarProvider({
        onHardResetRequested,
        onDebugLog: (msg) => logs.push(msg),
      });
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);

      await expect(
        mockView.emitMessage({ type: 'action:hardReset' }),
      ).resolves.toBeUndefined();

      expect(onHardResetRequested).toHaveBeenCalledTimes(1);
      expect(logs).toEqual(['Hard reset failed: hard reset exploded']);
    });
  });

  describe('aiStatus.hardReset command registration', () => {
    it('prompts with a modal confirmation and runs hard reset only when confirmed', async () => {
      const memento = createMockMemento();
      const context = {
        extensionUri: vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
        workspaceState: memento,
        subscriptions: [] as vscode.Disposable[],
      } as unknown as vscode.ExtensionContext;

      activate(context);

      const hardResetCmd = vscodeMocks.registeredCommands.get('aiStatus.hardReset');
      expect(hardResetCmd).toBeTypeOf('function');

      // User cancels modal
      vscodeMocks.showInformationMessage.mockResolvedValueOnce(undefined);
      await hardResetCmd?.();
      expect(vscodeMocks.showInformationMessage).toHaveBeenCalledWith(
        'AIStatus will perform a hard reset and reload its panel and listeners. Your AIStatus settings and Antigravity chats will not be lost — only the AIStatus extension will refresh.',
        { modal: true },
        'Confirm Hard Reset',
      );
      expect(vscodeMocks.createOutputChannel.mock.results[0].value.appendLine).not.toHaveBeenCalledWith(
        expect.stringContaining('Hard reset initiated'),
      );

      // User confirms modal
      vscodeMocks.showInformationMessage.mockResolvedValueOnce(
        'Confirm Hard Reset',
      );
      await hardResetCmd?.();
      expect(vscodeMocks.createOutputChannel.mock.results[0].value.appendLine).toHaveBeenCalledWith(
        expect.stringContaining('[AIStatus] Hard reset initiated (generation 1 -> 2)'),
      );
      expect(vscodeMocks.createOutputChannel.mock.results[0].value.appendLine).toHaveBeenCalledWith(
        expect.stringContaining('[AIStatus] Hard reset completed (generation 2)'),
      );

      for (const sub of context.subscriptions) {
        sub.dispose();
      }
    });
  });
});
