import { describe, expect, it } from 'vitest';
import {
  isHostToWebviewMessage,
  isNotificationChannel,
  isProviderId,
  isSoundPreset,
  isThemeMode,
  isWebviewToHostMessage,
  isWorkspaceUiLayoutState,
  SOUND_PLAY_REASONS,
} from '../src/shared/protocol';
import {
  createDefaultAlertSettings,
  createDefaultWorkspaceUiLayoutState,
  createEmptyProviderLimits,
  createEmptyQuotaPool,
  createInitialExtensionState,
  normalizeWorkspaceUiLayoutState,
  NOTIFICATION_CHANNELS,
  PROVIDER_IDS,
  SOUND_PRESETS,
  THEME_MODES,
} from '../src/shared/types';

describe('shared types factories', () => {
  it('creates default alert settings and applies overrides', () => {
    expect(createDefaultAlertSettings()).toEqual({
      desktopNotifications: true,
      soundAlerts: true,
      soundPreset: 'chime-subtle',
      soundPresetInput: 'ping-crisp',
      soundVolumePct: 100,
      soundVolumeBoost: false,
      notificationChannel: 'both',
      nativeNotificationsOnlyWhenUnfocused: true,
      notifyOnTaskComplete: true,
      disableFinishAlertOnSubagents: false,
      idleDisturbMode: false,
      activityCurrentWorkspaceOnly: true,
      notifyOnLowQuota: true,
      quotaWarningThreshold: 20,
      quotaCriticalThreshold: 10,
      pollingIntervalSec: 30,
      quotaWarningThresholdPct: 80,
      themeMode: 'auto',
      statusBarShowConnection: true,
      statusBarShowActivity: true,
      statusBarShowContext: true,
      statusBarShowQuota: true,
      statusBarShowWorkspace: true,
    });

    expect(
      createDefaultAlertSettings({
        soundAlerts: false,
        soundPreset: 'bell-soft',
        soundPresetInput: 'pop-playful',
        notificationChannel: 'native',
        nativeNotificationsOnlyWhenUnfocused: false,
        notifyOnTaskComplete: false,
        disableFinishAlertOnSubagents: true,
        activityCurrentWorkspaceOnly: false,
        quotaWarningThreshold: 25,
        quotaCriticalThreshold: 12,
        pollingIntervalSec: 60,
        themeMode: 'dark',
        statusBarShowActivity: false,
        statusBarShowWorkspace: false,
      }),
    ).toEqual({
      desktopNotifications: true,
      soundAlerts: false,
      soundPreset: 'bell-soft',
      soundPresetInput: 'pop-playful',
      soundVolumePct: 100,
      soundVolumeBoost: false,
      notificationChannel: 'native',
      nativeNotificationsOnlyWhenUnfocused: false,
      notifyOnTaskComplete: false,
      disableFinishAlertOnSubagents: true,
      idleDisturbMode: false,
      activityCurrentWorkspaceOnly: false,
      notifyOnLowQuota: true,
      quotaWarningThreshold: 25,
      quotaCriticalThreshold: 12,
      pollingIntervalSec: 60,
      quotaWarningThresholdPct: 75,
      themeMode: 'dark',
      statusBarShowConnection: true,
      statusBarShowActivity: false,
      statusBarShowContext: true,
      statusBarShowQuota: true,
      statusBarShowWorkspace: false,
    });
  });

  it('creates empty quota pools and provider limits', () => {
    expect(createEmptyQuotaPool('Daily Limit', 'Remaining requests')).toEqual({
      label: 'Daily Limit',
      subtitle: 'Remaining requests',
      used: 0,
      limit: 0,
      remaining: 0,
      percentage: 0,
      resetsAtIso: null,
      resetsInText: '—',
    });

    const claudeLimits = createEmptyProviderLimits('claude');
    expect(claudeLimits.provider).toBe('claude');
    expect(claudeLimits.daily.label).toBe('Daily Limit');
    expect(claudeLimits.weekly.label).toBe('Weekly Limit');
  });

  it('creates initial extension state with disconnected defaults and overrides', () => {
    const state = createInitialExtensionState({
      quotaWarningThresholdPct: 90,
      themeMode: 'light',
    });

    expect(state.workspaceName).toBeNull();
    expect(state.connectionStatus).toBe('disconnected');
    expect(state.connectionMessage).toBe(
      'Waiting for Antigravity language server',
    );
    expect(state.agentStatus).toBe('idle');
    expect(state.selectedProvider).toBe('gemini');
    expect(state.limits.gemini.provider).toBe('gemini');
    expect(state.limits.claude.provider).toBe('claude');
    expect(state.activeChat).toBeNull();
    expect(state.activities).toEqual([]);
    expect(state.subagents).toEqual([]);
    expect(state.lastUpdatedIso).toBeNull();
    expect(state.settings).toEqual({
      desktopNotifications: true,
      soundAlerts: true,
      soundPreset: 'chime-subtle',
      soundPresetInput: 'ping-crisp',
      soundVolumePct: 100,
      soundVolumeBoost: false,
      notificationChannel: 'both',
      nativeNotificationsOnlyWhenUnfocused: true,
      notifyOnTaskComplete: true,
      disableFinishAlertOnSubagents: false,
      idleDisturbMode: false,
      activityCurrentWorkspaceOnly: true,
      notifyOnLowQuota: true,
      quotaWarningThreshold: 20,
      quotaCriticalThreshold: 10,
      pollingIntervalSec: 30,
      quotaWarningThresholdPct: 90,
      themeMode: 'light',
      statusBarShowConnection: true,
      statusBarShowActivity: true,
      statusBarShowContext: true,
      statusBarShowQuota: true,
      statusBarShowWorkspace: true,
    });
  });
});

