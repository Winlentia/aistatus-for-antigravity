import { beforeEach, describe, expect, it, vi } from 'vitest';

const vscodeMocks = vi.hoisted(() => {
  const configValues = new Map<string, unknown>();
  const updateMock = vi.fn(async (key: string, value: unknown) => {
    configValues.set(key, value);
  });
  const getMock = vi.fn((key: string) => configValues.get(key));
  const inspectMock = vi.fn((key: string) => ({
    globalValue: configValues.get(key),
    workspaceValue: undefined,
    workspaceFolderValue: undefined,
  }));

  let configChangeListener:
    | ((event: { affectsConfiguration: (section: string) => boolean }) => void)
    | undefined;

  const onDidChangeConfiguration = vi.fn((listener) => {
    configChangeListener = listener;
    return { dispose: vi.fn() };
  });

  const executeCommand = vi.fn();

  return {
    configValues,
    updateMock,
    getMock,
    inspectMock,
    onDidChangeConfiguration,
    executeCommand,
    triggerConfigChange(section: string) {
      configChangeListener?.({
        affectsConfiguration: (candidate: string) => candidate === section,
      });
    },
  };
});

vi.mock('vscode', () => ({
  ConfigurationTarget: {
    Global: 1,
  },
  Uri: {
    file: (fsPath: string) => ({ fsPath, toString: () => `file://${fsPath}` }),
    joinPath: (base: { fsPath: string }, ...segments: string[]) => ({
      fsPath: [base.fsPath, ...segments].join('/'),
      toString: () => `file://${[base.fsPath, ...segments].join('/')}`,
    }),
  },
  workspace: {
    workspaceFolders: [],
    getConfiguration: () => ({
      get: vscodeMocks.getMock,
      update: vscodeMocks.updateMock,
      inspect: vscodeMocks.inspectMock,
    }),
    onDidChangeConfiguration: vscodeMocks.onDidChangeConfiguration,
  },
  commands: {
    executeCommand: vscodeMocks.executeCommand,
  },
}));

import {
  CONFIG_SECTION,
  SettingsService,
  normalizeExtensionSettings,
} from '../src/extension/services/settingsService';
import { SidebarViewProvider } from '../src/extension/sidebarProvider';
import { createDefaultAlertSettings } from '../src/shared/types';
import type * as vscode from 'vscode';

