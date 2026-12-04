import type { SoundPlayReason } from '../../shared/protocol';
import type {
  ExtensionSettings,
  QuotaBucket,
  SoundPreset,
  TaskCompletedEvent,
} from '../../shared/types';
import type { NativeNotificationPayload } from './nativeNotificationService';
import type { QuotaPollerUpdate } from './quotaPoller';

export interface AlertDispatcherDeps {
  getSettings: () => ExtensionSettings;
  showInformationMessage: (
    message: string,
    ...items: string[]
  ) => PromiseLike<string | undefined> | void;
  showWarningMessage: (
    message: string,
    ...items: string[]
  ) => PromiseLike<string | undefined> | void;
  playSound: (preset: SoundPreset, reason: SoundPlayReason) => void;
  openPanel?: () => void;
  showNativeNotification?: (
    payload: NativeNotificationPayload,
  ) => Promise<void> | Promise<boolean> | void;
  isWindowFocused?: () => boolean;
}

export type AlertDispatcherOptions = AlertDispatcherDeps;

type QuotaBucketKey =
  | 'gemini.daily'
  | 'gemini.weekly'
  | 'claude.daily'
  | 'claude.weekly';

interface BucketAlertState {
  lastResetAt: string | null;
  warnedWindow: boolean;
  criticalWindow: boolean;
}

const OPEN_PANEL_ACTION = 'Open Panel';
const NOTIFICATION_TITLE = 'AIStatus for Antigravity';
const TASK_COMPLETE_MESSAGE = 'Antigravity finished and is ready for your input.';
const TASK_COMPLETE_SUBTITLE = 'Task Finished';
const NEEDS_INPUT_MESSAGE = 'Antigravity is waiting for your input or approval.';
const NEEDS_INPUT_SUBTITLE = 'Question / Approval';

function formatQuotaAlertMessage(
  severity: 'warning' | 'critical',
  providerLabel: 'Gemini' | 'Claude',
  poolLabel: 'Daily' | 'Weekly',
  remainingPercent: number,
  resetsInLabel: string,
): string {
  const prefix =
    severity === 'critical' ? 'Critical quota alert' : 'Low quota warning';
  const roundedPct = Math.round(remainingPercent);
  const trimmedReset = resetsInLabel.trim();
  const resetSuffix =
    trimmedReset.length > 0 && trimmedReset !== '—'
      ? trimmedReset === 'Now'
        ? ' (resets Now)'
        : ` (resets in ${trimmedReset})`
      : '';

  return `${prefix}: ${providerLabel} ${poolLabel} is at ${roundedPct}% remaining${resetSuffix}.`;
}

/**
 * Dispatches task-completion and deduplicated per-reset-window quota alerts
 * through injected notification and sound callbacks.
 */
export class AlertDispatcher {
  private readonly deps: AlertDispatcherDeps;
  private readonly bucketStates = new Map<QuotaBucketKey, BucketAlertState>();

  public constructor(deps: AlertDispatcherDeps) {
    this.deps = deps;
  }

  public handleTaskCompleted(event: TaskCompletedEvent): void {
    const settings = this.deps.getSettings();
    if (!settings.notifyOnTaskComplete) {
      return;
    }

    const isSubagentFinish =
      event.isSubagent === true && event.nextState === 'idle';
    if (isSubagentFinish && settings.disableFinishAlertOnSubagents) {
      return;
    }

    const isNeedsInput = event.nextState === 'waiting_for_input';

    if (settings.desktopNotifications) {
      this.dispatchDesktopNotification(
        this.deps.showInformationMessage,
        {
          title: NOTIFICATION_TITLE,
          subtitle: isNeedsInput ? NEEDS_INPUT_SUBTITLE : TASK_COMPLETE_SUBTITLE,
          message: isNeedsInput ? NEEDS_INPUT_MESSAGE : TASK_COMPLETE_MESSAGE,
        },
        settings,
      );
    }

    if (settings.soundAlerts) {
      this.deps.playSound(
        isNeedsInput ? settings.soundPresetInput : settings.soundPreset,
        isNeedsInput ? 'needs-input' : 'task-complete',
      );
    }
  }

  public handleQuotaUpdate(update: QuotaPollerUpdate): void {
    if (!update.snapshot || update.connectionStatus !== 'connected') {
      return;
    }

    const settings = this.deps.getSettings();
    const entries: Array<{
      key: QuotaBucketKey;
      providerLabel: 'Gemini' | 'Claude';
      poolLabel: 'Daily' | 'Weekly';
      bucket: QuotaBucket;
    }> = [
      {
        key: 'gemini.daily',
        providerLabel: 'Gemini',
        poolLabel: 'Daily',
        bucket: update.snapshot.gemini.daily,
      },
      {
        key: 'gemini.weekly',
        providerLabel: 'Gemini',
        poolLabel: 'Weekly',
        bucket: update.snapshot.gemini.weekly,
      },
      {
        key: 'claude.daily',
        providerLabel: 'Claude',
        poolLabel: 'Daily',
        bucket: update.snapshot.claude.daily,
      },
      {
        key: 'claude.weekly',
        providerLabel: 'Claude',
        poolLabel: 'Weekly',
        bucket: update.snapshot.claude.weekly,
      },
    ];

    for (const entry of entries) {
      this.evaluateBucket(entry, settings);
    }
  }

