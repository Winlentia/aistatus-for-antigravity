import * as vscode from 'vscode';
import type {
  ActiveChatContext,
  ActivityItem,
  AgentActivityState,
  ProviderId,
  ProviderQuota,
  QuotaBucket,
} from '../../shared/types';
import type { QuotaPollerUpdate } from './quotaPoller';
import type { StatusBarWorkspaceInfo } from './workspaceInfoResolver';

export const FOCUS_SIDEBAR_COMMAND = 'aiStatus.sidebarView.focus';

const DEFAULT_WARNING_THRESHOLD_PCT = 80;

const CONNECTION_PRIORITY = 105;
const ACTIVITY_PRIORITY = 104;
const CONTEXT_PRIORITY = 103;
const QUOTA_PRIORITY = 102;
const WORKSPACE_PRIORITY = 101;

const COLOR_CYAN = '#45E3CE';
const COLOR_BLUE = '#8ED5FF';
const COLOR_LAVENDER = '#BDC2FF';
const COLOR_AMBER = '#F59E0B';
const COLOR_TEXT = '#E4E1E6';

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

export interface StatusBarVisibilitySettings {
  statusBarShowConnection: boolean;
  statusBarShowActivity: boolean;
  statusBarShowContext: boolean;
  statusBarShowQuota: boolean;
  statusBarShowWorkspace: boolean;
}

export type StatusBarControllerOptions = Partial<StatusBarVisibilitySettings> & {
  warningUsageThresholdPct?: number;
  selectedProvider?: ProviderId;
};

export interface StatusBarItemPresentation {
  visible: boolean;
  text: string;
  tooltipMarkdown: string;
  color?: string;
  backgroundColorId?:
    | 'statusBarItem.warningBackground'
    | 'statusBarItem.errorBackground';
}

export interface StatusBarAllPresentations {
  connection: StatusBarItemPresentation;
  activity: StatusBarItemPresentation;
  context: StatusBarItemPresentation;
  quota: StatusBarItemPresentation;
  workspace: StatusBarItemPresentation;
}

export interface FormatStatusBarItemsInput {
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

  const resetsIn = bucket.resetsInLabel.trim();
  if (resetsIn.length > 0 && resetsIn !== '—') {
    parts.push(`Resets in ${resetsIn}`);
  }

  return `- ${label}: ${parts.join(' · ')}`;
}

function formatProviderSection(title: string, provider: ProviderQuota): string {
  return [
    `**${title}**`,
    formatBucketLine('Daily', provider.daily),
    formatBucketLine('Weekly', provider.weekly),
  ].join('\n');
}

function formatConnectionPresentation(
  quotaUpdate: StatusBarQuotaUpdate,
  visible: boolean,
): StatusBarItemPresentation {
  const planName = quotaUpdate.snapshot?.planName?.trim();
  const header =
    quotaUpdate.connectionStatus === 'connected' && planName
      ? `**AIStatus for Antigravity** (${planName})`
      : '**AIStatus for Antigravity**';

  const message = quotaUpdate.connectionMessage.trim();

  if (quotaUpdate.connectionStatus === 'connected') {
    const statusLine = message || 'Connected';
    return {
      visible,
      text: '$(circle-filled) ai: Listening',
      color: COLOR_CYAN,
      tooltipMarkdown: [header, statusLine, FOOTER_MARKDOWN].join('\n\n'),
    };
  }

  if (quotaUpdate.connectionStatus === 'connecting') {
    const statusLine =
      message || 'Connecting to Antigravity language server...';
    return {
      visible,
      text: '$(sync~spin) ai: Connecting...',
      color: COLOR_BLUE,
      tooltipMarkdown: [header, statusLine, FOOTER_MARKDOWN].join('\n\n'),
    };
  }

  if (quotaUpdate.connectionStatus === 'error') {
    const statusLine = message || 'Language server unreachable';
    return {
      visible,
      text: '$(circle-slash) ai: Offline',
      backgroundColorId: 'statusBarItem.errorBackground',
      tooltipMarkdown: [header, statusLine, FOOTER_MARKDOWN].join('\n\n'),
    };
  }

  const statusLine = message || 'Disconnected';
  return {
    visible,
    text: '$(circle-slash) ai: Offline',
    tooltipMarkdown: [header, statusLine, FOOTER_MARKDOWN].join('\n\n'),
  };
}