describe('primitive enum guards', () => {
  it('validates provider ids, sound presets, notification channels, and theme modes', () => {
    for (const provider of PROVIDER_IDS) {
      expect(isProviderId(provider)).toBe(true);
    }
    for (const preset of SOUND_PRESETS) {
      expect(isSoundPreset(preset)).toBe(true);
    }
    for (const channel of NOTIFICATION_CHANNELS) {
      expect(isNotificationChannel(channel)).toBe(true);
    }
    for (const theme of THEME_MODES) {
      expect(isThemeMode(theme)).toBe(true);
    }

    expect(isProviderId('openai')).toBe(false);
    expect(isProviderId(null)).toBe(false);
    expect(isSoundPreset('airhorn')).toBe(false);
    expect(isSoundPreset(123)).toBe(false);
    expect(isNotificationChannel('email')).toBe(false);
    expect(isNotificationChannel(null)).toBe(false);
    expect(isThemeMode('system')).toBe(false);
    expect(isThemeMode(undefined)).toBe(false);
  });
});

describe('isHostToWebviewMessage', () => {
  it('accepts valid state:update and sound:play messages', () => {
    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: createInitialExtensionState(),
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          workspaceName: 'aistatus-for-antigravity',
        },
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'ui:openSettings',
      }),
    ).toBe(true);

    expect(SOUND_PLAY_REASONS).toContain('needs-input');

    for (const reason of SOUND_PLAY_REASONS) {
      expect(
        isHostToWebviewMessage({
          type: 'sound:play',
          payload: {
            preset: 'chime-subtle',
            reason,
          },
        }),
      ).toBe(true);
    }

    expect(
      isHostToWebviewMessage({
        type: 'sound:play',
        payload: {
          preset: 'ping-crisp',
          reason: 'needs-input',
        },
      }),
    ).toBe(true);
  });

  it('rejects non-objects, unknown types, and malformed payloads', () => {
    const invalidInputs: unknown[] = [
      null,
      undefined,
      'state:update',
      42,
      true,
      [],
      {},
      { type: 'unknown:event' },
      { type: 'state:update', payload: null },
      { type: 'state:update', payload: [] },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          workspaceName: 123,
        },
      },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          connectionStatus: 'offline',
        },
      },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          agentStatus: 'running',
        },
      },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          selectedProvider: 'gpt4',
        },
      },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          limits: null,
        },
      },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          activities: {},
        },
      },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          subagents: 'invalid',
        },
      },
      {
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          settings: 'invalid',
        },
      },
      { type: 'sound:play', payload: null },
      {
        type: 'sound:play',
        payload: { preset: 'invalid', reason: 'test' },
      },
      {
        type: 'sound:play',
        payload: { preset: 'pop-playful', reason: 'unknown-reason' },
      },
    ];

    for (const input of invalidInputs) {
      expect(isHostToWebviewMessage(input)).toBe(false);
    }
  });
});

