import * as vscode from 'vscode';
import type {
  ActiveChatContext,
  ActivityItem,
  AgentActivityState,
  ProviderId,
  ProviderQuota,
  QuotaBucket,
  StatusBarVisibilitySettings,
} from '../../shared/types';
import type { QuotaPollerUpdate } from './quotaPoller';
import type { StatusBarWorkspaceInfo } from './workspaceInfoResolver';

export type { StatusBarVisibilitySettings };

export const FOCUS_SIDEBAR_COMMAND = 'aiStatus.sidebarView.focus';

const UNIFIED_ITEM_ID = 'aiStatus.statusBar';
const UNIFIED_ITEM_NAME = 'AIStatus';
const UNIFIED_ITEM_PRIORITY = 100;

const DEFAULT_WARNING_THRESHOLD_PCT = 80;
const FOLDER_WITH_BRANCH_MAX_LEN = 28;
const BRANCH_MAX_LEN = 28;
const FOLDER_ONLY_MAX_LEN = 36;

const COLOR_CYAN = '#45E3CE';
const COLOR_BLUE = '#8ED5FF';
const COLOR_LAVENDER = '#BDC2FF';
const COLOR_AMBER = '#F59E0B';

const FOOTER_MARKDOWN = '_Click to open AIStatus sidebar_';

export type StatusBarQuotaUpdate = Pick<
  QuotaPollerUpdate,
  'connectionStatus' | 'connectionMessage' | 'snapshot'
>;

export interface StatusBarActivityUpdate {
  agentStatus: AgentActivityState;
  activeChat: ActiveChatContext | null;
  activities?: ActivityItem[];
}

export type StatusBarControllerOptions = Partial<StatusBarVisibilitySettings> & {
  warningUsageThresholdPct?: number;
  selectedProvider?: ProviderId;
};

export interface StatusBarPresentation {
  visible: boolean;
  text: string;
  tooltipMarkdown: string;
  color?: string;
  backgroundColorId?:
    | 'statusBarItem.warningBackground'
    | 'statusBarItem.errorBackground';
}

export interface FormatStatusBarInput {
  quotaUpdate: StatusBarQuotaUpdate;
  activityUpdate: StatusBarActivityUpdate;
  selectedProvider?: ProviderId;
  workspaceInfo: StatusBarWorkspaceInfo | null;
  visibility?: Partial<StatusBarVisibilitySettings>;
  warningUsageThresholdPct?: number;
}

const DEFAULT_VISIBILITY: StatusBarVisibilitySettings = {
  statusBarShowConnection: true,
  statusBarShowActivity: true,
  statusBarShowContext: true,
  statusBarShowQuota: true,
  statusBarShowWorkspace: true,
};

function resolveVisibility(
  partial?: Partial<StatusBarVisibilitySettings>,
): StatusBarVisibilitySettings {
  return {
    statusBarShowConnection:
      partial?.statusBarShowConnection ?? DEFAULT_VISIBILITY.statusBarShowConnection,
    statusBarShowActivity:
      partial?.statusBarShowActivity ?? DEFAULT_VISIBILITY.statusBarShowActivity,
    statusBarShowContext:
      partial?.statusBarShowContext ?? DEFAULT_VISIBILITY.statusBarShowContext,
    statusBarShowQuota:
      partial?.statusBarShowQuota ?? DEFAULT_VISIBILITY.statusBarShowQuota,
    statusBarShowWorkspace:
      partial?.statusBarShowWorkspace ?? DEFAULT_VISIBILITY.statusBarShowWorkspace,
  };
}

function clampPercent(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(100, Math.max(0, value));
}

function normalizeThresholdPct(thresholdPct?: number): number {
  if (thresholdPct === undefined) {
    return DEFAULT_WARNING_THRESHOLD_PCT;
  }
  return clampPercent(thresholdPct, DEFAULT_WARNING_THRESHOLD_PCT);
}

function isBucketWarning(bucket: QuotaBucket, thresholdPct: number): boolean {
  if (!bucket.available) {
    return false;
  }
  const remainingPct = clampPercent(bucket.remainingPercent, 0);
  const usedPct = 100 - remainingPct;
  return usedPct >= thresholdPct;
}