  public resetState(): void {
    this.bucketStates.clear();
  }

  private evaluateBucket(
    entry: {
      key: QuotaBucketKey;
      providerLabel: 'Gemini' | 'Claude';
      poolLabel: 'Daily' | 'Weekly';
      bucket: QuotaBucket;
    },
    settings: ExtensionSettings,
  ): void {
    const { key, providerLabel, poolLabel, bucket } = entry;
    if (!bucket.available) {
      return;
    }

    let state = this.bucketStates.get(key);
    if (!state) {
      state = {
        lastResetAt: bucket.resetAt,
        warnedWindow: false,
        criticalWindow: false,
      };
      this.bucketStates.set(key, state);
    } else if (bucket.resetAt !== state.lastResetAt) {
      state.lastResetAt = bucket.resetAt;
      state.warnedWindow = false;
      state.criticalWindow = false;
    }

    const remaining = Math.max(0, Math.min(100, bucket.remainingPercent));

    if (remaining > settings.quotaWarningThreshold) {
      state.warnedWindow = false;
      state.criticalWindow = false;
      return;
    }

    if (remaining > settings.quotaCriticalThreshold) {
      state.criticalWindow = false;
    }

    if (!settings.notifyOnLowQuota) {
      return;
    }

    if (remaining <= settings.quotaCriticalThreshold) {
      if (!state.criticalWindow) {
        state.criticalWindow = true;
        state.warnedWindow = true;
        this.dispatchQuotaAlert(
          'critical',
          providerLabel,
          poolLabel,
          remaining,
          bucket.resetsInLabel,
          settings,
        );
      }
      return;
    }

    if (remaining <= settings.quotaWarningThreshold && !state.warnedWindow) {
      state.warnedWindow = true;
      this.dispatchQuotaAlert(
        'warning',
        providerLabel,
        poolLabel,
        remaining,
        bucket.resetsInLabel,
        settings,
      );
    }
  }

  private dispatchQuotaAlert(
    severity: 'warning' | 'critical',
    providerLabel: 'Gemini' | 'Claude',
    poolLabel: 'Daily' | 'Weekly',
    remaining: number,
    resetsInLabel: string,
    settings: ExtensionSettings,
  ): void {
    if (settings.desktopNotifications) {
      const message = formatQuotaAlertMessage(
        severity,
        providerLabel,
        poolLabel,
        remaining,
        resetsInLabel,
      );
      this.dispatchDesktopNotification(
        this.deps.showWarningMessage,
        {
          title: NOTIFICATION_TITLE,
          subtitle: severity === 'critical' ? 'Critical Quota' : 'Low Quota',
          message,
        },
        settings,
      );
    }

    if (settings.soundAlerts) {
      this.deps.playSound(
        settings.soundPreset,
        severity === 'critical' ? 'quota-critical' : 'quota-warning',
      );
    }
  }

  private dispatchDesktopNotification(
    showVsCodeFn: AlertDispatcherDeps['showInformationMessage'],
    payload: Omit<NativeNotificationPayload, 'silent'>,
    settings: ExtensionSettings,
  ): void {
    const channel = settings.notificationChannel;

    if (channel === 'vscode' || channel === 'both') {
      this.showNotificationWithOpenPanel(showVsCodeFn, payload.message);
    }

    if (
      (channel === 'native' || channel === 'both') &&
      this.deps.showNativeNotification
    ) {
      const windowFocused = this.deps.isWindowFocused?.() ?? false;
      if (!settings.nativeNotificationsOnlyWhenUnfocused || !windowFocused) {
        try {
          void Promise.resolve(
            this.deps.showNativeNotification({
              ...payload,
              silent: settings.soundAlerts,
            }),
          ).catch(() => {
            // Ignore native notification dispatch errors.
          });
        } catch {
          // Ignore synchronous native notification errors.
        }
      }
    }
  }

  private showNotificationWithOpenPanel(
    showFn: AlertDispatcherDeps['showInformationMessage'],
    message: string,
  ): void {
    const result = showFn(message, OPEN_PANEL_ACTION);
    if (
      result &&
      typeof (result as PromiseLike<string | undefined>).then === 'function'
    ) {
      void Promise.resolve(result).then(
        (selected) => {
          if (selected === OPEN_PANEL_ACTION) {
            this.deps.openPanel?.();
          }
        },
        () => {
          // Ignore dismissed or rejected notification promises.
        },
      );
    }
  }
}
