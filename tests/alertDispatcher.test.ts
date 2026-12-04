import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultAlertSettings,
  type ExtensionSettings,
  type NotificationChannel,
  type ProviderQuota,
  type QuotaBucket,
  type QuotaSnapshot,
  type SoundPreset,
  type TaskCompletedEvent,
  type ThemeMode,
} from '../src/shared/types';
import type { QuotaPollerUpdate } from '../src/extension/services/quotaPoller';
import type { NativeNotificationPayload } from '../src/extension/services/nativeNotificationService';
import { AlertDispatcher } from '../src/extension/services/alertDispatcher';

const vscodeMocks = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const configListeners = new Set<(event: { affectsConfiguration: (section: string) => boolean }) => void>();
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
    (listener: (event: { affectsConfiguration: (section: string) => boolean }) => void) => {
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
      resetAt: '2026-12-09T00:00:00.000Z',
      resetsInLabel: '6d 4h',
      ...overrides?.weekly,
    }),
    models: [],
  };
}

function createSnapshot(overrides?: {
  gemini?: { daily?: Partial<QuotaBucket>; weekly?: Partial<QuotaBucket> };
  claude?: { daily?: Partial<QuotaBucket>; weekly?: Partial<QuotaBucket> };
}): QuotaSnapshot {
  return {
    gemini: createProvider('gemini', overrides?.gemini),
    claude: createProvider('claude', overrides?.claude),
    fetchedAt: '2026-12-02T15:00:00.000Z',
    sourceEndpoint: 'GetUserStatus',
    planName: 'Pro',
  };
}

function createConnectedUpdate(
  snapshotOverrides?: Parameters<typeof createSnapshot>[0],
): QuotaPollerUpdate {
  return {
    connectionStatus: 'connected',
    connectionMessage: 'Connected (Pro)',
    snapshot: createSnapshot(snapshotOverrides),
    limits: null,
    lastUpdatedIso: '2026-12-02T15:00:00.000Z',
  };
}

function createTaskCompletedEvent(
  overrides?: Partial<TaskCompletedEvent>,
): TaskCompletedEvent {
  return {
    previousState: 'thinking',
    nextState: 'idle',
    startedAt: 1_000,
    completedAt: 5_000,
    durationMs: 4_000,
    lastStepMessage: 'Done editing',
    ...overrides,
  };
}

function createDispatcherHarness(
  initialSettings?: Partial<ExtensionSettings>,
  options?: { focused?: boolean },
) {
  let settings = createDefaultAlertSettings(initialSettings);
  let focused = options?.focused ?? false;
  const showInformationMessage = vi.fn<
    (message: string, ...items: string[]) => Promise<string | undefined>
  >(async () => undefined);
  const showWarningMessage = vi.fn<
    (message: string, ...items: string[]) => Promise<string | undefined>
  >(async () => undefined);
  const showNativeNotification = vi.fn<
    (payload: NativeNotificationPayload) => Promise<boolean>
  >(async () => true);
  const playSound = vi.fn();
  const openPanel = vi.fn();

  const dispatcher = new AlertDispatcher({
    getSettings: () => settings,
    showInformationMessage,
    showWarningMessage,
    playSound,
    openPanel,
    showNativeNotification,
    isWindowFocused: () => focused,
  });

  return {
    dispatcher,
    setSettings: (next: Partial<ExtensionSettings>) => {
      settings = createDefaultAlertSettings({ ...settings, ...next });
    },
    setFocused: (nextFocused: boolean) => {
      focused = nextFocused;
    },
    showInformationMessage,
    showWarningMessage,
    showNativeNotification,
    playSound,
    openPanel,
  };
}