function replaceControlCharsWithSpace(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out += code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? ' ' : value[i];
  }
  return out;
}

/**
 * Strips ASCII control chars, collapses whitespace, and escapes literal `$(`
 * codicon openers so untrusted strings cannot inject VS Code icons.
 */
export function sanitizeStatusBarText(value: string): string {
  return replaceControlCharsWithSpace(value)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\$\(/g, () => '\\$(');
}

/**
 * Truncates text to `maxLen` characters, appending an ellipsis when shortened.
 */
export function truncateText(value: string, maxLen: number): string {
  if (value.length <= maxLen) {
    return value;
  }
  return `${value.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Collapses control chars/newlines and escapes Markdown metacharacters so
 * untrusted values render safely in a `MarkdownString` tooltip.
 */
export function escapeMarkdown(value: string): string {
  return replaceControlCharsWithSpace(value)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\[\]()*_`#><]/g, (ch) => `\\${ch}`);
}

function formatCountNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatBucketLine(label: string, bucket: QuotaBucket): string {
  if (!bucket.available) {
    return `- ${label}: Unavailable`;
  }

  const remainingPct = Math.round(clampPercent(bucket.remainingPercent, 0));
  const parts: string[] = [`${remainingPct}% remaining`];

  if (
    bucket.used !== null &&
    bucket.limit !== null &&
    Number.isFinite(bucket.used) &&
    Number.isFinite(bucket.limit) &&
    bucket.limit > 0
  ) {
    const remainingCount = Math.max(0, bucket.limit - bucket.used);
    parts.push(
      `(${formatCountNumber(remainingCount)} / ${formatCountNumber(bucket.limit)})`,
    );
  }

  const resetsIn = escapeMarkdown(bucket.resetsInLabel);
  if (resetsIn.length > 0 && resetsIn !== '—') {
    parts.push(`Resets in ${resetsIn}`);
  }

  return `- ${label}: ${parts.join(' · ')}`;
}

function formatProviderSection(
  title: string,
  provider: ProviderQuota,
  isActive: boolean,
): string {
  const heading = isActive ? `**${title} (Active)**` : `**${title}**`;
  return [
    heading,
    formatBucketLine('Daily', provider.daily),
    formatBucketLine('Weekly', provider.weekly),
  ].join('\n');
}

