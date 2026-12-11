export const PROVIDER_IDS = ['gemini', 'claude'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const CONNECTION_STATUSES = [
  'connected',
  'connecting',
  'disconnected',
  'error',
] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const AGENT_ACTIVITY_STATES = [
  'idle',
  'thinking',
  'waiting_for_input',
  'disconnected',
] as const;
export type AgentActivityState = (typeof AGENT_ACTIVITY_STATES)[number];

export const AGENT_ACTIVITY_STATUSES = [
  'idle',
  'thinking',
  'waiting_for_input',
  'disconnected',
  'working',
  'error',
] as const;
export type AgentActivityStatus = (typeof AGENT_ACTIVITY_STATUSES)[number];

export const ACTIVITY_ITEM_KINDS = [
  'thinking',
  'completed',
  'warning',
  'connection',
  'info',
  'error',
] as const;
export type ActivityItemKind = (typeof ACTIVITY_ITEM_KINDS)[number];

export const SOUND_PRESETS = [
  'chime-subtle',
  'bell-soft',
  'pop-playful',
  'ping-crisp',
] as const;
export type SoundPreset = (typeof SOUND_PRESETS)[number];

export const SOUND_PRESET_LABELS: Record<SoundPreset, string> = {
  'chime-subtle': 'Chime (Subtle)',
  'bell-soft': 'Bell (Soft)',
  'pop-playful': 'Pop (Playful)',
  'ping-crisp': 'Ping (Crisp)',
};

export const NOTIFICATION_CHANNELS = ['vscode', 'native', 'both'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannel, string> = {
  vscode: 'VS Code Only',
  native: 'macOS Native',
  both: 'Both',
};

export const THEME_MODES = ['auto', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const WINDOW_MODES = ['sidebar', 'floating'] as const;
export type WindowMode = (typeof WINDOW_MODES)[number];

export interface WindowContextState {
  mode: WindowMode;
  alwaysOnTop: boolean;
}

export const SERVER_PROTOCOLS = ['https', 'http'] as const;
export type ServerProtocol = (typeof SERVER_PROTOCOLS)[number];

export const MD_PREVIEW_MODES = ['markdown', 'plaintext'] as const;
export type MdPreviewMode = (typeof MD_PREVIEW_MODES)[number];

export const ACTIVITY_HEIGHT_DEFAULT = 220;
export const ACTIVITY_HEIGHT_MIN = 100;
export const ACTIVITY_HEIGHT_MAX = 600;

export const MD_PREVIEW_HEIGHT_DEFAULT = 320;
export const MD_PREVIEW_HEIGHT_MIN = 120;
export const MD_PREVIEW_HEIGHT_MAX = 720;

export const ALERTS_COLLAPSED_DEFAULT = true;
export const LIMITS_COLLAPSED_DEFAULT = false;
export const ACTIVE_CHAT_COLLAPSED_DEFAULT = false;

export interface WorkspaceUiLayoutState {
  activityFeedHeight: number;
  mdPreviewHeight: number;
  limitsCollapsed: boolean;
  activeChatCollapsed: boolean;
  alertsCollapsed: boolean;
  selectedProvider: ProviderId;
}

export const MD_PREVIEW_STATUSES = [
  'empty',
  'ready',
  'missing',
  'error',
  'no-workspace',
] as const;
export type MdPreviewStatus = (typeof MD_PREVIEW_STATUSES)[number];

export interface MdPreviewState {
  status: MdPreviewStatus;
  fileName: string | null;
  relativePath: string | null;
  mode: MdPreviewMode;
  content: string;
  resolvedImageMap: Record<string, string>;
  collapsed: boolean;
  scrollTop: number;
  lastUpdatedIso: string | null;
  errorMessage?: string;
}

export interface ServerConnectionInfo {
  pid: number;
  port: number;
  protocol: ServerProtocol;
  csrfToken: string;
  discoveredAt: string;
}

export const DISCOVERY_ERROR_CODES = [
  'not_running',
  'no_csrf_token',
  'no_listening_port',
  'probe_failed',
] as const;
export type DiscoveryErrorCode = (typeof DISCOVERY_ERROR_CODES)[number];

export interface DiscoveryError {
  code: DiscoveryErrorCode;
  message: string;
}

export type DiscoveryResult =
  | { ok: true; connection: ServerConnectionInfo }
  | { ok: false; error: DiscoveryError };

export interface QuotaBucket {
  remainingFraction: number;
  remainingPercent: number;
  used: number | null;
  limit: number | null;
  resetAt: string | null;
  resetsInLabel: string;
  available: boolean;
}

export interface ModelQuotaDetail {
  modelId: string;
  label: string;
  provider: ProviderId;
  window: 'daily' | 'weekly';
  remainingFraction: number;
  remainingPercent: number;
  used: number | null;
  limit: number | null;
  resetAt: string | null;
  resetsInLabel: string;
}

export interface ProviderQuota {
  provider: ProviderId;
  daily: QuotaBucket;
  weekly: QuotaBucket;
  models: ModelQuotaDetail[];
}

export interface QuotaSnapshot {
  gemini: ProviderQuota;
  claude: ProviderQuota;
  fetchedAt: string;
  sourceEndpoint: string;
  planName?: string;
}

export interface QuotaPool {
  label: string;
  subtitle: string;
  used: number;
  limit: number;
  remaining: number;
  percentage: number;
  resetsAtIso: string | null;
  resetsInText: string;
  available?: boolean;
  hasAbsoluteCounts?: boolean;
}

export interface ProviderLimits {
  provider: ProviderId;
  daily: QuotaPool;
  weekly: QuotaPool;
  models?: ModelQuotaDetail[];
}

export interface ActiveChatContext {
  usedTokens: number;
  maxTokens: number;
  percentage: number;
  formattedUsage: string;
  title?: string;
  modelLabel?: string;
  updatedAt?: number;
  cascadeId?: string;
  matchesWorkspace?: boolean;
}

export interface ActivityItem {
  id: string;
  kind: ActivityItemKind;
  message: string;
  timestamp: number;
  cascadeId?: string;
  matchesWorkspace?: boolean;
}

export const MAX_SUBAGENTS = 5;

export const MAX_RECENT_CHATS = 8;

export interface RecentChatSummary {
  cascadeId: string;
  title: string;
  status: AgentActivityState;
  updatedAt: number;
  matchesWorkspace: boolean;
}

export interface SubagentActivitySummary {
  id: string;
  cascadeId: string;
  parentCascadeId?: string;
  role: string;
  title?: string;
  modelLabel?: string;
  status: AgentActivityState;
  currentStep?: string;
  updatedAt: number;
  matchesWorkspace?: boolean;
  activities: ActivityItem[];
}

export interface TaskCompletedEvent {
  previousState: AgentActivityState;
  nextState: Exclude<AgentActivityState, 'thinking' | 'disconnected'>;
  startedAt: number;
  completedAt: number;
  durationMs: number;
  lastStepMessage?: string;
  isSubagent?: boolean;
  cascadeId?: string;
  subagentRole?: string;
}

export function formatActivityTimestamp(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) {
    return '--:--:--';
  }
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) {
    return '--:--:--';
  }
  const pad2 = (value: number): string => String(value).padStart(2, '0');
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export interface AlertSettings {
  desktopNotifications: boolean;
  soundAlerts: boolean;
  soundPreset: SoundPreset;
  soundPresetInput: SoundPreset;
  soundVolumePct: number;
  soundVolumeBoost: boolean;
  notificationChannel: NotificationChannel;
  nativeNotificationsOnlyWhenUnfocused: boolean;
  notifyOnTaskComplete: boolean;
  disableFinishAlertOnSubagents: boolean;
  idleDisturbMode: boolean;
  activityCurrentWorkspaceOnly: boolean;
  notifyOnLowQuota: boolean;
  quotaWarningThreshold: number;
  quotaCriticalThreshold: number;
  pollingIntervalSec: number;
  quotaWarningThresholdPct: number;
  themeMode: ThemeMode;
  statusBarShowConnection: boolean;
  statusBarShowActivity: boolean;
  statusBarShowContext: boolean;
  statusBarShowQuota: boolean;
  statusBarShowWorkspace: boolean;
}

export type StatusBarVisibilitySettings = Pick<
  AlertSettings,
  | 'statusBarShowConnection'
  | 'statusBarShowActivity'
  | 'statusBarShowContext'
  | 'statusBarShowQuota'
  | 'statusBarShowWorkspace'
>;

export type ExtensionSettings = AlertSettings;

export interface ExtensionState {
  workspaceName: string | null;
  connectionStatus: ConnectionStatus;
  connectionMessage: string;
  agentStatus: AgentActivityStatus;
  selectedProvider: ProviderId;
  limits: Record<ProviderId, ProviderLimits>;
  activeChat: ActiveChatContext | null;
  recentChats: RecentChatSummary[];
  pinnedCascadeId: string | null;
  activities: ActivityItem[];
  subagents: SubagentActivitySummary[];
  settings: AlertSettings;
  mdPreview: MdPreviewState;
  uiLayout?: WorkspaceUiLayoutState;
  lastUpdatedIso: string | null;
}

export function createDefaultAlertSettings(
  overrides?: Partial<AlertSettings>,
): AlertSettings {
  const quotaWarningThreshold = overrides?.quotaWarningThreshold ?? 20;
  const quotaWarningThresholdPct =
    overrides?.quotaWarningThresholdPct ?? 100 - quotaWarningThreshold;

  return {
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
    quotaWarningThreshold,
    quotaCriticalThreshold: 10,
    pollingIntervalSec: 30,
    quotaWarningThresholdPct,
    themeMode: 'auto',
    statusBarShowConnection: true,
    statusBarShowActivity: true,
    statusBarShowContext: true,
    statusBarShowQuota: true,
    statusBarShowWorkspace: true,
    ...overrides,
  };
}

export function createEmptyQuotaPool(
  label: string,
  subtitle: string,
): QuotaPool {
  return {
    label,
    subtitle,
    used: 0,
    limit: 0,
    remaining: 0,
    percentage: 0,
    resetsAtIso: null,
    resetsInText: '—',
  };
}

export function createEmptyProviderLimits(
  provider: ProviderId,
): ProviderLimits {
  return {
    provider,
    daily: createEmptyQuotaPool('Daily Limit', 'Remaining requests'),
    weekly: createEmptyQuotaPool('Weekly Limit', 'Rolling 7-day pool'),
  };
}

export function createInitialMdPreviewState(): MdPreviewState {
  return {
    status: 'empty',
    fileName: null,
    relativePath: null,
    mode: 'markdown',
    content: '',
    resolvedImageMap: {},
    collapsed: true,
    scrollTop: 0,
    lastUpdatedIso: null,
  };
}

function clampRoundedInteger(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function createDefaultWorkspaceUiLayoutState(
  overrides?: Partial<WorkspaceUiLayoutState>,
): WorkspaceUiLayoutState {
  return normalizeWorkspaceUiLayoutState(overrides);
}

export function normalizeWorkspaceUiLayoutState(
  raw: unknown,
  base?: WorkspaceUiLayoutState,
): WorkspaceUiLayoutState {
  const baseline: WorkspaceUiLayoutState = base
    ? {
        activityFeedHeight: clampRoundedInteger(
          base.activityFeedHeight,
          ACTIVITY_HEIGHT_MIN,
          ACTIVITY_HEIGHT_MAX,
          ACTIVITY_HEIGHT_DEFAULT,
        ),
        mdPreviewHeight: clampRoundedInteger(
          base.mdPreviewHeight,
          MD_PREVIEW_HEIGHT_MIN,
          MD_PREVIEW_HEIGHT_MAX,
          MD_PREVIEW_HEIGHT_DEFAULT,
        ),
        limitsCollapsed:
          typeof base.limitsCollapsed === 'boolean'
            ? base.limitsCollapsed
            : LIMITS_COLLAPSED_DEFAULT,
        activeChatCollapsed:
          typeof base.activeChatCollapsed === 'boolean'
            ? base.activeChatCollapsed
            : ACTIVE_CHAT_COLLAPSED_DEFAULT,
        alertsCollapsed:
          typeof base.alertsCollapsed === 'boolean'
            ? base.alertsCollapsed
            : ALERTS_COLLAPSED_DEFAULT,
        selectedProvider:
          base.selectedProvider === 'gemini' || base.selectedProvider === 'claude'
            ? base.selectedProvider
            : 'gemini',
      }
    : {
        activityFeedHeight: ACTIVITY_HEIGHT_DEFAULT,
        mdPreviewHeight: MD_PREVIEW_HEIGHT_DEFAULT,
        limitsCollapsed: LIMITS_COLLAPSED_DEFAULT,
        activeChatCollapsed: ACTIVE_CHAT_COLLAPSED_DEFAULT,
        alertsCollapsed: ALERTS_COLLAPSED_DEFAULT,
        selectedProvider: 'gemini',
      };

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return baseline;
  }

  const candidate = raw as Record<string, unknown>;
  const provider = candidate.selectedProvider;

  return {
    activityFeedHeight: clampRoundedInteger(
      candidate.activityFeedHeight,
      ACTIVITY_HEIGHT_MIN,
      ACTIVITY_HEIGHT_MAX,
      baseline.activityFeedHeight,
    ),
    mdPreviewHeight: clampRoundedInteger(
      candidate.mdPreviewHeight,
      MD_PREVIEW_HEIGHT_MIN,
      MD_PREVIEW_HEIGHT_MAX,
      baseline.mdPreviewHeight,
    ),
    limitsCollapsed:
      typeof candidate.limitsCollapsed === 'boolean'
        ? candidate.limitsCollapsed
        : baseline.limitsCollapsed,
    activeChatCollapsed:
      typeof candidate.activeChatCollapsed === 'boolean'
        ? candidate.activeChatCollapsed
        : baseline.activeChatCollapsed,
    alertsCollapsed:
      typeof candidate.alertsCollapsed === 'boolean'
        ? candidate.alertsCollapsed
        : baseline.alertsCollapsed,
    selectedProvider:
      provider === 'gemini' || provider === 'claude'
        ? provider
        : baseline.selectedProvider,
  };
}

export function createInitialExtensionState(
  settingsOverrides?: Partial<AlertSettings>,
): ExtensionState {
  return {
    workspaceName: null,
    connectionStatus: 'disconnected',
    connectionMessage: 'Waiting for Antigravity language server',
    agentStatus: 'idle',
    selectedProvider: 'gemini',
    limits: {
      gemini: createEmptyProviderLimits('gemini'),
      claude: createEmptyProviderLimits('claude'),
    },
    activeChat: null,
    recentChats: [],
    pinnedCascadeId: null,
    activities: [],
    subagents: [],
    settings: createDefaultAlertSettings(settingsOverrides),
    mdPreview: createInitialMdPreviewState(),
    uiLayout: createDefaultWorkspaceUiLayoutState(),
    lastUpdatedIso: null,
  };
}
