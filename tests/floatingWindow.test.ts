import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type * as vscode from 'vscode';
import {
  createDefaultAlertSettings,
  createInitialMdPreviewState,
  type MdPreviewState,
} from '../src/shared/types';
import {
  isHostToWebviewMessage,
  isWebviewToHostMessage,
  isWindowMode,
} from '../src/shared/protocol';
import type { MdPreviewService } from '../src/extension/services/mdPreviewService';
import type { SettingsService } from '../src/extension/services/settingsService';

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
  const createdPanels: MockWebviewPanelHandle[] = [];

  const createWebviewPanel = vi.fn(
    (
      viewType: string,
      title: string,
      showOptions: unknown,
      options: vscode.WebviewPanelOptions & vscode.WebviewOptions,
    ) => {
      let messageHandler: ((raw: unknown) => void) | undefined;
      let disposeHandler: (() => void) | undefined;
      const postMessage = vi.fn(async () => true);
      const reveal = vi.fn();
      const asWebviewUri = vi.fn((uri: vscode.Uri) =>
        MockUri.file(`/webview${uri.path}`),
      );

      const webview = {
        options: { ...options } as vscode.WebviewOptions,
        html: '',
        cspSource: 'vscode-webview:',
        postMessage,
        asWebviewUri,
        onDidReceiveMessage: vi.fn((cb: (raw: unknown) => void) => {
          messageHandler = cb;
          return { dispose: vi.fn() };
        }),
      };

      const emitDispose = () => {
        disposeHandler?.();
      };

      const dispose = vi.fn(() => {
        emitDispose();
      });

      const panel = {
        viewType,
        title,
        webview,
        options,
        iconPath: undefined as unknown,
        reveal,
        dispose,
        onDidDispose: vi.fn((cb: () => void) => {
          disposeHandler = cb;
          return { dispose: vi.fn() };
        }),
      } as unknown as vscode.WebviewPanel;

      const handle: MockWebviewPanelHandle = {
        panel,
        webview,
        postMessage,
        reveal,
        dispose,
        emitMessage: async (msg: unknown) => {
          messageHandler?.(msg);
          await Promise.resolve();
          await Promise.resolve();
        },
        emitDispose,
        viewType,
        title,
        showOptions,
        options,
      };
      createdPanels.push(handle);
      return panel;
    },
  );

  return {
    MockUri,
    workspaceState,
    executeCommand,
    createWebviewPanel,
    createdPanels,
  };
});

vi.mock('vscode', () => ({
  Uri: vscodeMocks.MockUri,
  ViewColumn: {
    Active: -1,
    Beside: -2,
    One: 1,
  },
  window: {
    createWebviewPanel: vscodeMocks.createWebviewPanel,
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
  },
  commands: {
    executeCommand: vscodeMocks.executeCommand,
  },
  ConfigurationTarget: {
    Global: 1,
    Workspace: 2,
  },
}));

import { SidebarViewProvider } from '../src/extension/sidebarProvider';

interface MockWebviewPanelHandle {
  panel: vscode.WebviewPanel;
  webview: {
    options: vscode.WebviewOptions;
    html: string;
    cspSource: string;
    postMessage: Mock;
    asWebviewUri: Mock;
    onDidReceiveMessage: Mock;
  };
  postMessage: Mock;
  reveal: Mock;
  dispose: Mock;
  emitMessage: (msg: unknown) => Promise<void>;
  emitDispose: () => void;
  viewType: string;
  title: string;
  showOptions: unknown;
  options: vscode.WebviewPanelOptions & vscode.WebviewOptions;
}

function createMockSettingsService(): SettingsService {
  const defaultSettings = createDefaultAlertSettings();

  return {
    getSettings: vi.fn(() => ({ ...defaultSettings })),
    syncFromConfig: vi.fn(() => ({ ...defaultSettings })),
    updateSettings: vi.fn(async (patch: Record<string, unknown>) => ({
      ...defaultSettings,
      ...patch,
    })),
    dispose: vi.fn(),
  } as unknown as SettingsService;
}

