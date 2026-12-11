import * as vscode from 'vscode';
import { SidebarViewProvider } from './sidebarProvider';
import { ActivityListener } from './services/activityListener';
import { AlertDispatcher } from './services/alertDispatcher';
import { AntigravityClient } from './services/antigravityClient';
import { ChatRouter } from './services/chatRouter';
import { NativeNotificationService } from './services/nativeNotificationService';
import { QuotaPoller } from './services/quotaPoller';
import { SettingsService } from './services/settingsService';
import { StatusBarController } from './services/statusBarController';
import { WorkspaceInfoResolver } from './services/workspaceInfoResolver';

export function activate(context: vscode.ExtensionContext): void {
  const settingsService = new SettingsService({
    workspaceState: context.workspaceState,
  });
  const initialSettings = settingsService.getSettings();

  const outputChannel = vscode.window.createOutputChannel('AIStatus for Antigravity');
  const onDebugLog = (message: string): void => {
    outputChannel.appendLine(`[${new Date().toISOString()}] ${message}`);
  };

  const getWorkspaceUris = (): string[] =>
    (vscode.workspace.workspaceFolders ?? []).map((folder) =>
      folder.uri.toString(),
    );

  const sidebarProvider = new SidebarViewProvider(context.extensionUri, {
    settingsService,
    workspaceState: context.workspaceState,
    onDebugLog,
  });
  const statusBarController = new StatusBarController({
    warningUsageThresholdPct: initialSettings.quotaWarningThresholdPct,
    selectedProvider: sidebarProvider.getSelectedProvider(),
    statusBarShowConnection: initialSettings.statusBarShowConnection,
    statusBarShowActivity: initialSettings.statusBarShowActivity,
    statusBarShowContext: initialSettings.statusBarShowContext,
    statusBarShowQuota: initialSettings.statusBarShowQuota,
    statusBarShowWorkspace: initialSettings.statusBarShowWorkspace,
  });
  const workspaceInfoResolver = new WorkspaceInfoResolver({
    onChange: (workspaceInfo) => {
      statusBarController.setWorkspaceInfo(workspaceInfo);
      sidebarProvider.setWorkspaceName(workspaceInfo?.folderName ?? null);
    },
  });
  const antigravityClient = new AntigravityClient({
    onDebugLog,
    getWorkspaceUris,
  });
  const nativeNotificationService = new NativeNotificationService();
  const alertDispatcher = new AlertDispatcher({
    getSettings: () => settingsService.getSettings(),
    showInformationMessage: (msg, ...items) =>
      vscode.window.showInformationMessage(msg, ...items),
    showWarningMessage: (msg, ...items) =>
      vscode.window.showWarningMessage(msg, ...items),
    playSound: (preset, reason) => {
      sidebarProvider.playAlertSound(preset, reason);
    },
    openPanel: () => {
      void vscode.commands.executeCommand(`${SidebarViewProvider.viewType}.focus`);
    },
    showNativeNotification: (payload) => nativeNotificationService.notify(payload),
    isWindowFocused: () => vscode.window.state.focused,
  });

  const activityListener = new ActivityListener({
    client: antigravityClient,
    currentWorkspaceOnly: initialSettings.activityCurrentWorkspaceOnly,
    getWorkspaceUris,
    onUpdate: (activityUpdate) => {
      sidebarProvider.applyActivityUpdate(activityUpdate);
      statusBarController.updateActivity(activityUpdate);
    },
    onTaskCompleted: (event) => {
      alertDispatcher.handleTaskCompleted(event);
    },
    onDebugLog,
  });
  const quotaPoller = new QuotaPoller({
    client: antigravityClient,
    pollingIntervalSec: initialSettings.pollingIntervalSec,
    onUpdate: (update) => {
      sidebarProvider.applyPollerUpdate(update);
      statusBarController.updateQuota(update);
      activityListener.handlePollerUpdate(
        update,
        antigravityClient.getCachedConnection(),
      );
      alertDispatcher.handleQuotaUpdate(update);
    },
  });

  const chatRouter = new ChatRouter({
    getAllowedCascadeIds: () => activityListener.getWorkspaceMatchedCascadeIds(),
    isActiveChatInWorkspace: () =>
      activityListener.getState().activeChat?.matchesWorkspace === true,
  });

  sidebarProvider.setOnRefreshRequested(() =>
    Promise.all([
      quotaPoller.refresh(),
      activityListener.forceRefresh({ clearPin: false }),
    ]).then(() => undefined),
  );
  sidebarProvider.setOnPollingIntervalChanged((intervalSec) => {
    quotaPoller.setPollingIntervalSec(intervalSec);
  });
  sidebarProvider.setOnOpenChatRequested((cascadeId) =>
    chatRouter.openChat(cascadeId).then(() => undefined),
  );
  sidebarProvider.setOnRefreshChatRequested(() =>
    activityListener.forceRefresh({ clearPin: true }),
  );
  sidebarProvider.setOnSelectChatRequested((cascadeId) =>
    activityListener.selectChat(cascadeId),
  );
  sidebarProvider.setOnProviderChanged((provider) => {
    statusBarController.setSelectedProvider(provider);
  });

  const viewRegistration = vscode.window.registerWebviewViewProvider(
    SidebarViewProvider.viewType,
    sidebarProvider,
    {
      webviewOptions: {
        retainContextWhenHidden: true,
      },
    },
  );

  const refreshCommand = vscode.commands.registerCommand('aiStatus.refresh', () => {
    sidebarProvider.refresh();
  });

  const openSettingsCommand = vscode.commands.registerCommand(
    'aiStatus.openSettings',
    () => {
      sidebarProvider.openInPanelSettings();
    },
  );

  const testSoundCommand = vscode.commands.registerCommand('aiStatus.testSound', () => {
    sidebarProvider.triggerTestSound();
  });

  const selectPreviewFileCommand = vscode.commands.registerCommand(
    'aiStatus.selectPreviewFile',
    () => {
      void sidebarProvider.selectPreviewFile();
    },
  );

  const pinPreviewFileCommand = vscode.commands.registerCommand(
    'aiStatus.pinPreviewFile',
    (uri?: vscode.Uri) => {
      const targetUri = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (targetUri) {
        void sidebarProvider.pinPreviewFile(targetUri);
        return;
      }
      void sidebarProvider.selectPreviewFile();
    },
  );

  const openFloatingWindowCommand = vscode.commands.registerCommand(
    'aiStatus.openFloatingWindow',
    () => {
      void sidebarProvider.openFloatingWindow();
    },
  );

  const workspaceFoldersSubscription = vscode.workspace.onDidChangeWorkspaceFolders(
    () => {
      sidebarProvider.updateWorkspaceFolders();
      activityListener.handleWorkspaceFoldersChanged();
      workspaceInfoResolver.handleWorkspaceFoldersChanged();
    },
  );

  const settingsSubscription = settingsService.onDidChange((settings) => {
    sidebarProvider.applySettings(settings);
    activityListener.setCurrentWorkspaceOnly(settings.activityCurrentWorkspaceOnly);
    quotaPoller.setPollingIntervalSec(settings.pollingIntervalSec);
    statusBarController.applySettings(settings);
  });

  void sidebarProvider.initializeMdPreview();
  void workspaceInfoResolver.refresh();
  quotaPoller.start();

  context.subscriptions.push(
    outputChannel,
    settingsService,
    settingsSubscription,
    workspaceFoldersSubscription,
    antigravityClient,
    activityListener,
    quotaPoller,
    workspaceInfoResolver,
    statusBarController,
    sidebarProvider,
    viewRegistration,
    refreshCommand,
    openSettingsCommand,
    testSoundCommand,
    selectPreviewFileCommand,
    pinPreviewFileCommand,
    openFloatingWindowCommand,
  );
}

export function deactivate(): void {}