function formatActivityPresentation(
  quotaUpdate: StatusBarQuotaUpdate,
  activityUpdate: StatusBarActivityUpdate,
  showActivity: boolean,
): StatusBarItemPresentation {
  const isActiveState =
    activityUpdate.agentStatus === 'thinking' ||
    activityUpdate.agentStatus === 'waiting_for_input';

  if (
    !showActivity ||
    quotaUpdate.connectionStatus !== 'connected' ||
    !isActiveState
  ) {
    return {
      visible: false,
      text: '',
      tooltipMarkdown: '',
    };
  }

  const isThinking = activityUpdate.agentStatus === 'thinking';
  const text = isThinking
    ? '$(loading~spin) Thinking...'
    : '$(comment-discussion) Waiting...';
  const color = isThinking ? COLOR_BLUE : COLOR_LAVENDER;
  const stateLabel = isThinking ? 'Thinking' : 'Waiting for input';
  const latestStep = activityUpdate.activities?.[0]?.message?.trim();

  const detailLines = [`Status: ${stateLabel}`];
  if (latestStep) {
    detailLines.push(`Latest step: ${latestStep}`);
  }

  return {
    visible: true,
    text,
    color,
    tooltipMarkdown: [
      '**Agent Activity**',
      detailLines.join('\n'),
      FOOTER_MARKDOWN,
    ].join('\n\n'),
  };
}

function formatContextPresentation(
  activityUpdate: StatusBarActivityUpdate,
  showContext: boolean,
): StatusBarItemPresentation {
  const activeChat = activityUpdate.activeChat;
  const formattedUsage = activeChat?.formattedUsage.trim() ?? '';

  if (!showContext || activeChat === null || formattedUsage.length === 0) {
    return {
      visible: false,
      text: '',
      tooltipMarkdown: '',
    };
  }

  const percentage = clampPercent(activeChat.percentage, 0);
  let color: string | undefined;
  let backgroundColorId: StatusBarItemPresentation['backgroundColorId'];

  if (percentage >= 95) {
    backgroundColorId = 'statusBarItem.warningBackground';
    color = undefined;
  } else if (percentage >= 85) {
    color = COLOR_AMBER;
  } else {
    color = COLOR_CYAN;
  }

  const detailLines: string[] = [];
  const title = activeChat.title?.trim();
  if (title) {
    detailLines.push(`Chat: ${title}`);
  }
  const modelLabel = activeChat.modelLabel?.trim();
  if (modelLabel) {
    detailLines.push(`Model: ${modelLabel}`);
  }
  detailLines.push(`Usage: ${formattedUsage} (${Math.round(percentage)}%)`);

  return {
    visible: true,
    text: `$(circle-filled) Ctx ${formattedUsage}`,
    color,
    backgroundColorId,
    tooltipMarkdown: [
      '**Active Chat Context**',
      detailLines.join('\n'),
      FOOTER_MARKDOWN,
    ].join('\n\n'),
  };
}

function formatQuotaPresentation(
  quotaUpdate: StatusBarQuotaUpdate,
  selectedProvider: ProviderId,
  showQuota: boolean,
  thresholdPct: number,
): StatusBarItemPresentation {
  if (quotaUpdate.connectionStatus === 'connected' && quotaUpdate.snapshot !== null) {
    const { snapshot } = quotaUpdate;
    const providerQuota = snapshot[selectedProvider];
    const dText = providerQuota.daily.available
      ? `${Math.round(clampPercent(providerQuota.daily.remainingPercent, 0))}%`
      : '--';
    const wText = providerQuota.weekly.available
      ? `${Math.round(clampPercent(providerQuota.weekly.remainingPercent, 0))}%`
      : '--';

    const isWarning =
      isBucketWarning(providerQuota.daily, thresholdPct) ||
      isBucketWarning(providerQuota.weekly, thresholdPct);

    const providerLabel = selectedProvider === 'claude' ? 'Claude' : 'Gemini';
    const planName = snapshot.planName?.trim();
    const header = planName
      ? `**AIStatus for Antigravity** (${planName} · ${providerLabel})`
      : `**AIStatus for Antigravity** (${providerLabel})`;

    const tooltipMarkdown = [
      header,
      formatProviderSection('Gemini', snapshot.gemini),
      formatProviderSection('Claude', snapshot.claude),
      FOOTER_MARKDOWN,
    ].join('\n\n');

    return {
      visible: showQuota,
      text: `D ${dText} · W ${wText}`,
      color: isWarning ? undefined : COLOR_BLUE,
      backgroundColorId: isWarning
        ? 'statusBarItem.warningBackground'
        : undefined,
      tooltipMarkdown,
    };
  }

  const message = quotaUpdate.connectionMessage.trim();

  if (quotaUpdate.connectionStatus === 'connecting' && quotaUpdate.snapshot === null) {
    return {
      visible: showQuota,
      text: '$(sync~spin) D -- · W --',
      color: COLOR_BLUE,
      tooltipMarkdown: [
        '**AIStatus for Antigravity**',
        message || 'Connecting to Antigravity language server...',
        FOOTER_MARKDOWN,
      ].join('\n\n'),
    };
  }

  return {
    visible: showQuota,
    text: 'D -- · W --',
    tooltipMarkdown: [
      '**AIStatus for Antigravity**',
      message || 'Disconnected',
      FOOTER_MARKDOWN,
    ].join('\n\n'),
  };
}

