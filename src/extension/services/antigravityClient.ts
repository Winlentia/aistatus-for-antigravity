import * as http from 'node:http';
import * as https from 'node:https';
import type {
  DiscoveryErrorCode,
  DiscoveryResult,
  QuotaSnapshot,
  ServerConnectionInfo,
} from '../../shared/types';
import {
  discoverAllLanguageServers,
  discoverLanguageServer,
} from './processDiscovery';
import {
  mergeQuotaSnapshots,
  normalizeQuotaPayload,
} from './quotaNormalizer';

export type AntigravityClientErrorCode =
  | DiscoveryErrorCode
  | 'auth_failed'
  | 'connection_refused'
  | 'timeout'
  | 'http_error'
  | 'invalid_response';

export class AntigravityClientError extends Error {
  public readonly code: AntigravityClientErrorCode;
  public readonly statusCode?: number;

  public constructor(
    code: AntigravityClientErrorCode,
    message: string,
    statusCode?: number,
  ) {
    super(message);
    this.name = 'AntigravityClientError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const RPC_ENDPOINTS = {
  GET_USER_STATUS: '/exa.language_server_pb.LanguageServerService/GetUserStatus',
  GET_COMMAND_MODEL_CONFIGS:
    '/exa.language_server_pb.LanguageServerService/GetCommandModelConfigs',
  RETRIEVE_USER_QUOTA_SUMMARY:
    '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary',
  GET_ALL_CASCADE_TRAJECTORIES:
    '/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories',
  GET_CASCADE_TRAJECTORY:
    '/exa.language_server_pb.LanguageServerService/GetCascadeTrajectory',
  GET_CASCADE_TRAJECTORY_STEPS:
    '/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps',
} as const;

export type RpcTransportFn = (
  connection: ServerConnectionInfo,
  methodPath: string,
  body: Record<string, unknown>,
  options?: { signal?: AbortSignal; timeoutMs?: number },
) => Promise<unknown>;

export interface SelectBestConnectionOptions {
  signal?: AbortSignal;
  forceRediscover?: boolean;
  currentConnection?: ServerConnectionInfo | null;
}

export interface AntigravityClientOptions {
  requestTimeoutMs?: number;
  discover?: () => Promise<DiscoveryResult>;
  discoverAll?: () => Promise<ServerConnectionInfo[]>;
  getWorkspaceUris?: () => readonly string[];
  transport?: RpcTransportFn;
  onDebugLog?: (message: string) => void;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 5000;
const LOOPBACK_HOST = '127.0.0.1';

const CLIENT_METADATA = {
  ideName: 'antigravity',
  extensionName: 'antigravity',
  locale: 'en',
} as const;

const QUOTA_RPC_SEQUENCE: ReadonlyArray<{
  endpoint: string;
  body: Record<string, unknown>;
}> = [
  {
    endpoint: RPC_ENDPOINTS.GET_USER_STATUS,
    body: { metadata: CLIENT_METADATA },
  },
  {
    endpoint: RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS,
    body: { metadata: CLIENT_METADATA },
  },
  {
    endpoint: RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY,
    body: {},
  },
];

function createAbortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function getNodeErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function hasQuotaData(snapshot: QuotaSnapshot): boolean {
  return (
    snapshot.gemini.daily.available ||
    snapshot.gemini.weekly.available ||
    snapshot.claude.daily.available ||
    snapshot.claude.weekly.available ||
    snapshot.gemini.models.length > 0 ||
    snapshot.claude.models.length > 0
  );
}

function isMissingWeeklyQuota(snapshot: QuotaSnapshot): boolean {
  return !snapshot.gemini.weekly.available || !snapshot.claude.weekly.available;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeWorkspaceUri(uri: string): string {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    decoded = uri;
  }
  return decoded.replace(/\/+$/, '').toLowerCase();
}

function collectTrajectoryRecords(
  payload: unknown,
): Array<Record<string, unknown>> {
  if (!isPlainRecord(payload)) {
    return [];
  }

  const records: Array<Record<string, unknown>> = [];

  for (const key of [
    'activeCascade',
    'activeTrajectory',
    'cascade',
    'trajectory',
  ]) {
    const item = payload[key];
    if (isPlainRecord(item)) {
      records.push(item);
    }
  }

  for (const key of [
    'trajectorySummaries',
    'trajectories',
    'cascades',
    'summaries',
  ]) {
    const collection = payload[key];
    if (Array.isArray(collection)) {
      for (const item of collection) {
        if (isPlainRecord(item)) {
          records.push(item);
        }
      }
    } else if (isPlainRecord(collection)) {
      for (const [entryKey, value] of Object.entries(collection)) {
        if (isPlainRecord(value)) {
          if (value.cascadeId === undefined && entryKey.length > 0) {
            records.push({ ...value, cascadeId: entryKey });
          } else {
            records.push(value);
          }
        }
      }
    }
  }

  if (
    records.length === 0 &&
    (asNonEmptyString(payload.cascadeId) !== undefined ||
      asNonEmptyString(payload.trajectoryId) !== undefined)
  ) {
    records.push(payload);
  }

  return records;
}

function recordMatchesWorkspace(
  record: Record<string, unknown>,
  normalizedTargets: readonly string[],
): boolean {
  if (normalizedTargets.length === 0) {
    return false;
  }

  const candidateUris: string[] = [];

  const pushWorkspaceEntries = (workspaces: unknown): void => {
    if (!Array.isArray(workspaces)) {
      return;
    }
    for (const ws of workspaces) {
      if (isPlainRecord(ws)) {
        const uri = asNonEmptyString(
          ws.workspaceFolderAbsoluteUri ??
            ws.workspaceUri ??
            ws.uri ??
            ws.folderUri ??
            ws.rootUri,
        );
        if (uri) {
          candidateUris.push(uri);
        }
      } else {
        const str = asNonEmptyString(ws);
        if (str) {
          candidateUris.push(str);
        }
      }
    }
  };

  const pushUriArray = (uris: unknown): void => {
    if (!Array.isArray(uris)) {
      return;
    }
    for (const uri of uris) {
      const str = asNonEmptyString(uri);
      if (str) {
        candidateUris.push(str);
      }
    }
  };

  pushWorkspaceEntries(record.workspaces);
  pushUriArray(record.workspaceUris);
  if (isPlainRecord(record.trajectoryMetadata)) {
    pushWorkspaceEntries(record.trajectoryMetadata.workspaces);
    pushUriArray(record.trajectoryMetadata.workspaceUris);
  }
  if (isPlainRecord(record.metadata)) {
    pushWorkspaceEntries(record.metadata.workspaces);
    pushUriArray(record.metadata.workspaceUris);
  }

  for (const raw of candidateUris) {
    if (normalizedTargets.includes(normalizeWorkspaceUri(raw))) {
      return true;
    }
  }
  return false;
}

function parseTimestampMs(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      return 0;
    }
    return value < 1_000_000_000_000 ? value * 1000 : value;
  }
  const str = asNonEmptyString(value);
  if (!str) {
    return 0;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const INACTIVE_STATUS_KEYWORDS = [
  'idle',
  'completed',
  'done',
  'failed',
  'cancelled',
  'canceled',
  'error',
  'stopped',
  'finished',
  'disconnected',
] as const;

const WAITING_STATUS_KEYWORDS = [
  'waiting_for_user',
  'waiting_for_input',
  'awaiting_user',
  'awaiting_input',
  'approval_pending',
  'pending_approval',
  'user_input_required',
  'needs_approval',
  'requires_input',
  'pending_user',
  'needs_input',
  'need_input',
  'user_action',
  'ask_user',
  'ask_question',
  'waiting_for_approval',
  'waiting_for_confirmation',
  'waiting_user',
] as const;

const RUNNING_STATUS_KEYWORDS = [
  'running',
  'thinking',
  'in_progress',
  'working',
  'streaming',
  'generating',
  'executing',
  'active',
] as const;

function isStatusActive(rawStatus: unknown, allowPending = false): boolean {
  const str = asNonEmptyString(rawStatus);
  if (!str) {
    return false;
  }
  const normalized = str.toLowerCase();

  for (const inactive of INACTIVE_STATUS_KEYWORDS) {
    if (normalized.includes(inactive)) {
      return false;
    }
  }

  if (
    normalized === 'waiting' ||
    normalized.endsWith('_waiting') ||
    normalized === 'paused'
  ) {
    return true;
  }

  for (const waiting of WAITING_STATUS_KEYWORDS) {
    if (normalized.includes(waiting)) {
      return true;
    }
  }

  for (const running of RUNNING_STATUS_KEYWORDS) {
    if (normalized.includes(running)) {
      return true;
    }
  }

  if (allowPending && normalized.includes('pending')) {
    return true;
  }

  return false;
}

function isRecordActive(record: Record<string, unknown>): boolean {
  if (
    isStatusActive(record.status ?? record.state ?? record.runStatus, false)
  ) {
    return true;
  }
  if (Array.isArray(record.steps)) {
    for (const step of record.steps) {
      if (
        isPlainRecord(step) &&
        isStatusActive(step.status ?? step.state ?? step.runStatus, true)
      ) {
        return true;
      }
    }
  }
  return false;
}

function awaitWithAbortSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

interface CandidateServerScore {
  connection: ServerConnectionInfo;
  index: number;
  rpcOk: boolean;
  hasWorkspaceMatch: boolean;
  hasActiveWorkspaceTrajectory: boolean;
  latestActiveWorkspaceTs: number;
  workspaceMatchCount: number;
  latestWorkspaceMatchTs: number;
  hasActiveTrajectory: boolean;
  latestActiveTs: number;
  totalTrajectories: number;
  latestUpdatedTs: number;
}

export class AntigravityClient {
  private readonly httpsAgent = new https.Agent({
    rejectUnauthorized: false,
    keepAlive: true,
  });
  private readonly requestTimeoutMs: number;
  private readonly discover: () => Promise<DiscoveryResult>;
  private readonly discoverAll?: () => Promise<ServerConnectionInfo[]>;
  private readonly getWorkspaceUris?: () => readonly string[];
  private readonly transport?: RpcTransportFn;
  private readonly onDebugLog?: (message: string) => void;
  private readonly disposeAbortController = new AbortController();
  private cachedConnection: ServerConnectionInfo | null = null;
  private inFlightRediscovery: Promise<ServerConnectionInfo | null> | null =
    null;
  private disposed = false;

  public constructor(options: AntigravityClientOptions = {}) {
    this.requestTimeoutMs =
      options.requestTimeoutMs !== undefined &&
      Number.isFinite(options.requestTimeoutMs) &&
      options.requestTimeoutMs > 0
        ? options.requestTimeoutMs
        : DEFAULT_REQUEST_TIMEOUT_MS;
    this.discover = options.discover ?? (() => discoverLanguageServer());
    this.discoverAll =
      options.discoverAll ??
      (options.discover === undefined
        ? () => discoverAllLanguageServers()
        : undefined);
    this.getWorkspaceUris = options.getWorkspaceUris;
    this.transport = options.transport;
    this.onDebugLog = options.onDebugLog;
  }

  public getCachedConnection(): ServerConnectionInfo | null {
    return this.cachedConnection;
  }

  public clearConnection(): void {
    this.cachedConnection = null;
  }

  public async selectBestConnection(
    options?: SelectBestConnectionOptions,
  ): Promise<ServerConnectionInfo | null> {
    if (this.disposed) {
      return null;
    }
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    if (!this.discoverAll) {
      return this.cachedConnection;
    }
    if (!options?.forceRediscover && this.cachedConnection) {
      return this.cachedConnection;
    }

    if (this.inFlightRediscovery === null) {
      const rediscoveryPromise = this.runSelectBestConnection().finally(() => {
        if (this.inFlightRediscovery === rediscoveryPromise) {
          this.inFlightRediscovery = null;
        }
      });
      this.inFlightRediscovery = rediscoveryPromise;
    }

    const selected = await awaitWithAbortSignal(
      this.inFlightRediscovery,
      options?.signal,
    );
    if (this.disposed) {
      return null;
    }
    return selected;
  }

  private async runSelectBestConnection(): Promise<ServerConnectionInfo | null> {
    if (this.disposed || !this.discoverAll) {
      return null;
    }

    const candidates = await this.discoverAll();
    if (this.disposed || candidates.length === 0) {
      return null;
    }

    if (candidates.length === 1) {
      this.cachedConnection = candidates[0];
      this.logDebug(
        `[AntigravityClient] Selected single discovered server pid=${candidates[0].pid} port=${candidates[0].port}`,
      );
      return candidates[0];
    }

    const workspaceUris = this.getWorkspaceUris?.() ?? [];
    const normalizedTargets = workspaceUris
      .map((uri) => normalizeWorkspaceUri(uri))
      .filter((uri) => uri.length > 0);

    const scores = await Promise.all(
      candidates.map((connection, index) =>
        this.scoreCandidateServer(
          connection,
          index,
          normalizedTargets,
          this.disposeAbortController.signal,
        ),
      ),
    );

    if (this.disposed) {
      return null;
    }

    const ranked = [...scores].sort((a, b) => {
      if (a.hasWorkspaceMatch !== b.hasWorkspaceMatch) {
        return a.hasWorkspaceMatch ? -1 : 1;
      }
      if (a.hasWorkspaceMatch && b.hasWorkspaceMatch) {
        if (a.hasActiveWorkspaceTrajectory !== b.hasActiveWorkspaceTrajectory) {
          return a.hasActiveWorkspaceTrajectory ? -1 : 1;
        }
        if (
          a.hasActiveWorkspaceTrajectory &&
          b.hasActiveWorkspaceTrajectory &&
          a.latestActiveWorkspaceTs !== b.latestActiveWorkspaceTs
        ) {
          return b.latestActiveWorkspaceTs - a.latestActiveWorkspaceTs;
        }
        if (a.latestWorkspaceMatchTs !== b.latestWorkspaceMatchTs) {
          return b.latestWorkspaceMatchTs - a.latestWorkspaceMatchTs;
        }
        if (a.workspaceMatchCount !== b.workspaceMatchCount) {
          return b.workspaceMatchCount - a.workspaceMatchCount;
        }
      } else {
        if (a.hasActiveTrajectory !== b.hasActiveTrajectory) {
          return a.hasActiveTrajectory ? -1 : 1;
        }
        if (
          a.hasActiveTrajectory &&
          b.hasActiveTrajectory &&
          a.latestActiveTs !== b.latestActiveTs
        ) {
          return b.latestActiveTs - a.latestActiveTs;
        }
      }
      const aHasTrajectories = a.totalTrajectories > 0;
      const bHasTrajectories = b.totalTrajectories > 0;
      if (aHasTrajectories !== bHasTrajectories) {
        return aHasTrajectories ? -1 : 1;
      }
      if (a.latestUpdatedTs !== b.latestUpdatedTs) {
        return b.latestUpdatedTs - a.latestUpdatedTs;
      }
      if (a.totalTrajectories !== b.totalTrajectories) {
        return b.totalTrajectories - a.totalTrajectories;
      }
      if (a.rpcOk !== b.rpcOk) {
        return a.rpcOk ? -1 : 1;
      }
      return a.index - b.index;
    });

    const best = ranked[0];
    this.logDebug(
      `[AntigravityClient] Selected server pid=${best.connection.pid} port=${best.connection.port} from ${candidates.length} candidates (workspaceMatch=${best.hasWorkspaceMatch}, matches=${best.workspaceMatchCount}, trajectories=${best.totalTrajectories}) activeWs=${best.hasActiveWorkspaceTrajectory}`,
    );
    this.cachedConnection = best.connection;
    return best.connection;
  }

  private async scoreCandidateServer(
    connection: ServerConnectionInfo,
    index: number,
    normalizedTargets: readonly string[],
    signal?: AbortSignal,
  ): Promise<CandidateServerScore> {
    try {
      const raw = await this.probeCandidateTrajectories(connection, signal);
      const records = collectTrajectoryRecords(raw);
      let latestUpdatedTs = 0;
      let workspaceMatchCount = 0;
      let latestWorkspaceMatchTs = 0;
      let hasActiveWorkspaceTrajectory = false;
      let latestActiveWorkspaceTs = 0;
      let hasActiveTrajectory = false;
      let latestActiveTs = 0;

      for (const record of records) {
        const ts = parseTimestampMs(
          record.lastModifiedTime ??
            record.updatedAt ??
            record.updateTime ??
            record.createdAt,
        );
        if (ts > latestUpdatedTs) {
          latestUpdatedTs = ts;
        }
        const isActive = isRecordActive(record);
        if (isActive) {
          hasActiveTrajectory = true;
          if (ts > latestActiveTs) {
            latestActiveTs = ts;
          }
        }
        if (
          normalizedTargets.length > 0 &&
          recordMatchesWorkspace(record, normalizedTargets)
        ) {
          workspaceMatchCount += 1;
          if (ts > latestWorkspaceMatchTs) {
            latestWorkspaceMatchTs = ts;
          }
          if (isActive) {
            hasActiveWorkspaceTrajectory = true;
            if (ts > latestActiveWorkspaceTs) {
              latestActiveWorkspaceTs = ts;
            }
          }
        }
      }

      return {
        connection,
        index,
        rpcOk: true,
        hasWorkspaceMatch: workspaceMatchCount > 0,
        hasActiveWorkspaceTrajectory,
        latestActiveWorkspaceTs,
        workspaceMatchCount,
        latestWorkspaceMatchTs,
        hasActiveTrajectory,
        latestActiveTs,
        totalTrajectories: records.length,
        latestUpdatedTs,
      };
    } catch (error: unknown) {
      if (isAbortError(error) && !this.disposed) {
        throw error;
      }
      return {
        connection,
        index,
        rpcOk: false,
        hasWorkspaceMatch: false,
        hasActiveWorkspaceTrajectory: false,
        latestActiveWorkspaceTs: 0,
        workspaceMatchCount: 0,
        latestWorkspaceMatchTs: 0,
        hasActiveTrajectory: false,
        latestActiveTs: 0,
        totalTrajectories: 0,
        latestUpdatedTs: 0,
      };
    }
  }

  private async probeCandidateTrajectories(
    connection: ServerConnectionInfo,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const timeoutMs = Math.min(this.requestTimeoutMs, 4000);
    try {
      return await this.callRpc(
        connection,
        RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES,
        { metadata: CLIENT_METADATA },
        { signal, timeoutMs },
      );
    } catch (error: unknown) {
      if (isAbortError(error)) {
        throw error;
      }
      if (
        error instanceof AntigravityClientError &&
        (error.code === 'auth_failed' ||
          error.code === 'connection_refused' ||
          error.code === 'timeout' ||
          (error.code === 'http_error' &&
            (error.statusCode === 404 || error.statusCode === 501)))
      ) {
        throw error;
      }
      return await this.callRpc(
        connection,
        RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES,
        {},
        { signal, timeoutMs },
      );
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.disposeAbortController.abort();
    this.inFlightRediscovery = null;
    this.cachedConnection = null;
    this.httpsAgent.destroy();
  }

  public async callRpc(
    connection: ServerConnectionInfo,
    methodPath: string,
    body: Record<string, unknown> = {},
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<unknown> {
    if (this.disposed) {
      throw new AntigravityClientError(
        'connection_refused',
        'AntigravityClient has been disposed',
      );
    }
    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    if (this.transport) {
      try {
        return await this.transport(connection, methodPath, body, options);
      } catch (error: unknown) {
        if (!isAbortError(error)) {
          const code =
            error instanceof AntigravityClientError ? error.code : 'rpc_error';
          const detail =
            error instanceof Error ? error.message : String(error);
          this.logDebug(`[AntigravityClient] ${methodPath} ${code}: ${detail}`);
        }
        throw error;
      }
    }

    return this.defaultTransport(connection, methodPath, body, options);
  }

  private logDebug(message: string): void {
    try {
      this.onDebugLog?.(message);
    } catch {
      // Ignore debug logger errors.
    }
  }

  public async fetchQuotaSnapshot(options?: {
    signal?: AbortSignal;
    forceRediscover?: boolean;
  }): Promise<QuotaSnapshot> {
    if (this.disposed) {
      throw new AntigravityClientError(
        'connection_refused',
        'AntigravityClient has been disposed',
      );
    }
    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    const forceRediscover = options?.forceRediscover === true;
    let usedCachedConnection =
      !forceRediscover && this.cachedConnection !== null;
    let connection = await this.ensureConnection(
      options?.signal,
      forceRediscover,
    );

    try {
      return await this.fetchQuotaFromConnection(connection, options?.signal);
    } catch (error: unknown) {
      if (isAbortError(error)) {
        throw error;
      }

      if (
        error instanceof AntigravityClientError &&
        (error.code === 'connection_refused' || error.code === 'auth_failed')
      ) {
        this.cachedConnection = null;
        if (usedCachedConnection) {
          usedCachedConnection = false;
          connection = await this.ensureConnection(options?.signal);
          try {
            return await this.fetchQuotaFromConnection(
              connection,
              options?.signal,
            );
          } catch (retryError: unknown) {
            if (
              retryError instanceof AntigravityClientError &&
              (retryError.code === 'connection_refused' ||
                retryError.code === 'auth_failed')
            ) {
              this.cachedConnection = null;
            }
            throw retryError;
          }
        }
      }

      throw error;
    }
  }

  private async ensureConnection(
    signal?: AbortSignal,
    forceRediscover = false,
  ): Promise<ServerConnectionInfo> {
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (!forceRediscover && this.cachedConnection) {
      return this.cachedConnection;
    }

    if (this.discoverAll) {
      const selected = await this.selectBestConnection({
        signal,
        forceRediscover: true,
      });
      if (signal?.aborted) {
        throw createAbortError();
      }
      if (selected !== null) {
        return selected;
      }
      if (forceRediscover) {
        this.cachedConnection = null;
      }
    }

    const discovery = await this.discover();
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (!discovery.ok) {
      if (forceRediscover) {
        this.cachedConnection = null;
      }
      throw new AntigravityClientError(
        discovery.error.code,
        discovery.error.message,
      );
    }

    this.cachedConnection = discovery.connection;
    return discovery.connection;
  }

  private async fetchQuotaFromConnection(
    connection: ServerConnectionInfo,
    signal?: AbortSignal,
  ): Promise<QuotaSnapshot> {
    let emptyFallbackSnapshot: QuotaSnapshot | null = null;
    let lastFallbackError: AntigravityClientError | null = null;

    for (const step of QUOTA_RPC_SEQUENCE) {
      if (signal?.aborted) {
        throw createAbortError();
      }

      try {
        const raw = await this.callRpc(connection, step.endpoint, step.body, {
          signal,
        });
        if (signal?.aborted) {
          throw createAbortError();
        }

        const snapshot = normalizeQuotaPayload(raw, {
          sourceEndpoint: step.endpoint,
        });
        if (hasQuotaData(snapshot)) {
          if (
            step.endpoint !== RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY &&
            isMissingWeeklyQuota(snapshot)
          ) {
            return await this.enrichWithQuotaSummary(
              connection,
              snapshot,
              signal,
            );
          }
          return snapshot;
        }
        emptyFallbackSnapshot ??= snapshot;
      } catch (error: unknown) {
        if (isAbortError(error)) {
          throw error;
        }
        if (
          error instanceof AntigravityClientError &&
          error.code === 'http_error' &&
          (error.statusCode === 404 || error.statusCode === 501)
        ) {
          lastFallbackError = error;
          continue;
        }
        throw error;
      }
    }

    if (emptyFallbackSnapshot !== null) {
      return emptyFallbackSnapshot;
    }
    if (lastFallbackError !== null) {
      throw lastFallbackError;
    }

    throw new AntigravityClientError(
      'invalid_response',
      'No quota RPC endpoint returned a valid response',
    );
  }

  private async enrichWithQuotaSummary(
    connection: ServerConnectionInfo,
    primarySnapshot: QuotaSnapshot,
    signal?: AbortSignal,
  ): Promise<QuotaSnapshot> {
    if (signal?.aborted) {
      throw createAbortError();
    }

    try {
      const rawSummary = await this.callRpc(
        connection,
        RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY,
        {},
        { signal },
      );
      if (signal?.aborted) {
        throw createAbortError();
      }
      const summarySnapshot = normalizeQuotaPayload(rawSummary, {
        sourceEndpoint: RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY,
      });
      if (!hasQuotaData(summarySnapshot)) {
        return primarySnapshot;
      }
      return mergeQuotaSnapshots(primarySnapshot, summarySnapshot);
    } catch (error: unknown) {
      if (isAbortError(error)) {
        throw error;
      }
      return primarySnapshot;
    }
  }

  private defaultTransport(
    connection: ServerConnectionInfo,
    methodPath: string,
    body: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<unknown> {
    const timeoutMs =
      options?.timeoutMs !== undefined &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : this.requestTimeoutMs;
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const signal = options?.signal;

    return new Promise<unknown>((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }

      let settled = false;
      let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

      const requestOptions: https.RequestOptions = {
        hostname: LOOPBACK_HOST,
        port: connection.port,
        path: methodPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': connection.csrfToken,
          'x-antigravity-csrf-token': connection.csrfToken,
          'Connect-Protocol-Version': '1',
          'Content-Length': String(payload.byteLength),
        },
        agent: connection.protocol === 'https' ? this.httpsAgent : undefined,
      };

      const transportModule = connection.protocol === 'https' ? https : http;
      const req = transportModule.request(requestOptions, (res) => {
        const chunks: Buffer[] = [];

        res.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        });

        res.on('end', () => {
          const statusCode = res.statusCode ?? 0;
          if (statusCode === 401 || statusCode === 403) {
            finishWithError(
              new AntigravityClientError(
                'auth_failed',
                `Authentication failed for ${methodPath} (HTTP ${statusCode})`,
                statusCode,
              ),
            );
            return;
          }

          if (statusCode < 200 || statusCode >= 300) {
            finishWithError(
              new AntigravityClientError(
                'http_error',
                `RPC ${methodPath} failed with HTTP ${statusCode}`,
                statusCode,
              ),
            );
            return;
          }

          const rawText = Buffer.concat(chunks).toString('utf8');
          try {
            const parsed: unknown = JSON.parse(rawText);
            finishWithSuccess(parsed);
          } catch {
            finishWithError(
              new AntigravityClientError(
                'invalid_response',
                `Invalid JSON response from ${methodPath}`,
                statusCode,
              ),
            );
          }
        });

        res.on('error', (resError: unknown) => {
          finishWithError(mapTransportError(resError, methodPath));
        });
      });

      const onAbort = (): void => {
        req.destroy();
        finishWithError(createAbortError());
      };

      const cleanup = (): void => {
        if (timeoutTimer !== undefined) {
          clearTimeout(timeoutTimer);
          timeoutTimer = undefined;
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      const finishWithSuccess = (value: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(value);
      };

      const finishWithError = (error: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        if (!isAbortError(error)) {
          if (error instanceof AntigravityClientError) {
            const statusPart =
              error.statusCode !== undefined
                ? ` (HTTP ${error.statusCode})`
                : '';
            this.logDebug(
              `[AntigravityClient] ${methodPath} ${error.code}${statusPart}: ${error.message}`,
            );
          } else {
            const detail =
              error instanceof Error ? error.message : String(error);
            this.logDebug(
              `[AntigravityClient] ${methodPath} error: ${detail}`,
            );
          }
        }
        reject(error);
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      timeoutTimer = setTimeout(() => {
        req.destroy();
        finishWithError(
          new AntigravityClientError(
            'timeout',
            `Request to ${methodPath} timed out after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      req.on('error', (reqError: unknown) => {
        finishWithError(mapTransportError(reqError, methodPath));
      });

      req.write(payload);
      req.end();
    });
  }
}

function mapTransportError(
  error: unknown,
  methodPath: string,
): AntigravityClientError {
  const code = getNodeErrorCode(error);
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EPIPE') {
    return new AntigravityClientError(
      'connection_refused',
      `Connection error (${code}) calling ${methodPath}`,
    );
  }
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') {
    return new AntigravityClientError(
      'timeout',
      `Request to ${methodPath} timed out`,
    );
  }
  return new AntigravityClientError(
    'connection_refused',
    code
      ? `Transport error (${code}) calling ${methodPath}`
      : `Transport error calling ${methodPath}`,
  );
}
