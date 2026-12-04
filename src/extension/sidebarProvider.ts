import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import {
  type AlertSettings,
  type ExtensionSettings,
  type ExtensionState,
  type MdPreviewState,
  type ProviderId,
  type SoundPreset,
  createInitialExtensionState,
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

export interface SidebarViewProviderOptions {
  settingsService?: SettingsService;
  workspaceState?: vscode.Memento;
  mdPreviewService?: MdPreviewService;
  onRefreshRequested?: () => Promise<void> | void;
  onPollingIntervalChanged?: (intervalSec: number) => void;
  onProviderChanged?: (provider: ProviderId) => void;
  onOpenChatRequested?: (cascadeId?: string) => Promise<void> | void;
  onRefreshChatRequested?: () => Promise<void> | void;
  onSelectChatRequested?: (cascadeId: string | null) => Promise<void> | void;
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

  private view?: vscode.WebviewView;
  private state: ExtensionState;
  private pendingOpenSettings = false;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly settingsService: SettingsService;
  private readonly ownsSettingsService: boolean;
  private readonly mdPreviewService: MdPreviewService;
  private readonly ownsMdPreviewService: boolean;
  private onRefreshRequested?: () => Promise<void> | void;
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
    this.ownsSettingsService = options.settingsService === undefined;
    this.settingsService = options.settingsService ?? new SettingsService();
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
    this.onPollingIntervalChanged = options.onPollingIntervalChanged;
    this.onProviderChanged = options.onProviderChanged;
    this.onOpenChatRequested = options.onOpenChatRequested;
    this.onRefreshChatRequested = options.onRefreshChatRequested;
    this.onSelectChatRequested = options.onSelectChatRequested;
    this.state = {
      ...createInitialExtensionState(this.settingsService.getSettings()),
      mdPreview: this.mdPreviewService.getState(),
    };
  }

  public setOnRefreshRequested(
    handler: (() => Promise<void> | void) | undefined,
  ): void {
    this.onRefreshRequested = handler;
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

  public updateWorkspaceFolders(): void {
    if (this.view) {
      this.view.webview.options = {
        ...this.view.webview.options,
        enableScripts: true,
        localResourceRoots: this.getLocalResourceRoots(),
      };
    }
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

    this.mdPreviewService.setWebviewUriResolver((uri) =>
      webviewView.webview.asWebviewUri(uri),
    );

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    this.disposables.push(
      webviewView.webview.onDidReceiveMessage((raw: unknown) => {
        void this.handleWebviewMessage(raw);
      }),
      webviewView.onDidDispose(() => {
        if (this.view === webviewView) {
          this.view = undefined;
          this.mdPreviewService.setWebviewUriResolver(undefined);
        }
      }),
    );
  }

  public postMessage(message: HostToWebviewMessage): Thenable<boolean> | undefined {
    return this.view?.webview.postMessage(message);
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
      void this.postMessage({ type: 'ui:openSettings' });
      return;
    }
    this.pendingOpenSettings = true;
    void vscode.commands.executeCommand(`${SidebarViewProvider.viewType}.focus`);
  }

  public triggerTestSound(preset?: SoundPreset): void {
    this.playAlertSound(preset ?? this.state.settings.soundPreset, 'test');
  }

  public playAlertSound(preset: SoundPreset, reason: SoundPlayReason): void {
    void this.postMessage({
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
    if (this.ownsMdPreviewService) {
      this.mdPreviewService.dispose();
    }
    if (this.ownsSettingsService) {
      this.settingsService.dispose();
    }
    this.view = undefined;
  }

  private getLocalResourceRoots(): vscode.Uri[] {
    return [
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
      ...(vscode.workspace.workspaceFolders?.map((folder) => folder.uri) ?? []),
    ];
  }

  private async handleWebviewMessage(raw: unknown): Promise<void> {
    if (!isWebviewToHostMessage(raw)) {
      return;
    }

    switch (raw.type) {
      case 'webview:ready': {
        this.state = {
          ...this.state,
          mdPreview: this.mdPreviewService.getState(),
        };
        this.pushState();
        if (this.pendingOpenSettings) {
          this.pendingOpenSettings = false;
          void this.postMessage({ type: 'ui:openSettings' });
        }
        break;
      }
      case 'action:refresh': {
        this.refresh();
        break;
      }
      case 'action:openVscodeSettings': {
        this.openVscodeSettings();
        break;
      }
      case 'provider:select': {
        const prevProvider = this.state.selectedProvider;
        this.state = {
          ...this.state,
          selectedProvider: raw.payload.provider,
        };
        this.pushState();
        if (raw.payload.provider !== prevProvider) {
          this.onProviderChanged?.(raw.payload.provider);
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

  private getHtmlForWebview(webview: vscode.Webview): string {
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

    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp};" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>AIStatus</title>${styleTag}
  </head>
  <body>
    <div id="root"></div>
    <script type="module" nonce="${nonce}" src="${scriptUri.toString()}"></script>
  </body>
</html>`;
  }
}
