import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  type AlertSettings,
  type ExtensionSettings,
  type ExtensionState,
  type MdPreviewState,
  type ProviderId,
  type SoundPreset,
  type WindowMode,
  type WorkspaceUiLayoutState,
  createDefaultWorkspaceUiLayoutState,
  createInitialExtensionState,
  normalizeWorkspaceUiLayoutState,
} from '../shared/types';
import {
  type HostToWebviewMessage,
  type SoundPlayReason,
  isWebviewToHostMessage,
} from '../shared/protocol';
import type { QuotaPollerUpdate } from './services/quotaPoller';
import type { ActivityUpdate } from './services/activityListener';
import { CONFIG_SECTION, SettingsService } from './services/settingsService';
import { MdPreviewService } from './services/mdPreviewService';

export const WORKSPACE_LAYOUT_STORAGE_KEY = 'aiStatus.workspaceLayoutState';

export interface SidebarViewProviderOptions {
  settingsService?: SettingsService;
  workspaceState?: vscode.Memento;
  mdPreviewService?: MdPreviewService;
  onRefreshRequested?: () => Promise<void> | void;
  onHardResetRequested?: () => Promise<void> | void;
  onPollingIntervalChanged?: (intervalSec: number) => void;
  onProviderChanged?: (provider: ProviderId) => void;
  onOpenChatRequested?: (cascadeId?: string) => Promise<void> | void;
  onRefreshChatRequested?: () => Promise<void> | void;
  onSelectChatRequested?: (cascadeId: string | null) => Promise<void> | void;
  onDebugLog?: (message: string) => void;
}

function resolvePrimaryWorkspaceName(): string | null {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return null;
  }
  const rawName = (folder.name || path.basename(folder.uri.fsPath)).trim();
  return rawName.length > 0 ? rawName : null;
}

function areSettingsEqual(a: ExtensionSettings, b: ExtensionSettings): boolean {
  return (
    a.desktopNotifications === b.desktopNotifications &&
    a.soundAlerts === b.soundAlerts &&
    a.soundPreset === b.soundPreset &&
    a.soundPresetInput === b.soundPresetInput &&
    a.soundVolumePct === b.soundVolumePct &&
    a.soundVolumeBoost === b.soundVolumeBoost &&
    a.notificationChannel === b.notificationChannel &&
    a.nativeNotificationsOnlyWhenUnfocused === b.nativeNotificationsOnlyWhenUnfocused &&
    a.notifyOnTaskComplete === b.notifyOnTaskComplete &&
    a.disableFinishAlertOnSubagents === b.disableFinishAlertOnSubagents &&
    a.idleDisturbMode === b.idleDisturbMode &&
    a.activityCurrentWorkspaceOnly === b.activityCurrentWorkspaceOnly &&
    a.notifyOnLowQuota === b.notifyOnLowQuota &&
    a.quotaWarningThreshold === b.quotaWarningThreshold &&
    a.quotaCriticalThreshold === b.quotaCriticalThreshold &&
    a.pollingIntervalSec === b.pollingIntervalSec &&
    a.quotaWarningThresholdPct === b.quotaWarningThresholdPct &&
    a.themeMode === b.themeMode &&
    a.statusBarShowConnection === b.statusBarShowConnection &&
    a.statusBarShowActivity === b.statusBarShowActivity &&
    a.statusBarShowContext === b.statusBarShowContext &&
    a.statusBarShowQuota === b.statusBarShowQuota &&
    a.statusBarShowWorkspace === b.statusBarShowWorkspace
  );
}