describe('AlertDispatcher', () => {
  describe('task completion alerts', () => {
    it('triggers desktop notification and sound alert when enabled and opens panel on action click', async () => {
      const harness = createDispatcherHarness({ soundPreset: 'bell-soft' });
      harness.showInformationMessage.mockResolvedValueOnce('Open Panel');

      harness.dispatcher.handleTaskCompleted(createTaskCompletedEvent());

      expect(harness.showInformationMessage).toHaveBeenCalledTimes(1);
      expect(harness.showInformationMessage).toHaveBeenCalledWith(
        'Antigravity finished and is ready for your input.',
        'Open Panel',
      );
      expect(harness.playSound).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledWith('bell-soft', 'task-complete');

      await Promise.resolve();
      expect(harness.openPanel).toHaveBeenCalledTimes(1);
    });

    it('does not call openPanel when desktop notification is dismissed', async () => {
      const harness = createDispatcherHarness();
      harness.showInformationMessage.mockResolvedValueOnce(undefined);

      harness.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      await Promise.resolve();

      expect(harness.openPanel).not.toHaveBeenCalled();
    });

    it('uses soundPresetInput, needs-input reason, and Question / Approval copy when nextState is waiting_for_input', () => {
      const harness = createDispatcherHarness({
        soundPreset: 'bell-soft',
        soundPresetInput: 'pop-playful',
        notificationChannel: 'both',
        soundAlerts: true,
      });

      harness.dispatcher.handleTaskCompleted(
        createTaskCompletedEvent({ nextState: 'waiting_for_input' }),
      );

      expect(harness.showInformationMessage).toHaveBeenCalledTimes(1);
      expect(harness.showInformationMessage).toHaveBeenCalledWith(
        'Antigravity is waiting for your input or approval.',
        'Open Panel',
      );
      expect(harness.showNativeNotification).toHaveBeenCalledTimes(1);
      expect(harness.showNativeNotification).toHaveBeenCalledWith({
        title: 'AIStatus for Antigravity',
        subtitle: 'Question / Approval',
        message: 'Antigravity is waiting for your input or approval.',
        silent: true,
      });
      expect(harness.playSound).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledWith('pop-playful', 'needs-input');
    });

    it('respects notifyOnTaskComplete, desktopNotifications, and soundAlerts independently', () => {
      const disabledAll = createDispatcherHarness({ notifyOnTaskComplete: false });
      disabledAll.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      expect(disabledAll.showInformationMessage).not.toHaveBeenCalled();
      expect(disabledAll.showNativeNotification).not.toHaveBeenCalled();
      expect(disabledAll.playSound).not.toHaveBeenCalled();

      const soundOnly = createDispatcherHarness({
        notifyOnTaskComplete: true,
        desktopNotifications: false,
        soundAlerts: true,
        soundPreset: 'ping-crisp',
      });
      soundOnly.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      expect(soundOnly.showInformationMessage).not.toHaveBeenCalled();
      expect(soundOnly.showNativeNotification).not.toHaveBeenCalled();
      expect(soundOnly.playSound).toHaveBeenCalledWith('ping-crisp', 'task-complete');

      const toastOnly = createDispatcherHarness({
        notifyOnTaskComplete: true,
        desktopNotifications: true,
        soundAlerts: false,
      });
      toastOnly.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      expect(toastOnly.showInformationMessage).toHaveBeenCalledTimes(1);
      expect(toastOnly.showNativeNotification).toHaveBeenCalledWith({
        title: 'AIStatus for Antigravity',
        subtitle: 'Task Finished',
        message: 'Antigravity finished and is ready for your input.',
        silent: false,
      });
      expect(toastOnly.playSound).not.toHaveBeenCalled();
    });

    it('routes task and quota notifications according to notificationChannel and unfocused gating', () => {
      // vscode only
      const vscodeOnly = createDispatcherHarness({
        notificationChannel: 'vscode',
        nativeNotificationsOnlyWhenUnfocused: false,
      });
      vscodeOnly.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      expect(vscodeOnly.showInformationMessage).toHaveBeenCalledTimes(1);
      expect(vscodeOnly.showNativeNotification).not.toHaveBeenCalled();
      vscodeOnly.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({ gemini: { daily: { remainingPercent: 15 } } }),
      );
      expect(vscodeOnly.showWarningMessage).toHaveBeenCalledTimes(1);
      expect(vscodeOnly.showNativeNotification).not.toHaveBeenCalled();

      // native only (unfocused)
      const nativeOnly = createDispatcherHarness(
        {
          notificationChannel: 'native',
          nativeNotificationsOnlyWhenUnfocused: true,
          soundAlerts: true,
        },
        { focused: false },
      );
      nativeOnly.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      expect(nativeOnly.showInformationMessage).not.toHaveBeenCalled();
      expect(nativeOnly.showNativeNotification).toHaveBeenCalledTimes(1);
      nativeOnly.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({ gemini: { daily: { remainingPercent: 5 } } }),
      );
      expect(nativeOnly.showWarningMessage).not.toHaveBeenCalled();
      expect(nativeOnly.showNativeNotification).toHaveBeenCalledTimes(2);
      expect(nativeOnly.showNativeNotification).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: 'AIStatus for Antigravity',
          subtitle: 'Critical Quota',
          silent: true,
        }),
      );

      // both with unfocused gating
      const focusedBoth = createDispatcherHarness(
        {
          notificationChannel: 'both',
          nativeNotificationsOnlyWhenUnfocused: true,
          soundAlerts: false,
        },
        { focused: true },
      );
      focusedBoth.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      expect(focusedBoth.showInformationMessage).toHaveBeenCalledTimes(1);
      expect(focusedBoth.showNativeNotification).not.toHaveBeenCalled();

      focusedBoth.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({ gemini: { daily: { remainingPercent: 15 } } }),
      );
      expect(focusedBoth.showWarningMessage).toHaveBeenCalledTimes(1);
      expect(focusedBoth.showNativeNotification).not.toHaveBeenCalled();

      // Unfocusing allows native notifications
      focusedBoth.setFocused(false);
      focusedBoth.dispatcher.handleTaskCompleted(createTaskCompletedEvent());
      expect(focusedBoth.showNativeNotification).toHaveBeenCalledTimes(1);
      expect(focusedBoth.showNativeNotification).toHaveBeenLastCalledWith({
        title: 'AIStatus for Antigravity',
        subtitle: 'Task Finished',
        message: 'Antigravity finished and is ready for your input.',
        silent: false,
      });

      // Disabling nativeNotificationsOnlyWhenUnfocused fires native even when focused
      focusedBoth.setFocused(true);
      focusedBoth.setSettings({ nativeNotificationsOnlyWhenUnfocused: false });
      focusedBoth.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({ claude: { daily: { remainingPercent: 15 } } }),
      );
      expect(focusedBoth.showWarningMessage).toHaveBeenCalledTimes(2);
      expect(focusedBoth.showNativeNotification).toHaveBeenCalledTimes(2);
      expect(focusedBoth.showNativeNotification).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: 'AIStatus for Antigravity',
          subtitle: 'Low Quota',
          silent: false,
        }),
      );
    });

    it('alerts normally on subagent idle finish when disableFinishAlertOnSubagents is false (default)', () => {
      const harness = createDispatcherHarness({
        disableFinishAlertOnSubagents: false,
        notificationChannel: 'both',
        nativeNotificationsOnlyWhenUnfocused: false,
        desktopNotifications: true,
        soundAlerts: true,
        soundPreset: 'bell-soft',
      });

      harness.dispatcher.handleTaskCompleted(
        createTaskCompletedEvent({
          nextState: 'idle',
          isSubagent: true,
          cascadeId: 'sub-1',
          subagentRole: 'explorer',
        }),
      );

      expect(harness.showInformationMessage).toHaveBeenCalledTimes(1);
      expect(harness.showNativeNotification).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledWith('bell-soft', 'task-complete');
    });

    it('suppresses desktop notifications and sound on subagent idle finish when disableFinishAlertOnSubagents is true', () => {
      const harness = createDispatcherHarness({
        disableFinishAlertOnSubagents: true,
        notificationChannel: 'both',
        nativeNotificationsOnlyWhenUnfocused: false,
        desktopNotifications: true,
        soundAlerts: true,
      });

      harness.dispatcher.handleTaskCompleted(
        createTaskCompletedEvent({
          nextState: 'idle',
          isSubagent: true,
          cascadeId: 'sub-1',
          subagentRole: 'explorer',
        }),
      );

      expect(harness.showInformationMessage).not.toHaveBeenCalled();
      expect(harness.showNativeNotification).not.toHaveBeenCalled();
      expect(harness.playSound).not.toHaveBeenCalled();
    });

    it('still alerts on root chat idle finish when disableFinishAlertOnSubagents is true', () => {
      const harness = createDispatcherHarness({
        disableFinishAlertOnSubagents: true,
        notificationChannel: 'both',
        nativeNotificationsOnlyWhenUnfocused: false,
        desktopNotifications: true,
        soundAlerts: true,
        soundPreset: 'chime-subtle',
      });

      harness.dispatcher.handleTaskCompleted(
        createTaskCompletedEvent({
          nextState: 'idle',
          isSubagent: false,
          cascadeId: 'root-1',
        }),
      );
      harness.dispatcher.handleTaskCompleted(
        createTaskCompletedEvent({
          nextState: 'idle',
        }),
      );

      expect(harness.showInformationMessage).toHaveBeenCalledTimes(2);
      expect(harness.showNativeNotification).toHaveBeenCalledTimes(2);
      expect(harness.playSound).toHaveBeenCalledTimes(2);
      expect(harness.playSound).toHaveBeenNthCalledWith(
        1,
        'chime-subtle',
        'task-complete',
      );
      expect(harness.playSound).toHaveBeenNthCalledWith(
        2,
        'chime-subtle',
        'task-complete',
      );
    });

    it('still alerts on subagent waiting_for_input when disableFinishAlertOnSubagents is true', () => {
      const harness = createDispatcherHarness({
        disableFinishAlertOnSubagents: true,
        notificationChannel: 'both',
        nativeNotificationsOnlyWhenUnfocused: false,
        desktopNotifications: true,
        soundAlerts: true,
        soundPresetInput: 'ping-crisp',
      });

      harness.dispatcher.handleTaskCompleted(
        createTaskCompletedEvent({
          nextState: 'waiting_for_input',
          isSubagent: true,
          cascadeId: 'sub-2',
          subagentRole: 'reviewer',
        }),
      );

      expect(harness.showInformationMessage).toHaveBeenCalledTimes(1);
      expect(harness.showInformationMessage).toHaveBeenCalledWith(
        'Antigravity is waiting for your input or approval.',
        'Open Panel',
      );
      expect(harness.showNativeNotification).toHaveBeenCalledTimes(1);
      expect(harness.showNativeNotification).toHaveBeenCalledWith({
        title: 'AIStatus for Antigravity',
        subtitle: 'Question / Approval',
        message: 'Antigravity is waiting for your input or approval.',
        silent: true,
      });
      expect(harness.playSound).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledWith('ping-crisp', 'needs-input');
    });
  });

  describe('quota threshold deduplication', () => {
    it('fires warning once per reset window with provider, pool, %, and reset countdown', async () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
        soundPreset: 'pop-playful',
      });
      harness.showWarningMessage.mockResolvedValueOnce('Open Panel');

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: {
            daily: { remainingPercent: 18.4, resetsInLabel: '3h 10m' },
          },
        }),
      );

      expect(harness.showWarningMessage).toHaveBeenCalledTimes(1);
      const [message, action] = harness.showWarningMessage.mock.calls[0];
      expect(message).toContain('Gemini');
      expect(message).toContain('Daily');
      expect(message).toContain('18%');
      expect(message).toContain('3h 10m');
      expect(action).toBe('Open Panel');
      expect(harness.playSound).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledWith('pop-playful', 'quota-warning');

      await Promise.resolve();
      expect(harness.openPanel).toHaveBeenCalledTimes(1);

      // Subsequent polls staying in warning range must not spam
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: {
            daily: { remainingPercent: 15, resetsInLabel: '3h 05m' },
          },
        }),
      );
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledTimes(1);
    });

    it('fires only critical (not warning + critical) when dropping straight from 50% to 8%', () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
        soundPreset: 'ping-crisp',
      });

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          claude: {
            weekly: { remainingPercent: 50, resetsInLabel: '4d 2h' },
          },
        }),
      );
      expect(harness.showWarningMessage).not.toHaveBeenCalled();
      expect(harness.playSound).not.toHaveBeenCalled();

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          claude: {
            weekly: { remainingPercent: 8, resetsInLabel: '4d 1h' },
          },
        }),
      );

      expect(harness.showWarningMessage).toHaveBeenCalledTimes(1);
      const [message, action] = harness.showWarningMessage.mock.calls[0];
      expect(message.toLowerCase()).toContain('critical');
      expect(message).toContain('Claude');
      expect(message).toContain('Weekly');
      expect(message).toContain('8%');
      expect(message).toContain('4d 1h');
      expect(action).toBe('Open Panel');
      expect(harness.playSound).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledWith('ping-crisp', 'quota-critical');

      // Further drop to 3% within the same window must not re-fire
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          claude: {
            weekly: { remainingPercent: 3, resetsInLabel: '4d 0h' },
          },
        }),
      );
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenCalledTimes(1);
    });

    it('fires warning first and then critical if quota continues dropping in the same window', () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
      });

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: { daily: { remainingPercent: 19 } },
        }),
      );
      expect(harness.playSound).toHaveBeenNthCalledWith(1, 'chime-subtle', 'quota-warning');

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: { daily: { remainingPercent: 9 } },
        }),
      );
      expect(harness.playSound).toHaveBeenCalledTimes(2);
      expect(harness.playSound).toHaveBeenNthCalledWith(2, 'chime-subtle', 'quota-critical');
    });

    it('tracks all 4 buckets (gemini.daily, gemini.weekly, claude.daily, claude.weekly) independently', () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
      });

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: {
            daily: { remainingPercent: 18, resetsInLabel: '1h' },
            weekly: { remainingPercent: 16, resetsInLabel: '2d' },
          },
          claude: {
            daily: { remainingPercent: 14, resetsInLabel: '3h' },
            weekly: { remainingPercent: 7, resetsInLabel: '5d' },
          },
        }),
      );

      expect(harness.showWarningMessage).toHaveBeenCalledTimes(4);
      expect(harness.playSound).toHaveBeenCalledTimes(4);

      const messages = harness.showWarningMessage.mock.calls.map(([msg]) => msg);
      expect(messages.some((m) => m.includes('Gemini Daily'))).toBe(true);
      expect(messages.some((m) => m.includes('Gemini Weekly'))).toBe(true);
      expect(messages.some((m) => m.includes('Claude Daily'))).toBe(true);
      expect(messages.some((m) => m.includes('Claude Weekly'))).toBe(true);
      expect(harness.playSound).toHaveBeenLastCalledWith('chime-subtle', 'quota-critical');
    });

    it('resets alert state when quota recovers above threshold', () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
      });

      // Cross warning
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: { daily: { remainingPercent: 18 } },
        }),
      );
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(1);

      // Recover above warning
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: { daily: { remainingPercent: 35 } },
        }),
      );

      // Cross warning again after recovery
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: { daily: { remainingPercent: 19 } },
        }),
      );
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(2);
    });

    it('resets critical state when recovering above critical while remaining in warning', () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
      });

      // Drop straight to critical
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          claude: { daily: { remainingPercent: 8 } },
        }),
      );
      expect(harness.playSound).toHaveBeenCalledTimes(1);
      expect(harness.playSound).toHaveBeenLastCalledWith('chime-subtle', 'quota-critical');

      // Recover to 15% (above critical 10%, still below warning 20%) — should not re-warn
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          claude: { daily: { remainingPercent: 15 } },
        }),
      );
      expect(harness.playSound).toHaveBeenCalledTimes(1);

      // Drop back to 9% — critical fires again
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          claude: { daily: { remainingPercent: 9 } },
        }),
      );
      expect(harness.playSound).toHaveBeenCalledTimes(2);
      expect(harness.playSound).toHaveBeenLastCalledWith('chime-subtle', 'quota-critical');
    });

    it('resets alert state when resetAt changes to a new reset window', () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
      });

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: {
            daily: {
              remainingPercent: 17,
              resetAt: '2026-12-03T00:00:00.000Z',
              resetsInLabel: '1h',
            },
          },
        }),
      );
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(1);

      // New reset window arrives while still at 17%
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: {
            daily: {
              remainingPercent: 17,
              resetAt: '2026-12-04T00:00:00.000Z',
              resetsInLabel: '23h',
            },
          },
        }),
      );
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(2);
      expect(harness.showWarningMessage.mock.calls[1][0]).toContain('23h');
    });

    it('supports explicit resetState() to clear deduplication tracking', () => {
      const harness = createDispatcherHarness({
        quotaWarningThreshold: 20,
        quotaCriticalThreshold: 10,
      });

      const lowUpdate = createConnectedUpdate({
        gemini: { daily: { remainingPercent: 15 } },
      });

      harness.dispatcher.handleQuotaUpdate(lowUpdate);
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(1);

      harness.dispatcher.resetState();
      harness.dispatcher.handleQuotaUpdate(lowUpdate);
      expect(harness.showWarningMessage).toHaveBeenCalledTimes(2);
    });

    it('ignores unavailable buckets and non-connected updates', () => {
      const harness = createDispatcherHarness();

      harness.dispatcher.handleQuotaUpdate({
        connectionStatus: 'disconnected',
        connectionMessage: 'Disconnected',
        snapshot: createSnapshot({
          gemini: { daily: { remainingPercent: 5 } },
        }),
        limits: null,
        lastUpdatedIso: null,
      });
      harness.dispatcher.handleQuotaUpdate({
        connectionStatus: 'connected',
        connectionMessage: 'Connected',
        snapshot: null,
        limits: null,
        lastUpdatedIso: null,
      });
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: {
            daily: { available: false, remainingPercent: 0 },
            weekly: { available: false, remainingPercent: 0 },
          },
          claude: {
            daily: { available: false, remainingPercent: 0 },
            weekly: { available: false, remainingPercent: 0 },
          },
        }),
      );

      expect(harness.showWarningMessage).not.toHaveBeenCalled();
      expect(harness.playSound).not.toHaveBeenCalled();
    });

    it('respects notifyOnLowQuota: false and desktopNotifications: false for quota alerts', () => {
      const harness = createDispatcherHarness({
        notifyOnLowQuota: false,
      });

      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: { daily: { remainingPercent: 5 } },
        }),
      );
      expect(harness.showWarningMessage).not.toHaveBeenCalled();
      expect(harness.playSound).not.toHaveBeenCalled();

      // Re-enable with sound only
      harness.setSettings({
        notifyOnLowQuota: true,
        desktopNotifications: false,
        soundAlerts: true,
      });
      harness.dispatcher.handleQuotaUpdate(
        createConnectedUpdate({
          gemini: { daily: { remainingPercent: 5 } },
        }),
      );
      expect(harness.showWarningMessage).not.toHaveBeenCalled();
      expect(harness.playSound).toHaveBeenCalledWith('chime-subtle', 'quota-critical');
    });
  });
});

