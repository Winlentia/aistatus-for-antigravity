import { useEffect, useRef, useState } from 'react';
import {
  type AlertSettings,
  type ExtensionState,
  type ProviderId,
  type SoundPreset,
  type WindowMode,
  createInitialExtensionState,
} from '../shared/types';
import { ActiveChatCard } from './components/ActiveChatCard';
import {
  ActivityThinksCard,
  normalizeVisibleSubagents,
} from './components/ActivityThinksCard';
import { AlertsSoundCard } from './components/AlertsSoundCard';
import { DisconnectedState } from './components/DisconnectedState';
import { HardResetDialog } from './components/HardResetDialog';
import { HeaderBar } from './components/HeaderBar';
import { LimitsCard } from './components/LimitsCard';
import { MdPreviewCard } from './components/MdPreviewCard';
import { SettingsView } from './components/SettingsView';
import { useThemeMode } from './hooks/useThemeMode';
import {
  hydrateLayoutFromHostState,
  patchPersistedWebviewState,
  persistLayoutPatch,
  readPersistedLayoutState,
  syncPersistedLayoutCache,
} from './utils/layoutPersistence';
import { soundEngine } from './utils/soundEngine';
import { getVsCodeApi, onHostMessage, postToHost } from './vscodeApi';

const REFRESH_FEEDBACK_TIMEOUT_MS = 600;
const HARD_RESET_FALLBACK_TIMEOUT_MS = 5000;

function isPersistedStateRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readPersistedProvider(): ProviderId | null {
  const persisted = getVsCodeApi().getState();
  if (!isPersistedStateRecord(persisted)) {
    return null;
  }
  const candidate = persisted.selectedProvider;
  return candidate === 'gemini' || candidate === 'claude' ? candidate : null;
}

function readInitialWindowMode(): WindowMode {
  return typeof document !== 'undefined' &&
    document.getElementById('root')?.dataset.windowMode === 'floating'
    ? 'floating'
    : 'sidebar';
}

function getEffectiveSoundVolumePct(settings: AlertSettings): number {
  const maxPct = settings.soundVolumeBoost ? 300 : 100;
  const raw = Number.isFinite(settings.soundVolumePct)
    ? settings.soundVolumePct
    : 100;
  return Math.min(maxPct, Math.max(0, Math.round(raw)));
}

/**
 * Returns true when the panel is connected, the root agent is idle, no
 * subagents are currently active (`thinking` or `waiting_for_input`), and
 * Settings is closed — i.e., nothing is running and the chat is truly idle.
 */
export function isTrulyIdle(
  state: Pick<ExtensionState, 'connectionStatus' | 'agentStatus' | 'subagents'>,
  showSettings: boolean,
): boolean {
  const activeSubagentCount = normalizeVisibleSubagents(state.subagents).length;
  return (
    state.connectionStatus === 'connected' &&
    state.agentStatus === 'idle' &&
    activeSubagentCount === 0 &&
    !showSettings
  );
}

/**
 * Returns true when Idle Disturb Mode is enabled and the panel is truly idle.
 */
export function isIdleDisturbActive(
  state: Pick<
    ExtensionState,
    'connectionStatus' | 'agentStatus' | 'subagents' | 'settings'
  >,
  showSettings: boolean,
): boolean {
  return (
    state.settings.idleDisturbMode === true && isTrulyIdle(state, showSettings)
  );
}

