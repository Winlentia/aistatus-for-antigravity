import type {
  ConnectionStatus,
  ProviderId,
  ProviderLimits,
  QuotaSnapshot,
} from '../../shared/types';
import {
  AntigravityClient,
  AntigravityClientError,
  type AntigravityClientErrorCode,
  isAbortError,
} from './antigravityClient';
import { quotaSnapshotToProviderLimits } from './quotaNormalizer';

export interface QuotaPollerUpdate {
  connectionStatus: ConnectionStatus;
  connectionMessage: string;
  snapshot: QuotaSnapshot | null;
  limits: Record<ProviderId, ProviderLimits> | null;
  lastUpdatedIso: string | null;
}

export interface QuotaPollerOptions {
  client: Pick<AntigravityClient, 'fetchQuotaSnapshot'>;
  pollingIntervalSec: number;
  onUpdate: (update: QuotaPollerUpdate) => void;
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

const MIN_POLLING_INTERVAL_SEC = 5;
const MAX_POLLING_INTERVAL_SEC = 300;
const DEFAULT_POLLING_INTERVAL_SEC = 30;
const DEFAULT_MIN_BACKOFF_MS = 5000;
const DEFAULT_MAX_BACKOFF_MS = 60000;

function clampPollingIntervalSec(seconds: number): number {
  if (!Number.isFinite(seconds)) {
    return DEFAULT_POLLING_INTERVAL_SEC;
  }
  return Math.min(
    MAX_POLLING_INTERVAL_SEC,
    Math.max(MIN_POLLING_INTERVAL_SEC, Math.round(seconds)),
  );
}

function isDisconnectedErrorCode(code: AntigravityClientErrorCode): boolean {
  return (
    code === 'not_running' ||
    code === 'no_listening_port' ||
    code === 'connection_refused' ||
    code === 'probe_failed'
  );
}

export class QuotaPoller {
  private readonly client: Pick<AntigravityClient, 'fetchQuotaSnapshot'>;
  private readonly onUpdate: (update: QuotaPollerUpdate) => void;
  private readonly minBackoffMs: number;
  private readonly maxBackoffMs: number;
  private pollingIntervalMs: number;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private activeAbortController: AbortController | null = null;
  private inFlightRefresh: Promise<void> | null = null;
  private running = false;
  private disposed = false;
  private consecutiveFailures = 0;
  private hasPolledOnce = false;
  private currentStatus: ConnectionStatus = 'disconnected';
  private lastSnapshot: QuotaSnapshot | null = null;
  private lastLimits: Record<ProviderId, ProviderLimits> | null = null;
  private lastUpdatedIso: string | null = null;

  public constructor(options: QuotaPollerOptions) {
    this.client = options.client;
    this.onUpdate = options.onUpdate;
    this.pollingIntervalMs =
      clampPollingIntervalSec(options.pollingIntervalSec) * 1000;
    this.minBackoffMs =
      options.minBackoffMs !== undefined &&
      Number.isFinite(options.minBackoffMs) &&
      options.minBackoffMs >= 0
        ? options.minBackoffMs
        : DEFAULT_MIN_BACKOFF_MS;
    this.maxBackoffMs =
      options.maxBackoffMs !== undefined &&
      Number.isFinite(options.maxBackoffMs) &&
      options.maxBackoffMs >= this.minBackoffMs
        ? options.maxBackoffMs
        : Math.max(this.minBackoffMs, DEFAULT_MAX_BACKOFF_MS);
  }

  public start(): void {
    if (this.disposed || this.running) {
      return;
    }
    this.running = true;
    void this.runPoll(false);
  }

  public stop(): void {
    this.running = false;
    this.clearTimer();
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.inFlightRefresh = null;
  }

  public refresh(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    return this.runPoll(true);
  }

