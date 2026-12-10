import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isWebviewToHostMessage } from '../src/shared/protocol';
import { createDefaultAlertSettings } from '../src/shared/types';

const vscodeMocks = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const configListeners = new Set<
    (event: { affectsConfiguration: (section: string) => boolean }) => void
  >();
  const updateCalls: Array<{ key: string; value: unknown; target: number }> = [];

  const getConfiguration = vi.fn(() => ({
    get: <T>(key: string): T | undefined => store.get(key) as T | undefined,
    inspect: (key: string) => ({
      key,
      globalValue: store.has(key) ? store.get(key) : undefined,
      workspaceValue: undefined,
      workspaceFolderValue: undefined,
    }),
    update: vi.fn(async (key: string, value: unknown, target: number) => {
      updateCalls.push({ key, value, target });
      store.set(key, value);
      for (const listener of configListeners) {
        listener({
          affectsConfiguration: (section: string) => section === 'aiStatus',
        });
      }
    }),
  }));

  const onDidChangeConfiguration = vi.fn(
    (
      listener: (event: { affectsConfiguration: (section: string) => boolean }) => void,
    ) => {
      configListeners.add(listener);
      return {
        dispose: () => {
          configListeners.delete(listener);
        },
      };
    },
  );

  return {
    store,
    configListeners,
    updateCalls,
    getConfiguration,
    onDidChangeConfiguration,
    ConfigurationTarget: {
      Global: 1,
      Workspace: 2,
      WorkspaceFolder: 3,
    },
  };
});

vi.mock('vscode', () => ({
  workspace: {
    getConfiguration: vscodeMocks.getConfiguration,
    onDidChangeConfiguration: vscodeMocks.onDidChangeConfiguration,
  },
  ConfigurationTarget: vscodeMocks.ConfigurationTarget,
}));

import {
  CONFIG_SECTION,
  SettingsService,
  normalizeExtensionSettings,
} from '../src/extension/services/settingsService';

describe('idleDisturbMode settings contract', () => {
  beforeEach(() => {
    vscodeMocks.store.clear();
    vscodeMocks.configListeners.clear();
    vscodeMocks.updateCalls.length = 0;
    vi.clearAllMocks();
  });

  it('defaults idleDisturbMode to false and supports overrides', () => {
    expect(createDefaultAlertSettings().idleDisturbMode).toBe(false);
    expect(
      createDefaultAlertSettings({ idleDisturbMode: true }).idleDisturbMode,
    ).toBe(true);
  });

  it('normalizes valid and invalid idleDisturbMode values against default or baseline', () => {
    expect(
      normalizeExtensionSettings({ idleDisturbMode: true }).idleDisturbMode,
    ).toBe(true);
    expect(
      normalizeExtensionSettings({ idleDisturbMode: false }).idleDisturbMode,
    ).toBe(false);

    const invalidDefault = normalizeExtensionSettings({
      idleDisturbMode: 'yes' as unknown as boolean,
    });
    expect(invalidDefault.idleDisturbMode).toBe(false);

    const baselineEnabled = createDefaultAlertSettings({ idleDisturbMode: true });
    expect(normalizeExtensionSettings({}, baselineEnabled).idleDisturbMode).toBe(
      true,
    );
    expect(
      normalizeExtensionSettings(
        { idleDisturbMode: 1 as unknown as boolean },
        baselineEnabled,
      ).idleDisturbMode,
    ).toBe(true);
  });

  it('reads, persists, and syncs idleDisturbMode via SettingsService', async () => {
    const defaultService = new SettingsService();
    expect(defaultService.getSettings().idleDisturbMode).toBe(false);
    defaultService.dispose();

    vscodeMocks.store.set('idleDisturbMode', true);
    const listener = vi.fn();
    const service = new SettingsService(listener);

    expect(vscodeMocks.getConfiguration).toHaveBeenCalledWith(CONFIG_SECTION);
    expect(service.getSettings().idleDisturbMode).toBe(true);

    const disabled = await service.updateSettings({ idleDisturbMode: false });
    expect(disabled.idleDisturbMode).toBe(false);
    expect(vscodeMocks.updateCalls).toEqual([
      {
        key: 'idleDisturbMode',
        value: false,
        target: vscodeMocks.ConfigurationTarget.Global,
      },
    ]);
    expect(vscodeMocks.store.get('idleDisturbMode')).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ idleDisturbMode: false }),
    );

    vscodeMocks.store.set('idleDisturbMode', true);
    for (const cb of vscodeMocks.configListeners) {
      cb({
        affectsConfiguration: (section: string) => section === CONFIG_SECTION,
      });
    }

    expect(service.getSettings().idleDisturbMode).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ idleDisturbMode: true }),
    );

    service.dispose();
  });

  it('validates idleDisturbMode in settings:update protocol messages', () => {
    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { idleDisturbMode: true },
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { idleDisturbMode: false },
      }),
    ).toBe(true);

    for (const invalidValue of ['true', 1, null, {}]) {
      expect(
        isWebviewToHostMessage({
          type: 'settings:update',
          payload: { idleDisturbMode: invalidValue },
        }),
      ).toBe(false);
    }
  });
});
