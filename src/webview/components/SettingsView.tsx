import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, ExternalLink } from 'lucide-react';
import { isNotificationChannel } from '../../shared/protocol';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNEL_LABELS,
  type AlertSettings,
  type StatusBarVisibilitySettings,
} from '../../shared/types';
import { SectionCard, ToggleSwitch } from './ui';

interface StatusBarToggleItem {
  key: keyof StatusBarVisibilitySettings;
  title: string;
  description: string;
}

const STATUS_BAR_TOGGLE_ITEMS: ReadonlyArray<StatusBarToggleItem> = [
  {
    key: 'statusBarShowConnection',
    title: 'Connection Status',
    description: 'Show ai: Listening / Offline in status bar',
  },
  {
    key: 'statusBarShowActivity',
    title: 'Activity Status',
    description: 'Show Thinking... / Waiting... while active',
  },
  {
    key: 'statusBarShowContext',
    title: 'Active Chat Context',
    description: 'Show active chat token usage (Ctx)',
  },
  {
    key: 'statusBarShowQuota',
    title: 'Quota Limits',
    description: 'Show Daily & Weekly % for active tab',
  },
  {
    key: 'statusBarShowWorkspace',
    title: 'Project & Git Branch',
    description: 'Show workspace folder and Git branch',
  },
];

export interface SettingsViewProps {
  settings: AlertSettings;
  onUpdateSettings: (patch: Partial<AlertSettings>) => void;
  onClose: () => void;
  onOpenVscodeSettings: () => void;
}

const POLLING_INTERVAL_PRESETS = [10, 15, 30, 60, 120, 300] as const;

