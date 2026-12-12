import {
  AGENT_ACTIVITY_STATES,
  AGENT_ACTIVITY_STATUSES,
  CONNECTION_STATUSES,
  MD_PREVIEW_MODES,
  MD_PREVIEW_STATUSES,
  NOTIFICATION_CHANNELS,
  PROVIDER_IDS,
  SOUND_PRESETS,
  THEME_MODES,
  WINDOW_MODES,
  type AlertSettings,
  type ExtensionState,
  type MdPreviewMode,
  type MdPreviewState,
  type MdPreviewStatus,
  type NotificationChannel,
  type ProviderId,
  type RecentChatSummary,
  type SoundPreset,
  type ThemeMode,
  type WindowContextState,
  type WindowMode,
  type WorkspaceUiLayoutState,
} from './types';

export const SOUND_PLAY_REASONS = [
  'test',
  'task-complete',
  'needs-input',
  'quota-warning',
  'quota-critical',
] as const;
export type SoundPlayReason = (typeof SOUND_PLAY_REASONS)[number];

export type HostToWebviewMessage =
  | { type: 'state:update'; payload: ExtensionState }
  | { type: 'ui:openSettings' }
  | {
    type: 'sound:play';
    payload: {
      preset: SoundPreset;
      reason: SoundPlayReason;
    };
  }
  | { type: 'mdPreview:update'; payload: MdPreviewState }
  | { type: 'window:context'; payload: WindowContextState };