describe('isWebviewToHostMessage', () => {
  it('accepts all valid webview-to-host message variants', () => {
    const validMessages: unknown[] = [
      { type: 'webview:ready' },
      { type: 'action:refresh' },
      { type: 'action:hardReset' },
      { type: 'action:openVscodeSettings' },
      { type: 'settings:update', payload: {} },
      {
        type: 'settings:update',
        payload: {
          desktopNotifications: false,
          soundAlerts: true,
          soundPreset: 'pop-playful',
          soundPresetInput: 'ping-crisp',
          notificationChannel: 'native',
          nativeNotificationsOnlyWhenUnfocused: false,
          notifyOnTaskComplete: false,
          disableFinishAlertOnSubagents: true,
          notifyOnLowQuota: true,
          quotaWarningThreshold: 25,
          quotaCriticalThreshold: 10,
          pollingIntervalSec: 45,
          quotaWarningThresholdPct: 75,
          themeMode: 'dark',
          statusBarShowConnection: false,
          statusBarShowActivity: true,
          statusBarShowContext: false,
          statusBarShowQuota: true,
          statusBarShowWorkspace: false,
        },
      },
      { type: 'settings:update', payload: { statusBarShowConnection: true } },
      { type: 'settings:update', payload: { statusBarShowActivity: false } },
      { type: 'settings:update', payload: { statusBarShowContext: true } },
      { type: 'settings:update', payload: { statusBarShowQuota: false } },
      { type: 'settings:update', payload: { statusBarShowWorkspace: true } },
      { type: 'provider:select', payload: { provider: 'gemini' } },
      { type: 'provider:select', payload: { provider: 'claude' } },
      { type: 'sound:test' },
      { type: 'sound:test', payload: {} },
      { type: 'sound:test', payload: { preset: 'bell-soft' } },
    ];

    for (const message of validMessages) {
      expect(isWebviewToHostMessage(message)).toBe(true);
    }
  });

  it('rejects malformed payloads, invalid types, and non-objects', () => {
    const invalidMessages: unknown[] = [
      null,
      undefined,
      'webview:ready',
      100,
      [],
      {},
      { type: 'unknown:action' },
      { type: 'provider:select' },
      { type: 'provider:select', payload: null },
      { type: 'provider:select', payload: { provider: 'anthropic' } },
      { type: 'settings:update' },
      { type: 'settings:update', payload: null },
      { type: 'settings:update', payload: [] },
      { type: 'settings:update', payload: { pollingIntervalSec: '30' } },
      { type: 'settings:update', payload: { pollingIntervalSec: Number.NaN } },
      {
        type: 'settings:update',
        payload: { quotaWarningThresholdPct: '80' },
      },
      { type: 'settings:update', payload: { desktopNotifications: 'true' } },
      { type: 'settings:update', payload: { soundAlerts: 1 } },
      { type: 'settings:update', payload: { soundPreset: 'invalid' } },
      { type: 'settings:update', payload: { soundPresetInput: 'invalid' } },
      { type: 'settings:update', payload: { notificationChannel: 'slack' } },
      {
        type: 'settings:update',
        payload: { nativeNotificationsOnlyWhenUnfocused: 'true' },
      },
      {
        type: 'settings:update',
        payload: { disableFinishAlertOnSubagents: 'yes' },
      },
      { type: 'settings:update', payload: { themeMode: 'sepia' } },
      { type: 'settings:update', payload: { statusBarShowConnection: 'true' } },
      { type: 'settings:update', payload: { statusBarShowActivity: 1 } },
      { type: 'settings:update', payload: { statusBarShowContext: null } },
      { type: 'settings:update', payload: { statusBarShowQuota: 'false' } },
      { type: 'settings:update', payload: { statusBarShowWorkspace: {} } },
      { type: 'sound:test', payload: null },
      { type: 'sound:test', payload: [] },
      { type: 'sound:test', payload: 'chime-subtle' },
      { type: 'sound:test', payload: { preset: 'invalid' } },
    ];

    for (const message of invalidMessages) {
      expect(isWebviewToHostMessage(message)).toBe(false);
    }
  });
});