function clampInteger(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Compact in-panel settings screen for polling intervals, quota thresholds,
 * alert triggers, and native VS Code Settings shortcut.
 */
export function SettingsView({
  settings,
  onUpdateSettings,
  onClose,
  onOpenVscodeSettings,
}: SettingsViewProps) {
  const [warningDraft, setWarningDraft] = useState<string>(
    String(settings.quotaWarningThreshold),
  );
  const [criticalDraft, setCriticalDraft] = useState<string>(
    String(settings.quotaCriticalThreshold),
  );
  const [isBackHovered, setIsBackHovered] = useState<boolean>(false);
  const [isVscodeBtnHovered, setIsVscodeBtnHovered] = useState<boolean>(false);
  const [statusBarDraft, setStatusBarDraft] = useState<StatusBarVisibilitySettings>(
    () => ({
      statusBarShowConnection: settings.statusBarShowConnection,
      statusBarShowActivity: settings.statusBarShowActivity,
      statusBarShowContext: settings.statusBarShowContext,
      statusBarShowQuota: settings.statusBarShowQuota,
      statusBarShowWorkspace: settings.statusBarShowWorkspace,
    }),
  );
  const [statusBarSavedFlash, setStatusBarSavedFlash] = useState<boolean>(false);
  const [isSaveHovered, setIsSaveHovered] = useState<boolean>(false);
  const savedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pollingId = useId();
  const warningId = useId();
  const criticalId = useId();
  const activityScopeId = useId();
  const statusBarConnectionId = useId();
  const statusBarActivityId = useId();
  const statusBarContextId = useId();
  const statusBarQuotaId = useId();
  const statusBarWorkspaceId = useId();
  const taskCompleteId = useId();
  const disableSubagentFinishId = useId();
  const idleDisturbModeId = useId();
  const lowQuotaId = useId();
  const channelId = useId();
  const unfocusedOnlyId = useId();
  const isNativeDisabled = settings.notificationChannel === 'vscode';

  const statusBarIds: Record<keyof StatusBarVisibilitySettings, string> = {
    statusBarShowConnection: statusBarConnectionId,
    statusBarShowActivity: statusBarActivityId,
    statusBarShowContext: statusBarContextId,
    statusBarShowQuota: statusBarQuotaId,
    statusBarShowWorkspace: statusBarWorkspaceId,
  };

  useEffect(() => {
    setWarningDraft(String(settings.quotaWarningThreshold));
  }, [settings.quotaWarningThreshold]);

  useEffect(() => {
    setCriticalDraft(String(settings.quotaCriticalThreshold));
  }, [settings.quotaCriticalThreshold]);

  useEffect(() => {
    setStatusBarDraft({
      statusBarShowConnection: settings.statusBarShowConnection,
      statusBarShowActivity: settings.statusBarShowActivity,
      statusBarShowContext: settings.statusBarShowContext,
      statusBarShowQuota: settings.statusBarShowQuota,
      statusBarShowWorkspace: settings.statusBarShowWorkspace,
    });
  }, [
    settings.statusBarShowConnection,
    settings.statusBarShowActivity,
    settings.statusBarShowContext,
    settings.statusBarShowQuota,
    settings.statusBarShowWorkspace,
  ]);

  useEffect(() => {
    return () => {
      if (savedFlashTimerRef.current !== null) {
        clearTimeout(savedFlashTimerRef.current);
        savedFlashTimerRef.current = null;
      }
    };
  }, []);

  const isStatusBarDirty =
    statusBarDraft.statusBarShowConnection !== settings.statusBarShowConnection ||
    statusBarDraft.statusBarShowActivity !== settings.statusBarShowActivity ||
    statusBarDraft.statusBarShowContext !== settings.statusBarShowContext ||
    statusBarDraft.statusBarShowQuota !== settings.statusBarShowQuota ||
    statusBarDraft.statusBarShowWorkspace !== settings.statusBarShowWorkspace;

  const handleStatusBarDraftChange = (
    key: keyof StatusBarVisibilitySettings,
    checked: boolean,
  ): void => {
    if (savedFlashTimerRef.current !== null) {
      clearTimeout(savedFlashTimerRef.current);
      savedFlashTimerRef.current = null;
    }
    setStatusBarSavedFlash(false);
    setStatusBarDraft((prev) => ({
      ...prev,
      [key]: checked,
    }));
  };

  const handleSaveStatusBar = (): void => {
    if (!isStatusBarDirty) {
      return;
    }
    onUpdateSettings({ ...statusBarDraft });
    setStatusBarSavedFlash(true);
    if (savedFlashTimerRef.current !== null) {
      clearTimeout(savedFlashTimerRef.current);
    }
    savedFlashTimerRef.current = setTimeout(() => {
      setStatusBarSavedFlash(false);
      savedFlashTimerRef.current = null;
    }, 2000);
  };

  const pollingOptions = POLLING_INTERVAL_PRESETS.includes(
    settings.pollingIntervalSec as (typeof POLLING_INTERVAL_PRESETS)[number],
  )
    ? [...POLLING_INTERVAL_PRESETS]
    : [...POLLING_INTERVAL_PRESETS, settings.pollingIntervalSec].sort(
        (a, b) => a - b,
      );

  const commitWarningThreshold = (rawValue: string): void => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || rawValue.trim() === '') {
      setWarningDraft(String(settings.quotaWarningThreshold));
      return;
    }

    const clampedWarning = clampInteger(parsed, 5, 50);
    setWarningDraft(String(clampedWarning));

    const patch: Partial<AlertSettings> = {
      quotaWarningThreshold: clampedWarning,
      quotaWarningThresholdPct: 100 - clampedWarning,
    };

    if (settings.quotaCriticalThreshold > clampedWarning) {
      const clampedCritical = clampInteger(clampedWarning, 1, 30);
      patch.quotaCriticalThreshold = clampedCritical;
      setCriticalDraft(String(clampedCritical));
    }

    onUpdateSettings(patch);
  };

  const commitCriticalThreshold = (rawValue: string): void => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || rawValue.trim() === '') {
      setCriticalDraft(String(settings.quotaCriticalThreshold));
      return;
    }

    const maxCritical = Math.min(30, settings.quotaWarningThreshold);
    const clampedCritical = clampInteger(parsed, 1, maxCritical);
    setCriticalDraft(String(clampedCritical));
    onUpdateSettings({ quotaCriticalThreshold: clampedCritical });
  };

  return (
    <div
      className="ag-surface-enter"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-md)',
        width: '100%',
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--space-sm)',
          minWidth: 0,
        }}
      >
        <button
          type="button"
          onClick={onClose}
          onMouseEnter={() => setIsBackHovered(true)}
          onMouseLeave={() => setIsBackHovered(false)}
          aria-label="Back to monitor"
          className="type-body-sm"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px var(--space-sm)',
            borderRadius: 'var(--radius-full)',
            border: isBackHovered
              ? '1px solid var(--color-outline-variant)'
              : '1px solid var(--color-border-subtle)',
            backgroundColor: isBackHovered
              ? 'var(--color-surface-container-high)'
              : 'var(--color-surface-container)',
            color: 'var(--color-on-surface)',
            fontWeight: 600,
            cursor: 'pointer',
            flexShrink: 0,
            transition:
              'background-color var(--motion-state), border-color var(--motion-state)',
          }}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back</span>
        </button>

        <h1
          className="type-title-sm"
          style={{
            margin: 0,
            color: 'var(--color-on-surface-variant)',
            textTransform: 'uppercase',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          Settings
        </h1>
      </div>

      <SectionCard id="settings-polling" title="POLLING & THRESHOLDS">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-sm)',
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={pollingId}
              className="type-body-sm"
              style={{
                color: 'var(--color-on-surface)',
                minWidth: 0,
                flex: 1,
              }}
            >
              Polling Interval (sec)
            </label>

            <div
              style={{
                position: 'relative',
                width: '92px',
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <select
                id={pollingId}
                value={settings.pollingIntervalSec}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  if (Number.isFinite(parsed)) {
                    onUpdateSettings({
                      pollingIntervalSec: clampInteger(parsed, 10, 300),
                    });
                  }
                }}
                className="type-mono-sm"
                style={{
                  width: '100%',
                  height: '28px',
                  padding: '0 24px 0 var(--space-sm)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--color-border-subtle)',
                  backgroundColor: 'var(--color-surface-container-lowest)',
                  color: 'var(--color-on-surface)',
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  cursor: 'pointer',
                }}
              >
                {pollingOptions.map((sec) => (
                  <option
                    key={sec}
                    value={sec}
                    style={{ backgroundColor: '#1F1F22', color: '#E4E1E6' }}
                  >
                    {sec}s
                  </option>
                ))}
              </select>
              <ChevronDown
                size={13}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  right: '8px',
                  pointerEvents: 'none',
                  color: 'var(--color-on-surface-variant)',
                }}
              />
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={warningId}
              className="type-body-sm"
              style={{
                color: 'var(--color-on-surface)',
                minWidth: 0,
                flex: 1,
              }}
            >
              Warning Threshold (rem. %)
            </label>

            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 'var(--space-xs)',
                flexShrink: 0,
              }}
            >
              <input
                id={warningId}
                type="number"
                min={5}
                max={50}
                step={1}
                value={warningDraft}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setWarningDraft(nextValue);
                  const parsed = Number(nextValue);
                  if (
                    nextValue.trim() !== '' &&
                    Number.isFinite(parsed) &&
                    parsed >= 5 &&
                    parsed <= 50
                  ) {
                    const rounded = Math.round(parsed);
                    const patch: Partial<AlertSettings> = {
                      quotaWarningThreshold: rounded,
                      quotaWarningThresholdPct: 100 - rounded,
                    };
                    if (settings.quotaCriticalThreshold > rounded) {
                      patch.quotaCriticalThreshold = clampInteger(
                        rounded,
                        1,
                        30,
                      );
                    }
                    onUpdateSettings(patch);
                  }
                }}
                onBlur={(event) => commitWarningThreshold(event.target.value)}
                className="type-mono-sm"
                style={{
                  width: '64px',
                  height: '28px',
                  padding: '0 var(--space-sm)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--color-border-subtle)',
                  backgroundColor: 'var(--color-surface-container-lowest)',
                  color: 'var(--color-on-surface)',
                  textAlign: 'right',
                }}
              />
              <span
                className="type-mono-sm"
                style={{ color: 'var(--color-on-surface-variant)' }}
              >
                %
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={criticalId}
              className="type-body-sm"
              style={{
                color: 'var(--color-on-surface)',
                minWidth: 0,
                flex: 1,
              }}
            >
              Critical Threshold (rem. %)
            </label>

            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 'var(--space-xs)',
                flexShrink: 0,
              }}
            >
              <input
                id={criticalId}
                type="number"
                min={1}
                max={Math.min(30, settings.quotaWarningThreshold)}
                step={1}
                value={criticalDraft}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setCriticalDraft(nextValue);
                  const maxCritical = Math.min(
                    30,
                    settings.quotaWarningThreshold,
                  );
                  const parsed = Number(nextValue);
                  if (
                    nextValue.trim() !== '' &&
                    Number.isFinite(parsed) &&
                    parsed >= 1 &&
                    parsed <= maxCritical
                  ) {
                    onUpdateSettings({
                      quotaCriticalThreshold: Math.round(parsed),
                    });
                  }
                }}
                onBlur={(event) => commitCriticalThreshold(event.target.value)}
                className="type-mono-sm"
                style={{
                  width: '64px',
                  height: '28px',
                  padding: '0 var(--space-sm)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--color-border-subtle)',
                  backgroundColor: 'var(--color-surface-container-lowest)',
                  color: 'var(--color-on-surface)',
                  textAlign: 'right',
                }}
              />
              <span
                className="type-mono-sm"
                style={{ color: 'var(--color-on-surface-variant)' }}
              >
                %
              </span>
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionCard id="settings-activity-scope" title="ACTIVITY SCOPE">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-sm)',
            minWidth: 0,
          }}
        >
          <label
            htmlFor={activityScopeId}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              minWidth: 0,
              flex: 1,
              cursor: 'pointer',
            }}
          >
            <span
              className="type-body-md"
              style={{ fontWeight: 600, color: 'var(--color-on-surface)' }}
            >
              Current project only
            </span>
            <span
              className="type-body-sm"
              style={{ color: 'var(--color-on-surface-variant)' }}
            >
              Filter Activity &amp; Thinks, Active Chat, Subagents, and task
              alerts to the open workspace
            </span>
          </label>
          <ToggleSwitch
            id={activityScopeId}
            checked={settings.activityCurrentWorkspaceOnly}
            ariaLabel="Current project only"
            onChange={(checked) =>
              onUpdateSettings({ activityCurrentWorkspaceOnly: checked })
            }
          />
        </div>
      </SectionCard>

      <SectionCard id="settings-status-bar" title="STATUS BAR">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-md)',
            minWidth: 0,
          }}
        >
          {STATUS_BAR_TOGGLE_ITEMS.map((item) => {
            const toggleId = statusBarIds[item.key];
            return (
              <div
                key={item.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--space-sm)',
                  minWidth: 0,
                }}
              >
                <label
                  htmlFor={toggleId}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                    minWidth: 0,
                    flex: 1,
                    cursor: 'pointer',
                  }}
                >
                  <span
                    className="type-body-md"
                    style={{ fontWeight: 600, color: 'var(--color-on-surface)' }}
                  >
                    {item.title}
                  </span>
                  <span
                    className="type-body-sm"
                    style={{ color: 'var(--color-on-surface-variant)' }}
                  >
                    {item.description}
                  </span>
                </label>
                <ToggleSwitch
                  id={toggleId}
                  checked={statusBarDraft[item.key]}
                  ariaLabel={item.title}
                  onChange={(checked) =>
                    handleStatusBarDraftChange(item.key, checked)
                  }
                />
              </div>
            );
          })}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              borderTop: '1px solid var(--color-divider-subtle)',
              paddingTop: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <div aria-live="polite" style={{ minWidth: 0, flex: 1 }}>
              {isStatusBarDirty ? (
                <span
                  className="type-label-md"
                  style={{ color: 'var(--color-primary)' }}
                >
                  Unsaved changes
                </span>
              ) : statusBarSavedFlash ? (
                <span
                  className="type-label-md"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    color: 'var(--color-tertiary)',
                  }}
                >
                  <Check size={12} aria-hidden="true" />
                  <span>Saved</span>
                </span>
              ) : (
                <span
                  className="type-label-md"
                  style={{ color: 'var(--color-on-surface-variant)' }}
                >
                  Click Save to update status bar
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={!isStatusBarDirty}
              aria-label="Save status bar settings"
              onClick={handleSaveStatusBar}
              onMouseEnter={() => setIsSaveHovered(true)}
              onMouseLeave={() => setIsSaveHovered(false)}
              className="type-body-sm"
              style={
                isStatusBarDirty
                  ? {
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      height: '28px',
                      padding: '0 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: 'none',
                      backgroundColor: isSaveHovered
                        ? 'var(--color-primary-container)'
                        : 'var(--color-primary)',
                      color: 'var(--color-on-primary)',
                      fontWeight: 700,
                      cursor: 'pointer',
                      flexShrink: 0,
                      transition:
                        'background-color var(--motion-state), color var(--motion-state), opacity var(--motion-state)',
                    }
                  : {
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      height: '28px',
                      padding: '0 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: 'none',
                      backgroundColor: 'var(--color-surface-container-high)',
                      color: 'var(--color-on-surface-variant)',
                      fontWeight: 700,
                      opacity: 0.6,
                      cursor: 'not-allowed',
                      flexShrink: 0,
                      transition:
                        'background-color var(--motion-state), color var(--motion-state), opacity var(--motion-state)',
                    }
              }
            >
              Save
            </button>
          </div>
        </div>
      </SectionCard>

      <SectionCard id="settings-triggers" title="ALERT TRIGGERS">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-md)',
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={taskCompleteId}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                minWidth: 0,
                flex: 1,
                cursor: 'pointer',
              }}
            >
              <span
                className="type-body-md"
                style={{ fontWeight: 600, color: 'var(--color-on-surface)' }}
              >
                Task Complete
              </span>
              <span
                className="type-body-sm"
                style={{ color: 'var(--color-on-surface-variant)' }}
              >
                Alert when Antigravity finishes &amp; waits
              </span>
            </label>
            <ToggleSwitch
              id={taskCompleteId}
              checked={settings.notifyOnTaskComplete}
              ariaLabel="Task Complete alerts"
              onChange={(checked) =>
                onUpdateSettings({ notifyOnTaskComplete: checked })
              }
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={disableSubagentFinishId}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                minWidth: 0,
                flex: 1,
                cursor: 'pointer',
              }}
            >
              <span
                className="type-body-md"
                style={{ fontWeight: 600, color: 'var(--color-on-surface)' }}
              >
                Disable finish alert on subagents
              </span>
              <span
                className="type-body-sm"
                style={{ color: 'var(--color-on-surface-variant)' }}
              >
                Suppress sound &amp; desktop alerts when a subagent finishes
              </span>
            </label>
            <ToggleSwitch
              id={disableSubagentFinishId}
              checked={settings.disableFinishAlertOnSubagents}
              ariaLabel="Disable finish alert on subagents"
              onChange={(checked) =>
                onUpdateSettings({ disableFinishAlertOnSubagents: checked })
              }
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={idleDisturbModeId}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                minWidth: 0,
                flex: 1,
                cursor: 'pointer',
              }}
            >
              <span
                className="type-body-md"
                style={{ fontWeight: 600, color: 'var(--color-on-surface)' }}
              >
                Idle Disturb Mode
              </span>
              <span
                className="type-body-sm"
                style={{ color: 'var(--color-on-surface-variant)' }}
              >
                Highlight the panel with an animated rainbow gradient when the
                chat is idle/finished and nothing is running to grab your
                attention.
              </span>
            </label>
            <ToggleSwitch
              id={idleDisturbModeId}
              checked={Boolean(settings.idleDisturbMode)}
              ariaLabel="Idle Disturb Mode"
              onChange={(checked) =>
                onUpdateSettings({ idleDisturbMode: checked })
              }
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={lowQuotaId}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                minWidth: 0,
                flex: 1,
                cursor: 'pointer',
              }}
            >
              <span
                className="type-body-md"
                style={{ fontWeight: 600, color: 'var(--color-on-surface)' }}
              >
                Low Quota
              </span>
              <span
                className="type-body-sm"
                style={{ color: 'var(--color-on-surface-variant)' }}
              >
                Alert when remaining quota crosses thresholds
              </span>
            </label>
            <ToggleSwitch
              id={lowQuotaId}
              checked={settings.notifyOnLowQuota}
              ariaLabel="Low Quota alerts"
              onChange={(checked) =>
                onUpdateSettings({ notifyOnLowQuota: checked })
              }
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard id="settings-notifications" title="DESKTOP NOTIFICATIONS">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-md)',
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={channelId}
              className="type-body-sm"
              style={{
                color: 'var(--color-on-surface)',
                minWidth: 0,
                flex: 1,
              }}
            >
              Notification Channel
            </label>

            <div
              style={{
                position: 'relative',
                width: '118px',
                minWidth: 0,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <select
                id={channelId}
                aria-label="Notification Channel"
                value={settings.notificationChannel}
                onChange={(event) => {
                  const candidate = event.target.value;
                  if (isNotificationChannel(candidate)) {
                    onUpdateSettings({ notificationChannel: candidate });
                  }
                }}
                className="type-body-sm"
                style={{
                  width: '100%',
                  minWidth: 0,
                  height: '28px',
                  padding: '0 24px 0 var(--space-sm)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--color-border-subtle)',
                  backgroundColor: 'var(--color-surface-container-lowest)',
                  color: 'var(--color-on-surface)',
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  cursor: 'pointer',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {NOTIFICATION_CHANNELS.map((channel) => (
                  <option
                    key={channel}
                    value={channel}
                    style={{ backgroundColor: '#1F1F22', color: '#E4E1E6' }}
                  >
                    {NOTIFICATION_CHANNEL_LABELS[channel]}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={13}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  right: '8px',
                  pointerEvents: 'none',
                  color: 'var(--color-on-surface-variant)',
                }}
              />
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={unfocusedOnlyId}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '2px',
                minWidth: 0,
                flex: 1,
                opacity: isNativeDisabled ? 0.5 : 1,
                cursor: isNativeDisabled ? 'not-allowed' : 'pointer',
              }}
            >
              <span
                className="type-body-md"
                style={{ fontWeight: 600, color: 'var(--color-on-surface)' }}
              >
                Native Only When Unfocused
              </span>
              <span
                className="type-body-sm"
                style={{ color: 'var(--color-on-surface-variant)' }}
              >
                Only send macOS banners when IDE is unfocused
              </span>
            </label>
            <ToggleSwitch
              id={unfocusedOnlyId}
              checked={settings.nativeNotificationsOnlyWhenUnfocused}
              disabled={isNativeDisabled}
              ariaLabel="Native Only When Unfocused"
              onChange={(checked) =>
                onUpdateSettings({ nativeNotificationsOnlyWhenUnfocused: checked })
              }
            />
          </div>
        </div>
      </SectionCard>

      <button
        type="button"
        onClick={onOpenVscodeSettings}
        onMouseEnter={() => setIsVscodeBtnHovered(true)}
        onMouseLeave={() => setIsVscodeBtnHovered(false)}
        className="type-body-sm"
        style={{
          width: '100%',
          height: '36px',
          padding: '0 var(--space-md)',
          borderRadius: 'var(--radius-default)',
          border: '1px solid var(--color-border-subtle)',
          backgroundColor: isVscodeBtnHovered
            ? 'var(--color-surface-container-high)'
            : 'var(--color-surface-container)',
          color: 'var(--color-on-surface)',
          fontWeight: 600,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 'var(--space-sm)',
          cursor: 'pointer',
          transition: 'background-color var(--motion-state)',
        }}
      >
        <ExternalLink
          size={14}
          aria-hidden="true"
          style={{ color: 'var(--color-primary)' }}
        />
        <span>Open VS Code Settings</span>
      </button>
    </div>
  );
}
