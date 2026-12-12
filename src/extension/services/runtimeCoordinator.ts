import * as vscode from 'vscode';
import type { ExtensionSettings } from '../../shared/types';
import { SidebarViewProvider } from '../sidebarProvider';
import {
  ActivityListener,
  type ActivityListenerOptions,
} from './activityListener';
import { AlertDispatcher, type AlertDispatcherDeps } from './alertDispatcher';
import {
  AntigravityClient,
  type AntigravityClientOptions,
} from './antigravityClient';
import { ChatRouter, type ChatRouterOptions } from './chatRouter';
import type { NativeNotificationService } from './nativeNotificationService';
import { QuotaPoller, type QuotaPollerOptions } from './quotaPoller';
import type { SettingsService } from './settingsService';
import type { StatusBarController } from './statusBarController';
import type { WorkspaceInfoResolver } from './workspaceInfoResolver';

export interface ExtensionRuntimeBundle {
  client: Pick<
    AntigravityClient,
    | 'getCachedConnection'
    | 'fetchQuotaSnapshot'
    | 'callRpc'
    | 'selectBestConnection'
    | 'dispose'
  >;
  alertDispatcher: Pick<
    AlertDispatcher,
    'handleTaskCompleted' | 'handleQuotaUpdate'
  >;
  activityListener: Pick<
    ActivityListener,
    | 'handlePollerUpdate'
    | 'forceRefresh'
    | 'selectChat'
    | 'handleWorkspaceFoldersChanged'
    | 'setCurrentWorkspaceOnly'
    | 'getWorkspaceMatchedCascadeIds'
    | 'getState'
    | 'dispose'
  >;
  quotaPoller: Pick<
    QuotaPoller,
    'start' | 'refresh' | 'setPollingIntervalSec' | 'dispose'
  >;
  chatRouter: Pick<ChatRouter, 'openChat'>;
}

export interface ExtensionRuntimeCoordinatorOptions {
  settingsService: Pick<SettingsService, 'getSettings' | 'syncFromConfig'>;
  sidebarProvider: Pick<
    SidebarViewProvider,
    | 'applyActivityUpdate'
    | 'applyPollerUpdate'
    | 'playAlertSound'
    | 'resetForHardReset'
    | 'setOnRefreshRequested'
    | 'setOnPollingIntervalChanged'
    | 'setOnOpenChatRequested'
    | 'setOnRefreshChatRequested'
    | 'setOnSelectChatRequested'
  >;
  statusBarController: Pick<
    StatusBarController,
    'updateQuota' | 'updateActivity' | 'applySettings'
  >;
  workspaceInfoResolver: Pick<WorkspaceInfoResolver, 'refresh'>;
  nativeNotificationService: Pick<NativeNotificationService, 'notify'>;
  getWorkspaceUris: () => string[];
  onDebugLog?: (message: string) => void;
  showInformationMessage?: (
    message: string,
    ...items: string[]
  ) => PromiseLike<string | undefined> | void;
  showWarningMessage?: (
    message: string,
    ...items: string[]
  ) => PromiseLike<string | undefined> | void;
  openPanel?: () => void;
  isWindowFocused?: () => boolean;
  createClient?: (
    options: AntigravityClientOptions,
  ) => ExtensionRuntimeBundle['client'];
  createAlertDispatcher?: (
    deps: AlertDispatcherDeps,
  ) => ExtensionRuntimeBundle['alertDispatcher'];
  createActivityListener?: (
    options: ActivityListenerOptions,
  ) => ExtensionRuntimeBundle['activityListener'];
  createQuotaPoller?: (
    options: QuotaPollerOptions,
  ) => ExtensionRuntimeBundle['quotaPoller'];
  createChatRouter?: (
    options: ChatRouterOptions,
  ) => ExtensionRuntimeBundle['chatRouter'];
}

/**
 * Manages the lifecycle of ephemeral runtime services (`AntigravityClient`,
 * `QuotaPoller`, `ActivityListener`, `AlertDispatcher`, `ChatRouter`) with
 * monotonic generation guards and coalesced in-extension hard resets.
 */
export class ExtensionRuntimeCoordinator implements vscode.Disposable {
  private readonly options: ExtensionRuntimeCoordinatorOptions;
  private generation = 0;
  private disposed = false;
  private resetPromise: Promise<void> | null = null;
  private activeBundle: ExtensionRuntimeBundle | null = null;