describe('normalizeExtensionSettings', () => {
  it('clamps pollingIntervalSec, quotaWarningThreshold, and quotaCriticalThreshold <= quotaWarningThreshold', () => {
    const low = normalizeExtensionSettings({
      pollingIntervalSec: 2,
      quotaWarningThreshold: 1,
      quotaCriticalThreshold: 0,
    });
    expect(low.pollingIntervalSec).toBe(10);
    expect(low.quotaWarningThreshold).toBe(5);
    expect(low.quotaWarningThresholdPct).toBe(95);
    expect(low.quotaCriticalThreshold).toBe(1);

    const high = normalizeExtensionSettings({
      pollingIntervalSec: 999.6,
      quotaWarningThreshold: 80,
      quotaCriticalThreshold: 45,
    });
    expect(high.pollingIntervalSec).toBe(300);
    expect(high.quotaWarningThreshold).toBe(50);
    expect(high.quotaWarningThresholdPct).toBe(50);
    expect(high.quotaCriticalThreshold).toBe(30);

    const criticalAboveWarning = normalizeExtensionSettings({
      quotaWarningThreshold: 12,
      quotaCriticalThreshold: 25,
    });
    expect(criticalAboveWarning.quotaWarningThreshold).toBe(12);
    expect(criticalAboveWarning.quotaCriticalThreshold).toBe(12);
    expect(criticalAboveWarning.quotaWarningThresholdPct).toBe(88);
  });

  it('syncs quotaWarningThreshold from quotaWarningThresholdPct when only Pct is provided', () => {
    const synced = normalizeExtensionSettings({
      quotaWarningThresholdPct: 72,
    });
    expect(synced.quotaWarningThresholdPct).toBe(72);
    expect(synced.quotaWarningThreshold).toBe(28);

    const clampedPct = normalizeExtensionSettings({
      quotaWarningThresholdPct: 99,
    });
    expect(clampedPct.quotaWarningThresholdPct).toBe(95);
    expect(clampedPct.quotaWarningThreshold).toBe(5);
    expect(clampedPct.quotaCriticalThreshold).toBe(5);
  });

  it('maps legacy sound presets and falls back safely for invalid preset or themeMode', () => {
    const popLegacy = normalizeExtensionSettings({
      soundPreset: 'pop-soft' as unknown as SoundPreset,
      soundPresetInput: 'pop-soft' as unknown as SoundPreset,
    });
    expect(popLegacy.soundPreset).toBe('pop-playful');
    expect(popLegacy.soundPresetInput).toBe('pop-playful');

    const bellLegacy = normalizeExtensionSettings({
      soundPreset: 'bell-crisp' as unknown as SoundPreset,
      soundPresetInput: 'bell-crisp' as unknown as SoundPreset,
    });
    expect(bellLegacy.soundPreset).toBe('bell-soft');
    expect(bellLegacy.soundPresetInput).toBe('bell-soft');

    const invalid = normalizeExtensionSettings({
      soundPreset: 'unknown-preset' as unknown as SoundPreset,
      soundPresetInput: 'unknown-input-preset' as unknown as SoundPreset,
      notificationChannel: 'sms' as unknown as NotificationChannel,
      nativeNotificationsOnlyWhenUnfocused: 'yes' as unknown as boolean,
      themeMode: 'neon' as unknown as ThemeMode,
    });
    expect(invalid.soundPreset).toBe('chime-subtle');
    expect(invalid.soundPresetInput).toBe('ping-crisp');
    expect(invalid.notificationChannel).toBe('both');
    expect(invalid.nativeNotificationsOnlyWhenUnfocused).toBe(true);
    expect(invalid.themeMode).toBe('auto');
  });

  it('preserves valid soundPresetInput, notificationChannel, nativeNotificationsOnlyWhenUnfocused, and disableFinishAlertOnSubagents', () => {
    const custom = normalizeExtensionSettings({
      soundPresetInput: 'bell-soft',
      notificationChannel: 'native',
      nativeNotificationsOnlyWhenUnfocused: false,
      disableFinishAlertOnSubagents: true,
    });
    expect(custom.soundPresetInput).toBe('bell-soft');
    expect(custom.notificationChannel).toBe('native');
    expect(custom.nativeNotificationsOnlyWhenUnfocused).toBe(false);
    expect(custom.disableFinishAlertOnSubagents).toBe(true);

    const invalidSubagentFlag = normalizeExtensionSettings({
      disableFinishAlertOnSubagents: 'yes' as unknown as boolean,
    });
    expect(invalidSubagentFlag.disableFinishAlertOnSubagents).toBe(false);
  });
});