export type WebviewToHostMessage =
  | { type: 'webview:ready' }
  | { type: 'action:refresh' }
  | { type: 'action:hardReset' }
  | { type: 'action:openVscodeSettings' }
  | { type: 'window:popOut' }
  | { type: 'window:toggleAlwaysOnTop'; payload?: { enabled?: boolean } }
  | { type: 'settings:update'; payload: Partial<AlertSettings> }
  | { type: 'ui:updateLayout'; payload: Partial<WorkspaceUiLayoutState> }
  | { type: 'provider:select'; payload: { provider: ProviderId } }
  | { type: 'sound:test'; payload?: { preset?: SoundPreset } }
  | { type: 'mdPreview:selectFile' }
  | { type: 'mdPreview:clearFile' }
  | { type: 'mdPreview:openInEditor' }
  | { type: 'mdPreview:setCollapsed'; payload: { collapsed: boolean } }
  | { type: 'mdPreview:setScrollTop'; payload: { scrollTop: number } }
  | { type: 'chat:open'; payload?: { cascadeId?: string } }
  | { type: 'chat:refresh' }
  | { type: 'chat:select'; payload: { cascadeId: string | null } };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(
  allowed: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === 'string' && (allowed as readonly string[]).includes(value)
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isProviderId(value: unknown): value is ProviderId {
  return isOneOf(PROVIDER_IDS, value);
}

export function isSoundPreset(value: unknown): value is SoundPreset {
  return isOneOf(SOUND_PRESETS, value);
}

export function isNotificationChannel(
  value: unknown,
): value is NotificationChannel {
  return isOneOf(NOTIFICATION_CHANNELS, value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return isOneOf(THEME_MODES, value);
}

export function isWindowMode(value: unknown): value is WindowMode {
  return isOneOf(WINDOW_MODES, value);
}

export function isMdPreviewMode(value: unknown): value is MdPreviewMode {
  return isOneOf(MD_PREVIEW_MODES, value);
}

export function isMdPreviewStatus(value: unknown): value is MdPreviewStatus {
  return isOneOf(MD_PREVIEW_STATUSES, value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) {
    return false;
  }
  return Object.values(value).every((entry) => typeof entry === 'string');
}

export function isMdPreviewState(value: unknown): value is MdPreviewState {
  if (!isRecord(value)) {
    return false;
  }
  return (
    isMdPreviewStatus(value.status) &&
    (value.fileName === null || typeof value.fileName === 'string') &&
    (value.relativePath === null || typeof value.relativePath === 'string') &&
    isMdPreviewMode(value.mode) &&
    typeof value.content === 'string' &&
    isStringRecord(value.resolvedImageMap) &&
    typeof value.collapsed === 'boolean' &&
    isFiniteNumber(value.scrollTop) &&
    value.scrollTop >= 0 &&
    (value.lastUpdatedIso === null || typeof value.lastUpdatedIso === 'string') &&
    (value.errorMessage === undefined || typeof value.errorMessage === 'string')
  );
}

export function isRecentChatSummary(value: unknown): value is RecentChatSummary {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.cascadeId === 'string' &&
    value.cascadeId.trim().length > 0 &&
    typeof value.title === 'string' &&
    isOneOf(AGENT_ACTIVITY_STATES, value.status) &&
    isFiniteNumber(value.updatedAt) &&
    value.updatedAt >= 0 &&
    typeof value.matchesWorkspace === 'boolean'
  );
}

function isSoundPlayReason(value: unknown): value is SoundPlayReason {
  return isOneOf(SOUND_PLAY_REASONS, value);
}

export function isWorkspaceUiLayoutState(
  value: unknown,
): value is WorkspaceUiLayoutState {
  if (!isRecord(value)) {
    return false;
  }
  return (
    isFiniteNumber(value.activityFeedHeight) &&
    isFiniteNumber(value.mdPreviewHeight) &&
    typeof value.limitsCollapsed === 'boolean' &&
    typeof value.activeChatCollapsed === 'boolean' &&
    typeof value.alertsCollapsed === 'boolean' &&
    isProviderId(value.selectedProvider)
  );
}

function isValidPartialWorkspaceUiLayoutState(
  value: unknown,
): value is Partial<WorkspaceUiLayoutState> {
  if (!isRecord(value)) {
    return false;
  }
  if (
    value.activityFeedHeight !== undefined &&
    !isFiniteNumber(value.activityFeedHeight)
  ) {
    return false;
  }
  if (
    value.mdPreviewHeight !== undefined &&
    !isFiniteNumber(value.mdPreviewHeight)
  ) {
    return false;
  }
  if (
    value.limitsCollapsed !== undefined &&
    typeof value.limitsCollapsed !== 'boolean'
  ) {
    return false;
  }
  if (
    value.activeChatCollapsed !== undefined &&
    typeof value.activeChatCollapsed !== 'boolean'
  ) {
    return false;
  }
  if (
    value.alertsCollapsed !== undefined &&
    typeof value.alertsCollapsed !== 'boolean'
  ) {
    return false;
  }
  if (
    value.selectedProvider !== undefined &&
    !isProviderId(value.selectedProvider)
  ) {
    return false;
  }
  return true;
}

function isValidPartialAlertSettings(
  value: unknown,
): value is Partial<AlertSettings> {
  if (!isRecord(value)) {
    return false;
  }

  if (
    value.desktopNotifications !== undefined &&
    typeof value.desktopNotifications !== 'boolean'
  ) {
    return false;
  }
  if (
    value.soundAlerts !== undefined &&
    typeof value.soundAlerts !== 'boolean'
  ) {
    return false;
  }
  if (value.soundPreset !== undefined && !isSoundPreset(value.soundPreset)) {
    return false;
  }
  if (
    value.soundPresetInput !== undefined &&
    !isSoundPreset(value.soundPresetInput)
  ) {
    return false;
  }
  if (
    value.soundVolumePct !== undefined &&
    (!isFiniteNumber(value.soundVolumePct) ||
      value.soundVolumePct < 0 ||
      value.soundVolumePct > 300)
  ) {
    return false;
  }
  if (
    value.soundVolumeBoost !== undefined &&
    typeof value.soundVolumeBoost !== 'boolean'
  ) {
    return false;
  }
  if (
    value.notificationChannel !== undefined &&
    !isNotificationChannel(value.notificationChannel)
  ) {
    return false;
  }
  if (
    value.nativeNotificationsOnlyWhenUnfocused !== undefined &&
    typeof value.nativeNotificationsOnlyWhenUnfocused !== 'boolean'
  ) {
    return false;
  }
  if (
    value.notifyOnTaskComplete !== undefined &&
    typeof value.notifyOnTaskComplete !== 'boolean'
  ) {
    return false;
  }
  if (
    value.disableFinishAlertOnSubagents !== undefined &&
    typeof value.disableFinishAlertOnSubagents !== 'boolean'
  ) {
    return false;
  }
  if (
    value.idleDisturbMode !== undefined &&
    typeof value.idleDisturbMode !== 'boolean'
  ) {
    return false;
  }
  if (
    value.activityCurrentWorkspaceOnly !== undefined &&
    typeof value.activityCurrentWorkspaceOnly !== 'boolean'
  ) {
    return false;
  }
  if (
    value.notifyOnLowQuota !== undefined &&
    typeof value.notifyOnLowQuota !== 'boolean'
  ) {
    return false;
  }
  if (
    value.quotaWarningThreshold !== undefined &&
    !isFiniteNumber(value.quotaWarningThreshold)
  ) {
    return false;
  }
  if (
    value.quotaCriticalThreshold !== undefined &&
    !isFiniteNumber(value.quotaCriticalThreshold)
  ) {
    return false;
  }
  if (
    value.pollingIntervalSec !== undefined &&
    !isFiniteNumber(value.pollingIntervalSec)
  ) {
    return false;
  }
  if (
    value.quotaWarningThresholdPct !== undefined &&
    !isFiniteNumber(value.quotaWarningThresholdPct)
  ) {
    return false;
  }
  if (value.themeMode !== undefined && !isThemeMode(value.themeMode)) {
    return false;
  }

  const statusBarVisibilityKeys = [
    'statusBarShowConnection',
    'statusBarShowActivity',
    'statusBarShowContext',
    'statusBarShowQuota',
    'statusBarShowWorkspace',
  ] as const;

  for (const key of statusBarVisibilityKeys) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') {
      return false;
    }
  }

  return true;
}