describe('WorkspaceUiLayoutState normalization and ui:updateLayout protocol', () => {
  it('creates default WorkspaceUiLayoutState and clamps/normalizes untrusted values', () => {
    expect(createDefaultWorkspaceUiLayoutState()).toEqual({
      activityFeedHeight: 220,
      mdPreviewHeight: 320,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      alertsCollapsed: true,
      selectedProvider: 'gemini',
    });

    expect(
      normalizeWorkspaceUiLayoutState({
        activityFeedHeight: 50,
        mdPreviewHeight: 999.6,
        limitsCollapsed: true,
        activeChatCollapsed: 'yes',
        alertsCollapsed: false,
        selectedProvider: 'claude',
      }),
    ).toEqual({
      activityFeedHeight: 100,
      mdPreviewHeight: 720,
      limitsCollapsed: true,
      activeChatCollapsed: false,
      alertsCollapsed: false,
      selectedProvider: 'claude',
    });

    const base = createDefaultWorkspaceUiLayoutState({
      activityFeedHeight: 340,
      mdPreviewHeight: 410,
      limitsCollapsed: true,
      selectedProvider: 'claude',
    });
    expect(
      normalizeWorkspaceUiLayoutState(
        {
          activityFeedHeight: Number.NaN,
          alertsCollapsed: false,
          selectedProvider: 'invalid',
        },
        base,
      ),
    ).toEqual({
      activityFeedHeight: 340,
      mdPreviewHeight: 410,
      limitsCollapsed: true,
      activeChatCollapsed: false,
      alertsCollapsed: false,
      selectedProvider: 'claude',
    });
  });

  it('validates uiLayout on state:update and ui:updateLayout webview messages', () => {
    const validLayout = createDefaultWorkspaceUiLayoutState({
      activityFeedHeight: 300,
      selectedProvider: 'claude',
    });
    expect(isWorkspaceUiLayoutState(validLayout)).toBe(true);
    expect(isWorkspaceUiLayoutState({ ...validLayout, selectedProvider: 'gpt' })).toBe(false);

    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          uiLayout: validLayout,
        },
      }),
    ).toBe(true);
    expect(
      isHostToWebviewMessage({
        type: 'state:update',
        payload: {
          ...createInitialExtensionState(),
          uiLayout: { activityFeedHeight: 'bad' },
        },
      }),
    ).toBe(false);

    expect(
      isWebviewToHostMessage({
        type: 'ui:updateLayout',
        payload: {
          activityFeedHeight: 280,
          mdPreviewHeight: 450,
          limitsCollapsed: true,
          activeChatCollapsed: false,
          alertsCollapsed: false,
          selectedProvider: 'claude',
        },
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'ui:updateLayout',
        payload: {},
      }),
    ).toBe(true);

    const invalidLayoutMessages: unknown[] = [
      { type: 'ui:updateLayout' },
      { type: 'ui:updateLayout', payload: null },
      { type: 'ui:updateLayout', payload: [] },
      { type: 'ui:updateLayout', payload: { activityFeedHeight: '280' } },
      { type: 'ui:updateLayout', payload: { activityFeedHeight: Number.NaN } },
      { type: 'ui:updateLayout', payload: { mdPreviewHeight: Number.POSITIVE_INFINITY } },
      { type: 'ui:updateLayout', payload: { limitsCollapsed: 'true' } },
      { type: 'ui:updateLayout', payload: { activeChatCollapsed: 1 } },
      { type: 'ui:updateLayout', payload: { alertsCollapsed: null } },
      { type: 'ui:updateLayout', payload: { selectedProvider: 'openai' } },
    ];
    for (const msg of invalidLayoutMessages) {
      expect(isWebviewToHostMessage(msg)).toBe(false);
    }
  });
});