function formatWorkspacePresentation(
  workspaceInfo: StatusBarWorkspaceInfo | null,
  showWorkspace: boolean,
): StatusBarItemPresentation {
  const folderName = workspaceInfo?.folderName.trim() ?? '';
  if (!showWorkspace || workspaceInfo === null || folderName.length === 0) {
    return {
      visible: false,
      text: '',
      tooltipMarkdown: '',
    };
  }

  const branch = workspaceInfo.branch?.trim() || null;
  const text = branch
    ? `$(git-branch) ${folderName} - ${branch}`
    : `$(folder) ${folderName}`;

  const detailLines = [
    `Project: ${folderName}`,
    `Branch: ${branch ?? 'No Git repository'}`,
  ];

  return {
    visible: true,
    text,
    color: COLOR_TEXT,
    tooltipMarkdown: [
      '**Workspace**',
      detailLines.join('\n'),
      FOOTER_MARKDOWN,
    ].join('\n\n'),
  };
}

/**
 * Pure formatter computing presentations for all 5 right-aligned status bar items.
 */
export function formatStatusBarItems(
  input: FormatStatusBarItemsInput,
): StatusBarAllPresentations {
  const visibility = resolveVisibility(input.visibility);
  const selectedProvider: ProviderId = input.selectedProvider ?? 'gemini';
  const threshold = normalizeThresholdPct(input.warningUsageThresholdPct);

  return {
    connection: formatConnectionPresentation(
      input.quotaUpdate,
      visibility.statusBarShowConnection,
    ),
    activity: formatActivityPresentation(
      input.quotaUpdate,
      input.activityUpdate,
      visibility.statusBarShowActivity,
    ),
    context: formatContextPresentation(
      input.activityUpdate,
      visibility.statusBarShowContext,
    ),
    quota: formatQuotaPresentation(
      input.quotaUpdate,
      selectedProvider,
      visibility.statusBarShowQuota,
      threshold,
    ),
    workspace: formatWorkspacePresentation(
      input.workspaceInfo,
      visibility.statusBarShowWorkspace,
    ),
  };
}

/**
 * Manages the 5 right-aligned VS Code status bar items for AIStatus:
 * Connection (105), Activity (104), Context (103), Quota (102), and Workspace (101).
 */
export class StatusBarController implements vscode.Disposable {
  private readonly connectionItem: vscode.StatusBarItem;
  private readonly activityItem: vscode.StatusBarItem;
  private readonly contextItem: vscode.StatusBarItem;
  private readonly quotaItem: vscode.StatusBarItem;
  private readonly workspaceItem: vscode.StatusBarItem;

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

    this.connectionItem = this.createItem(
      'aiStatus.statusBar.connection',
      'AIStatus: Connection',
      CONNECTION_PRIORITY,
    );
    this.activityItem = this.createItem(
      'aiStatus.statusBar.activity',
      'AIStatus: Activity',
      ACTIVITY_PRIORITY,
    );
    this.contextItem = this.createItem(
      'aiStatus.statusBar.context',
      'AIStatus: Context',
      CONTEXT_PRIORITY,
    );
    this.quotaItem = this.createItem(
      'aiStatus.statusBar.quota',
      'AIStatus: Quota',
      QUOTA_PRIORITY,
    );
    this.workspaceItem = this.createItem(
      'aiStatus.statusBar.workspace',
      'AIStatus: Project & Branch',
      WORKSPACE_PRIORITY,
    );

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
    this.connectionItem.dispose();
    this.activityItem.dispose();
    this.contextItem.dispose();
    this.quotaItem.dispose();
    this.workspaceItem.dispose();
  }

  private createItem(
    id: string,
    name: string,
    priority: number,
  ): vscode.StatusBarItem {
    const item = vscode.window.createStatusBarItem(
      id,
      vscode.StatusBarAlignment.Right,
      priority,
    );
    item.name = name;
    item.command = FOCUS_SIDEBAR_COMMAND;
    return item;
  }

  private render(): void {
    const presentations = formatStatusBarItems({
      quotaUpdate: this.lastQuotaUpdate,
      activityUpdate: this.lastActivityUpdate,
      selectedProvider: this.selectedProvider,
      workspaceInfo: this.workspaceInfo,
      visibility: this.visibility,
      warningUsageThresholdPct: this.warningUsageThresholdPct,
    });

    this.applyPresentation(this.connectionItem, presentations.connection);
    this.applyPresentation(this.activityItem, presentations.activity);
    this.applyPresentation(this.contextItem, presentations.context);
    this.applyPresentation(this.quotaItem, presentations.quota);
    this.applyPresentation(this.workspaceItem, presentations.workspace);
  }

  private applyPresentation(
    item: vscode.StatusBarItem,
    pres: StatusBarItemPresentation,
  ): void {
    if (!pres.visible) {
      item.hide();
      return;
    }

    item.text = pres.text;
    item.color = pres.color;
    item.backgroundColor = pres.backgroundColorId
      ? new vscode.ThemeColor(pres.backgroundColorId)
      : undefined;

    const tooltip = new vscode.MarkdownString(pres.tooltipMarkdown);
    tooltip.isTrusted = false;
    item.tooltip = tooltip;

    item.show();
  }
}