export function isHostToWebviewMessage(
  value: unknown,
): value is HostToWebviewMessage {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false;
  }

  switch (value.type) {
    case 'state:update': {
      const payload = value.payload;
      if (!isRecord(payload)) {
        return false;
      }
      return (
        (payload.workspaceName === undefined ||
          payload.workspaceName === null ||
          typeof payload.workspaceName === 'string') &&
        isOneOf(CONNECTION_STATUSES, payload.connectionStatus) &&
        isOneOf(AGENT_ACTIVITY_STATUSES, payload.agentStatus) &&
        isProviderId(payload.selectedProvider) &&
        isRecord(payload.limits) &&
        Array.isArray(payload.activities) &&
        (payload.subagents === undefined || Array.isArray(payload.subagents)) &&
        (payload.recentChats === undefined ||
          (Array.isArray(payload.recentChats) &&
            payload.recentChats.every(isRecentChatSummary))) &&
        (payload.pinnedCascadeId === undefined ||
          payload.pinnedCascadeId === null ||
          (typeof payload.pinnedCascadeId === 'string' &&
            payload.pinnedCascadeId.trim().length > 0)) &&
        isRecord(payload.settings) &&
        isMdPreviewState(payload.mdPreview) &&
        (payload.uiLayout === undefined ||
          isWorkspaceUiLayoutState(payload.uiLayout))
      );
    }
    case 'ui:openSettings':
      return true;
    case 'sound:play': {
      const payload = value.payload;
      if (!isRecord(payload)) {
        return false;
      }
      return isSoundPreset(payload.preset) && isSoundPlayReason(payload.reason);
    }
    case 'mdPreview:update':
      return isMdPreviewState(value.payload);
    case 'window:context': {
      const payload = value.payload;
      if (!isRecord(payload)) {
        return false;
      }
      return isWindowMode(payload.mode) && typeof payload.alwaysOnTop === 'boolean';
    }
    default:
      return false;
  }
}

const MAX_CASCADE_ID_LENGTH = 256;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function isValidCascadeId(value: unknown): value is string {
  if (typeof value !== 'string' || hasControlChars(value)) {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_CASCADE_ID_LENGTH;
}

export function isWebviewToHostMessage(
  value: unknown,
): value is WebviewToHostMessage {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false;
  }

  switch (value.type) {
    case 'webview:ready':
    case 'action:refresh':
    case 'action:hardReset':
    case 'action:openVscodeSettings':
    case 'window:popOut':
    case 'mdPreview:selectFile':
    case 'mdPreview:clearFile':
    case 'mdPreview:openInEditor':
    case 'chat:refresh':
      return true;
    case 'window:toggleAlwaysOnTop':
      if (value.payload === undefined) {
        return true;
      }
      if (!isRecord(value.payload)) {
        return false;
      }
      return (
        value.payload.enabled === undefined ||
        typeof value.payload.enabled === 'boolean'
      );
    case 'mdPreview:setCollapsed':
      return (
        isRecord(value.payload) && typeof value.payload.collapsed === 'boolean'
      );
    case 'mdPreview:setScrollTop':
      return (
        isRecord(value.payload) &&
        isFiniteNumber(value.payload.scrollTop) &&
        value.payload.scrollTop >= 0
      );
    case 'settings:update':
      return isValidPartialAlertSettings(value.payload);
    case 'ui:updateLayout':
      return isValidPartialWorkspaceUiLayoutState(value.payload);
    case 'provider:select':
      return isRecord(value.payload) && isProviderId(value.payload.provider);
    case 'sound:test':
      if (value.payload === undefined) {
        return true;
      }
      if (!isRecord(value.payload)) {
        return false;
      }
      return (
        value.payload.preset === undefined ||
        isSoundPreset(value.payload.preset)
      );
    case 'chat:open':
      if (value.payload === undefined) {
        return true;
      }
      if (!isRecord(value.payload)) {
        return false;
      }
      return (
        value.payload.cascadeId === undefined ||
        isValidCascadeId(value.payload.cascadeId)
      );
    case 'chat:select':
      if (!isRecord(value.payload)) {
        return false;
      }
      return (
        value.payload.cascadeId === null ||
        isValidCascadeId(value.payload.cascadeId)
      );
    default:
      return false;
  }
}