export function App() {
  const [state, setState] = useState<ExtensionState>(() => {
    const initialState = createInitialExtensionState();
    const persistedProvider = readPersistedProvider();
    return persistedProvider
      ? { ...initialState, selectedProvider: persistedProvider }
      : initialState;
  });
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isRefreshingChat, setIsRefreshingChat] = useState<boolean>(false);
  const [showHardResetDialog, setShowHardResetDialog] = useState<boolean>(false);
  const [isHardResetting, setIsHardResetting] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [audioBlocked, setAudioBlocked] = useState<boolean>(false);
  const [windowMode, setWindowMode] = useState<WindowMode>(() =>
    readInitialWindowMode(),
  );
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(
    () => readInitialWindowMode() === 'floating',
  );
  const [activityFeedHeight, setActivityFeedHeight] = useState<number>(
    () => readPersistedLayoutState().activityFeedHeight,
  );
  const [mdPreviewHeight, setMdPreviewHeight] = useState<number>(
    () => readPersistedLayoutState().mdPreviewHeight,
  );
  const [alertsCollapsed, setAlertsCollapsed] = useState<boolean>(
    () => readPersistedLayoutState().alertsCollapsed,
  );
  const [limitsCollapsed, setLimitsCollapsed] = useState<boolean>(
    () => readPersistedLayoutState().limitsCollapsed,
  );
  const [activeChatCollapsed, setActiveChatCollapsed] = useState<boolean>(
    () => readPersistedLayoutState().activeChatCollapsed,
  );
  const refreshTimerRef = useRef<number | null>(null);
  const chatRefreshTimerRef = useRef<number | null>(null);
  const hardResetTimerRef = useRef<number | null>(null);
  const soundVolumeRef = useRef<number>(
    getEffectiveSoundVolumePct(state.settings),
  );
  soundVolumeRef.current = getEffectiveSoundVolumePct(state.settings);

  useThemeMode(state.settings.themeMode);

  useEffect(() => {
    const clearRefreshTimer = (): void => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };

    const clearChatRefreshTimer = (): void => {
      if (chatRefreshTimerRef.current !== null) {
        window.clearTimeout(chatRefreshTimerRef.current);
        chatRefreshTimerRef.current = null;
      }
    };

    const clearHardResetTimer = (): void => {
      if (hardResetTimerRef.current !== null) {
        window.clearTimeout(hardResetTimerRef.current);
        hardResetTimerRef.current = null;
      }
    };

    const handleUserGestureUnlock = (): void => {
      void soundEngine.unlock().then((unlocked) => {
        if (unlocked) {
          setAudioBlocked(false);
        }
      });
    };

    window.addEventListener('pointerdown', handleUserGestureUnlock, {
      passive: true,
    });
    window.addEventListener('keydown', handleUserGestureUnlock, {
      passive: true,
    });

    const unsubscribe = onHostMessage((message) => {
      switch (message.type) {
        case 'state:update': {
          setState({
            ...message.payload,
            workspaceName: message.payload.workspaceName ?? null,
            recentChats: message.payload.recentChats ?? [],
            pinnedCascadeId: message.payload.pinnedCascadeId ?? null,
            subagents: message.payload.subagents ?? [],
          });
          if (message.payload.uiLayout !== undefined) {
            const hydrated = hydrateLayoutFromHostState(
              message.payload.uiLayout,
              message.payload.selectedProvider,
            );
            setActivityFeedHeight(hydrated.activityFeedHeight);
            setMdPreviewHeight(hydrated.mdPreviewHeight);
            setLimitsCollapsed(hydrated.limitsCollapsed);
            setActiveChatCollapsed(hydrated.activeChatCollapsed);
            setAlertsCollapsed(hydrated.alertsCollapsed);
            syncPersistedLayoutCache(hydrated);
          } else {
            patchPersistedWebviewState({
              selectedProvider: message.payload.selectedProvider,
            });
          }
          clearRefreshTimer();
          clearChatRefreshTimer();
          setIsRefreshing(false);
          setIsRefreshingChat(false);
          break;
        }
        case 'ui:openSettings':
          setShowSettings(true);
          break;
        case 'sound:play':
          void soundEngine
            .play(message.payload.preset, soundVolumeRef.current)
            .then((result) => {
              if (result.blocked) {
                setAudioBlocked(true);
              } else if (result.played) {
                setAudioBlocked(false);
              }
            });
          break;
        case 'mdPreview:update':
          setState((prev) => ({ ...prev, mdPreview: message.payload }));
          break;
        case 'window:context':
          setWindowMode(message.payload.mode);
          setAlwaysOnTop(message.payload.alwaysOnTop);
          break;
      }
    });

    postToHost({ type: 'webview:ready' });

    return () => {
      clearRefreshTimer();
      clearChatRefreshTimer();
      clearHardResetTimer();
      window.removeEventListener('pointerdown', handleUserGestureUnlock);
      window.removeEventListener('keydown', handleUserGestureUnlock);
      unsubscribe();
      soundEngine.dispose();
    };
  }, []);

  const handleRefresh = (): void => {
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    setIsRefreshing(true);
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      setIsRefreshing(false);
    }, REFRESH_FEEDBACK_TIMEOUT_MS);

    postToHost({ type: 'action:refresh' });
  };

  const handleToggleSettings = (): void => {
    setShowSettings((prev) => !prev);
  };

  const handleOpenHardResetDialog = (): void => {
    setShowHardResetDialog(true);
  };

  const handleCancelHardReset = (): void => {
    if (!isHardResetting) {
      setShowHardResetDialog(false);
    }
  };

  const handleConfirmHardReset = (): void => {
    if (isHardResetting) {
      return;
    }
    if (hardResetTimerRef.current !== null) {
      window.clearTimeout(hardResetTimerRef.current);
    }
    setIsHardResetting(true);
    hardResetTimerRef.current = window.setTimeout(() => {
      hardResetTimerRef.current = null;
      setIsHardResetting(false);
      setShowHardResetDialog(false);
    }, HARD_RESET_FALLBACK_TIMEOUT_MS);

    postToHost({ type: 'action:hardReset' });
  };

  const handlePopOut = (): void => {
    postToHost({ type: 'window:popOut' });
  };

  const handleToggleAlwaysOnTop = (): void => {
    postToHost({ type: 'window:toggleAlwaysOnTop' });
  };

  const handleOpenVscodeSettings = (): void => {
    postToHost({ type: 'action:openVscodeSettings' });
  };

  const handleUpdateSettings = (patch: Partial<AlertSettings>): void => {
    const normalizedPatch: Partial<AlertSettings> = { ...patch };

    if (
      normalizedPatch.quotaWarningThreshold !== undefined &&
      normalizedPatch.quotaWarningThresholdPct === undefined
    ) {
      normalizedPatch.quotaWarningThresholdPct =
        100 - normalizedPatch.quotaWarningThreshold;
    }

    if (
      normalizedPatch.soundVolumeBoost === false &&
      normalizedPatch.soundVolumePct === undefined &&
      state.settings.soundVolumePct > 100
    ) {
      normalizedPatch.soundVolumePct = 100;
    }

    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        ...normalizedPatch,
      },
    }));

    postToHost({ type: 'settings:update', payload: normalizedPatch });
  };

  const handleTestSound = (preset: SoundPreset): void => {
    void soundEngine
      .play(preset, getEffectiveSoundVolumePct(state.settings))
      .then((result) => {
        if (result.blocked) {
          setAudioBlocked(true);
        } else if (result.played) {
          setAudioBlocked(false);
        }
      });
  };

  const handleSelectProvider = (provider: ProviderId): void => {
    setState((prev) => ({
      ...prev,
      selectedProvider: provider,
    }));

    patchPersistedWebviewState({ selectedProvider: provider });

    postToHost({ type: 'provider:select', payload: { provider } });
  };

  const handleActivityHeightCommit = (height: number): void => {
    setActivityFeedHeight(height);
    persistLayoutPatch({ activityFeedHeight: height }, postToHost);
  };

  const handleMdPreviewHeightCommit = (height: number): void => {
    setMdPreviewHeight(height);
    persistLayoutPatch({ mdPreviewHeight: height }, postToHost);
  };

  const handleToggleAlertsCollapse = (collapsed: boolean): void => {
    setAlertsCollapsed(collapsed);
    persistLayoutPatch({ alertsCollapsed: collapsed }, postToHost);
  };

  const handleToggleLimitsCollapse = (collapsed: boolean): void => {
    setLimitsCollapsed(collapsed);
    persistLayoutPatch({ limitsCollapsed: collapsed }, postToHost);
  };

  const handleToggleActiveChatCollapse = (collapsed: boolean): void => {
    setActiveChatCollapsed(collapsed);
    persistLayoutPatch({ activeChatCollapsed: collapsed }, postToHost);
  };

  const handleSelectPreviewFile = (): void => {
    postToHost({ type: 'mdPreview:selectFile' });
  };

  const handleClearPreviewFile = (): void => {
    postToHost({ type: 'mdPreview:clearFile' });
  };

  const handleOpenPreviewInEditor = (): void => {
    postToHost({ type: 'mdPreview:openInEditor' });
  };

  const handleTogglePreviewCollapse = (collapsed: boolean): void => {
    setState((prev) => ({
      ...prev,
      mdPreview: {
        ...prev.mdPreview,
        collapsed,
      },
    }));
    postToHost({
      type: 'mdPreview:setCollapsed',
      payload: { collapsed },
    });
  };

  const handlePreviewScrollTopChange = (scrollTop: number): void => {
    postToHost({
      type: 'mdPreview:setScrollTop',
      payload: { scrollTop },
    });
  };

  const handleOpenChat = (cascadeId?: string): void => {
    postToHost(
      cascadeId
        ? { type: 'chat:open', payload: { cascadeId } }
        : { type: 'chat:open' },
    );
  };

  const handleRefreshChat = (): void => {
    if (chatRefreshTimerRef.current !== null) {
      window.clearTimeout(chatRefreshTimerRef.current);
    }
    setIsRefreshingChat(true);
    chatRefreshTimerRef.current = window.setTimeout(() => {
      chatRefreshTimerRef.current = null;
      setIsRefreshingChat(false);
    }, REFRESH_FEEDBACK_TIMEOUT_MS);

    postToHost({ type: 'chat:refresh' });
  };

  const handleSelectChat = (cascadeId: string | null): void => {
    postToHost({ type: 'chat:select', payload: { cascadeId } });
  };

  const idleDisturbActive = isIdleDisturbActive(state, showSettings);

  const mdPreviewCard = (
    <MdPreviewCard
      preview={state.mdPreview}
      viewportHeight={mdPreviewHeight}
      onViewportHeightChange={setMdPreviewHeight}
      onViewportHeightCommit={handleMdPreviewHeightCommit}
      onSelectFile={handleSelectPreviewFile}
      onClearFile={handleClearPreviewFile}
      onOpenInEditor={handleOpenPreviewInEditor}
      onToggleCollapse={handleTogglePreviewCollapse}
      onScrollTopChange={handlePreviewScrollTopChange}
    />
  );

  return (
    <div
      data-idle-disturb={idleDisturbActive ? 'true' : 'false'}
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        width: '100%',
        minWidth: 0,
        overflow: 'hidden',
        backgroundColor: 'var(--color-surface)',
        color: 'var(--color-on-surface)',
      }}
    >
      <HeaderBar
        workspaceName={state.workspaceName}
        connectionStatus={state.connectionStatus}
        agentStatus={state.agentStatus}
        isRefreshing={isRefreshing}
        isHardResetting={isHardResetting}
        windowMode={windowMode}
        alwaysOnTop={alwaysOnTop}
        onHardReset={handleOpenHardResetDialog}
        onRefresh={handleRefresh}
        onPopOut={handlePopOut}
        onToggleAlwaysOnTop={handleToggleAlwaysOnTop}
        onOpenSettings={handleToggleSettings}
      />

      <main
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-md)',
          padding: 'var(--space-md)',
          width: '100%',
          minWidth: 0,
        }}
      >
        {showSettings ? (
          <SettingsView
            settings={state.settings}
            onUpdateSettings={handleUpdateSettings}
            onClose={() => setShowSettings(false)}
            onOpenVscodeSettings={handleOpenVscodeSettings}
          />
        ) : state.connectionStatus !== 'connected' ? (
          <>
            <DisconnectedState
              status={state.connectionStatus}
              message={state.connectionMessage}
              onRetry={handleRefresh}
              onOpenSettings={() => setShowSettings(true)}
            />
            {mdPreviewCard}
          </>
        ) : (
          <>
            <LimitsCard
              selectedProvider={state.selectedProvider}
              limits={state.limits}
              warningThresholdPct={state.settings.quotaWarningThresholdPct}
              collapsed={limitsCollapsed}
              onToggleCollapse={handleToggleLimitsCollapse}
              onSelectProvider={handleSelectProvider}
            />

            <ActiveChatCard
              activeChat={state.activeChat}
              recentChats={state.recentChats}
              pinnedCascadeId={state.pinnedCascadeId}
              isRefreshing={isRefreshingChat}
              collapsed={activeChatCollapsed}
              onToggleCollapse={handleToggleActiveChatCollapse}
              onOpenChat={handleOpenChat}
              onRefreshChat={handleRefreshChat}
              onSelectChat={handleSelectChat}
            />

            <ActivityThinksCard
              agentStatus={state.agentStatus}
              activities={state.activities}
              subagents={state.subagents}
              currentWorkspaceOnly={state.settings.activityCurrentWorkspaceOnly}
              onToggleCurrentWorkspaceOnly={(enabled) =>
                handleUpdateSettings({ activityCurrentWorkspaceOnly: enabled })
              }
              feedHeight={activityFeedHeight}
              onFeedHeightChange={setActivityFeedHeight}
              onFeedHeightCommit={handleActivityHeightCommit}
              onOpenChat={handleOpenChat}
              idleDisturbActive={idleDisturbActive}
            />

            {mdPreviewCard}
          </>
        )}
      </main>

      {!showSettings && state.connectionStatus === 'connected' && (
        <div
          data-testid="alerts-sticky-dock"
          style={{
            flexShrink: 0,
            backgroundColor: 'var(--color-surface)',
            borderTop: '1px solid var(--color-border-subtle)',
            padding: 'var(--space-sm) var(--space-md) var(--space-md)',
            maxHeight: '50vh',
            overflowY: 'auto',
            zIndex: 10,
          }}
        >
          <AlertsSoundCard
            settings={state.settings}
            audioBlocked={audioBlocked}
            collapsed={alertsCollapsed}
            onToggleCollapse={handleToggleAlertsCollapse}
            onUpdateSettings={handleUpdateSettings}
            onTestSound={handleTestSound}
          />
        </div>
      )}

      <HardResetDialog
        open={showHardResetDialog}
        isResetting={isHardResetting}
        onConfirm={handleConfirmHardReset}
        onCancel={handleCancelHardReset}
      />
    </div>
  );
}