  public constructor(options: ExtensionRuntimeCoordinatorOptions) {
    this.options = options;
  }

  public getGeneration(): number {
    return this.generation;
  }

  public start(): void {
    if (this.disposed || this.activeBundle !== null || this.resetPromise !== null) {
      return;
    }
    this.generation += 1;
    const gen = this.generation;
    const settings = this.options.settingsService.getSettings();
    const bundle = this.createBundleForGeneration(gen, settings);
    this.activeBundle = bundle;
    this.bindSidebarCallbacks(bundle);
    bundle.quotaPoller.start();
  }

  public hardReset(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (this.resetPromise) {
      return this.resetPromise;
    }
    const run = this.performHardReset().finally(() => {
      if (this.resetPromise === run) {
        this.resetPromise = null;
      }
    });
    this.resetPromise = run;
    return run;
  }

  public handleWorkspaceFoldersChanged(): void {
    if (this.disposed) {
      return;
    }
    this.activeBundle?.activityListener.handleWorkspaceFoldersChanged();
  }

  public applySettings(settings: ExtensionSettings): void {
    if (this.disposed || !this.activeBundle) {
      return;
    }
    this.activeBundle.activityListener.setCurrentWorkspaceOnly(
      settings.activityCurrentWorkspaceOnly,
    );
    this.activeBundle.quotaPoller.setPollingIntervalSec(
      settings.pollingIntervalSec,
    );
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.generation += 1;
    this.disposeActiveBundle();
  }

