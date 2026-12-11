import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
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
  WORKSPACE_SETTINGS_STORAGE_KEY,
  normalizeExtensionSettings,
} from '../src/extension/services/settingsService';

function createMockMemento(initial?: Record<string, unknown>): {
  memento: vscode.Memento;
  storage: Map<string, unknown>;
  updateSpy: ReturnType<typeof vi.fn>;
} {
  const storage = new Map<string, unknown>(
    initial ? Object.entries(initial) : undefined,
  );
  const updateSpy = vi.fn(async (key: string, value: unknown) => {
    if (value === undefined) {
      storage.delete(key);
    } else {
      storage.set(key, value);
    }
  });
  const memento = {
    keys: () => Array.from(storage.keys()),
    get: <T>(key: string, defaultValue?: T): T =>
      (storage.has(key) ? storage.get(key) : defaultValue) as T,
    update: updateSpy,
  } as unknown as vscode.Memento;
  return { memento, storage, updateSpy };
}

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

describe('workspace-scoped persistence via workspaceState', () => {
  beforeEach(() => {
    vscodeMocks.store.clear();
    vscodeMocks.configListeners.clear();
    vscodeMocks.updateCalls.length = 0;
    vi.clearAllMocks();
  });

  it('inherits global VS Code aiStatus.* defaults for a fresh workspace', () => {
    vscodeMocks.store.set('pollingIntervalSec', 60);
    vscodeMocks.store.set('themeMode', 'dark');
    vscodeMocks.store.set('idleDisturbMode', true);

    const { memento } = createMockMemento();
    const service = new SettingsService({ workspaceState: memento });

    const settings = service.getSettings();
    expect(settings.pollingIntervalSec).toBe(60);
    expect(settings.themeMode).toBe('dark');
    expect(settings.idleDisturbMode).toBe(true);
    expect(settings.soundPreset).toBe('chime-subtle');

    service.dispose();
  });

  it('persists updateSettings() to workspaceState without calling config.update()', async () => {
    const { memento, storage, updateSpy } = createMockMemento();
    const onDidChange = vi.fn();
    const service = new SettingsService({
      workspaceState: memento,
      onDidChange,
    });

    const updated = await service.updateSettings({
      themeMode: 'light',
      pollingIntervalSec: 45,
      quotaWarningThresholdPct: 75,
    });

    expect(updated.themeMode).toBe('light');
    expect(updated.pollingIntervalSec).toBe(45);
    expect(updated.quotaWarningThreshold).toBe(25);
    expect(updated.quotaWarningThresholdPct).toBe(75);

    expect(vscodeMocks.updateCalls).toEqual([]);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(
      WORKSPACE_SETTINGS_STORAGE_KEY,
      expect.objectContaining({
        themeMode: 'light',
        pollingIntervalSec: 45,
        quotaWarningThreshold: 25,
        quotaWarningThresholdPct: 75,
      }),
    );
    expect(storage.get(WORKSPACE_SETTINGS_STORAGE_KEY)).toEqual(
      expect.objectContaining({
        themeMode: 'light',
        pollingIntervalSec: 45,
      }),
    );
    expect(onDidChange).toHaveBeenCalledTimes(1);
    expect(onDidChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        themeMode: 'light',
        pollingIntervalSec: 45,
      }),
    );

    service.dispose();
  });

  it('isolates settings across separate workspaces and restores overrides on reload', async () => {
    vscodeMocks.store.set('pollingIntervalSec', 30);
    vscodeMocks.store.set('themeMode', 'auto');

    const wsA = createMockMemento();
    const wsB = createMockMemento();

    const serviceA = new SettingsService({ workspaceState: wsA.memento });
    const serviceB = new SettingsService({ workspaceState: wsB.memento });

    await serviceA.updateSettings({
      themeMode: 'dark',
      soundAlerts: false,
      idleDisturbMode: true,
    });

    expect(serviceA.getSettings().themeMode).toBe('dark');
    expect(serviceA.getSettings().soundAlerts).toBe(false);
    expect(serviceA.getSettings().idleDisturbMode).toBe(true);

    // Workspace B remains untouched and keeps global defaults
    expect(serviceB.getSettings().themeMode).toBe('auto');
    expect(serviceB.getSettings().soundAlerts).toBe(true);
    expect(serviceB.getSettings().idleDisturbMode).toBe(false);
    expect(wsB.storage.has(WORKSPACE_SETTINGS_STORAGE_KEY)).toBe(false);

    serviceA.dispose();
    serviceB.dispose();

    // Update a non-overridden global default before reloading Workspace A
    vscodeMocks.store.set('pollingIntervalSec', 90);
    vscodeMocks.store.set('themeMode', 'light');

    const reloadedA = new SettingsService({ workspaceState: wsA.memento });
    expect(reloadedA.getSettings().themeMode).toBe('dark');
    expect(reloadedA.getSettings().soundAlerts).toBe(false);
    expect(reloadedA.getSettings().idleDisturbMode).toBe(true);
    expect(reloadedA.getSettings().pollingIntervalSec).toBe(90);

    reloadedA.dispose();
  });

  it('updates non-overridden settings on global config change while keeping workspace overrides pinned', async () => {
    vscodeMocks.store.set('pollingIntervalSec', 30);
    vscodeMocks.store.set('themeMode', 'auto');

    const ws = createMockMemento();
    const listener = vi.fn();
    const service = new SettingsService({
      workspaceState: ws.memento,
      onDidChange: listener,
    });

    await service.updateSettings({ themeMode: 'dark' });
    listener.mockClear();

    // Global change to an overridden key should not alter workspace-overridden value
    vscodeMocks.store.set('themeMode', 'light');
    for (const cb of vscodeMocks.configListeners) {
      cb({ affectsConfiguration: (section: string) => section === CONFIG_SECTION });
    }
    expect(service.getSettings().themeMode).toBe('dark');
    expect(listener).not.toHaveBeenCalled();

    // Global change to a non-overridden key should propagate
    vscodeMocks.store.set('pollingIntervalSec', 120);
    for (const cb of vscodeMocks.configListeners) {
      cb({ affectsConfiguration: (section: string) => section === CONFIG_SECTION });
    }
    expect(service.getSettings().pollingIntervalSec).toBe(120);
    expect(service.getSettings().themeMode).toBe('dark');
    expect(listener).toHaveBeenCalledTimes(1);

    service.dispose();
  });

  it('serializes concurrent updateSettings() calls without losing overrides', async () => {
    const ws = createMockMemento();
    const resolvers: Array<() => void> = [];
    ws.updateSpy.mockImplementation(
      (key: string, value: unknown) =>
        new Promise<void>((resolve) => {
          resolvers.push(() => {
            ws.storage.set(key, value);
            resolve();
          });
        }),
    );

    const service = new SettingsService({ workspaceState: ws.memento });
    const p1 = service.updateSettings({ themeMode: 'dark' });
    const p2 = service.updateSettings({ pollingIntervalSec: 75 });

    await Promise.resolve();
    expect(resolvers).toHaveLength(1);
    resolvers[0]?.();
    await p1;

    await Promise.resolve();
    expect(resolvers).toHaveLength(2);
    resolvers[1]?.();
    await p2;

    expect(ws.storage.get(WORKSPACE_SETTINGS_STORAGE_KEY)).toEqual(
      expect.objectContaining({
        themeMode: 'dark',
        pollingIntervalSec: 75,
      }),
    );

    service.dispose();
  });

  it('falls back safely on corrupted workspaceState data and handles update rejections', async () => {
    vscodeMocks.store.set('pollingIntervalSec', 45);

    const corruptedPrimitive = createMockMemento({
      [WORKSPACE_SETTINGS_STORAGE_KEY]: 'not-an-object',
    });
    const service1 = new SettingsService({
      workspaceState: corruptedPrimitive.memento,
    });
    expect(service1.getSettings().pollingIntervalSec).toBe(45);
    expect(service1.getSettings().themeMode).toBe('auto');
    service1.dispose();

    const corruptedFields = createMockMemento({
      [WORKSPACE_SETTINGS_STORAGE_KEY]: {
        themeMode: 'neon',
        pollingIntervalSec: 'fast',
        soundAlerts: 'yes',
        quotaWarningThreshold: 999,
      },
    });
    const service2 = new SettingsService({
      workspaceState: corruptedFields.memento,
    });
    expect(service2.getSettings().themeMode).toBe('auto');
    expect(service2.getSettings().pollingIntervalSec).toBe(45);
    expect(service2.getSettings().soundAlerts).toBe(true);
    expect(service2.getSettings().quotaWarningThreshold).toBe(50);
    service2.dispose();

    const failingWs = createMockMemento();
    failingWs.updateSpy.mockRejectedValueOnce(new Error('storage full'));
    const service3 = new SettingsService({
      workspaceState: failingWs.memento,
    });
    await expect(
      service3.updateSettings({ idleDisturbMode: true }),
    ).resolves.toMatchObject({ idleDisturbMode: true });
    // Subsequent updates continue working even after a prior rejection
    await expect(
      service3.updateSettings({ themeMode: 'dark' }),
    ).resolves.toMatchObject({ idleDisturbMode: true, themeMode: 'dark' });
    expect(failingWs.storage.get(WORKSPACE_SETTINGS_STORAGE_KEY)).toEqual(
      expect.objectContaining({
        idleDisturbMode: true,
        themeMode: 'dark',
      }),
    );
    service3.dispose();
  });

  it('skips workspaceState writes and listener notifications on no-op patches', async () => {
    const ws = createMockMemento();
    const listener = vi.fn();
    const service = new SettingsService({
      workspaceState: ws.memento,
      onDidChange: listener,
    });

    const initial = service.getSettings();
    await service.updateSettings({});
    await service.updateSettings({
      themeMode: initial.themeMode,
      pollingIntervalSec: initial.pollingIntervalSec,
    });

    expect(ws.updateSpy).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    service.dispose();
  });

  it('clamps soundVolumePct when soundVolumeBoost is disabled and persists consistent quota threshold pairs across reloads', async () => {
    const ws = createMockMemento();
    const service = new SettingsService({ workspaceState: ws.memento });

    await service.updateSettings({ soundVolumeBoost: true, soundVolumePct: 220 });
    expect(service.getSettings().soundVolumePct).toBe(220);

    const disabledBoost = await service.updateSettings({ soundVolumeBoost: false });
    expect(disabledBoost.soundVolumeBoost).toBe(false);
    expect(disabledBoost.soundVolumePct).toBe(100);

    await service.updateSettings({ quotaWarningThresholdPct: 70 });
    expect(service.getSettings().quotaWarningThreshold).toBe(30);
    expect(service.getSettings().quotaWarningThresholdPct).toBe(70);
    service.dispose();

    // Global config changes should not override workspace-persisted threshold pair or clamped volume
    vscodeMocks.store.set('quotaWarningThreshold', 15);
    vscodeMocks.store.set('soundVolumePct', 85);

    const reloaded = new SettingsService({ workspaceState: ws.memento });
    expect(reloaded.getSettings().soundVolumeBoost).toBe(false);
    expect(reloaded.getSettings().soundVolumePct).toBe(100);
    expect(reloaded.getSettings().quotaWarningThreshold).toBe(30);
    expect(reloaded.getSettings().quotaWarningThresholdPct).toBe(70);
    reloaded.dispose();
  });
});
