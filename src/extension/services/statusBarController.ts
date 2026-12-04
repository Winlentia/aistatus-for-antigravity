import * as vscode from 'vscode';
import type { ProviderQuota, QuotaBucket } from '../../shared/types';
import type { QuotaPollerUpdate } from './quotaPoller';

export const FOCUS_SIDEBAR_COMMAND = 'aiStatus.sidebarView.focus';

const DEFAULT_WARNING_THRESHOLD_PCT = 80;
const STATUS_BAR_PRIORITY = 100;

export type StatusBarQuotaUpdate = Pick<
  QuotaPollerUpdate,
  'connectionStatus' | 'connectionMessage' | 'snapshot'
>;

export interface StatusBarPresentation {
  text: string;
  tooltipMarkdown: string;
  isWarning: boolean;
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

function pickPrimaryRemainingPercent(provider: ProviderQuota): number | null {
  if (provider.daily.available) {
    return Math.round(clampPercent(provider.daily.remainingPercent, 0));
  }
  if (provider.weekly.available) {
    return Math.round(clampPercent(provider.weekly.remainingPercent, 0));
  }
  return null;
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

/**
 * Computes pure status bar text, warning state, and Markdown tooltip from a poller update.
 */
export function formatStatusBarPresentation(
  update: StatusBarQuotaUpdate,
  warningUsageThresholdPct?: number,
): StatusBarPresentation {
  const threshold = normalizeThresholdPct(warningUsageThresholdPct);
  const footer = '_Click to open AIStatus sidebar_';

  if (update.connectionStatus === 'connected' && update.snapshot !== null) {
    const { snapshot } = update;
    const gPct = pickPrimaryRemainingPercent(snapshot.gemini);
    const cPct = pickPrimaryRemainingPercent(snapshot.claude);
    const gText = gPct !== null ? `${gPct}%` : '--';
    const cText = cPct !== null ? `${cPct}%` : '--';

    const isWarning =
      isBucketWarning(snapshot.gemini.daily, threshold) ||
      isBucketWarning(snapshot.gemini.weekly, threshold) ||
      isBucketWarning(snapshot.claude.daily, threshold) ||
      isBucketWarning(snapshot.claude.weekly, threshold);

    const icon = isWarning ? '$(warning)' : '$(sparkle)';
    const text = `${icon} AG: G ${gText} · C ${cText}`;

    const planName = snapshot.planName?.trim();
    const header = planName
      ? `**AIStatus for Antigravity** (${planName})`
      : '**AIStatus for Antigravity**';

    const tooltipMarkdown = [
      header,
      formatProviderSection('Gemini', snapshot.gemini),
      formatProviderSection('Claude', snapshot.claude),
      footer,
    ].join('\n\n');

    return { text, tooltipMarkdown, isWarning };
  }

  const message = update.connectionMessage.trim();

  if (update.connectionStatus === 'connecting' && update.snapshot === null) {
    const connectingMessage =
      message || 'Connecting to Antigravity language server...';
    return {
      text: '$(sync~spin) AG: ...',
      tooltipMarkdown: [
        '**AIStatus for Antigravity**',
        connectingMessage,
        footer,
      ].join('\n\n'),
      isWarning: false,
    };
  }

  return {
    text: '$(sparkle) AG: --',
    tooltipMarkdown: [
      '**AIStatus for Antigravity**',
      message || 'Disconnected',
      footer,
    ].join('\n\n'),
    isWarning: false,
  };
}

/**
 * Manages the VS Code status bar item displaying compact Gemini/Claude remaining quota.
 */
export class StatusBarController implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private warningUsageThresholdPct: number;
  private lastUpdate: StatusBarQuotaUpdate;
  private disposed = false;

  public constructor(warningUsageThresholdPct = DEFAULT_WARNING_THRESHOLD_PCT) {
    this.warningUsageThresholdPct = normalizeThresholdPct(
      warningUsageThresholdPct,
    );
    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      STATUS_BAR_PRIORITY,
    );
    this.item.name = 'AIStatus Quota';
    this.item.command = FOCUS_SIDEBAR_COMMAND;

    this.lastUpdate = {
      connectionStatus: 'disconnected',
      connectionMessage: 'Disconnected',
      snapshot: null,
    };
    this.render(this.lastUpdate);
    this.item.show();
  }

  public update(update: StatusBarQuotaUpdate): void {
    if (this.disposed) {
      return;
    }
    this.lastUpdate = update;
    this.render(update);
  }

  public setWarningThresholdPct(thresholdPct: number): void {
    if (this.disposed) {
      return;
    }
    this.warningUsageThresholdPct = normalizeThresholdPct(thresholdPct);
    this.render(this.lastUpdate);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.item.dispose();
  }

  private render(update: StatusBarQuotaUpdate): void {
    const presentation = formatStatusBarPresentation(
      update,
      this.warningUsageThresholdPct,
    );
    this.item.text = presentation.text;

    const tooltip = new vscode.MarkdownString(presentation.tooltipMarkdown);
    tooltip.isTrusted = false;
    this.item.tooltip = tooltip;

    this.item.backgroundColor = presentation.isWarning
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;
  }
}