export class SidebarViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewType = 'aiStatus.sidebarView';
  public static readonly floatingViewType = 'aiStatus.floatingWindow';

  private view?: vscode.WebviewView;
  private floatingPanel?: vscode.WebviewPanel;
  private floatingAlwaysOnTop = false;
  private state: ExtensionState;
  private pendingOpenSettings = false;
  private htmlReloadEpoch = 0;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly floatingDisposables: vscode.Disposable[] = [];
  private readonly workspaceState?: vscode.Memento;
  private layoutPersistQueue: Promise<void> = Promise.resolve();
  private readonly settingsService: SettingsService;
  private readonly ownsSettingsService: boolean;
  private readonly mdPreviewService: MdPreviewService;
  private readonly ownsMdPreviewService: boolean;
  private readonly onDebugLog?: (message: string) => void;
  private onRefreshRequested?: () => Promise<void> | void;
  private onHardResetRequested?: () => Promise<void> | void;
  private onPollingIntervalChanged?: (intervalSec: number) => void;
  private onProviderChanged?: (provider: ProviderId) => void;
  private onOpenChatRequested?: (cascadeId?: string) => Promise<void> | void;
  private onRefreshChatRequested?: () => Promise<void> | void;
  private onSelectChatRequested?: (cascadeId: string | null) => Promise<void> | void;

  public constructor(
    private readonly extensionUri: vscode.Uri,
    optionsOrSettings: SidebarViewProviderOptions | SettingsService = {},
  ) {
    const options =
      optionsOrSettings instanceof SettingsService
        ? { settingsService: optionsOrSettings }
        : optionsOrSettings;
    this.workspaceState = options.workspaceState;
    this.ownsSettingsService = options.settingsService === undefined;
    this.settingsService =
      options.settingsService ??
      new SettingsService({ workspaceState: options.workspaceState });
    this.ownsMdPreviewService = options.mdPreviewService === undefined;
    this.mdPreviewService =
      options.mdPreviewService ??
      new MdPreviewService({
        workspaceState: options.workspaceState,
        onStateChanged: (mdPreview) => {
          this.applyMdPreviewUpdate(mdPreview);
        },
      });
    this.onRefreshRequested = options.onRefreshRequested;
    this.onHardResetRequested = options.onHardResetRequested;
    this.onPollingIntervalChanged = options.onPollingIntervalChanged;
    this.onProviderChanged = options.onProviderChanged;
    this.onOpenChatRequested = options.onOpenChatRequested;
    this.onRefreshChatRequested = options.onRefreshChatRequested;
    this.onSelectChatRequested = options.onSelectChatRequested;
    this.onDebugLog = options.onDebugLog;
    const initialUiLayout = normalizeWorkspaceUiLayoutState(
      this.workspaceState?.get<unknown>(WORKSPACE_LAYOUT_STORAGE_KEY),
    );
    this.state = {
      ...createInitialExtensionState(this.settingsService.getSettings()),
      selectedProvider: initialUiLayout.selectedProvider,
      uiLayout: initialUiLayout,
      workspaceName: resolvePrimaryWorkspaceName(),
      mdPreview: this.mdPreviewService.getState(),
    };
  }

  public setOnRefreshRequested(
    handler: (() => Promise<void> | void) | undefined,
  ): void {
    this.onRefreshRequested = handler;
  }

  public setOnHardResetRequested(
    handler: (() => Promise<void> | void) | undefined,
  ): void {
    this.onHardResetRequested = handler;
  }

  public setOnPollingIntervalChanged(
    handler: ((intervalSec: number) => void) | undefined,
  ): void {
    this.onPollingIntervalChanged = handler;
  }

  public setOnProviderChanged(
    handler: ((provider: ProviderId) => void) | undefined,
  ): void {
    this.onProviderChanged = handler;
  }

  public getSelectedProvider(): ProviderId {
    return this.state.selectedProvider;
  }

  public setOnOpenChatRequested(
    handler: ((cascadeId?: string) => Promise<void> | void) | undefined,
  ): void {
    this.onOpenChatRequested = handler;
  }

  public setOnRefreshChatRequested(
    handler: (() => Promise<void> | void) | undefined,
  ): void {
    this.onRefreshChatRequested = handler;
  }

  public setOnSelectChatRequested(
    handler: ((cascadeId: string | null) => Promise<void> | void) | undefined,
  ): void {
    this.onSelectChatRequested = handler;
  }

  public getSettings(): AlertSettings {
    return { ...this.state.settings };
  }

  public applySettings(settings: ExtensionSettings): void {
    if (areSettingsEqual(this.state.settings, settings)) {
      return;
    }
    this.state = {
      ...this.state,
      settings: { ...settings },
    };
    this.pushState();
  }

  public applyPollerUpdate(update: QuotaPollerUpdate): void {
    this.state = {
      ...this.state,
      connectionStatus: update.connectionStatus,
      connectionMessage: update.connectionMessage,
      limits: update.limits ?? this.state.limits,
      lastUpdatedIso: update.lastUpdatedIso ?? this.state.lastUpdatedIso,
    };
    this.pushState();
  }

  public applyActivityUpdate(update: ActivityUpdate): void {
    this.state = {
      ...this.state,
      agentStatus: update.agentStatus,
      activities: update.activities,
      activeChat: update.activeChat,
      subagents: update.subagents ?? [],
      recentChats: update.recentChats ?? [],
      pinnedCascadeId: update.pinnedCascadeId ?? null,
    };
    this.pushState();
  }

  public async initializeMdPreview(): Promise<void> {
    await this.mdPreviewService.initialize();
  }

  public setWorkspaceName(workspaceName: string | null): void {
    const normalized = workspaceName?.trim() || null;
    if (this.state.workspaceName === normalized) {
      return;
    }
    this.state = {
      ...this.state,
      workspaceName: normalized,
    };
    this.pushState();
  }

  public updateWorkspaceFolders(): void {
    const localResourceRoots = this.getLocalResourceRoots();
    if (this.view) {
      this.view.webview.options = {
        ...this.view.webview.options,
        enableScripts: true,
        localResourceRoots,
      };
    }
    if (this.floatingPanel) {
      this.floatingPanel.webview.options = {
        ...this.floatingPanel.webview.options,
        enableScripts: true,
        localResourceRoots,
      };
    }
    this.setWorkspaceName(resolvePrimaryWorkspaceName());
    void this.mdPreviewService.handleWorkspaceFoldersChanged();
  }

  public async selectPreviewFile(): Promise<void> {
    await this.mdPreviewService.selectFile();
  }

  public async pinPreviewFile(uri: vscode.Uri): Promise<void> {
    await vscode.commands.executeCommand(`${SidebarViewProvider.viewType}.focus`);
    await this.mdPreviewService.pinFile(uri);
  }

  public applyMdPreviewUpdate(mdPreview: MdPreviewState): void {
    this.state = {
      ...this.state,
      mdPreview,
    };
    void this.postMessage({
      type: 'mdPreview:update',
      payload: mdPreview,
    });
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: this.getLocalResourceRoots(),
    };

    this.syncMdPreviewUriResolver();

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview, 'sidebar');

    this.disposables.push(
      webviewView.webview.onDidReceiveMessage((raw: unknown) => {
        void this.handleWebviewMessage(raw, 'sidebar');
      }),
      webviewView.onDidDispose(() => {
        if (this.view === webviewView) {
          this.view = undefined;
          this.syncMdPreviewUriResolver();
        }
      }),
    );
  }

  public async openFloatingWindow(): Promise<void> {
    if (this.floatingPanel) {
      this.floatingPanel.reveal(undefined, false);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      SidebarViewProvider.floatingViewType,
      'AIStatus',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: this.getLocalResourceRoots(),
      },
    );

    // Assign synchronously before awaiting VS Code commands to enforce singleton semantics.
    this.floatingPanel = panel;
    this.floatingAlwaysOnTop = false;
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'icon.png');
    if (!this.view) {
      this.syncMdPreviewUriResolver();
    }
    panel.webview.html = this.getHtmlForWebview(panel.webview, 'floating');

    this.floatingDisposables.push(
      panel.webview.onDidReceiveMessage((raw: unknown) => {
        void this.handleWebviewMessage(raw, 'floating');
      }),
      panel.onDidDispose(() => {
        if (this.floatingPanel === panel) {
          this.floatingPanel = undefined;
          this.floatingAlwaysOnTop = false;
          this.disposeFloatingDisposables();
          this.syncMdPreviewUriResolver();
        }
      }),
    );

    panel.reveal(undefined, false);

    try {
      await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    } catch (err) {
      this.onDebugLog?.(
        `Floating window move failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (this.floatingPanel !== panel) {
      return;
    }

    try {
      await vscode.commands.executeCommand('workbench.action.enableWindowAlwaysOnTop');
      if (this.floatingPanel !== panel) {
        return;
      }
      this.floatingAlwaysOnTop = true;
    } catch (err) {
      if (this.floatingPanel !== panel) {
        return;
      }
      this.floatingAlwaysOnTop = false;
      this.onDebugLog?.(
        `Always-on-top enable failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (this.floatingPanel !== panel) {
      return;
    }

    this.postWindowContext('floating');
  }

  public async toggleFloatingAlwaysOnTop(desired?: boolean): Promise<void> {
    if (!this.floatingPanel) {
      return;
    }
    const panel = this.floatingPanel;
    const nextEnabled = desired ?? !this.floatingAlwaysOnTop;
    panel.reveal(undefined, false);

    try {
      await vscode.commands.executeCommand(
        nextEnabled
          ? 'workbench.action.enableWindowAlwaysOnTop'
          : 'workbench.action.disableWindowAlwaysOnTop',
      );
      if (this.floatingPanel !== panel) {
        return;
      }
      this.floatingAlwaysOnTop = nextEnabled;
    } catch (err) {
      if (this.floatingPanel !== panel) {
        return;
      }
      this.onDebugLog?.(
        `Always-on-top toggle failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    this.postWindowContext('floating');
  }

  public postMessage(message: HostToWebviewMessage): Thenable<boolean> | undefined {
    const sidebarResult = this.view?.webview.postMessage(message);
    const floatingResult = this.floatingPanel?.webview.postMessage(message);
    return sidebarResult ?? floatingResult;
  }

  public pushState(): void {
    void this.postMessage({
      type: 'state:update',
      payload: this.state,
    });
  }

  public refresh(): void {
    const prevPollingIntervalSec = this.state.settings.pollingIntervalSec;
    const nextSettings = this.settingsService.syncFromConfig();

    if (this.onRefreshRequested) {
      this.state = {
        ...this.state,
        settings: nextSettings,
      };
      this.pushState();
      if (nextSettings.pollingIntervalSec !== prevPollingIntervalSec) {
        this.onPollingIntervalChanged?.(nextSettings.pollingIntervalSec);
      }
      void Promise.resolve(this.onRefreshRequested()).catch(() => {
        // Poller reports request failures through applyPollerUpdate.
      });
      return;
    }

    this.state = {
      ...this.state,
      settings: nextSettings,
      lastUpdatedIso: new Date().toISOString(),
    };
    this.pushState();
  }

  public openInPanelSettings(): void {
    if (this.view) {
      void vscode.commands.executeCommand(`${SidebarViewProvider.viewType}.focus`);
      void this.view.webview.postMessage({ type: 'ui:openSettings' });
      return;
    }
    if (this.floatingPanel) {
      this.floatingPanel.reveal(undefined, false);
      void this.floatingPanel.webview.postMessage({ type: 'ui:openSettings' });
      return;
    }
    this.pendingOpenSettings = true;
    void vscode.commands.executeCommand(`${SidebarViewProvider.viewType}.focus`);
  }

  public triggerTestSound(preset?: SoundPreset): void {
    this.playAlertSound(preset ?? this.state.settings.soundPreset, 'test');
  }

  public playAlertSound(preset: SoundPreset, reason: SoundPlayReason): void {
    // Route sound playback to a single active webview so chimes never double-play.
    const target = this.view?.webview ?? this.floatingPanel?.webview;
    void target?.postMessage({
      type: 'sound:play',
      payload: {
        preset,
        reason,
      },
    });
  }

  public openVscodeSettings(): void {
    void vscode.commands.executeCommand('workbench.action.openSettings', CONFIG_SECTION);
  }

  public async resetForHardReset(nextSettings: ExtensionSettings): Promise<void> {
    await this.layoutPersistQueue;
    const fallbackLayout =
      this.state.uiLayout ??
      createDefaultWorkspaceUiLayoutState({
        selectedProvider: this.state.selectedProvider,
      });
    const storedLayout = this.workspaceState?.get<unknown>(
      WORKSPACE_LAYOUT_STORAGE_KEY,
    );
    const preservedUiLayout = normalizeWorkspaceUiLayoutState(
      storedLayout,
      fallbackLayout,
    );

    try {
      await this.mdPreviewService.initialize();
    } catch (err) {
      this.onDebugLog?.(
        `MD preview re-initialization failed during hard reset: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    this.state = {
      ...createInitialExtensionState(nextSettings),
      connectionStatus: 'connecting',
      connectionMessage: 'Resetting AIStatus...',
      selectedProvider: preservedUiLayout.selectedProvider,
      uiLayout: preservedUiLayout,
      workspaceName: resolvePrimaryWorkspaceName() ?? this.state.workspaceName,
      mdPreview: this.mdPreviewService.getState(),
    };
    this.pendingOpenSettings = false;
    this.htmlReloadEpoch += 1;

    this.syncMdPreviewUriResolver();

    const localResourceRoots = this.getLocalResourceRoots();
    if (this.view) {
      this.view.webview.options = {
        ...this.view.webview.options,
        enableScripts: true,
        localResourceRoots,
      };
      this.view.webview.html = this.getHtmlForWebview(this.view.webview, 'sidebar');
    }
    if (this.floatingPanel) {
      this.floatingPanel.webview.options = {
        ...this.floatingPanel.webview.options,
        enableScripts: true,
        localResourceRoots,
      };
      this.floatingPanel.webview.html = this.getHtmlForWebview(
        this.floatingPanel.webview,
        'floating',
      );
    }
  }

  public syncConfiguration(): void {
    const prevPollingIntervalSec = this.state.settings.pollingIntervalSec;
    const nextSettings = this.settingsService.syncFromConfig();
    this.state = {
      ...this.state,
      settings: nextSettings,
    };
    this.pushState();

    if (nextSettings.pollingIntervalSec !== prevPollingIntervalSec) {
      this.onPollingIntervalChanged?.(nextSettings.pollingIntervalSec);
    }
  }

  public dispose(): void {
    while (this.disposables.length > 0) {
      this.disposables.pop()?.dispose();
    }
    this.disposeFloatingDisposables();
    const panel = this.floatingPanel;
    this.floatingPanel = undefined;
    this.floatingAlwaysOnTop = false;
    panel?.dispose();
    if (this.ownsMdPreviewService) {
      this.mdPreviewService.dispose();
    }
    if (this.ownsSettingsService) {
      this.settingsService.dispose();
    }
    this.view = undefined;
  }

  private areUiLayoutsEqual(
    a: WorkspaceUiLayoutState,
    b: WorkspaceUiLayoutState,
  ): boolean {
    return (
      a.activityFeedHeight === b.activityFeedHeight &&
      a.mdPreviewHeight === b.mdPreviewHeight &&
      a.limitsCollapsed === b.limitsCollapsed &&
      a.activeChatCollapsed === b.activeChatCollapsed &&
      a.alertsCollapsed === b.alertsCollapsed &&
      a.selectedProvider === b.selectedProvider
    );
  }

  private persistUiLayout(layout: WorkspaceUiLayoutState): Promise<void> {
    if (!this.workspaceState) {
      return Promise.resolve();
    }
    const snapshot: WorkspaceUiLayoutState = { ...layout };
    this.layoutPersistQueue = this.layoutPersistQueue.then(async () => {
      try {
        await this.workspaceState?.update(WORKSPACE_LAYOUT_STORAGE_KEY, snapshot);
      } catch (err) {
        this.onDebugLog?.(
          `Failed to persist workspace UI layout: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });
    return this.layoutPersistQueue;
  }

  private disposeFloatingDisposables(): void {
    while (this.floatingDisposables.length > 0) {
      this.floatingDisposables.pop()?.dispose();
    }
  }

  private syncMdPreviewUriResolver(): void {
    const activeWebview = this.view?.webview ?? this.floatingPanel?.webview;
    if (activeWebview) {
      this.mdPreviewService.setWebviewUriResolver((uri) =>
        activeWebview.asWebviewUri(uri),
      );
    } else {
      this.mdPreviewService.setWebviewUriResolver(undefined);
    }
  }

  private postWindowContext(target: WindowMode): void {
    const webview =
      target === 'floating' ? this.floatingPanel?.webview : this.view?.webview;
    if (!webview) {
      return;
    }
    void webview.postMessage({
      type: 'window:context',
      payload:
        target === 'floating'
          ? { mode: 'floating', alwaysOnTop: this.floatingAlwaysOnTop }
          : { mode: 'sidebar', alwaysOnTop: false },
    });
  }

  private getLocalResourceRoots(): vscode.Uri[] {
    return [
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
      ...(vscode.workspace.workspaceFolders?.map((folder) => folder.uri) ?? []),
    ];
  }

  private async handleWebviewMessage(
    raw: unknown,
    source: WindowMode = 'sidebar',
  ): Promise<void> {
    if (!isWebviewToHostMessage(raw)) {
      return;
    }

    switch (raw.type) {
      case 'webview:ready': {
        this.state = {
          ...this.state,
          workspaceName: resolvePrimaryWorkspaceName(),
          mdPreview: this.mdPreviewService.getState(),
        };
        const targetWebview =
          source === 'floating' ? this.floatingPanel?.webview : this.view?.webview;
        if (targetWebview) {
          void targetWebview.postMessage({
            type: 'state:update',
            payload: this.state,
          });
          this.postWindowContext(source);
        }
        if (source === 'sidebar' && this.pendingOpenSettings) {
          this.pendingOpenSettings = false;
          void targetWebview?.postMessage({ type: 'ui:openSettings' });
        }
        break;
      }
      case 'action:refresh': {
        this.refresh();
        break;
      }
      case 'action:hardReset': {
        void Promise.resolve(this.onHardResetRequested?.()).catch((err) => {
          this.onDebugLog?.(
            `Hard reset failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
        break;
      }
      case 'action:openVscodeSettings': {
        this.openVscodeSettings();
        break;
      }
      case 'window:popOut': {
        await this.openFloatingWindow();
        break;
      }
      case 'window:toggleAlwaysOnTop': {
        await this.toggleFloatingAlwaysOnTop(raw.payload?.enabled);
        break;
      }
      case 'ui:updateLayout': {
        const prevLayout =
          this.state.uiLayout ??
          createDefaultWorkspaceUiLayoutState({
            selectedProvider: this.state.selectedProvider,
          });
        const nextLayout = normalizeWorkspaceUiLayoutState(raw.payload, prevLayout);
        const prevProvider = this.state.selectedProvider;
        if (
          !this.areUiLayoutsEqual(prevLayout, nextLayout) ||
          prevProvider !== nextLayout.selectedProvider
        ) {
          this.state = {
            ...this.state,
            selectedProvider: nextLayout.selectedProvider,
            uiLayout: nextLayout,
          };
          this.pushState();
          if (nextLayout.selectedProvider !== prevProvider) {
            this.onProviderChanged?.(nextLayout.selectedProvider);
          }
          await this.persistUiLayout(nextLayout);
        }
        break;
      }
      case 'provider:select': {
        const prevProvider = this.state.selectedProvider;
        const prevLayout =
          this.state.uiLayout ??
          createDefaultWorkspaceUiLayoutState({ selectedProvider: prevProvider });
        const nextLayout = normalizeWorkspaceUiLayoutState(
          { selectedProvider: raw.payload.provider },
          prevLayout,
        );
        this.state = {
          ...this.state,
          selectedProvider: nextLayout.selectedProvider,
          uiLayout: nextLayout,
        };
        this.pushState();
        if (nextLayout.selectedProvider !== prevProvider) {
          this.onProviderChanged?.(nextLayout.selectedProvider);
        }
        if (!this.areUiLayoutsEqual(prevLayout, nextLayout)) {
          await this.persistUiLayout(nextLayout);
        }
        break;
      }
      case 'settings:update': {
        const prevPollingIntervalSec = this.state.settings.pollingIntervalSec;
        const nextSettings = await this.settingsService.updateSettings(raw.payload);
        this.state = {
          ...this.state,
          settings: nextSettings,
        };
        this.pushState();
        if (nextSettings.pollingIntervalSec !== prevPollingIntervalSec) {
          this.onPollingIntervalChanged?.(nextSettings.pollingIntervalSec);
        }
        break;
      }
      case 'sound:test': {
        this.triggerTestSound(raw.payload?.preset);
        break;
      }
      case 'mdPreview:selectFile': {
        await this.mdPreviewService.selectFile();
        break;
      }
      case 'mdPreview:clearFile': {
        await this.mdPreviewService.clearFile();
        break;
      }
      case 'mdPreview:openInEditor': {
        await this.mdPreviewService.openInEditor();
        break;
      }
      case 'mdPreview:setCollapsed': {
        await this.mdPreviewService.setCollapsed(raw.payload.collapsed);
        break;
      }
      case 'mdPreview:setScrollTop': {
        await this.mdPreviewService.setScrollTop(raw.payload.scrollTop);
        break;
      }
      case 'chat:open': {
        void Promise.resolve(
          this.onOpenChatRequested?.(raw.payload?.cascadeId),
        ).catch(() => {});
        break;
      }
      case 'chat:refresh': {
        void Promise.resolve(this.onRefreshChatRequested?.()).catch(() => {});
        break;
      }
      case 'chat:select': {
        void Promise.resolve(
          this.onSelectChatRequested?.(raw.payload.cascadeId),
        ).catch(() => {});
        break;
      }
    }
  }

  private getHtmlForWebview(
    webview: vscode.Webview,
    windowMode: WindowMode = 'sidebar',
  ): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'assets', 'index.js'),
    );
    const styleDiskUri = vscode.Uri.joinPath(
      this.extensionUri,
      'dist',
      'webview',
      'assets',
      'index.css',
    );
    const styleTag = fs.existsSync(styleDiskUri.fsPath)
      ? `\n    <link rel="stylesheet" href="${webview.asWebviewUri(styleDiskUri).toString()}" />`
      : '';

    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${webview.cspSource}`,
    ].join('; ');

    const resetEpochAttr =
      this.htmlReloadEpoch > 0 ? ` data-reset-epoch="${this.htmlReloadEpoch}"` : '';

    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp};" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>AIStatus</title>${styleTag}
  </head>
  <body>
    <div id="root" data-window-mode="${windowMode}"${resetEpochAttr}></div>
    <script type="module" nonce="${nonce}" src="${scriptUri.toString()}"></script>
  </body>
</html>`;
  }
}
