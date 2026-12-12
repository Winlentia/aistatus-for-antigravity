import * as vscode from 'vscode';
import { SidebarViewProvider } from './sidebarProvider';
import { NativeNotificationService } from './services/nativeNotificationService';
import { ExtensionRuntimeCoordinator } from './services/runtimeCoordinator';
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
  const nativeNotificationService = new NativeNotificationService();
  const runtimeCoordinator = new ExtensionRuntimeCoordinator({
    settingsService,
    sidebarProvider,
    statusBarController,
    workspaceInfoResolver,
    nativeNotificationService,
    getWorkspaceUris,
    onDebugLog,
  });

  sidebarProvider.setOnProviderChanged((provider) => {
    statusBarController.setSelectedProvider(provider);
  });
  sidebarProvider.setOnHardResetRequested(() => runtimeCoordinator.hardReset());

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

  const hardResetCommand = vscode.commands.registerCommand(
    'aiStatus.hardReset',
    async () => {
      const choice = await vscode.window.showInformationMessage(
        'AIStatus will perform a hard reset and reload its panel and listeners. Your AIStatus settings and Antigravity chats will not be lost — only the AIStatus extension will refresh.',
        { modal: true },
        'Confirm Hard Reset',
      );
      if (choice === 'Confirm Hard Reset') {
        await runtimeCoordinator.hardReset();
      }
    },
  );

  const workspaceFoldersSubscription = vscode.workspace.onDidChangeWorkspaceFolders(
    () => {
      sidebarProvider.updateWorkspaceFolders();
      runtimeCoordinator.handleWorkspaceFoldersChanged();
      workspaceInfoResolver.handleWorkspaceFoldersChanged();
    },
  );

  const settingsSubscription = settingsService.onDidChange((settings) => {
    sidebarProvider.applySettings(settings);
    runtimeCoordinator.applySettings(settings);
    statusBarController.applySettings(settings);
  });

  void sidebarProvider.initializeMdPreview();
  void workspaceInfoResolver.refresh();
  runtimeCoordinator.start();

  context.subscriptions.push(
    outputChannel,
    settingsService,
    settingsSubscription,
    workspaceFoldersSubscription,
    runtimeCoordinator,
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
    hardResetCommand,
  );
}

export function deactivate(): void {}