function formatUnifiedTooltip(
  quotaUpdate: StatusBarQuotaUpdate,
  activityUpdate: StatusBarActivityUpdate,
  selectedProvider: ProviderId,
  workspaceInfo: StatusBarWorkspaceInfo | null,
): string {
  const isConnected = quotaUpdate.connectionStatus === 'connected';
  const rawPlanName = quotaUpdate.snapshot?.planName?.trim();
  const escapedPlanName = rawPlanName ? escapeMarkdown(rawPlanName) : '';
  const header =
    isConnected && escapedPlanName
      ? `**AIStatus for Antigravity** (${escapedPlanName})`
      : '**AIStatus for Antigravity**';

  const sections: string[] = [header];

  const escapedMessage = escapeMarkdown(quotaUpdate.connectionMessage);
  let statusLine: string;
  if (isConnected) {
    statusLine = escapedMessage || 'Connected';
  } else if (quotaUpdate.connectionStatus === 'connecting') {
    statusLine = escapedMessage || 'Connecting to Antigravity language server...';
  } else if (quotaUpdate.connectionStatus === 'error') {
    statusLine = escapedMessage || 'Language server unreachable';
  } else {
    statusLine = escapedMessage || 'Disconnected';
  }

  const isActiveState =
    activityUpdate.agentStatus === 'thinking' ||
    activityUpdate.agentStatus === 'waiting_for_input';
  const statusLines = [`Status: ${statusLine}`];
  if (isConnected && isActiveState) {
    const stateLabel =
      activityUpdate.agentStatus === 'thinking'
        ? 'Thinking'
        : 'Waiting for input';
    statusLines.push(`Activity: ${stateLabel}`);
    const latestStepRaw = activityUpdate.activities?.[0]?.message;
    const latestStep = latestStepRaw ? escapeMarkdown(latestStepRaw) : '';
    if (latestStep) {
      statusLines.push(`Latest step: ${latestStep}`);
    }
  }
  sections.push(statusLines.join('\n'));

  const activeChat = activityUpdate.activeChat;
  const safeUsage = activeChat ? sanitizeStatusBarText(activeChat.formattedUsage) : '';
  if (
    isConnected &&
    activityUpdate.agentStatus !== 'disconnected' &&
    activeChat !== null &&
    safeUsage.length > 0
  ) {
    const contextLines: string[] = ['**Active Chat Context**'];
    const title = activeChat.title ? escapeMarkdown(activeChat.title) : '';
    if (title) {
      contextLines.push(`Chat: ${title}`);
    }
    const modelLabel = activeChat.modelLabel
      ? escapeMarkdown(activeChat.modelLabel)
      : '';
    if (modelLabel) {
      contextLines.push(`Model: ${modelLabel}`);
    }
    const pct = Math.round(clampPercent(activeChat.percentage, 0));
    contextLines.push(
      `Usage: ${escapeMarkdown(activeChat.formattedUsage)} (${pct}%)`,
    );
    sections.push(contextLines.join('\n'));
  }

  if (isConnected && quotaUpdate.snapshot !== null) {
    sections.push(
      formatProviderSection(
        'Gemini',
        quotaUpdate.snapshot.gemini,
        selectedProvider === 'gemini',
      ),
    );
    sections.push(
      formatProviderSection(
        'Claude',
        quotaUpdate.snapshot.claude,
        selectedProvider === 'claude',
      ),
    );
  } else if (quotaUpdate.connectionStatus === 'connecting') {
    sections.push('**Quota**\nConnecting to Antigravity language server...');
  } else if (isConnected && quotaUpdate.snapshot === null) {
    sections.push('**Quota**\nLoading quota...');
  } else {
    sections.push(`**Quota**\n${escapedMessage || 'Disconnected'}`);
  }

  if (workspaceInfo !== null && workspaceInfo.folderName.trim().length > 0) {
    const escapedFolder = escapeMarkdown(workspaceInfo.folderName);
    if (escapedFolder) {
      const escapedBranch = workspaceInfo.branch
        ? escapeMarkdown(workspaceInfo.branch)
        : '';
      sections.push(
        [
          '**Workspace**',
          `Project: ${escapedFolder}`,
          `Branch: ${escapedBranch || 'No Git repository'}`,
        ].join('\n'),
      );
    }
  }

  sections.push(FOOTER_MARKDOWN);
  return sections.join('\n\n');
}

/**
 * Pure formatter computing the single unified right-aligned status bar presentation.
 */