describe('Phase 19: Status Bar Settings & Provider Sync Integration', () => {
  beforeEach(() => {
    vscodeMocks.configValues.clear();
    vscodeMocks.updateMock.mockClear();
    vscodeMocks.getMock.mockClear();
    vscodeMocks.inspectMock.mockClear();
    vscodeMocks.onDidChangeConfiguration.mockClear();
    vscodeMocks.executeCommand.mockClear();
  });

  describe('SettingsService statusBarShow* normalization and persistence', () => {
    it('defaults all 5 statusBarShow* settings to true and falls back cleanly on non-boolean values', () => {
      const defaults = normalizeExtensionSettings({});
      expect(defaults.statusBarShowConnection).toBe(true);
      expect(defaults.statusBarShowActivity).toBe(true);
      expect(defaults.statusBarShowContext).toBe(true);
      expect(defaults.statusBarShowQuota).toBe(true);
      expect(defaults.statusBarShowWorkspace).toBe(true);

      const normalized = normalizeExtensionSettings({
        statusBarShowConnection: 'yes' as unknown as boolean,
        statusBarShowActivity: false,
        statusBarShowContext: 0 as unknown as boolean,
        statusBarShowQuota: false,
        statusBarShowWorkspace: null as unknown as boolean,
      });

      expect(normalized.statusBarShowConnection).toBe(true);
      expect(normalized.statusBarShowActivity).toBe(false);
      expect(normalized.statusBarShowContext).toBe(true);
      expect(normalized.statusBarShowQuota).toBe(false);
      expect(normalized.statusBarShowWorkspace).toBe(true);
    });

    it('persists statusBarShow* updates to VS Code config and notifies listeners', async () => {
      const listener = vi.fn();
      const service = new SettingsService(listener);

      const updated = await service.updateSettings({
        statusBarShowWorkspace: false,
        statusBarShowContext: false,
      });

      expect(updated.statusBarShowWorkspace).toBe(false);
      expect(updated.statusBarShowContext).toBe(false);
      expect(updated.statusBarShowQuota).toBe(true);
      expect(vscodeMocks.updateMock).toHaveBeenCalledWith(
        'statusBarShowWorkspace',
        false,
        1,
      );
      expect(vscodeMocks.updateMock).toHaveBeenCalledWith(
        'statusBarShowContext',
        false,
        1,
      );
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0]?.[0]?.statusBarShowWorkspace).toBe(false);

      // External VS Code config change re-enabling workspace item
      vscodeMocks.configValues.set('statusBarShowWorkspace', true);
      vscodeMocks.triggerConfigChange(CONFIG_SECTION);

      expect(service.getSettings().statusBarShowWorkspace).toBe(true);
      expect(listener).toHaveBeenCalledTimes(2);
      service.dispose();
    });

    it('suppresses intermediate config-change echoes across overlapping updateSettings() calls', async () => {
      const resolvers: Array<() => void> = [];
      vscodeMocks.updateMock.mockImplementation(
        async (key: string, value: unknown) =>
          new Promise<void>((resolve) => {
            resolvers.push(() => {
              vscodeMocks.configValues.set(key, value);
              resolve();
            });
          }),
      );

      const listener = vi.fn();
      const service = new SettingsService(listener);

      const p1 = service.updateSettings({ statusBarShowConnection: false });
      const p2 = service.updateSettings({ statusBarShowQuota: false });

      // Finish call 1 while call 2 is still in-flight
      resolvers[0]?.();
      await p1;

      // Config echo fires before call 2 finishes; pendingUpdates > 0 must ignore it
      vscodeMocks.triggerConfigChange(CONFIG_SECTION);
      expect(service.getSettings().statusBarShowQuota).toBe(false);

      // Finish call 2
      resolvers[1]?.();
      await p2;

      expect(service.getSettings().statusBarShowConnection).toBe(false);
      expect(service.getSettings().statusBarShowQuota).toBe(false);
      service.dispose();
    });
  });

  describe('SidebarViewProvider provider sync and status bar settings diffing', () => {
    function createMockWebviewView() {
      let messageHandler: ((raw: unknown) => void) | undefined;
      const postMessage = vi.fn(async () => true);

      const webviewView = {
        webview: {
          options: {},
          html: '',
          cspSource: 'vscode-webview:',
          asWebviewUri: (uri: vscode.Uri) => uri,
          postMessage,
          onDidReceiveMessage: vi.fn((cb: (raw: unknown) => void) => {
            messageHandler = cb;
            return { dispose: vi.fn() };
          }),
        },
        onDidDispose: vi.fn(() => ({ dispose: vi.fn() })),
      } as unknown as vscode.WebviewView;

      return {
        webviewView,
        postMessage,
        sendMessage: (msg: unknown) => messageHandler?.(msg),
      };
    }

    it('fires onProviderChanged only when selectedProvider actually changes', () => {
      const onProviderChanged = vi.fn();
      const provider = new SidebarViewProvider(
        { fsPath: '/ext', toString: () => 'file:///ext' } as vscode.Uri,
        { onProviderChanged },
      );

      expect(provider.getSelectedProvider()).toBe('gemini');

      const { webviewView, sendMessage } = createMockWebviewView();
      provider.resolveWebviewView(webviewView);

      // Selecting already-active provider should not fire callback
      sendMessage({ type: 'provider:select', payload: { provider: 'gemini' } });
      expect(onProviderChanged).not.toHaveBeenCalled();

      // Switching to claude fires callback once
      sendMessage({ type: 'provider:select', payload: { provider: 'claude' } });
      expect(provider.getSelectedProvider()).toBe('claude');
      expect(onProviderChanged).toHaveBeenCalledTimes(1);
      expect(onProviderChanged).toHaveBeenCalledWith('claude');

      // Selecting claude again does not refire
      sendMessage({ type: 'provider:select', payload: { provider: 'claude' } });
      expect(onProviderChanged).toHaveBeenCalledTimes(1);

      provider.dispose();
    });

    it('pushes updated state when any statusBarShow* setting changes via applySettings', () => {
      const provider = new SidebarViewProvider(
        { fsPath: '/ext', toString: () => 'file:///ext' } as vscode.Uri,
      );
      const { webviewView, postMessage } = createMockWebviewView();
      provider.resolveWebviewView(webviewView);
      postMessage.mockClear();

      const defaults = createDefaultAlertSettings();
      // Identical settings should be a no-op
      provider.applySettings(defaults);
      expect(postMessage).not.toHaveBeenCalled();

      // Toggling a single statusBarShow* key should push state
      provider.applySettings({
        ...defaults,
        statusBarShowQuota: false,
      });
      expect(postMessage).toHaveBeenCalledTimes(1);
      expect(provider.getSettings().statusBarShowQuota).toBe(false);

      provider.dispose();
    });
  });
});