function createMockMdPreviewService(
  initialState: MdPreviewState = createInitialMdPreviewState(),
) {
  const currentState = initialState;
  return {
    getState: vi.fn(() => currentState),
    initialize: vi.fn(async () => currentState),
    selectFile: vi.fn(async () => currentState),
    pinFile: vi.fn(async () => currentState),
    clearFile: vi.fn(async () => currentState),
    openInEditor: vi.fn(async () => undefined),
    setCollapsed: vi.fn(async () => undefined),
    setScrollTop: vi.fn(async () => undefined),
    setWebviewUriResolver: vi.fn(),
    handleWorkspaceFoldersChanged: vi.fn(async () => undefined),
    dispose: vi.fn(),
  };
}

function createMockWebviewView() {
  let messageHandler: ((raw: unknown) => void) | undefined;
  let disposeHandler: (() => void) | undefined;
  const postMessage = vi.fn(async () => true);
  const asWebviewUri = vi.fn((uri: vscode.Uri) =>
    vscodeMocks.MockUri.file(`/webview${uri.path}`),
  );

  const webview = {
    options: {} as vscode.WebviewOptions,
    html: '',
    cspSource: 'vscode-webview:',
    postMessage,
    asWebviewUri,
    onDidReceiveMessage: vi.fn((cb: (raw: unknown) => void) => {
      messageHandler = cb;
      return { dispose: vi.fn() };
    }),
  };

  const view = {
    webview,
    onDidDispose: vi.fn((cb: () => void) => {
      disposeHandler = cb;
      return { dispose: vi.fn() };
    }),
  } as unknown as vscode.WebviewView;

  return {
    view,
    webview,
    postMessage,
    asWebviewUri,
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

function createProvider(options?: {
  onDebugLog?: (message: string) => void;
  mdPreviewService?: ReturnType<typeof createMockMdPreviewService>;
}) {
  const mdPreviewService = options?.mdPreviewService ?? createMockMdPreviewService();
  const provider = new SidebarViewProvider(
    vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
    {
      settingsService: createMockSettingsService(),
      mdPreviewService: mdPreviewService as unknown as MdPreviewService,
      onDebugLog: options?.onDebugLog,
    },
  );
  return { provider, mdPreviewService };
}

describe('Phase 21 Floating Window protocol & extension host', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vscodeMocks.createdPanels.length = 0;
    vscodeMocks.executeCommand.mockImplementation(async () => undefined);
    vscodeMocks.workspaceState.workspaceFolders = [
      {
        uri: vscodeMocks.MockUri.file('/workspace/project-a'),
        name: 'project-a',
        index: 0,
      },
    ];
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('protocol validation', () => {
    it('validates WindowMode values', () => {
      expect(isWindowMode('sidebar')).toBe(true);
      expect(isWindowMode('floating')).toBe(true);
      expect(isWindowMode('modal')).toBe(false);
      expect(isWindowMode(undefined)).toBe(false);
    });

    it('validates window:context host-to-webview messages', () => {
      expect(
        isHostToWebviewMessage({
          type: 'window:context',
          payload: { mode: 'sidebar', alwaysOnTop: false },
        }),
      ).toBe(true);
      expect(
        isHostToWebviewMessage({
          type: 'window:context',
          payload: { mode: 'floating', alwaysOnTop: true },
        }),
      ).toBe(true);

      expect(
        isHostToWebviewMessage({
          type: 'window:context',
          payload: { mode: 'popup', alwaysOnTop: true },
        }),
      ).toBe(false);
      expect(
        isHostToWebviewMessage({
          type: 'window:context',
          payload: { mode: 'floating', alwaysOnTop: 'yes' },
        }),
      ).toBe(false);
      expect(isHostToWebviewMessage({ type: 'window:context' })).toBe(false);
    });

    it('validates window:popOut and window:toggleAlwaysOnTop webview-to-host messages', () => {
      expect(isWebviewToHostMessage({ type: 'window:popOut' })).toBe(true);
      expect(isWebviewToHostMessage({ type: 'window:toggleAlwaysOnTop' })).toBe(
        true,
      );
      expect(
        isWebviewToHostMessage({
          type: 'window:toggleAlwaysOnTop',
          payload: {},
        }),
      ).toBe(true);
      expect(
        isWebviewToHostMessage({
          type: 'window:toggleAlwaysOnTop',
          payload: { enabled: true },
        }),
      ).toBe(true);
      expect(
        isWebviewToHostMessage({
          type: 'window:toggleAlwaysOnTop',
          payload: { enabled: false },
        }),
      ).toBe(true);

      expect(
        isWebviewToHostMessage({
          type: 'window:toggleAlwaysOnTop',
          payload: { enabled: 'true' },
        }),
      ).toBe(false);
      expect(
        isWebviewToHostMessage({
          type: 'window:toggleAlwaysOnTop',
          payload: [],
        }),
      ).toBe(false);
    });
  });

  describe('manifest registration', () => {
    it('contributes aiStatus.openFloatingWindow command in package.json', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const pkgPath = path.resolve(process.cwd(), 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        contributes?: {
          commands?: Array<{ command: string; title: string; category: string }>;
        };
      };

      expect(pkg.contributes?.commands).toContainEqual({
        command: 'aiStatus.openFloatingWindow',
        title: 'Open Floating Window',
        category: 'AIStatus for Antigravity',
      });
    });
  });

  describe('floating window lifecycle & singleton behavior', () => {
    it('creates a floating WebviewPanel with data-window-mode="floating", moves it to a new window, enables always-on-top, and posts window:context', async () => {
      const { provider } = createProvider();
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);

      expect(mockView.webview.html).toContain(
        '<div id="root" data-window-mode="sidebar"></div>',
      );

      const callOrder: string[] = [];
      vscodeMocks.executeCommand.mockImplementation(async (cmd: string) => {
        callOrder.push(`cmd:${cmd}`);
        return undefined;
      });

      await provider.openFloatingWindow();

      expect(vscodeMocks.createWebviewPanel).toHaveBeenCalledTimes(1);
      const panelHandle = vscodeMocks.createdPanels[0];
      expect(panelHandle.viewType).toBe(SidebarViewProvider.floatingViewType);
      expect(panelHandle.title).toBe('AIStatus');
      expect(panelHandle.showOptions).toBe(-1); // ViewColumn.Active
      expect(panelHandle.options).toEqual(
        expect.objectContaining({
          enableScripts: true,
          retainContextWhenHidden: true,
        }),
      );
      expect((panelHandle.panel.iconPath as { path: string }).path).toBe(
        '/ext/media/icon.png',
      );
      expect(panelHandle.webview.html).toContain(
        '<div id="root" data-window-mode="floating"></div>',
      );

      expect(panelHandle.reveal).toHaveBeenCalledWith(undefined, false);
      expect(callOrder).toEqual([
        'cmd:workbench.action.moveEditorToNewWindow',
        'cmd:workbench.action.enableWindowAlwaysOnTop',
      ]);
      expect(
        panelHandle.reveal.mock.invocationCallOrder[0],
      ).toBeLessThan(vscodeMocks.executeCommand.mock.invocationCallOrder[0]);

      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: true },
      });

      provider.dispose();
    });

    it('opens floating window when sidebar webview emits window:popOut', async () => {
      const { provider } = createProvider();
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);

      await mockView.emitMessage({ type: 'window:popOut' });

      expect(vscodeMocks.createWebviewPanel).toHaveBeenCalledTimes(1);
      expect(vscodeMocks.createdPanels[0].postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: true },
      });

      provider.dispose();
    });

    it('enforces singleton behavior on repeated or concurrent openFloatingWindow calls and recreates after dispose', async () => {
      const { provider } = createProvider();

      let resolveMove: (() => void) | undefined;
      vscodeMocks.executeCommand.mockImplementation(
        (cmd: string) =>
          new Promise<undefined>((resolve) => {
            if (cmd === 'workbench.action.moveEditorToNewWindow') {
              resolveMove = () => resolve(undefined);
              return;
            }
            resolve(undefined);
          }),
      );

      const firstOpen = provider.openFloatingWindow();
      // Concurrent second click while first open is still awaiting moveEditorToNewWindow
      await provider.openFloatingWindow();

      expect(vscodeMocks.createWebviewPanel).toHaveBeenCalledTimes(1);
      const firstHandle = vscodeMocks.createdPanels[0];
      expect(firstHandle.reveal).toHaveBeenCalledTimes(2);

      resolveMove?.();
      await firstOpen;

      // Subsequent click after open completes also just reveals existing panel
      await provider.openFloatingWindow();
      expect(vscodeMocks.createWebviewPanel).toHaveBeenCalledTimes(1);
      expect(firstHandle.reveal).toHaveBeenCalledTimes(3);
      expect(vscodeMocks.executeCommand).toHaveBeenCalledTimes(2);

      // Disposing allows creating a fresh floating panel
      firstHandle.emitDispose();
      vscodeMocks.executeCommand.mockImplementation(async () => undefined);
      await provider.openFloatingWindow();
      expect(vscodeMocks.createWebviewPanel).toHaveBeenCalledTimes(2);

      provider.dispose();
    });

    it('handles command rejections gracefully and logs via onDebugLog', async () => {
      const onDebugLog = vi.fn();
      const { provider } = createProvider({ onDebugLog });

      vscodeMocks.executeCommand.mockImplementation(async (cmd: string) => {
        if (cmd === 'workbench.action.moveEditorToNewWindow') {
          throw new Error('move unsupported');
        }
        if (cmd === 'workbench.action.enableWindowAlwaysOnTop') {
          throw new Error('alwaysOnTop unsupported');
        }
        return undefined;
      });

      await expect(provider.openFloatingWindow()).resolves.toBeUndefined();

      expect(onDebugLog).toHaveBeenCalledWith(
        expect.stringContaining('Floating window move failed: move unsupported'),
      );
      expect(onDebugLog).toHaveBeenCalledWith(
        expect.stringContaining('Always-on-top enable failed: alwaysOnTop unsupported'),
      );

      const panelHandle = vscodeMocks.createdPanels[0];
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: false },
      });

      provider.dispose();
    });

    it('aborts cleanly without posting context if floating panel is disposed mid-await', async () => {
      const { provider } = createProvider();

      vscodeMocks.executeCommand.mockImplementation(async (cmd: string) => {
        if (cmd === 'workbench.action.moveEditorToNewWindow') {
          vscodeMocks.createdPanels[0].emitDispose();
        }
        return undefined;
      });

      await provider.openFloatingWindow();

      expect(vscodeMocks.executeCommand).toHaveBeenCalledTimes(1);
      expect(vscodeMocks.createdPanels[0].postMessage).not.toHaveBeenCalled();

      provider.dispose();
    });
  });

  describe('always-on-top toggling', () => {
    it('toggles always-on-top state via toggleFloatingAlwaysOnTop and window:toggleAlwaysOnTop messages', async () => {
      const { provider } = createProvider();

      // Safe no-op when no floating panel is open
      await expect(provider.toggleFloatingAlwaysOnTop()).resolves.toBeUndefined();
      expect(vscodeMocks.executeCommand).not.toHaveBeenCalled();

      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];
      panelHandle.postMessage.mockClear();
      panelHandle.reveal.mockClear();
      vscodeMocks.executeCommand.mockClear();

      // Toggle without desired argument flips true -> false
      await provider.toggleFloatingAlwaysOnTop();
      expect(panelHandle.reveal).toHaveBeenCalledWith(undefined, false);
      expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
        'workbench.action.disableWindowAlwaysOnTop',
      );
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: false },
      });

      // Explicit webview message turns it back on
      panelHandle.postMessage.mockClear();
      vscodeMocks.executeCommand.mockClear();
      await panelHandle.emitMessage({
        type: 'window:toggleAlwaysOnTop',
        payload: { enabled: true },
      });
      expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
        'workbench.action.enableWindowAlwaysOnTop',
      );
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: true },
      });

      provider.dispose();
    });

    it('preserves accurate alwaysOnTop state and re-posts window:context when toggle command rejects', async () => {
      const onDebugLog = vi.fn();
      const { provider } = createProvider({ onDebugLog });

      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];
      panelHandle.postMessage.mockClear();

      vscodeMocks.executeCommand.mockRejectedValueOnce(new Error('toggle failed'));

      await provider.toggleFloatingAlwaysOnTop(false);

      expect(onDebugLog).toHaveBeenCalledWith(
        expect.stringContaining('Always-on-top toggle failed: toggle failed'),
      );
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: true },
      });

      provider.dispose();
    });
  });

  describe('multi-webview sync, settings, and sound deduplication', () => {
    it('broadcasts state:update and mdPreview:update to both sidebar and floating panel', async () => {
      const { provider } = createProvider();
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);
      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];

      mockView.postMessage.mockClear();
      panelHandle.postMessage.mockClear();

      provider.applyActivityUpdate({
        agentStatus: 'thinking',
        activities: [],
        activeChat: null,
        subagents: [],
        recentChats: [],
        pinnedCascadeId: null,
      });

      expect(mockView.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'state:update' }),
      );
      expect(panelHandle.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'state:update' }),
      );

      mockView.postMessage.mockClear();
      panelHandle.postMessage.mockClear();

      const updatedPreview: MdPreviewState = {
        ...createInitialMdPreviewState(),
        status: 'ready',
        fileName: 'PLAN.md',
        relativePath: 'PLAN.md',
        content: '# Plan',
      };
      provider.applyMdPreviewUpdate(updatedPreview);

      expect(mockView.postMessage).toHaveBeenCalledWith({
        type: 'mdPreview:update',
        payload: updatedPreview,
      });
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'mdPreview:update',
        payload: updatedPreview,
      });

      provider.dispose();
    });

    it('sends state:update and window:context only to the webview that sent webview:ready', async () => {
      const { provider } = createProvider();
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);
      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];

      mockView.postMessage.mockClear();
      panelHandle.postMessage.mockClear();

      await mockView.emitMessage({ type: 'webview:ready' });
      expect(mockView.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'state:update' }),
      );
      expect(mockView.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      });
      expect(panelHandle.postMessage).not.toHaveBeenCalled();

      mockView.postMessage.mockClear();
      panelHandle.postMessage.mockClear();

      await panelHandle.emitMessage({ type: 'webview:ready' });
      expect(panelHandle.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'state:update' }),
      );
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: true },
      });
      expect(mockView.postMessage).not.toHaveBeenCalled();

      provider.dispose();
    });

    it('routes sound:play to only ONE webview so chimes never double-play', async () => {
      const { provider } = createProvider();
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);
      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];

      mockView.postMessage.mockClear();
      panelHandle.postMessage.mockClear();

      // Both open -> sidebar only
      provider.playAlertSound('chime-subtle', 'task-complete');
      expect(mockView.postMessage).toHaveBeenCalledTimes(1);
      expect(mockView.postMessage).toHaveBeenCalledWith({
        type: 'sound:play',
        payload: { preset: 'chime-subtle', reason: 'task-complete' },
      });
      expect(panelHandle.postMessage).not.toHaveBeenCalled();

      // Sidebar disposed -> falls back to floating panel
      mockView.emitDispose();
      mockView.postMessage.mockClear();
      panelHandle.postMessage.mockClear();

      provider.playAlertSound('ping-crisp', 'needs-input');
      expect(mockView.postMessage).not.toHaveBeenCalled();
      expect(panelHandle.postMessage).toHaveBeenCalledTimes(1);
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'sound:play',
        payload: { preset: 'ping-crisp', reason: 'needs-input' },
      });

      provider.dispose();
    });

    it('falls back openInPanelSettings to the floating panel when sidebar is not resolved', async () => {
      const { provider } = createProvider();
      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];
      panelHandle.postMessage.mockClear();
      panelHandle.reveal.mockClear();

      provider.openInPanelSettings();

      expect(panelHandle.reveal).toHaveBeenCalledWith(undefined, false);
      expect(panelHandle.postMessage).toHaveBeenCalledWith({
        type: 'ui:openSettings',
      });

      provider.dispose();
    });
  });

  describe('workspace folder sync, URI resolver handoff, and disposal', () => {
    it('syncs localResourceRoots on both sidebar and floating panel on updateWorkspaceFolders', async () => {
      const { provider } = createProvider();
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);
      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];

      vscodeMocks.workspaceState.workspaceFolders = [
        {
          uri: vscodeMocks.MockUri.file('/workspace/project-a'),
          name: 'project-a',
          index: 0,
        },
        {
          uri: vscodeMocks.MockUri.file('/workspace/project-b'),
          name: 'project-b',
          index: 1,
        },
      ];

      provider.updateWorkspaceFolders();

      const expectedRoots = [
        '/ext/dist/webview',
        '/workspace/project-a',
        '/workspace/project-b',
      ];
      expect(
        mockView.webview.options.localResourceRoots?.map((r) => r.path),
      ).toEqual(expectedRoots);
      expect(
        panelHandle.webview.options.localResourceRoots?.map((r) => r.path),
      ).toEqual(expectedRoots);

      provider.dispose();
    });

    it('hands off mdPreviewService URI resolver cleanly between sidebar and floating panel and disposes panel on provider.dispose()', async () => {
      const mdPreviewService = createMockMdPreviewService();
      const { provider } = createProvider({ mdPreviewService });

      // Opening floating panel without sidebar binds resolver to floating panel
      await provider.openFloatingWindow();
      const panelHandle = vscodeMocks.createdPanels[0];
      expect(mdPreviewService.setWebviewUriResolver).toHaveBeenCalledTimes(1);

      const sampleUri = vscodeMocks.MockUri.file(
        '/workspace/project-a/img.png',
      ) as unknown as vscode.Uri;
      const resolverForFloating = mdPreviewService.setWebviewUriResolver.mock.calls[0]?.[0] as (
        uri: vscode.Uri,
      ) => vscode.Uri;
      resolverForFloating(sampleUri);
      expect(panelHandle.webview.asWebviewUri).toHaveBeenCalledWith(sampleUri);

      // Resolving sidebar switches resolver to sidebar
      const mockView = createMockWebviewView();
      provider.resolveWebviewView(mockView.view);
      expect(mdPreviewService.setWebviewUriResolver).toHaveBeenCalledTimes(2);
      const resolverForSidebar = mdPreviewService.setWebviewUriResolver.mock.calls[1]?.[0] as (
        uri: vscode.Uri,
      ) => vscode.Uri;
      resolverForSidebar(sampleUri);
      expect(mockView.asWebviewUri).toHaveBeenCalledWith(sampleUri);

      // Disposing sidebar falls back to floating panel instead of undefined
      panelHandle.webview.asWebviewUri.mockClear();
      mockView.emitDispose();
      expect(mdPreviewService.setWebviewUriResolver).toHaveBeenCalledTimes(3);
      const fallbackResolver = mdPreviewService.setWebviewUriResolver.mock.calls[2]?.[0] as (
        uri: vscode.Uri,
      ) => vscode.Uri;
      expect(typeof fallbackResolver).toBe('function');
      fallbackResolver(sampleUri);
      expect(panelHandle.webview.asWebviewUri).toHaveBeenCalledWith(sampleUri);

      // Disposing floating panel sets resolver to undefined
      panelHandle.emitDispose();
      expect(mdPreviewService.setWebviewUriResolver).toHaveBeenLastCalledWith(
        undefined,
      );

      // Opening another floating panel then disposing provider disposes the panel
      await provider.openFloatingWindow();
      const secondPanel = vscodeMocks.createdPanels[1];
      provider.dispose();
      expect(secondPanel.dispose).toHaveBeenCalledTimes(1);
    });
  });
});