  private async performHardReset(): Promise<void> {
    const prevGeneration = this.generation;
    const nextGeneration = prevGeneration + 1;
    this.options.onDebugLog?.(
      `[AIStatus] Hard reset initiated (generation ${prevGeneration} -> ${nextGeneration})`,
    );

    this.generation = nextGeneration;
    this.disposeActiveBundle();

    const freshSettings = this.options.settingsService.syncFromConfig();
    this.options.statusBarController.applySettings(freshSettings);
    this.options.statusBarController.updateQuota({
      connectionStatus: 'connecting',
      connectionMessage: 'Resetting AIStatus...',
      snapshot: null,
    });
    this.options.statusBarController.updateActivity({
      agentStatus: 'idle',
      activeChat: null,
      activities: [],
    });

    await this.options.sidebarProvider.resetForHardReset(freshSettings);

    if (this.disposed || this.generation !== nextGeneration) {
      return;
    }

    void Promise.resolve(this.options.workspaceInfoResolver.refresh()).catch(
      (err) => {
        this.options.onDebugLog?.(
          `[AIStatus] Workspace info refresh failed during hard reset: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      },
    );

    const bundle = this.createBundleForGeneration(nextGeneration, freshSettings);
    this.activeBundle = bundle;
    this.bindSidebarCallbacks(bundle);
    bundle.quotaPoller.start();

    this.options.onDebugLog?.(
      `[AIStatus] Hard reset completed (generation ${nextGeneration})`,
    );
  }

  private disposeActiveBundle(): void {
    const bundle = this.activeBundle;
    this.activeBundle = null;
    if (!bundle) {
      return;
    }
    this.safeDispose('quotaPoller', () => bundle.quotaPoller.dispose());
    this.safeDispose('activityListener', () =>
      bundle.activityListener.dispose(),
    );
    this.safeDispose('antigravityClient', () => bundle.client.dispose());
  }

  private safeDispose(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.options.onDebugLog?.(
        `[AIStatus] Failed to dispose ${label}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private createBundleForGeneration(
    gen: number,
    settings: ExtensionSettings,
  ): ExtensionRuntimeBundle {
    const createClient =
      this.options.createClient ??
      ((opts: AntigravityClientOptions) => new AntigravityClient(opts));
    const createAlertDispatcher =
      this.options.createAlertDispatcher ??
      ((deps: AlertDispatcherDeps) => new AlertDispatcher(deps));
    const createActivityListener =
      this.options.createActivityListener ??
      ((opts: ActivityListenerOptions) => new ActivityListener(opts));
    const createQuotaPoller =
      this.options.createQuotaPoller ??
      ((opts: QuotaPollerOptions) => new QuotaPoller(opts));
    const createChatRouter =
      this.options.createChatRouter ??
      ((opts: ChatRouterOptions) => new ChatRouter(opts));

    const client = createClient({
      onDebugLog: this.options.onDebugLog,
      getWorkspaceUris: this.options.getWorkspaceUris,
    });

    const alertDispatcher = createAlertDispatcher({
      getSettings: () => this.options.settingsService.getSettings(),
      showInformationMessage:
        this.options.showInformationMessage ??
        ((msg, ...items) => vscode.window.showInformationMessage(msg, ...items)),
      showWarningMessage:
        this.options.showWarningMessage ??
        ((msg, ...items) => vscode.window.showWarningMessage(msg, ...items)),
      playSound: (preset, reason) => {
        if (gen !== this.generation || this.disposed) {
          return;
        }
        this.options.sidebarProvider.playAlertSound(preset, reason);
      },
      openPanel:
        this.options.openPanel ??
        (() => {
          void vscode.commands.executeCommand(
            `${SidebarViewProvider.viewType}.focus`,
          );
        }),
      showNativeNotification: (payload) =>
        this.options.nativeNotificationService.notify(payload),
      isWindowFocused:
        this.options.isWindowFocused ?? (() => vscode.window.state.focused),
    });

    const activityListener = createActivityListener({
      client,
      currentWorkspaceOnly: settings.activityCurrentWorkspaceOnly,
      getWorkspaceUris: this.options.getWorkspaceUris,
      onUpdate: (activityUpdate) => {
        if (gen !== this.generation || this.disposed) {
          return;
        }
        this.options.sidebarProvider.applyActivityUpdate(activityUpdate);
        this.options.statusBarController.updateActivity(activityUpdate);
      },
      onTaskCompleted: (event) => {
        if (gen !== this.generation || this.disposed) {
          return;
        }
        alertDispatcher.handleTaskCompleted(event);
      },
      onDebugLog: this.options.onDebugLog,
    });

    const quotaPoller = createQuotaPoller({
      client,
      pollingIntervalSec: settings.pollingIntervalSec,
      onUpdate: (update) => {
        if (gen !== this.generation || this.disposed) {
          return;
        }
        this.options.sidebarProvider.applyPollerUpdate(update);
        this.options.statusBarController.updateQuota(update);
        activityListener.handlePollerUpdate(
          update,
          client.getCachedConnection(),
        );
        alertDispatcher.handleQuotaUpdate(update);
      },
    });

    const chatRouter = createChatRouter({
      getAllowedCascadeIds: () => {
        if (gen !== this.generation || this.disposed) {
          return new Set<string>();
        }
        return activityListener.getWorkspaceMatchedCascadeIds();
      },
      isActiveChatInWorkspace: () => {
        if (gen !== this.generation || this.disposed) {
          return false;
        }
        return activityListener.getState().activeChat?.matchesWorkspace === true;
      },
    });

    return {
      client,
      alertDispatcher,
      activityListener,
      quotaPoller,
      chatRouter,
    };
  }

  private bindSidebarCallbacks(bundle: ExtensionRuntimeBundle): void {
    const { sidebarProvider } = this.options;
    sidebarProvider.setOnRefreshRequested(() => {
      if (this.disposed || this.activeBundle !== bundle) {
        return Promise.resolve();
      }
      return Promise.all([
        bundle.quotaPoller.refresh(),
        bundle.activityListener.forceRefresh({ clearPin: false }),
      ]).then(() => undefined);
    });
    sidebarProvider.setOnPollingIntervalChanged((intervalSec) => {
      if (this.disposed || this.activeBundle !== bundle) {
        return;
      }
      bundle.quotaPoller.setPollingIntervalSec(intervalSec);
    });
    sidebarProvider.setOnOpenChatRequested((cascadeId) => {
      if (this.disposed || this.activeBundle !== bundle) {
        return Promise.resolve();
      }
      return bundle.chatRouter.openChat(cascadeId).then(() => undefined);
    });
    sidebarProvider.setOnRefreshChatRequested(() => {
      if (this.disposed || this.activeBundle !== bundle) {
        return Promise.resolve();
      }
      return bundle.activityListener.forceRefresh({ clearPin: true });
    });
    sidebarProvider.setOnSelectChatRequested((cascadeId) => {
      if (this.disposed || this.activeBundle !== bundle) {
        return Promise.resolve();
      }
      return bundle.activityListener.selectChat(cascadeId);
    });
  }
}