  public setPollingIntervalSec(seconds: number): void {
    this.pollingIntervalMs = clampPollingIntervalSec(seconds) * 1000;
    if (
      this.running &&
      !this.disposed &&
      this.inFlightRefresh === null &&
      this.timer !== null &&
      this.consecutiveFailures === 0
    ) {
      this.scheduleNextPoll(this.pollingIntervalMs);
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stop();
  }

  private runPoll(isManual: boolean): Promise<void> {
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    this.clearTimer();

    const promise = this.executePoll(isManual).finally(() => {
      if (this.inFlightRefresh === promise) {
        this.inFlightRefresh = null;
      }
    });

    this.inFlightRefresh = promise;
    return promise;
  }

  private async executePoll(isManual: boolean): Promise<void> {
    if (this.disposed) {
      return;
    }

    const shouldEmitConnecting =
      !this.hasPolledOnce ||
      (isManual &&
        (this.currentStatus === 'disconnected' ||
          this.currentStatus === 'error'));

    if (shouldEmitConnecting) {
      this.currentStatus = 'connecting';
      this.emitUpdate({
        connectionStatus: 'connecting',
        connectionMessage: 'Connecting to Antigravity language server...',
        snapshot: this.lastSnapshot,
        limits: this.lastLimits,
        lastUpdatedIso: this.lastUpdatedIso,
      });
    }

    const abortController = new AbortController();
    this.activeAbortController = abortController;

    try {
      const snapshot = await this.client.fetchQuotaSnapshot({
        signal: abortController.signal,
        forceRediscover: isManual,
      });

      if (this.disposed || abortController.signal.aborted) {
        return;
      }

      this.hasPolledOnce = true;
      this.consecutiveFailures = 0;
      this.currentStatus = 'connected';

      const limits = quotaSnapshotToProviderLimits(snapshot);
      this.lastSnapshot = snapshot;
      this.lastLimits = limits;
      this.lastUpdatedIso = snapshot.fetchedAt;

      this.emitUpdate({
        connectionStatus: 'connected',
        connectionMessage: snapshot.planName
          ? `Connected (${snapshot.planName})`
          : 'Connected to Antigravity language server',
        snapshot,
        limits,
        lastUpdatedIso: snapshot.fetchedAt,
      });

      if (this.running && !this.disposed) {
        this.scheduleNextPoll(this.pollingIntervalMs);
      }
    } catch (error: unknown) {
      if (
        this.disposed ||
        abortController.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }

      this.hasPolledOnce = true;
      this.consecutiveFailures += 1;

      const { status, message } = this.classifyFailure(error);
      this.currentStatus = status;

      this.emitUpdate({
        connectionStatus: status,
        connectionMessage: message,
        snapshot: this.lastSnapshot,
        limits: this.lastLimits,
        lastUpdatedIso: this.lastUpdatedIso,
      });

      if (this.running && !this.disposed) {
        const backoffDelay = Math.min(
          this.maxBackoffMs,
          this.minBackoffMs * Math.pow(2, this.consecutiveFailures - 1),
        );
        this.scheduleNextPoll(backoffDelay);
      }
    } finally {
      if (this.activeAbortController === abortController) {
        this.activeAbortController = null;
      }
    }
  }

  private classifyFailure(error: unknown): {
    status: ConnectionStatus;
    message: string;
  } {
    if (error instanceof AntigravityClientError) {
      return {
        status: isDisconnectedErrorCode(error.code) ? 'disconnected' : 'error',
        message: error.message,
      };
    }
    return {
      status: 'error',
      message:
        error instanceof Error
          ? error.message
          : 'Failed to fetch Antigravity quota',
    };
  }

  private scheduleNextPoll(delayMs: number): void {
    this.clearTimer();
    if (!this.running || this.disposed) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running && !this.disposed) {
        void this.runPoll(false);
      }
    }, delayMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private emitUpdate(update: QuotaPollerUpdate): void {
    if (this.disposed) {
      return;
    }
    this.onUpdate(update);
  }
}
