import * as vscode from 'vscode';
import {
  type ExtensionSettings,
  type NotificationChannel,
  type SoundPreset,
  type StatusBarVisibilitySettings,
  type ThemeMode,
  createDefaultAlertSettings,
} from '../../shared/types';
import {
  isNotificationChannel,
  isSoundPreset,
  isThemeMode,
} from '../../shared/protocol';

export const CONFIG_SECTION = 'aiStatus';
export const WORKSPACE_SETTINGS_STORAGE_KEY = 'aiStatus.workspaceSettings';

export interface SettingsServiceOptions {
  workspaceState?: vscode.Memento;
  onDidChange?: (settings: ExtensionSettings) => void;
}

const MIN_POLLING_INTERVAL_SEC = 10;
const MAX_POLLING_INTERVAL_SEC = 300;
const MIN_QUOTA_WARNING_THRESHOLD = 5;
const MAX_QUOTA_WARNING_THRESHOLD = 50;
const MIN_QUOTA_CRITICAL_THRESHOLD = 1;
const MAX_QUOTA_CRITICAL_THRESHOLD = 30;
const MIN_QUOTA_WARNING_PCT = 50;
const MAX_QUOTA_WARNING_PCT = 95;
const MIN_SOUND_VOLUME_PCT = 0;
const MAX_STANDARD_SOUND_VOLUME_PCT = 100;
const MAX_BOOST_SOUND_VOLUME_PCT = 300;

const STATUS_BAR_VISIBILITY_KEYS: ReadonlyArray<keyof StatusBarVisibilitySettings> = [
  'statusBarShowConnection',
  'statusBarShowActivity',
  'statusBarShowContext',
  'statusBarShowQuota',
  'statusBarShowWorkspace',
];

