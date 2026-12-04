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

export function activate(context: vscode.ExtensionContext): void {
  const settingsService = new SettingsService();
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
  });
  const statusBarController = new StatusBarController(
    initialSettings.quotaWarningThresholdPct,
  );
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
      statusBarController.update(update);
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

  const workspaceFoldersSubscription = vscode.workspace.onDidChangeWorkspaceFolders(
    () => {
      sidebarProvider.updateWorkspaceFolders();
      activityListener.handleWorkspaceFoldersChanged();
    },
  );

  const settingsSubscription = settingsService.onDidChange((settings) => {
    sidebarProvider.applySettings(settings);
    activityListener.setCurrentWorkspaceOnly(settings.activityCurrentWorkspaceOnly);
    quotaPoller.setPollingIntervalSec(settings.pollingIntervalSec);
    statusBarController.setWarningThresholdPct(settings.quotaWarningThresholdPct);
  });

  void sidebarProvider.initializeMdPreview();
  quotaPoller.start();

  context.subscriptions.push(
    outputChannel,
    settingsService,
    settingsSubscription,
    workspaceFoldersSubscription,
    antigravityClient,
    activityListener,
    quotaPoller,
    statusBarController,
    sidebarProvider,
    viewRegistration,
    refreshCommand,
    openSettingsCommand,
    testSoundCommand,
    selectPreviewFileCommand,
    pinPreviewFileCommand,
  );
}

export function deactivate(): void {}
