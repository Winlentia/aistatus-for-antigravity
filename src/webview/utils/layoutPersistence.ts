import type { WebviewToHostMessage } from '../../shared/protocol';
import {
  ACTIVE_CHAT_COLLAPSED_DEFAULT,
  ACTIVITY_HEIGHT_DEFAULT,
  ACTIVITY_HEIGHT_MAX,
  ACTIVITY_HEIGHT_MIN,
  ALERTS_COLLAPSED_DEFAULT,
  LIMITS_COLLAPSED_DEFAULT,
  MD_PREVIEW_HEIGHT_DEFAULT,
  MD_PREVIEW_HEIGHT_MAX,
  MD_PREVIEW_HEIGHT_MIN,
  type ProviderId,
  type WorkspaceUiLayoutState,
  normalizeWorkspaceUiLayoutState,
} from '../../shared/types';
import { getVsCodeApi } from '../vscodeApi';

export {
  ACTIVE_CHAT_COLLAPSED_DEFAULT,
  ACTIVITY_HEIGHT_DEFAULT,
  ACTIVITY_HEIGHT_MAX,
  ACTIVITY_HEIGHT_MIN,
  ALERTS_COLLAPSED_DEFAULT,
  LIMITS_COLLAPSED_DEFAULT,
  MD_PREVIEW_HEIGHT_DEFAULT,
  MD_PREVIEW_HEIGHT_MAX,
  MD_PREVIEW_HEIGHT_MIN,
};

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

/**
 * Normalizes a host `uiLayout` payload into a complete `WorkspaceUiLayoutState`,
 * falling back to `fallback` (or shared defaults) when missing or malformed and
 * ensuring `selectedProvider` matches the host's authoritative value.
 */
export function hydrateLayoutFromHostState(
  uiLayout: unknown,
  selectedProvider: ProviderId,
  fallback?: PersistedLayoutState,
): WorkspaceUiLayoutState {
  const base = normalizeWorkspaceUiLayoutState(
    fallback ? { ...fallback, selectedProvider } : { selectedProvider },
  );
  const normalized = normalizeWorkspaceUiLayoutState(uiLayout, base);
  const resolvedProvider: ProviderId =
    selectedProvider === 'gemini' || selectedProvider === 'claude'
      ? selectedProvider
      : normalized.selectedProvider;

  return {
    ...normalized,
    selectedProvider: resolvedProvider,
  };
}

/**
 * Syncs all 6 workspace-scoped layout fields into the VS Code webview state
 * warm cache while preserving any unrelated keys.
 */
export function syncPersistedLayoutCache(layout: WorkspaceUiLayoutState): void {
  patchPersistedWebviewState({
    activityFeedHeight: layout.activityFeedHeight,
    mdPreviewHeight: layout.mdPreviewHeight,
    limitsCollapsed: layout.limitsCollapsed,
    activeChatCollapsed: layout.activeChatCollapsed,
    alertsCollapsed: layout.alertsCollapsed,
    selectedProvider: layout.selectedProvider,
  });
}

/**
 * Updates the local webview warm cache and emits `ui:updateLayout` to persist
 * the committed layout patch in extension host `workspaceState`.
 */
export function persistLayoutPatch(
  patch: Partial<WorkspaceUiLayoutState>,
  postMessage: (message: WebviewToHostMessage) => void = (message) =>
    getVsCodeApi().postMessage(message),
): void {
  patchPersistedWebviewState(patch as Record<string, unknown>);
  postMessage({ type: 'ui:updateLayout', payload: patch });
}