export function formatUnifiedStatusBarPresentation(
  input: FormatStatusBarInput,
): StatusBarPresentation {
  const visibility = resolveVisibility(input.visibility);
  const selectedProvider: ProviderId = input.selectedProvider ?? 'gemini';
  const threshold = normalizeThresholdPct(input.warningUsageThresholdPct);
  const { quotaUpdate, activityUpdate, workspaceInfo } = input;
  const isConnected = quotaUpdate.connectionStatus === 'connected';

  const segments: string[] = [];

  if (visibility.statusBarShowConnection) {
    if (isConnected) {
      segments.push('$(circle-filled) ai: Listening');
    } else if (quotaUpdate.connectionStatus === 'connecting') {
      segments.push('$(sync~spin) ai: Connecting...');
    } else {
      segments.push('$(circle-slash) ai: Offline');
    }
  }

  const isActiveState =
    activityUpdate.agentStatus === 'thinking' ||
    activityUpdate.agentStatus === 'waiting_for_input';
  if (visibility.statusBarShowActivity && isConnected && isActiveState) {
    segments.push(
      activityUpdate.agentStatus === 'thinking'
        ? '$(loading~spin) Thinking...'
        : '$(comment-discussion) Waiting...',
    );
  }

  const safeFormattedUsage = activityUpdate.activeChat
    ? sanitizeStatusBarText(activityUpdate.activeChat.formattedUsage)
    : '';
  const showContextSegment =
    visibility.statusBarShowContext &&
    isConnected &&
    activityUpdate.agentStatus !== 'disconnected' &&
    activityUpdate.activeChat !== null &&
    safeFormattedUsage.length > 0;
  if (showContextSegment) {
    segments.push(`Ctx ${safeFormattedUsage}`);
  }

  if (visibility.statusBarShowQuota) {
    if (isConnected && quotaUpdate.snapshot !== null) {
      const providerQuota = quotaUpdate.snapshot[selectedProvider];
      const dText = providerQuota.daily.available
        ? `${Math.round(clampPercent(providerQuota.daily.remainingPercent, 0))}%`
        : '--';
      const wText = providerQuota.weekly.available
        ? `${Math.round(clampPercent(providerQuota.weekly.remainingPercent, 0))}%`
        : '--';
      segments.push(`D ${dText} · W ${wText}`);
    } else if (quotaUpdate.connectionStatus === 'connecting') {
      segments.push(
        visibility.statusBarShowConnection
          ? 'D -- · W --'
          : '$(sync~spin) D -- · W --',
      );
    } else {
      segments.push('D -- · W --');
    }
  }

  const safeFolder = workspaceInfo
    ? sanitizeStatusBarText(workspaceInfo.folderName)
    : '';
  if (visibility.statusBarShowWorkspace && safeFolder.length > 0) {
    const safeBranch = workspaceInfo?.branch
      ? sanitizeStatusBarText(workspaceInfo.branch)
      : '';
    if (safeBranch.length > 0) {
      segments.push(
        `🔀 ${truncateText(safeFolder, FOLDER_WITH_BRANCH_MAX_LEN)} - ${truncateText(safeBranch, BRANCH_MAX_LEN)}`,
      );
    } else {
      segments.push(`📁 ${truncateText(safeFolder, FOLDER_ONLY_MAX_LEN)}`);
    }
  }

  if (segments.length === 0) {
    return {
      visible: false,
      text: '',
      tooltipMarkdown: '',
    };
  }

  const providerQuota = quotaUpdate.snapshot?.[selectedProvider];
  const isQuotaWarning =
    isConnected &&
    quotaUpdate.snapshot !== null &&
    providerQuota !== undefined &&
    (isBucketWarning(providerQuota.daily, threshold) ||
      isBucketWarning(providerQuota.weekly, threshold));

  const contextPct = clampPercent(activityUpdate.activeChat?.percentage ?? 0, 0);
  const isContextCritical = showContextSegment && contextPct >= 95;
  const isContextAmber = showContextSegment && contextPct >= 85;

  let color: string | undefined;
  let backgroundColorId: StatusBarPresentation['backgroundColorId'];

  if (quotaUpdate.connectionStatus === 'error') {
    backgroundColorId = 'statusBarItem.errorBackground';
  } else if (isQuotaWarning || isContextCritical) {
    backgroundColorId = 'statusBarItem.warningBackground';
  } else if (quotaUpdate.connectionStatus === 'connecting') {
    color = COLOR_BLUE;
  } else if (isConnected) {
    if (activityUpdate.agentStatus === 'thinking') {
      color = COLOR_BLUE;
    } else if (activityUpdate.agentStatus === 'waiting_for_input') {
      color = COLOR_LAVENDER;
    } else if (isContextAmber) {
      color = COLOR_AMBER;
    } else {
      color = COLOR_CYAN;
    }
  }

  return {
    visible: true,
    text: segments.join(' | '),
    tooltipMarkdown: formatUnifiedTooltip(
      quotaUpdate,
      activityUpdate,
      selectedProvider,
      workspaceInfo,
    ),
    color,
    backgroundColorId,
  };
}

/**
 * Manages the single unified right-aligned VS Code status bar item for AIStatus.
 */
