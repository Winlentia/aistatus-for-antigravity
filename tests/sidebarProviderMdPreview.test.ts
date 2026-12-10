import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import {
  createDefaultAlertSettings,
  createInitialMdPreviewState,
  type MdPreviewState,
  type RecentChatSummary,
  type SubagentActivitySummary,
} from '../src/shared/types';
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

  const executeCommand = vi.fn(async () => undefined);

  return {
    MockUri,
    workspaceState,
    executeCommand,
  };
});

vi.mock('vscode', () => ({
  Uri: vscodeMocks.MockUri,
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

function createMockMdPreviewService(initialState: MdPreviewState = createInitialMdPreviewState()) {
  let currentState = initialState;
  return {
    getState: vi.fn(() => currentState),
    setState(next: MdPreviewState) {
      currentState = next;
    },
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

describe('SidebarViewProvider MD Previewer integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it('configures localResourceRoots with dist/webview and active workspace folders and manages webview URI resolver lifecycle', () => {
    const mdPreviewService = createMockMdPreviewService();
    const provider = new SidebarViewProvider(
      vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
      {
        settingsService: createMockSettingsService(),
        mdPreviewService: mdPreviewService as unknown as MdPreviewService,
      },
    );

    const mockView = createMockWebviewView();
    provider.resolveWebviewView(mockView.view);

    const roots = mockView.webview.options.localResourceRoots?.map((r) => r.path);
    expect(roots).toEqual(['/ext/dist/webview', '/workspace/project-a']);
    expect(mdPreviewService.setWebviewUriResolver).toHaveBeenCalledTimes(1);
    expect(typeof mdPreviewService.setWebviewUriResolver.mock.calls[0]?.[0]).toBe('function');

    // Update workspace folders dynamically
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

    const updatedRoots = mockView.webview.options.localResourceRoots?.map((r) => r.path);
    expect(updatedRoots).toEqual([
      '/ext/dist/webview',
      '/workspace/project-a',
      '/workspace/project-b',
    ]);
    expect(mdPreviewService.handleWorkspaceFoldersChanged).toHaveBeenCalledTimes(1);

    // Dispose clears resolver
    mockView.emitDispose();
    expect(mdPreviewService.setWebviewUriResolver).toHaveBeenLastCalledWith(undefined);

    provider.dispose();
  });

  it('focuses sidebar view and pins file on pinPreviewFile', async () => {
    const mdPreviewService = createMockMdPreviewService();
    const provider = new SidebarViewProvider(
      vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
      {
        settingsService: createMockSettingsService(),
        mdPreviewService: mdPreviewService as unknown as MdPreviewService,
      },
    );

    const targetUri = vscodeMocks.MockUri.file('/workspace/project-a/README.md') as unknown as vscode.Uri;
    await provider.pinPreviewFile(targetUri);

    expect(vscodeMocks.executeCommand).toHaveBeenCalledWith(
      `${SidebarViewProvider.viewType}.focus`,
    );
    expect(mdPreviewService.pinFile).toHaveBeenCalledWith(targetUri);
    provider.dispose();
  });

  it('posts mdPreview:update on applyMdPreviewUpdate and routes all mdPreview:* webview messages', async () => {
    const initialReady: MdPreviewState = {
      ...createInitialMdPreviewState(),
      status: 'ready',
      fileName: 'README.md',
      relativePath: 'README.md',
      content: '# Hi',
      collapsed: false,
      scrollTop: 42,
    };
    const mdPreviewService = createMockMdPreviewService(initialReady);
    const provider = new SidebarViewProvider(
      vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
      {
        settingsService: createMockSettingsService(),
        mdPreviewService: mdPreviewService as unknown as MdPreviewService,
      },
    );

    const mockView = createMockWebviewView();
    provider.resolveWebviewView(mockView.view);

    await mockView.emitMessage({ type: 'webview:ready' });
    expect(mockView.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          mdPreview: initialReady,
        }),
      }),
    );

    const updatedPreview: MdPreviewState = {
      ...initialReady,
      content: '# Updated',
    };
    provider.applyMdPreviewUpdate(updatedPreview);
    expect(mockView.postMessage).toHaveBeenLastCalledWith({
      type: 'mdPreview:update',
      payload: updatedPreview,
    });

    await mockView.emitMessage({ type: 'mdPreview:selectFile' });
    expect(mdPreviewService.selectFile).toHaveBeenCalledTimes(1);

    await mockView.emitMessage({ type: 'mdPreview:clearFile' });
    expect(mdPreviewService.clearFile).toHaveBeenCalledTimes(1);

    await mockView.emitMessage({ type: 'mdPreview:openInEditor' });
    expect(mdPreviewService.openInEditor).toHaveBeenCalledTimes(1);

    await mockView.emitMessage({
      type: 'mdPreview:setCollapsed',
      payload: { collapsed: true },
    });
    expect(mdPreviewService.setCollapsed).toHaveBeenCalledWith(true);

    await mockView.emitMessage({
      type: 'mdPreview:setScrollTop',
      payload: { scrollTop: 180 },
    });
    expect(mdPreviewService.setScrollTop).toHaveBeenCalledWith(180);

    provider.dispose();
  });

  it('forwards valid chat:open messages to onOpenChatRequested and ignores malformed payloads', async () => {
    const onOpenChatRequested = vi.fn(async () => undefined);
    const provider = new SidebarViewProvider(
      vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
      {
        settingsService: createMockSettingsService(),
        mdPreviewService: createMockMdPreviewService() as unknown as MdPreviewService,
      },
    );
    provider.setOnOpenChatRequested(onOpenChatRequested);

    const mockView = createMockWebviewView();
    provider.resolveWebviewView(mockView.view);

    await mockView.emitMessage({
      type: 'chat:open',
      payload: { cascadeId: 'chat-ws-42' },
    });
    expect(onOpenChatRequested).toHaveBeenCalledWith('chat-ws-42');

    await mockView.emitMessage({ type: 'chat:open' });
    expect(onOpenChatRequested).toHaveBeenCalledWith(undefined);

    // Malformed whitespace cascadeId must be rejected by protocol guard
    onOpenChatRequested.mockClear();
    await mockView.emitMessage({
      type: 'chat:open',
      payload: { cascadeId: '   ' },
    });
    expect(onOpenChatRequested).not.toHaveBeenCalled();

    // Rejected handler promises must be swallowed cleanly
    provider.setOnOpenChatRequested(async () => {
      throw new Error('route failure');
    });
    await expect(
      mockView.emitMessage({ type: 'chat:open', payload: { cascadeId: 'chat-ws-42' } }),
    ).resolves.toBeUndefined();

    provider.dispose();
  });

  it('propagates subagents in applyActivityUpdate and disableFinishAlertOnSubagents in applySettings', () => {
    const provider = new SidebarViewProvider(
      vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
      {
        settingsService: createMockSettingsService(),
        mdPreviewService: createMockMdPreviewService() as unknown as MdPreviewService,
      },
    );

    const mockView = createMockWebviewView();
    provider.resolveWebviewView(mockView.view);

    const subagents: SubagentActivitySummary[] = [
      {
        id: 'sub-1',
        cascadeId: 'cascade-sub-1',
        parentCascadeId: 'cascade-root',
        role: 'Code Reviewer',
        status: 'thinking',
        currentStep: 'Inspecting diff',
        updatedAt: 1_700_000_000_000,
        matchesWorkspace: true,
        activities: [],
      },
    ];

    provider.applyActivityUpdate({
      agentStatus: 'thinking',
      activities: [],
      activeChat: null,
      subagents,
      recentChats: [],
      pinnedCascadeId: null,
    });

    expect(mockView.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          subagents,
        }),
      }),
    );

    mockView.postMessage.mockClear();
    provider.applySettings(
      createDefaultAlertSettings({ disableFinishAlertOnSubagents: true }),
    );
    expect(mockView.postMessage).toHaveBeenCalledTimes(1);
    expect(mockView.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          settings: expect.objectContaining({
            disableFinishAlertOnSubagents: true,
          }),
        }),
      }),
    );

    // Re-applying identical settings is a no-op
    mockView.postMessage.mockClear();
    provider.applySettings(
      createDefaultAlertSettings({ disableFinishAlertOnSubagents: true }),
    );
    expect(mockView.postMessage).not.toHaveBeenCalled();

    provider.dispose();
  });

  it('propagates recentChats and pinnedCascadeId and routes chat:refresh and chat:select messages', async () => {
    const onRefreshChatRequested = vi.fn(async () => undefined);
    const onSelectChatRequested = vi.fn(async () => undefined);

    const provider = new SidebarViewProvider(
      vscodeMocks.MockUri.file('/ext/aistatus-for-antigravity') as unknown as vscode.Uri,
      {
        settingsService: createMockSettingsService(),
        mdPreviewService: createMockMdPreviewService() as unknown as MdPreviewService,
      },
    );
    provider.setOnRefreshChatRequested(onRefreshChatRequested);
    provider.setOnSelectChatRequested(onSelectChatRequested);

    const mockView = createMockWebviewView();
    provider.resolveWebviewView(mockView.view);

    const recentChats: RecentChatSummary[] = [
      {
        cascadeId: 'chat-1',
        title: 'Refactor auth flow',
        status: 'thinking',
        updatedAt: 1_764_792_300_000,
        matchesWorkspace: true,
      },
      {
        cascadeId: 'chat-2',
        title: 'Fix sidebar spacing',
        status: 'idle',
        updatedAt: 1_764_792_000_000,
        matchesWorkspace: true,
      },
    ];

    provider.applyActivityUpdate({
      agentStatus: 'thinking',
      activities: [],
      activeChat: null,
      subagents: [],
      recentChats,
      pinnedCascadeId: 'chat-2',
    });

    expect(mockView.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          recentChats,
          pinnedCascadeId: 'chat-2',
        }),
      }),
    );

    await mockView.emitMessage({ type: 'chat:refresh' });
    expect(onRefreshChatRequested).toHaveBeenCalledTimes(1);

    await mockView.emitMessage({
      type: 'chat:select',
      payload: { cascadeId: 'chat-1' },
    });
    expect(onSelectChatRequested).toHaveBeenCalledWith('chat-1');

    await mockView.emitMessage({
      type: 'chat:select',
      payload: { cascadeId: null },
    });
    expect(onSelectChatRequested).toHaveBeenLastCalledWith(null);

    // Malformed chat:select messages must be ignored by protocol guard
    onSelectChatRequested.mockClear();
    await mockView.emitMessage({
      type: 'chat:select',
      payload: { cascadeId: '   ' },
    });
    await mockView.emitMessage({ type: 'chat:select' });
    expect(onSelectChatRequested).not.toHaveBeenCalled();

    provider.dispose();
  });

  it('propagates workspaceName on webview:ready and updates when workspace folders change', async () => {
    const provider = new SidebarViewProvider(
      vscodeMocks.MockUri.file('/ext') as unknown as vscode.Uri,
      {
        settingsService: createMockSettingsService(),
        mdPreviewService: createMockMdPreviewService() as unknown as MdPreviewService,
      },
    );

    const mockView = createMockWebviewView();
    provider.resolveWebviewView(mockView.view);

    await mockView.emitMessage({ type: 'webview:ready' });
    expect(mockView.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          workspaceName: 'project-a',
        }),
      }),
    );

    // Switching primary workspace folder updates and pushes state
    mockView.postMessage.mockClear();
    vscodeMocks.workspaceState.workspaceFolders = [
      {
        uri: vscodeMocks.MockUri.file('/workspace/project-renamed'),
        name: 'project-renamed',
        index: 0,
      },
    ];
    provider.updateWorkspaceFolders();
    expect(mockView.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          workspaceName: 'project-renamed',
        }),
      }),
    );

    // Closing all workspace folders resets workspaceName to null
    mockView.postMessage.mockClear();
    vscodeMocks.workspaceState.workspaceFolders = undefined;
    provider.updateWorkspaceFolders();
    expect(mockView.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          workspaceName: null,
        }),
      }),
    );

    // Toggling idleDisturbMode in settings is detected by areSettingsEqual and pushed to webview
    mockView.postMessage.mockClear();
    provider.applySettings({
      ...provider.getSettings(),
      idleDisturbMode: true,
    });
    expect(mockView.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'state:update',
        payload: expect.objectContaining({
          settings: expect.objectContaining({
            idleDisturbMode: true,
          }),
        }),
      }),
    );

    provider.dispose();
  });
});