describe('SettingsService', () => {
  beforeEach(() => {
    vscodeMocks.store.clear();
    vscodeMocks.configListeners.clear();
    vscodeMocks.updateCalls.length = 0;
    vi.clearAllMocks();
  });

  it('reads initial normalized settings, persists synced updates, and reacts to external config changes', async () => {
    vscodeMocks.store.set('soundPreset', 'pop-soft');
    vscodeMocks.store.set('soundPresetInput', 'bell-crisp');
    vscodeMocks.store.set('notificationChannel', 'native');
    vscodeMocks.store.set('nativeNotificationsOnlyWhenUnfocused', false);
    vscodeMocks.store.set('disableFinishAlertOnSubagents', true);
    vscodeMocks.store.set('pollingIntervalSec', 5);

    const listener = vi.fn();
    const service = new SettingsService(listener);

    expect(service.getSettings().soundPreset).toBe('pop-playful');
    expect(service.getSettings().soundPresetInput).toBe('bell-soft');
    expect(service.getSettings().notificationChannel).toBe('native');
    expect(service.getSettings().nativeNotificationsOnlyWhenUnfocused).toBe(false);
    expect(service.getSettings().disableFinishAlertOnSubagents).toBe(true);
    expect(service.getSettings().pollingIntervalSec).toBe(10);

    const updated = await service.updateSettings({
      quotaWarningThreshold: 15,
      quotaCriticalThreshold: 20,
      disableFinishAlertOnSubagents: false,
    });

    expect(updated.quotaWarningThreshold).toBe(15);
    expect(updated.quotaWarningThresholdPct).toBe(85);
    expect(updated.quotaCriticalThreshold).toBe(15);
    expect(updated.disableFinishAlertOnSubagents).toBe(false);
    expect(vscodeMocks.updateCalls).toEqual(
      expect.arrayContaining([
        {
          key: 'quotaWarningThreshold',
          value: 15,
          target: vscodeMocks.ConfigurationTarget.Global,
        },
        {
          key: 'quotaWarningThresholdPct',
          value: 85,
          target: vscodeMocks.ConfigurationTarget.Global,
        },
        {
          key: 'quotaCriticalThreshold',
          value: 15,
          target: vscodeMocks.ConfigurationTarget.Global,
        },
        {
          key: 'disableFinishAlertOnSubagents',
          value: false,
          target: vscodeMocks.ConfigurationTarget.Global,
        },
      ]),
    );
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({
        quotaWarningThreshold: 15,
        quotaWarningThresholdPct: 85,
        quotaCriticalThreshold: 15,
      }),
    );

    // Simulate external VS Code Settings change
    vscodeMocks.store.set('pollingIntervalSec', 60);
    for (const cb of vscodeMocks.configListeners) {
      cb({
        affectsConfiguration: (section: string) => section === CONFIG_SECTION,
      });
    }

    expect(service.getSettings().pollingIntervalSec).toBe(60);
    expect(listener).toHaveBeenCalledTimes(2);

    service.dispose();
  });
});