export class StatusBarController implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;

  private warningUsageThresholdPct: number;
  private selectedProvider: ProviderId;
  private visibility: StatusBarVisibilitySettings;
  private lastQuotaUpdate: StatusBarQuotaUpdate;
  private lastActivityUpdate: StatusBarActivityUpdate;
  private workspaceInfo: StatusBarWorkspaceInfo | null = null;
  private disposed = false;

  public constructor(
    optionsOrThreshold: number | StatusBarControllerOptions = DEFAULT_WARNING_THRESHOLD_PCT,
  ) {
    if (typeof optionsOrThreshold === 'number') {
      this.warningUsageThresholdPct = normalizeThresholdPct(optionsOrThreshold);
      this.selectedProvider = 'gemini';
      this.visibility = resolveVisibility();
    } else {
      this.warningUsageThresholdPct = normalizeThresholdPct(
        optionsOrThreshold?.warningUsageThresholdPct,
      );
      this.selectedProvider = optionsOrThreshold?.selectedProvider ?? 'gemini';
      this.visibility = resolveVisibility(optionsOrThreshold);
    }

    this.item = vscode.window.createStatusBarItem(
      UNIFIED_ITEM_ID,
      vscode.StatusBarAlignment.Right,
      UNIFIED_ITEM_PRIORITY,
    );
    this.item.name = UNIFIED_ITEM_NAME;
    this.item.command = FOCUS_SIDEBAR_COMMAND;

    this.lastQuotaUpdate = {
      connectionStatus: 'disconnected',
      connectionMessage: 'Disconnected',
      snapshot: null,
    };
    this.lastActivityUpdate = {
      agentStatus: 'idle',
      activeChat: null,
      activities: [],
    };

    this.render();
  }

  public updateQuota(update: StatusBarQuotaUpdate): void {
    if (this.disposed) {
      return;
    }
    this.lastQuotaUpdate = update;
    this.render();
  }

  public update(update: StatusBarQuotaUpdate): void {
    this.updateQuota(update);
  }

  public updateActivity(update: StatusBarActivityUpdate): void {
    if (this.disposed) {
      return;
    }
    this.lastActivityUpdate = update;
    this.render();
  }

  public setSelectedProvider(provider: ProviderId): void {
    if (this.disposed) {
      return;
    }
    this.selectedProvider = provider;
    this.render();
  }

  public setWorkspaceInfo(info: StatusBarWorkspaceInfo | null): void {
    if (this.disposed) {
      return;
    }
    this.workspaceInfo = info;
    this.render();
  }

  public setWarningThresholdPct(thresholdPct: number): void {
    if (this.disposed) {
      return;
    }
    this.warningUsageThresholdPct = normalizeThresholdPct(thresholdPct);
    this.render();
  }

  public applySettings(
    settings: Partial<StatusBarVisibilitySettings> & {
      quotaWarningThresholdPct?: number;
    },
  ): void {
    if (this.disposed) {
      return;
    }
    if (typeof settings.statusBarShowConnection === 'boolean') {
      this.visibility.statusBarShowConnection = settings.statusBarShowConnection;
    }
    if (typeof settings.statusBarShowActivity === 'boolean') {
      this.visibility.statusBarShowActivity = settings.statusBarShowActivity;
    }
    if (typeof settings.statusBarShowContext === 'boolean') {
      this.visibility.statusBarShowContext = settings.statusBarShowContext;
    }
    if (typeof settings.statusBarShowQuota === 'boolean') {
      this.visibility.statusBarShowQuota = settings.statusBarShowQuota;
    }
    if (typeof settings.statusBarShowWorkspace === 'boolean') {
      this.visibility.statusBarShowWorkspace = settings.statusBarShowWorkspace;
    }
    if (typeof settings.quotaWarningThresholdPct === 'number') {
      this.warningUsageThresholdPct = normalizeThresholdPct(
        settings.quotaWarningThresholdPct,
      );
    }
    this.render();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.item.dispose();
  }

  private render(): void {
    const presentation = formatUnifiedStatusBarPresentation({
      quotaUpdate: this.lastQuotaUpdate,
      activityUpdate: this.lastActivityUpdate,
      selectedProvider: this.selectedProvider,
      workspaceInfo: this.workspaceInfo,
      visibility: this.visibility,
      warningUsageThresholdPct: this.warningUsageThresholdPct,
    });

    this.applyPresentation(presentation);
  }

  private applyPresentation(pres: StatusBarPresentation): void {
    if (!pres.visible) {
      this.item.hide();
      return;
    }

    this.item.text = pres.text;
    this.item.color = pres.color;
    this.item.backgroundColor = pres.backgroundColorId
      ? new vscode.ThemeColor(pres.backgroundColorId)
      : undefined;

    const tooltip = new vscode.MarkdownString(pres.tooltipMarkdown);
    tooltip.isTrusted = false;
    this.item.tooltip = tooltip;

    this.item.show();
  }
}