const SETTING_KEYS: ReadonlyArray<keyof ExtensionSettings> = [
  'desktopNotifications',
  'soundAlerts',
  'soundPreset',
  'soundPresetInput',
  'soundVolumePct',
  'soundVolumeBoost',
  'notificationChannel',
  'nativeNotificationsOnlyWhenUnfocused',
  'notifyOnTaskComplete',
  'disableFinishAlertOnSubagents',
  'idleDisturbMode',
  'activityCurrentWorkspaceOnly',
  'notifyOnLowQuota',
  'quotaWarningThreshold',
  'quotaCriticalThreshold',
  'pollingIntervalSec',
  'quotaWarningThresholdPct',
  'themeMode',
  ...STATUS_BAR_VISIBILITY_KEYS,
];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInteger(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!isFiniteNumber(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeSoundPreset(value: unknown, fallback: SoundPreset): SoundPreset {
  if (value === 'pop-soft') {
    return 'pop-playful';
  }
  if (value === 'bell-crisp') {
    return 'bell-soft';
  }
  if (isSoundPreset(value)) {
    return value;
  }
  return fallback;
}

function normalizeThemeMode(value: unknown, fallback: ThemeMode): ThemeMode {
  return isThemeMode(value) ? value : fallback;
}

function normalizeNotificationChannel(
  value: unknown,
  fallback: NotificationChannel,
): NotificationChannel {
  return isNotificationChannel(value) ? value : fallback;
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function resolveThresholdPair(
  raw: Partial<ExtensionSettings>,
  fallbackWarning: number,
): { quotaWarningThreshold: number; quotaWarningThresholdPct: number } {
  if (isFiniteNumber(raw.quotaWarningThreshold)) {
    const quotaWarningThreshold = clampInteger(
      raw.quotaWarningThreshold,
      MIN_QUOTA_WARNING_THRESHOLD,
      MAX_QUOTA_WARNING_THRESHOLD,
      fallbackWarning,
    );
    return {
      quotaWarningThreshold,
      quotaWarningThresholdPct: 100 - quotaWarningThreshold,
    };
  }

  if (isFiniteNumber(raw.quotaWarningThresholdPct)) {
    const quotaWarningThresholdPct = clampInteger(
      raw.quotaWarningThresholdPct,
      MIN_QUOTA_WARNING_PCT,
      MAX_QUOTA_WARNING_PCT,
      100 - fallbackWarning,
    );
    return {
      quotaWarningThreshold: 100 - quotaWarningThresholdPct,
      quotaWarningThresholdPct,
    };
  }

  const quotaWarningThreshold = clampInteger(
    fallbackWarning,
    MIN_QUOTA_WARNING_THRESHOLD,
    MAX_QUOTA_WARNING_THRESHOLD,
    20,
  );
  return {
    quotaWarningThreshold,
    quotaWarningThresholdPct: 100 - quotaWarningThreshold,
  };
}

function normalizeBaseSettings(base?: ExtensionSettings): ExtensionSettings {
  const defaults = createDefaultAlertSettings();
  if (!base) {
    return defaults;
  }

  const { quotaWarningThreshold, quotaWarningThresholdPct } = resolveThresholdPair(
    base,
    defaults.quotaWarningThreshold,
  );
  const rawCritical = clampInteger(
    base.quotaCriticalThreshold,
    MIN_QUOTA_CRITICAL_THRESHOLD,
    MAX_QUOTA_CRITICAL_THRESHOLD,
    defaults.quotaCriticalThreshold,
  );
  const soundVolumeBoost = normalizeBoolean(
    base.soundVolumeBoost,
    defaults.soundVolumeBoost,
  );
  const maxVolumePct = soundVolumeBoost
    ? MAX_BOOST_SOUND_VOLUME_PCT
    : MAX_STANDARD_SOUND_VOLUME_PCT;
  const soundVolumePct = clampInteger(
    base.soundVolumePct,
    MIN_SOUND_VOLUME_PCT,
    maxVolumePct,
    defaults.soundVolumePct,
  );

  return {
    desktopNotifications: normalizeBoolean(
      base.desktopNotifications,
      defaults.desktopNotifications,
    ),
    soundAlerts: normalizeBoolean(base.soundAlerts, defaults.soundAlerts),
    soundPreset: normalizeSoundPreset(base.soundPreset, defaults.soundPreset),
    soundPresetInput: normalizeSoundPreset(
      base.soundPresetInput,
      defaults.soundPresetInput,
    ),
    soundVolumePct,
    soundVolumeBoost,
    notificationChannel: normalizeNotificationChannel(
      base.notificationChannel,
      defaults.notificationChannel,
    ),
    nativeNotificationsOnlyWhenUnfocused: normalizeBoolean(
      base.nativeNotificationsOnlyWhenUnfocused,
      defaults.nativeNotificationsOnlyWhenUnfocused,
    ),
    notifyOnTaskComplete: normalizeBoolean(
      base.notifyOnTaskComplete,
      defaults.notifyOnTaskComplete,
    ),
    disableFinishAlertOnSubagents: normalizeBoolean(
      base.disableFinishAlertOnSubagents,
      defaults.disableFinishAlertOnSubagents,
    ),
    idleDisturbMode: normalizeBoolean(
      base.idleDisturbMode,
      defaults.idleDisturbMode,
    ),
    activityCurrentWorkspaceOnly: normalizeBoolean(
      base.activityCurrentWorkspaceOnly,
      defaults.activityCurrentWorkspaceOnly,
    ),
    notifyOnLowQuota: normalizeBoolean(
      base.notifyOnLowQuota,
      defaults.notifyOnLowQuota,
    ),
    quotaWarningThreshold,
    quotaCriticalThreshold: Math.min(quotaWarningThreshold, rawCritical),
    pollingIntervalSec: clampInteger(
      base.pollingIntervalSec,
      MIN_POLLING_INTERVAL_SEC,
      MAX_POLLING_INTERVAL_SEC,
      defaults.pollingIntervalSec,
    ),
    quotaWarningThresholdPct,
    themeMode: normalizeThemeMode(base.themeMode, defaults.themeMode),
    statusBarShowConnection: normalizeBoolean(
      base.statusBarShowConnection,
      defaults.statusBarShowConnection,
    ),
    statusBarShowActivity: normalizeBoolean(
      base.statusBarShowActivity,
      defaults.statusBarShowActivity,
    ),
    statusBarShowContext: normalizeBoolean(
      base.statusBarShowContext,
      defaults.statusBarShowContext,
    ),
    statusBarShowQuota: normalizeBoolean(
      base.statusBarShowQuota,
      defaults.statusBarShowQuota,
    ),
    statusBarShowWorkspace: normalizeBoolean(
      base.statusBarShowWorkspace,
      defaults.statusBarShowWorkspace,
    ),
  };
}

/**
 * Normalizes partial or untrusted extension settings into valid, internally consistent bounds.
 */
export function normalizeExtensionSettings(
  raw: Partial<ExtensionSettings>,
  base?: ExtensionSettings,
): ExtensionSettings {
  const baseline = normalizeBaseSettings(base);
  const { quotaWarningThreshold, quotaWarningThresholdPct } = resolveThresholdPair(
    raw,
    baseline.quotaWarningThreshold,
  );

  const clampedCritical = clampInteger(
    raw.quotaCriticalThreshold,
    MIN_QUOTA_CRITICAL_THRESHOLD,
    MAX_QUOTA_CRITICAL_THRESHOLD,
    baseline.quotaCriticalThreshold,
  );
  const soundVolumeBoost = normalizeBoolean(
    raw.soundVolumeBoost,
    baseline.soundVolumeBoost,
  );
  const maxVolumePct = soundVolumeBoost
    ? MAX_BOOST_SOUND_VOLUME_PCT
    : MAX_STANDARD_SOUND_VOLUME_PCT;
  const rawVolume =
    raw.soundVolumePct !== undefined
      ? raw.soundVolumePct
      : baseline.soundVolumePct;
  const soundVolumePct = clampInteger(
    rawVolume,
    MIN_SOUND_VOLUME_PCT,
    maxVolumePct,
    Math.min(maxVolumePct, baseline.soundVolumePct),
  );

  return {
    desktopNotifications: normalizeBoolean(
      raw.desktopNotifications,
      baseline.desktopNotifications,
    ),
    soundAlerts: normalizeBoolean(raw.soundAlerts, baseline.soundAlerts),
    soundPreset: normalizeSoundPreset(raw.soundPreset, baseline.soundPreset),
    soundPresetInput: normalizeSoundPreset(
      raw.soundPresetInput,
      baseline.soundPresetInput,
    ),
    soundVolumePct,
    soundVolumeBoost,
    notificationChannel: normalizeNotificationChannel(
      raw.notificationChannel,
      baseline.notificationChannel,
    ),
    nativeNotificationsOnlyWhenUnfocused: normalizeBoolean(
      raw.nativeNotificationsOnlyWhenUnfocused,
      baseline.nativeNotificationsOnlyWhenUnfocused,
    ),
    notifyOnTaskComplete: normalizeBoolean(
      raw.notifyOnTaskComplete,
      baseline.notifyOnTaskComplete,
    ),
    disableFinishAlertOnSubagents: normalizeBoolean(
      raw.disableFinishAlertOnSubagents,
      baseline.disableFinishAlertOnSubagents,
    ),
    idleDisturbMode: normalizeBoolean(
      raw.idleDisturbMode,
      baseline.idleDisturbMode,
    ),
    activityCurrentWorkspaceOnly: normalizeBoolean(
      raw.activityCurrentWorkspaceOnly,
      baseline.activityCurrentWorkspaceOnly,
    ),
    notifyOnLowQuota: normalizeBoolean(
      raw.notifyOnLowQuota,
      baseline.notifyOnLowQuota,
    ),
    quotaWarningThreshold,
    quotaCriticalThreshold: Math.min(quotaWarningThreshold, clampedCritical),
    pollingIntervalSec: clampInteger(
      raw.pollingIntervalSec,
      MIN_POLLING_INTERVAL_SEC,
      MAX_POLLING_INTERVAL_SEC,
      baseline.pollingIntervalSec,
    ),
    quotaWarningThresholdPct,
    themeMode: normalizeThemeMode(raw.themeMode, baseline.themeMode),
    statusBarShowConnection: normalizeBoolean(
      raw.statusBarShowConnection,
      baseline.statusBarShowConnection,
    ),
    statusBarShowActivity: normalizeBoolean(
      raw.statusBarShowActivity,
      baseline.statusBarShowActivity,
    ),
    statusBarShowContext: normalizeBoolean(
      raw.statusBarShowContext,
      baseline.statusBarShowContext,
    ),
    statusBarShowQuota: normalizeBoolean(
      raw.statusBarShowQuota,
      baseline.statusBarShowQuota,
    ),
    statusBarShowWorkspace: normalizeBoolean(
      raw.statusBarShowWorkspace,
      baseline.statusBarShowWorkspace,
    ),
  };
}

function areSettingsEqual(a: ExtensionSettings, b: ExtensionSettings): boolean {
  return SETTING_KEYS.every((key) => a[key] === b[key]);
}

function hasExplicitOverride(
  config: vscode.WorkspaceConfiguration,
  key: keyof ExtensionSettings,
): boolean | undefined {
  if (typeof config.inspect !== 'function') {
    return undefined;
  }
  const inspected = config.inspect(key);
  if (!inspected) {
    return false;
  }
  return (
    inspected.globalValue !== undefined ||
    inspected.workspaceValue !== undefined ||
    inspected.workspaceFolderValue !== undefined
  );
}

function readRawFromConfig(
  config: vscode.WorkspaceConfiguration,
  previous?: ExtensionSettings,
): Partial<ExtensionSettings> {
  const raw: Partial<ExtensionSettings> = {};

  const desktopNotifications = config.get<unknown>('desktopNotifications');
  if (typeof desktopNotifications === 'boolean') {
    raw.desktopNotifications = desktopNotifications;
  }

  const soundAlerts = config.get<unknown>('soundAlerts');
  if (typeof soundAlerts === 'boolean') {
    raw.soundAlerts = soundAlerts;
  }

  const soundPreset = config.get<unknown>('soundPreset');
  if (typeof soundPreset === 'string') {
    raw.soundPreset = soundPreset as SoundPreset;
  }

  const soundPresetInput = config.get<unknown>('soundPresetInput');
  if (typeof soundPresetInput === 'string') {
    raw.soundPresetInput = soundPresetInput as SoundPreset;
  }

  const soundVolumePct = config.get<unknown>('soundVolumePct');
  if (isFiniteNumber(soundVolumePct)) {
    raw.soundVolumePct = soundVolumePct;
  }

  const soundVolumeBoost = config.get<unknown>('soundVolumeBoost');
  if (typeof soundVolumeBoost === 'boolean') {
    raw.soundVolumeBoost = soundVolumeBoost;
  }

  const notificationChannel = config.get<unknown>('notificationChannel');
  if (typeof notificationChannel === 'string') {
    raw.notificationChannel = notificationChannel as NotificationChannel;
  }

  const nativeNotificationsOnlyWhenUnfocused = config.get<unknown>(
    'nativeNotificationsOnlyWhenUnfocused',
  );
  if (typeof nativeNotificationsOnlyWhenUnfocused === 'boolean') {
    raw.nativeNotificationsOnlyWhenUnfocused =
      nativeNotificationsOnlyWhenUnfocused;
  }

  const notifyOnTaskComplete = config.get<unknown>('notifyOnTaskComplete');
  if (typeof notifyOnTaskComplete === 'boolean') {
    raw.notifyOnTaskComplete = notifyOnTaskComplete;
  }

  const disableFinishAlertOnSubagents = config.get<unknown>(
    'disableFinishAlertOnSubagents',
  );
  if (typeof disableFinishAlertOnSubagents === 'boolean') {
    raw.disableFinishAlertOnSubagents = disableFinishAlertOnSubagents;
  }

  const idleDisturbMode = config.get<unknown>('idleDisturbMode');
  if (typeof idleDisturbMode === 'boolean') {
    raw.idleDisturbMode = idleDisturbMode;
  }

  const activityCurrentWorkspaceOnly = config.get<unknown>(
    'activityCurrentWorkspaceOnly',
  );
  if (typeof activityCurrentWorkspaceOnly === 'boolean') {
    raw.activityCurrentWorkspaceOnly = activityCurrentWorkspaceOnly;
  }

  const notifyOnLowQuota = config.get<unknown>('notifyOnLowQuota');
  if (typeof notifyOnLowQuota === 'boolean') {
    raw.notifyOnLowQuota = notifyOnLowQuota;
  }

  const quotaCriticalThreshold = config.get<unknown>('quotaCriticalThreshold');
  if (isFiniteNumber(quotaCriticalThreshold)) {
    raw.quotaCriticalThreshold = quotaCriticalThreshold;
  }

  const pollingIntervalSec = config.get<unknown>('pollingIntervalSec');
  if (isFiniteNumber(pollingIntervalSec)) {
    raw.pollingIntervalSec = pollingIntervalSec;
  }

  const themeMode = config.get<unknown>('themeMode');
  if (typeof themeMode === 'string') {
    raw.themeMode = themeMode as ThemeMode;
  }

  for (const key of STATUS_BAR_VISIBILITY_KEYS) {
    const value = config.get<unknown>(key);
    if (typeof value === 'boolean') {
      raw[key] = value;
    }
  }

  const warningRemaining = config.get<unknown>('quotaWarningThreshold');
  const warningUsedPct = config.get<unknown>('quotaWarningThresholdPct');
  const hasRemaining = isFiniteNumber(warningRemaining);
  const hasUsedPct = isFiniteNumber(warningUsedPct);

  if (hasRemaining && hasUsedPct) {
    const remainingOverridden = hasExplicitOverride(config, 'quotaWarningThreshold');
    const usedPctOverridden = hasExplicitOverride(config, 'quotaWarningThresholdPct');

    if (usedPctOverridden === true && remainingOverridden === false) {
      raw.quotaWarningThresholdPct = warningUsedPct;
    } else if (remainingOverridden === true && usedPctOverridden === false) {
      raw.quotaWarningThreshold = warningRemaining;
    } else if (
      previous &&
      warningRemaining === previous.quotaWarningThreshold &&
      warningUsedPct !== previous.quotaWarningThresholdPct
    ) {
      raw.quotaWarningThresholdPct = warningUsedPct;
    } else if (
      !previous &&
      remainingOverridden === undefined &&
      warningRemaining === 20 &&
      warningUsedPct !== 80
    ) {
      raw.quotaWarningThresholdPct = warningUsedPct;
    } else {
      raw.quotaWarningThreshold = warningRemaining;
    }
  } else if (hasRemaining) {
    raw.quotaWarningThreshold = warningRemaining;
  } else if (hasUsedPct) {
    raw.quotaWarningThresholdPct = warningUsedPct;
  }

  return raw;
}

function readRawFromWorkspaceState(raw: unknown): Partial<ExtensionSettings> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }

  const record = raw as Record<string, unknown>;
  const parsed: Partial<ExtensionSettings> = {};

  const booleanKeys: ReadonlyArray<
    | 'desktopNotifications'
    | 'soundAlerts'
    | 'soundVolumeBoost'
    | 'nativeNotificationsOnlyWhenUnfocused'
    | 'notifyOnTaskComplete'
    | 'disableFinishAlertOnSubagents'
    | 'idleDisturbMode'
    | 'activityCurrentWorkspaceOnly'
    | 'notifyOnLowQuota'
    | keyof StatusBarVisibilitySettings
  > = [
    'desktopNotifications',
    'soundAlerts',
    'soundVolumeBoost',
    'nativeNotificationsOnlyWhenUnfocused',
    'notifyOnTaskComplete',
    'disableFinishAlertOnSubagents',
    'idleDisturbMode',
    'activityCurrentWorkspaceOnly',
    'notifyOnLowQuota',
    ...STATUS_BAR_VISIBILITY_KEYS,
  ];

  for (const key of booleanKeys) {
    if (typeof record[key] === 'boolean') {
      parsed[key] = record[key] as boolean;
    }
  }

  if (
    typeof record.soundPreset === 'string' &&
    (isSoundPreset(record.soundPreset) ||
      record.soundPreset === 'pop-soft' ||
      record.soundPreset === 'bell-crisp')
  ) {
    parsed.soundPreset = record.soundPreset as SoundPreset;
  }

  if (
    typeof record.soundPresetInput === 'string' &&
    (isSoundPreset(record.soundPresetInput) ||
      record.soundPresetInput === 'pop-soft' ||
      record.soundPresetInput === 'bell-crisp')
  ) {
    parsed.soundPresetInput = record.soundPresetInput as SoundPreset;
  }

  if (isNotificationChannel(record.notificationChannel)) {
    parsed.notificationChannel = record.notificationChannel;
  }

  if (isThemeMode(record.themeMode)) {
    parsed.themeMode = record.themeMode;
  }

  if (isFiniteNumber(record.soundVolumePct)) {
    parsed.soundVolumePct = record.soundVolumePct;
  }

  if (isFiniteNumber(record.quotaCriticalThreshold)) {
    parsed.quotaCriticalThreshold = record.quotaCriticalThreshold;
  }

  if (isFiniteNumber(record.pollingIntervalSec)) {
    parsed.pollingIntervalSec = record.pollingIntervalSec;
  }

  if (isFiniteNumber(record.quotaWarningThreshold)) {
    parsed.quotaWarningThreshold = record.quotaWarningThreshold;
  }

  if (isFiniteNumber(record.quotaWarningThresholdPct)) {
    parsed.quotaWarningThresholdPct = record.quotaWarningThresholdPct;
  }

  return parsed;
}

/**
 * Manages two-way synchronization between VS Code configuration and normalized extension settings.
 */
export class SettingsService implements vscode.Disposable {
  private settings: ExtensionSettings;
  private configBaseline?: ExtensionSettings;
  private readonly workspaceState?: vscode.Memento;
  private workspaceOverrides: Partial<ExtensionSettings> = {};
  private persistQueue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(settings: ExtensionSettings) => void>();
  private readonly disposables: vscode.Disposable[] = [];
  private pendingUpdates = 0;
  private disposed = false;

  public constructor(
    optionsOrListener?:
      | SettingsServiceOptions
      | ((settings: ExtensionSettings) => void),
  ) {
    const options: SettingsServiceOptions =
      typeof optionsOrListener === 'function'
        ? { onDidChange: optionsOrListener }
        : (optionsOrListener ?? {});
    this.workspaceState = options.workspaceState;
    this.settings = this.readNormalizedFromConfig();
    if (options.onDidChange) {
      this.listeners.add(options.onDidChange);
    }

    if (typeof vscode.workspace.onDidChangeConfiguration === 'function') {
      this.disposables.push(
        vscode.workspace.onDidChangeConfiguration((event) => {
          if (
            this.disposed ||
            this.pendingUpdates > 0 ||
            !event.affectsConfiguration(CONFIG_SECTION)
          ) {
            return;
          }
          const prev = this.settings;
          const next = this.syncFromConfig();
          if (!areSettingsEqual(prev, next)) {
            this.notifyListeners();
          }
        }),
      );
    }
  }

  public onDidChange(
    listener: (settings: ExtensionSettings) => void,
  ): vscode.Disposable {
    if (this.disposed) {
      return { dispose: () => {} };
    }
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }

  public getSettings(): ExtensionSettings {
    return { ...this.settings };
  }

  public syncFromConfig(): ExtensionSettings {
    this.settings = this.readNormalizedFromConfig(this.settings);
    return { ...this.settings };
  }

  public async updateSettings(
    patch: Partial<ExtensionSettings>,
  ): Promise<ExtensionSettings> {
    const prev = this.settings;
    const next = normalizeExtensionSettings(patch, prev);
    const changedKeys = SETTING_KEYS.filter((key) => next[key] !== prev[key]);

    this.settings = next;

    if (this.workspaceState) {
      if (changedKeys.length > 0) {
        const nextOverrides: Partial<ExtensionSettings> = {
          ...this.workspaceOverrides,
        };
        for (const key of changedKeys) {
          (nextOverrides as Record<string, unknown>)[key] = next[key];
        }
        this.workspaceOverrides = nextOverrides;
        const snapshot: Partial<ExtensionSettings> = { ...nextOverrides };

        this.persistQueue = this.persistQueue.then(async () => {
          try {
            await this.workspaceState?.update(
              WORKSPACE_SETTINGS_STORAGE_KEY,
              snapshot,
            );
          } catch {
            // Swallow storage errors safely so workspace updates never crash the host.
          }
        });
        await this.persistQueue;
        this.notifyListeners();
      }

      return { ...this.settings };
    }

    if (changedKeys.length > 0) {
      const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
      this.pendingUpdates += 1;
      try {
        for (const key of changedKeys) {
          await config.update(key, next[key], vscode.ConfigurationTarget.Global);
        }
      } finally {
        this.pendingUpdates = Math.max(0, this.pendingUpdates - 1);
      }
      this.notifyListeners();
    }

    return { ...this.settings };
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    while (this.disposables.length > 0) {
      this.disposables.pop()?.dispose();
    }
    this.listeners.clear();
  }

  private readNormalizedFromConfig(
    previous?: ExtensionSettings,
  ): ExtensionSettings {
    const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
    if (this.workspaceState) {
      const configBaseline = normalizeExtensionSettings(
        readRawFromConfig(config, this.configBaseline ?? previous),
      );
      this.configBaseline = configBaseline;
      this.workspaceOverrides = readRawFromWorkspaceState(
        this.workspaceState.get<unknown>(WORKSPACE_SETTINGS_STORAGE_KEY),
      );
      return normalizeExtensionSettings(this.workspaceOverrides, configBaseline);
    }
    const raw = readRawFromConfig(config, previous);
    return normalizeExtensionSettings(raw);
  }

  private notifyListeners(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.getSettings();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
