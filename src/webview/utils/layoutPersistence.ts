import { getVsCodeApi } from '../vscodeApi';

export const ACTIVITY_HEIGHT_DEFAULT = 220;
export const ACTIVITY_HEIGHT_MIN = 100;
export const ACTIVITY_HEIGHT_MAX = 600;

export const MD_PREVIEW_HEIGHT_DEFAULT = 320;
export const MD_PREVIEW_HEIGHT_MIN = 120;
export const MD_PREVIEW_HEIGHT_MAX = 720;

export const ALERTS_COLLAPSED_DEFAULT = true;
export const LIMITS_COLLAPSED_DEFAULT = false;
export const ACTIVE_CHAT_COLLAPSED_DEFAULT = false;

export interface PersistedLayoutState {
  activityFeedHeight: number;
  mdPreviewHeight: number;
  alertsCollapsed: boolean;
  limitsCollapsed: boolean;
  activeChatCollapsed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Clamps and rounds a candidate section height into [min, max], returning
 * `fallback` when the value is not a finite number.
 */
export function clampSectionHeight(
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

/**
 * Reads persisted layout dimensions and section collapse states from the VS Code
 * webview state (or an explicit raw payload), applying safe clamping and defaults.
 */
export function readPersistedLayoutState(raw?: unknown): PersistedLayoutState {
  const candidate = raw === undefined ? getVsCodeApi().getState() : raw;
  if (!isRecord(candidate)) {
    return {
      activityFeedHeight: ACTIVITY_HEIGHT_DEFAULT,
      mdPreviewHeight: MD_PREVIEW_HEIGHT_DEFAULT,
      alertsCollapsed: ALERTS_COLLAPSED_DEFAULT,
      limitsCollapsed: LIMITS_COLLAPSED_DEFAULT,
      activeChatCollapsed: ACTIVE_CHAT_COLLAPSED_DEFAULT,
    };
  }

  return {
    activityFeedHeight: clampSectionHeight(
      candidate.activityFeedHeight,
      ACTIVITY_HEIGHT_MIN,
      ACTIVITY_HEIGHT_MAX,
      ACTIVITY_HEIGHT_DEFAULT,
    ),
    mdPreviewHeight: clampSectionHeight(
      candidate.mdPreviewHeight,
      MD_PREVIEW_HEIGHT_MIN,
      MD_PREVIEW_HEIGHT_MAX,
      MD_PREVIEW_HEIGHT_DEFAULT,
    ),
    alertsCollapsed:
      typeof candidate.alertsCollapsed === 'boolean'
        ? candidate.alertsCollapsed
        : ALERTS_COLLAPSED_DEFAULT,
    limitsCollapsed:
      typeof candidate.limitsCollapsed === 'boolean'
        ? candidate.limitsCollapsed
        : LIMITS_COLLAPSED_DEFAULT,
    activeChatCollapsed:
      typeof candidate.activeChatCollapsed === 'boolean'
        ? candidate.activeChatCollapsed
        : ACTIVE_CHAT_COLLAPSED_DEFAULT,
  };
}

/**
 * Merges `patch` into the existing persisted VS Code webview state so sibling
 * keys (such as `selectedProvider`) are always preserved.
 */
export function patchPersistedWebviewState(
  patch: Record<string, unknown>,
): void {
  const api = getVsCodeApi();
  const existing = api.getState();
  const next = {
    ...(isRecord(existing) ? existing : {}),
    ...patch,
  };
  api.setState(next);
}
