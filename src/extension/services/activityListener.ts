import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  ActiveChatContext,
  ActivityItem,
  ActivityItemKind,
  AgentActivityState,
  ConnectionStatus,
  RecentChatSummary,
  ServerConnectionInfo,
  SubagentActivitySummary,
  TaskCompletedEvent,
} from '../../shared/types';
import { MAX_RECENT_CHATS, MAX_SUBAGENTS } from '../../shared/types';
import {
  AntigravityClient,
  AntigravityClientError,
  RPC_ENDPOINTS,
  isAbortError,
} from './antigravityClient';
import type { QuotaPollerUpdate } from './quotaPoller';

export const MAX_ACTIVITY_ITEMS = 50;
export const DEFAULT_ACTIVITY_POLL_MS = 3000;
export const DEFAULT_MIN_THINKING_MS = 1500;
export const DEFAULT_COMPLETION_COOLDOWN_MS = 2000;
export const RECENT_ACTIVE_BOOST_WINDOW_MS = 5 * 60 * 1000;

const CLIENT_METADATA = {
  ideName: 'antigravity',
  extensionName: 'antigravity',
  locale: 'en',
} as const;

const BRAIN_RECENT_ACTIVITY_WINDOW_MS = 15_000;
const MILESTONE_DEDUPE_WINDOW_MS = 5_000;
const MULTI_INSTANCE_FAILOVER_COOLDOWN_MS = 15_000;
const MAX_SUBAGENT_ACTIVITIES = 15;
const MAX_SUBAGENT_ROLE_LEN = 48;
const MAX_SUBAGENT_TITLE_LEN = 120;

export interface ActivityUpdate {
  agentStatus: AgentActivityState;
  activities: ActivityItem[];
  activeChat: ActiveChatContext | null;
  subagents: SubagentActivitySummary[];
  recentChats: RecentChatSummary[];
  pinnedCascadeId: string | null;
}

export interface CompletedStepSignal {
  label: string;
  timestamp?: number;
}

export interface ActivitySignalSnapshot {
  agentState?: AgentActivityState;
  activeStepLabel?: string;
  completedStepLabels?: string[];
  completedSteps?: CompletedStepSignal[];
  warningMessages?: string[];
  activeChat?: ActiveChatContext | null;
  cascadeId?: string;
  matchesWorkspace?: boolean;
  clearWorkspaceFeed?: boolean;
  subagents?: SubagentActivitySummary[];
  recentChats?: RecentChatSummary[];
  pinnedCascadeId?: string | null;
}

export interface ActivityListenerOptions {
  client?: Pick<AntigravityClient, 'callRpc' | 'getCachedConnection'> & {
    selectBestConnection?: (options?: {
      signal?: AbortSignal;
      forceRediscover?: boolean;
      currentConnection?: ServerConnectionInfo | null;
    }) => Promise<ServerConnectionInfo | null>;
  };
  pollIntervalMs?: number;
  maxItems?: number;
  minThinkingDurationMs?: number;
  completionCooldownMs?: number;
  multiInstanceFailoverCooldownMs?: number;
  now?: () => number;
  brainRootDir?: string | null;
  getWorkspaceUris?: () => string[];
  currentWorkspaceOnly?: boolean;
  readLocalState?: () => Promise<ActivitySignalSnapshot | null>;
  onUpdate?: (update: ActivityUpdate) => void;
  onTaskCompleted?: (event: TaskCompletedEvent) => void;
  onDebugLog?: (message: string) => void;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseTimestampMs(value: unknown): number | undefined {
  const num = asFiniteNumber(value);
  if (num !== null) {
    // Handle epoch seconds vs milliseconds heuristically if reasonable
    return num > 0 ? (num < 1_000_000_000_000 ? num * 1000 : num) : undefined;
  }
  const str = asNonEmptyString(value);
  if (!str) {
    return undefined;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function formatCompactTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return '0';
  }
  if (tokens < 1_000) {
    return String(Math.round(tokens));
  }
  if (tokens < 1_000_000) {
    const kRounded = (tokens / 1_000).toFixed(1).replace(/\.0$/, '');
    if (kRounded === '1000') {
      return '1M';
    }
    return `${kRounded}k`;
  }
  const mRounded = (tokens / 1_000_000).toFixed(1).replace(/\.0$/, '');
  return `${mRounded}M`;
}

function formatCompactTokens(used: number, max: number): string {
  return `${formatCompactTokenCount(Math.max(0, used))}/${formatCompactTokenCount(max)}`;
}

function mapRawStatusToAgentState(rawStatus: unknown): AgentActivityState | undefined {
  const str = asNonEmptyString(rawStatus);
  if (!str) {
    return undefined;
  }
  const normalized = str.toLowerCase();

  if (
    normalized.includes('waiting_for_user') ||
    normalized.includes('waiting_for_input') ||
    normalized.includes('awaiting_user') ||
    normalized.includes('awaiting_input') ||
    normalized.includes('approval_pending') ||
    normalized.includes('pending_approval') ||
    normalized.includes('user_input_required') ||
    normalized.includes('needs_approval') ||
    normalized.includes('requires_input') ||
    normalized.includes('pending_user') ||
    normalized.includes('needs_input') ||
    normalized.includes('need_input') ||
    normalized.includes('user_action') ||
    normalized.includes('ask_user') ||
    normalized.includes('ask_question') ||
    normalized.includes('waiting_for_approval') ||
    normalized.includes('waiting_for_confirmation') ||
    normalized.includes('waiting_user') ||
    normalized === 'waiting' ||
    normalized.endsWith('_waiting') ||
    normalized === 'paused'
  ) {
    return 'waiting_for_input';
  }

  if (
    normalized.includes('running') ||
    normalized.includes('thinking') ||
    normalized.includes('in_progress') ||
    normalized.includes('working') ||
    normalized.includes('streaming') ||
    normalized.includes('generating') ||
    normalized.includes('executing') ||
    normalized.includes('active')
  ) {
    return 'thinking';
  }

  if (normalized.includes('disconnected')) {
    return 'disconnected';
  }

  if (
    normalized.includes('idle') ||
    normalized.includes('done') ||
    normalized.includes('completed') ||
    normalized.includes('complete') ||
    normalized.includes('finished') ||
    normalized.includes('stopped') ||
    normalized.includes('cancel')
  ) {
    return 'idle';
  }

  return undefined;
}

function truncateLabel(value: string, maxLen = 64): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLen) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLen - 1).trimEnd()}…`;
}

function tryExtractToolTargetBasename(argumentsJson: unknown): string | undefined {
  const raw = asNonEmptyString(argumentsJson);
  if (!raw || raw.length > 16_384) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return undefined;
    }
    const candidatePath = asNonEmptyString(
      parsed.Path ??
        parsed.TargetFile ??
        parsed.AbsolutePath ??
        parsed.filePath ??
        parsed.path ??
        parsed.SearchPath ??
        parsed.SearchDirectory,
    );
    if (!candidatePath) {
      return undefined;
    }
    const base = path.basename(candidatePath);
    return base.length > 0 ? base : undefined;
  } catch {
    return undefined;
  }
}

const INTERACTIVE_USER_TOOL_EXACT = new Set([
  'ask_question',
  'notify_user',
  'request_review',
  'confirm',
]);

function isStepActiveOrPending(
  step: UnknownRecord,
  stepState?: AgentActivityState,
): boolean {
  if (stepState === 'thinking') {
    return true;
  }
  if (stepState === 'idle' || stepState === 'disconnected') {
    return false;
  }
  const rawStatus = asNonEmptyString(step.status ?? step.state);
  if (!rawStatus) {
    return false;
  }
  const lower = rawStatus.toLowerCase();
  return lower.includes('pending') || lower.includes('active');
}

function isInteractiveUserToolName(name: string | undefined): boolean {
  if (!name) {
    return false;
  }
  const lower = name.toLowerCase();
  if (INTERACTIVE_USER_TOOL_EXACT.has(lower)) {
    return true;
  }
  return (
    lower.includes('waiting_for_user') ||
    lower.includes('user_input') ||
    lower.includes('ask_question') ||
    lower.includes('notify_user')
  );
}

function isWaitingForUserStep(
  step: UnknownRecord,
  stepState?: AgentActivityState,
): boolean {
  if (stepState === 'waiting_for_input') {
    return true;
  }
  if (!isStepActiveOrPending(step, stepState)) {
    return false;
  }
  const toolCallName =
    isRecord(step.metadata) && isRecord(step.metadata.toolCall)
      ? asNonEmptyString(step.metadata.toolCall.name)
      : undefined;
  const directToolName = asNonEmptyString(step.toolName);
  const stepType = asNonEmptyString(step.type);

  return (
    isInteractiveUserToolName(toolCallName) ||
    isInteractiveUserToolName(directToolName) ||
    isInteractiveUserToolName(stepType)
  );
}

function formatToolCallLabel(
  toolName: string,
  argumentsJson?: unknown,
  stepState?: AgentActivityState,
): string {
  const base = tryExtractToolTargetBasename(argumentsJson);
  const active = stepState === 'thinking';
  switch (toolName.toLowerCase()) {
    case 'read_file':
    case 'view_file':
      return base ? `${active ? 'Reading' : 'Read'} ${base}` : `${active ? 'Reading' : 'Read'} file`;
    case 'edit_file':
    case 'replace_file_content':
    case 'multi_replace_file_content':
      return base ? `${active ? 'Editing' : 'Edited'} ${base}` : `${active ? 'Editing' : 'Edited'} file`;
    case 'write_file':
    case 'write_to_file':
      return base ? `${active ? 'Writing' : 'Wrote'} ${base}` : `${active ? 'Writing' : 'Wrote'} file`;
    case 'run_command':
      return active ? 'Running terminal command' : 'Ran terminal command';
    case 'search_web':
      return active ? 'Searching the web' : 'Searched the web';
    case 'grep_search':
    case 'find_by_name':
      return base ? `${active ? 'Searching' : 'Searched'} ${base}` : `${active ? 'Searching' : 'Searched'} workspace`;
    case 'invoke_subagent':
      return active ? 'Running subagent' : 'Completed subagent task';
    case 'swarm':
      return active ? 'Coordinating swarm' : 'Coordinated swarm';
    case 'update_steps':
      return 'Updated task checklist';
    case 'ask_question':
      return 'Waiting for your answer';
    case 'notify_user':
      return 'Waiting for your input';
    default: {
      const readable = toolName.replace(/[_-]+/g, ' ').trim();
      return readable.length > 0
        ? readable.charAt(0).toUpperCase() + readable.slice(1)
        : 'Agent step';
    }
  }
}

function extractStepTimestampMs(step: UnknownRecord): number | undefined {
  const meta = isRecord(step.metadata) ? step.metadata : undefined;
  return parseTimestampMs(
    meta?.finishedGeneratingAt ??
      meta?.startedAt ??
      meta?.createdAt ??
      step.timestamp ??
      step.updatedAt ??
      step.createdAt,
  );
}

function extractStepLabel(
  step: unknown,
  stepState?: AgentActivityState,
): string | undefined {
  if (typeof step === 'string') {
    return asNonEmptyString(step);
  }
  if (!isRecord(step)) {
    return undefined;
  }

  const direct = asNonEmptyString(
    step.summary ??
      step.title ??
      step.label ??
      step.message ??
      step.description ??
      step.statusMessage ??
      step.name,
  );
  if (direct) {
    return truncateLabel(direct);
  }

  const stepType = asNonEmptyString(step.type);
  if (stepType === 'CORTEX_STEP_TYPE_USER_INPUT') {
    return undefined;
  }

  // Generic tool call payload (e.g. update_focus, run_command with toolSummary)
  if (isRecord(step.generic) && isRecord(step.generic.args)) {
    const args = step.generic.args;
    const focusOrSummary = asNonEmptyString(
      args.focus ?? args.toolSummary ?? args.Description ?? args.title,
    );
    if (focusOrSummary) {
      return truncateLabel(focusOrSummary);
    }
  }

  // Run command step
  if (isRecord(step.runCommand)) {
    const cmd = asNonEmptyString(
      step.runCommand.commandLine ?? step.runCommand.proposedCommandLine,
    );
    if (cmd) {
      const prefix = stepState === 'thinking' ? 'Running: ' : 'Ran: ';
      return truncateLabel(`${prefix}${cmd}`, 60);
    }
  }

  // Tool call metadata (covers codeAction, read_file, edit_file, write_file, etc.)
  if (isRecord(step.metadata) && isRecord(step.metadata.toolCall)) {
    const toolName = asNonEmptyString(step.metadata.toolCall.name);
    if (toolName) {
      return truncateLabel(
        formatToolCallLabel(
          toolName,
          step.metadata.toolCall.argumentsJson,
          stepState,
        ),
      );
    }
  }

  const directToolName = asNonEmptyString(step.toolName);
  if (directToolName) {
    return truncateLabel(
      formatToolCallLabel(directToolName, undefined, stepState),
    );
  }

  if (stepType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
    return stepState === 'thinking' ? 'Thinking...' : undefined;
  }

  if (stepType === 'CORTEX_STEP_TYPE_ASK_QUESTION' && stepState !== 'idle') {
    return 'Waiting for your answer';
  }

  if (stepType === 'CORTEX_STEP_TYPE_NOTIFY_USER' && stepState !== 'idle') {
    return 'Waiting for your input';
  }

  if (stepType && !stepType.startsWith('CORTEX_STEP_TYPE_')) {
    return truncateLabel(stepType);
  }

  return undefined;
}

function extractModelLabelFromRecord(record: UnknownRecord): string | undefined {
  const rawGenMeta = record.generatorMetadata;
  if (Array.isArray(rawGenMeta)) {
    for (let i = rawGenMeta.length - 1; i >= 0; i -= 1) {
      const entry = rawGenMeta[i];
      if (!isRecord(entry)) {
        continue;
      }
      const chatModel = isRecord(entry.chatModel) ? entry.chatModel : undefined;
      const chatStartMeta =
        chatModel && isRecord(chatModel.chatStartMetadata)
          ? chatModel.chatStartMetadata
          : undefined;
      const fromGen = asNonEmptyString(
        chatModel?.modelDisplayName ??
          chatModel?.model ??
          chatStartMeta?.modelDisplayName ??
          chatStartMeta?.model ??
          entry.modelDisplayName ??
          entry.model,
      );
      if (fromGen) {
        return fromGen;
      }
    }
  }

  const direct = asNonEmptyString(
    record.modelLabel ??
      record.modelName ??
      record.modelDisplayName ??
      record.model,
  );
  if (direct) {
    return direct;
  }

  if (typeof record.requestedModel === 'string') {
    const req = asNonEmptyString(record.requestedModel);
    if (req) {
      return req;
    }
  } else if (isRecord(record.requestedModel)) {
    const alias = isRecord(record.requestedModel.modelOrAlias)
      ? record.requestedModel.modelOrAlias
      : undefined;
    const req = asNonEmptyString(
      record.requestedModel.modelDisplayName ??
        record.requestedModel.label ??
        record.requestedModel.model ??
        alias?.model,
    );
    if (req) {
      return req;
    }
  }

  for (const key of ['metadata', 'trajectoryMetadata', 'annotations']) {
    const nested = record[key];
    if (isRecord(nested)) {
      const nestedModel = asNonEmptyString(
        nested.modelLabel ??
          nested.modelName ??
          nested.modelDisplayName ??
          nested.model,
      );
      if (nestedModel) {
        return nestedModel;
      }
    }
  }

  return undefined;
}

function extractActiveChatFromGeneratorMetadata(
  record: UnknownRecord,
  nowMs?: number,
): ActiveChatContext | null {
  const rawGenMeta = record.generatorMetadata;
  if (!Array.isArray(rawGenMeta) || rawGenMeta.length === 0) {
    return null;
  }

  for (let i = rawGenMeta.length - 1; i >= 0; i -= 1) {
    const entry = rawGenMeta[i];
    if (!isRecord(entry) || !isRecord(entry.chatModel)) {
      continue;
    }
    const chatModel = entry.chatModel;
    const chatStart = isRecord(chatModel.chatStartMetadata)
      ? chatModel.chatStartMetadata
      : undefined;
    const ctxMeta =
      chatStart && isRecord(chatStart.contextWindowMetadata)
        ? chatStart.contextWindowMetadata
        : undefined;
    const tokenBreakdown =
      ctxMeta && isRecord(ctxMeta.tokenBreakdown)
        ? ctxMeta.tokenBreakdown
        : undefined;
    const usage = isRecord(chatModel.usage) ? chatModel.usage : undefined;

    let rawUsed = asFiniteNumber(
      ctxMeta?.estimatedTokensUsed ?? tokenBreakdown?.totalTokens,
    );
    const rawMax = asFiniteNumber(ctxMeta?.maxContextTokens);

    if (rawUsed === null && usage) {
      const totalTokens = asFiniteNumber(usage.totalTokens);
      if (totalTokens !== null) {
        rawUsed = totalTokens;
      } else {
        const inputTokens = asFiniteNumber(usage.inputTokens) ?? 0;
        const cacheReadTokens = asFiniteNumber(usage.cacheReadTokens) ?? 0;
        if (inputTokens > 0 || cacheReadTokens > 0) {
          rawUsed = inputTokens + cacheReadTokens;
        }
      }
    }

    if (rawUsed !== null && rawUsed >= 0 && rawMax !== null && rawMax > 0) {
      const usedTokens = Math.round(rawUsed);
      const maxTokens = Math.round(rawMax);
      const percentage = Math.min(
        100,
        Math.max(0, Math.round((usedTokens / maxTokens) * 1000) / 10),
      );
      const modelLabel =
        asNonEmptyString(chatModel.modelDisplayName ?? chatModel.model) ??
        extractModelLabelFromRecord(record);
      const annotations = isRecord(record.annotations)
        ? record.annotations
        : undefined;
      const title = asNonEmptyString(
        record.title ?? record.summary ?? annotations?.title,
      );
      const updatedAt =
        parseTimestampMs(
          record.lastModifiedTime ?? record.updatedAt ?? record.updateTime,
        ) ?? (nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : undefined);

      const context: ActiveChatContext = {
        usedTokens,
        maxTokens,
        percentage,
        formattedUsage: formatCompactTokens(usedTokens, maxTokens),
      };
      if (title) {
        context.title = title;
      }
      if (modelLabel) {
        context.modelLabel = modelLabel;
      }
      if (updatedAt !== undefined) {
        context.updatedAt = updatedAt;
      }
      return context;
    }
  }

  return null;
}

function extractActiveChatFromRecord(
  record: UnknownRecord,
  nowMs?: number,
): ActiveChatContext | null {
  const fromGenMeta = extractActiveChatFromGeneratorMetadata(record, nowMs);
  if (fromGenMeta !== null) {
    return fromGenMeta;
  }

  const sources: UnknownRecord[] = [record];
  for (const key of [
    'activeChat',
    'contextUsage',
    'tokenUsage',
    'usage',
    'context',
    'metadata',
  ]) {
    const nested = record[key];
    if (isRecord(nested)) {
      sources.push(nested);
    }
  }

  for (const src of sources) {
    const rawUsed = asFiniteNumber(
      src.usedTokens ??
        src.contextTokens ??
        src.usedContextTokens ??
        src.inputTokens ??
        src.promptTokens ??
        src.totalTokens ??
        src.tokensUsed,
    );
    const rawMax = asFiniteNumber(
      src.maxTokens ??
        src.contextWindowSize ??
        src.maxContextTokens ??
        src.tokenLimit ??
        src.contextLimit ??
        src.limit,
    );

    if (rawUsed !== null && rawUsed >= 0 && rawMax !== null && rawMax > 0) {
      const usedTokens = Math.round(rawUsed);
      const maxTokens = Math.round(rawMax);
      const percentage = Math.min(
        100,
        Math.max(0, Math.round((usedTokens / maxTokens) * 1000) / 10),
      );
      const formattedUsage =
        asNonEmptyString(src.formattedUsage) ??
        formatCompactTokens(usedTokens, maxTokens);
      const title = asNonEmptyString(
        src.title ?? record.title ?? record.summary ?? record.name,
      );
      const modelLabel = asNonEmptyString(
        src.modelLabel ??
          src.modelName ??
          src.model ??
          record.modelLabel ??
          record.modelName ??
          record.model,
      );
      const updatedAt =
        parseTimestampMs(
          src.updatedAt ??
            record.updatedAt ??
            record.lastModifiedTime ??
            record.updateTime,
        ) ?? (nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : undefined);

      const context: ActiveChatContext = {
        usedTokens,
        maxTokens,
        percentage,
        formattedUsage,
      };
      if (title) {
        context.title = title;
      }
      if (modelLabel) {
        context.modelLabel = modelLabel;
      }
      if (updatedAt !== undefined) {
        context.updatedAt = updatedAt;
      }
      return context;
    }
  }

  return null;
}

function collectTrajectoryCandidates(root: UnknownRecord): UnknownRecord[] {
  const candidates: UnknownRecord[] = [];

  const pushCollection = (collection: unknown): void => {
    if (Array.isArray(collection)) {
      for (const item of collection) {
        if (isRecord(item)) {
          candidates.push(item);
        }
      }
    } else if (isRecord(collection)) {
      for (const [key, value] of Object.entries(collection)) {
        if (isRecord(value)) {
          if (value.cascadeId === undefined && key.length > 0) {
            candidates.push({ ...value, cascadeId: key });
          } else {
            candidates.push(value);
          }
        }
      }
    }
  };

  for (const key of [
    'activeCascade',
    'activeTrajectory',
    'cascade',
    'trajectory',
  ]) {
    const item = root[key];
    if (isRecord(item)) {
      candidates.push(item);
    }
  }

  for (const key of [
    'trajectorySummaries',
    'trajectories',
    'cascades',
    'summaries',
  ]) {
    pushCollection(root[key]);
  }

  if (candidates.length === 0) {
    candidates.push(root);
  }

  return candidates;
}

function isSameServerConnection(
  a: ServerConnectionInfo,
  b: ServerConnectionInfo,
): boolean {
  return a.port === b.port && a.protocol === b.protocol && a.pid === b.pid;
}

function hasRecordCollectionEntries(collection: unknown): boolean {
  if (Array.isArray(collection)) {
    return collection.some((item) => isRecord(item));
  }
  if (isRecord(collection)) {
    return Object.values(collection).some((value) => isRecord(value));
  }
  return false;
}

function hasRealTrajectoryCandidates(raw: UnknownRecord): boolean {
  for (const key of [
    'activeCascade',
    'activeTrajectory',
    'cascade',
    'trajectory',
  ]) {
    if (isRecord(raw[key])) {
      return true;
    }
  }
  for (const key of [
    'trajectorySummaries',
    'trajectories',
    'cascades',
    'summaries',
  ]) {
    if (hasRecordCollectionEntries(raw[key])) {
      return true;
    }
  }
  return Boolean(asNonEmptyString(raw.cascadeId ?? raw.trajectoryId));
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

function candidateMatchesWorkspace(
  candidate: UnknownRecord,
  workspaceUris: readonly string[],
): boolean {
  if (workspaceUris.length === 0) {
    return false;
  }
  const normalizedTargets = workspaceUris.map(normalizeWorkspaceUri);
  const candidateUris: string[] = [];

  const pushWorkspaceEntries = (workspaces: unknown): void => {
    if (!Array.isArray(workspaces)) {
      return;
    }
    for (const ws of workspaces) {
      if (isRecord(ws)) {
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

  pushWorkspaceEntries(candidate.workspaces);
  pushUriArray(candidate.workspaceUris);
  if (isRecord(candidate.trajectoryMetadata)) {
    pushUriArray(candidate.trajectoryMetadata.workspaceUris);
    pushWorkspaceEntries(candidate.trajectoryMetadata.workspaces);
  }
  if (isRecord(candidate.metadata)) {
    pushUriArray(candidate.metadata.workspaceUris);
    pushWorkspaceEntries(candidate.metadata.workspaces);
  }

  for (const raw of candidateUris) {
    const norm = normalizeWorkspaceUri(raw);
    if (normalizedTargets.includes(norm)) {
      return true;
    }
  }
  return false;
}

export function scoreCandidate(
  candidate: UnknownRecord,
  workspaceUris: readonly string[] = [],
  nowMs: number = Date.now(),
): number {
  const state = mapRawStatusToAgentState(
    candidate.status ?? candidate.state ?? candidate.runStatus,
  );
  const ts =
    parseTimestampMs(
      candidate.lastModifiedTime ??
        candidate.updatedAt ??
        candidate.updateTime ??
        candidate.createdAt,
    ) ?? 0;
  const isRecentlyUpdated =
    ts > 0 && nowMs - ts <= RECENT_ACTIVE_BOOST_WINDOW_MS;

  let score = 0;
  if (
    workspaceUris.length > 0 &&
    candidateMatchesWorkspace(candidate, workspaceUris)
  ) {
    score += 100;
  }
  if (candidate.isActive === true && (isRecentlyUpdated || ts === 0)) {
    score += 40;
  }
  if (state === 'thinking' && isRecentlyUpdated) {
    score += 30;
  }
  return score * 1e15 + ts;
}

function extractRecordSources(record: UnknownRecord): UnknownRecord[] {
  const sources: UnknownRecord[] = [record];
  for (const key of ['metadata', 'trajectoryMetadata', 'annotations']) {
    const nested = record[key];
    if (isRecord(nested)) {
      sources.push(nested);
    }
  }
  return sources;
}

/**
 * Extracts an explicit parent/root cascade ID from a trajectory candidate or
 * its nested metadata, ignoring self-referential IDs.
 */
export function extractParentCascadeId(candidate: unknown): string | undefined {
  if (!isRecord(candidate)) {
    return undefined;
  }
  const selfId = asNonEmptyString(candidate.cascadeId ?? candidate.trajectoryId);
  for (const src of extractRecordSources(candidate)) {
    for (const field of [
      'parentCascadeId',
      'parentTrajectoryId',
      'rootCascadeId',
      'parentConversationId',
      'parentId',
    ]) {
      const value = asNonEmptyString(src[field]);
      if (value && value !== selfId) {
        return value;
      }
    }
  }
  return undefined;
}

function collectCascadeIdsFromValue(
  value: unknown,
  ids: Set<string>,
  excludeCascadeId?: string,
  parseJsonStrings = false,
  depth = 0,
): void {
  if (depth > 5 || value === null || value === undefined) {
    return;
  }
  if (typeof value === 'string') {
    if (!parseJsonStrings) {
      return;
    }
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        collectCascadeIdsFromValue(parsed, ids, excludeCascadeId, false, depth + 1);
      } catch {
        // Ignore malformed JSON strings.
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    const limit = Math.min(value.length, 50);
    for (let i = 0; i < limit; i += 1) {
      collectCascadeIdsFromValue(
        value[i],
        ids,
        excludeCascadeId,
        parseJsonStrings,
        depth + 1,
      );
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (
      key === 'cascadeId' ||
      key === 'conversationId' ||
      key === 'trajectoryId' ||
      key === 'childCascadeId' ||
      key === 'subagentCascadeId' ||
      key === 'childConversationId'
    ) {
      const id = asNonEmptyString(entry);
      if (id && id !== excludeCascadeId) {
        ids.add(id);
      }
      continue;
    }
    if (
      (key === 'cascadeIds' ||
        key === 'conversationIds' ||
        key === 'trajectoryIds') &&
      Array.isArray(entry)
    ) {
      for (const item of entry) {
        const id = asNonEmptyString(item);
        if (id && id !== excludeCascadeId) {
          ids.add(id);
        }
      }
      continue;
    }
    collectCascadeIdsFromValue(
      entry,
      ids,
      excludeCascadeId,
      parseJsonStrings,
      depth + 1,
    );
  }
}

/**
 * Extracts child cascade/conversation IDs referenced by `invoke_subagent` or
 * `swarm` tool steps on a root chat trajectory.
 */
export function extractReferencedSubagentIds(
  steps: unknown,
  excludeCascadeId?: string,
): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(steps)) {
    return ids;
  }

  for (const step of steps) {
    if (!isRecord(step)) {
      continue;
    }
    const toolCall =
      isRecord(step.metadata) && isRecord(step.metadata.toolCall)
        ? step.metadata.toolCall
        : undefined;
    const toolName = toolCall ? asNonEmptyString(toolCall.name) : undefined;
    const isSubagentTool = toolName === 'invoke_subagent' || toolName === 'swarm';

    if (isSubagentTool && toolCall) {
      collectCascadeIdsFromValue(
        toolCall.argumentsJson,
        ids,
        excludeCascadeId,
        true,
      );
      collectCascadeIdsFromValue(toolCall, ids, excludeCascadeId, false);
    }

    if (step.generic !== undefined) {
      collectCascadeIdsFromValue(
        step.generic,
        ids,
        excludeCascadeId,
        isSubagentTool,
      );
    }
    if (step.output !== undefined) {
      collectCascadeIdsFromValue(step.output, ids, excludeCascadeId, true);
    }
    if (step.result !== undefined) {
      collectCascadeIdsFromValue(step.result, ids, excludeCascadeId, true);
    }
  }

  return ids;
}

/**
 * Classifies whether a trajectory candidate represents a subagent/worker rather
 * than a root chat conversation.
 */
export function isSubagentCandidate(
  candidate: unknown,
  referencedSubagentIds?: ReadonlySet<string>,
): boolean {
  if (!isRecord(candidate)) {
    return false;
  }

  const cascadeId = asNonEmptyString(
    candidate.cascadeId ?? candidate.trajectoryId,
  );
  if (cascadeId && referencedSubagentIds?.has(cascadeId)) {
    return true;
  }

  if (extractParentCascadeId(candidate) !== undefined) {
    return true;
  }

  for (const src of extractRecordSources(candidate)) {
    if (src.isSubagent === true || src.isWorker === true) {
      return true;
    }
    if (asNonEmptyString(src.spawnedBy ?? src.delegatedBy) !== undefined) {
      return true;
    }
    for (const field of [
      'agentType',
      'trajectoryType',
      'kind',
      'role',
      'type',
    ]) {
      const value = asNonEmptyString(src[field]);
      if (value) {
        const lower = value.toLowerCase();
        if (lower.includes('subagent') || lower.includes('worker')) {
          return true;
        }
      }
    }
  }

  return false;
}

function selectPrimaryCandidate(
  payload: UnknownRecord,
  workspaceUris: readonly string[] = [],
  referencedSubagentIds?: ReadonlySet<string>,
  currentWorkspaceOnly = false,
  nowMs: number = Date.now(),
  pinnedCascadeId: string | null = null,
): { primary: UnknownRecord | undefined; pinnedMatched: boolean } {
  const candidates = collectTrajectoryCandidates(payload);
  const enforceWorkspaceFilter =
    currentWorkspaceOnly && workspaceUris.length > 0;
  const scopedCandidates = enforceWorkspaceFilter
    ? candidates.filter((candidate) =>
        candidateMatchesWorkspace(candidate, workspaceUris),
      )
    : candidates;

  if (scopedCandidates.length === 0) {
    return { primary: undefined, pinnedMatched: false };
  }

  const nonSubagents = scopedCandidates.filter(
    (candidate) => !isSubagentCandidate(candidate, referencedSubagentIds),
  );
  const pool = nonSubagents.length > 0 ? nonSubagents : scopedCandidates;

  const normalizedPin = asNonEmptyString(pinnedCascadeId);
  if (normalizedPin) {
    const pinnedCandidate = pool.find(
      (candidate) =>
        asNonEmptyString(candidate.cascadeId ?? candidate.trajectoryId) ===
        normalizedPin,
    );
    if (pinnedCandidate) {
      return { primary: pinnedCandidate, pinnedMatched: true };
    }
  }

  let primary = pool[0];
  let bestScore = -1;
  for (const candidate of pool) {
    const score = scoreCandidate(candidate, workspaceUris, nowMs);
    if (score > bestScore) {
      bestScore = score;
      primary = candidate;
    }
  }
  return { primary, pinnedMatched: false };
}

/**
 * Extracts bounded root-chat summaries from a cascade/trajectory payload,
 * excluding subagents and enforcing workspace scoping when active.
 */
export function extractRecentChats(
  payload: unknown,
  workspaceUris: readonly string[] = [],
  referencedSubagentIds?: ReadonlySet<string>,
  currentWorkspaceOnly = false,
): RecentChatSummary[] {
  if (!isRecord(payload)) {
    return [];
  }

  const candidates = collectTrajectoryCandidates(payload);
  const enforceWorkspaceFilter =
    currentWorkspaceOnly && workspaceUris.length > 0;
  const scopedCandidates = enforceWorkspaceFilter
    ? candidates.filter((candidate) =>
        candidateMatchesWorkspace(candidate, workspaceUris),
      )
    : candidates;

  const deduped = new Map<string, RecentChatSummary>();

  for (const candidate of scopedCandidates) {
    if (isSubagentCandidate(candidate, referencedSubagentIds)) {
      continue;
    }
    const cascadeId = asNonEmptyString(
      candidate.cascadeId ?? candidate.trajectoryId,
    );
    if (!cascadeId) {
      continue;
    }
    const parsedUpdatedAt = parseTimestampMs(
      candidate.lastModifiedTime ??
        candidate.updatedAt ??
        candidate.updateTime ??
        candidate.createdAt,
    );
    const updatedAt =
      parsedUpdatedAt !== undefined && Number.isFinite(parsedUpdatedAt)
        ? Math.max(0, parsedUpdatedAt)
        : 0;
    const status = inferCandidateStatus(candidate);
    const matchesWorkspace = candidateMatchesWorkspace(candidate, workspaceUris);
    const rawTitle =
      asNonEmptyString(candidate.summary ?? candidate.title ?? candidate.name) ??
      cascadeId.slice(0, 8);
    const title = truncateLabel(rawTitle, 64);

    const summary: RecentChatSummary = {
      cascadeId,
      title,
      status,
      updatedAt,
      matchesWorkspace,
    };

    const existing = deduped.get(cascadeId);
    if (!existing || summary.updatedAt > existing.updatedAt) {
      deduped.set(cascadeId, summary);
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) {
        return b.updatedAt - a.updatedAt;
      }
      return a.cascadeId < b.cascadeId ? -1 : a.cascadeId > b.cascadeId ? 1 : 0;
    })
    .slice(0, MAX_RECENT_CHATS);
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  for (const entry of value) {
    const label = extractStepLabel(entry);
    if (label && !result.includes(label)) {
      result.push(label);
    }
  }
  return result;
}

/**
 * Resiliently parses common cascade/trajectory RPC payload shapes into a normalized
 * `ActivitySignalSnapshot`, returning `null` for malformed or empty payloads.
 */
export function parseCascadeActivityPayload(
  payload: unknown,
  nowMs?: number,
  workspaceUris: readonly string[] = [],
  referencedSubagentIds?: ReadonlySet<string>,
  currentWorkspaceOnly = false,
  pinnedCascadeId: string | null = null,
): ActivitySignalSnapshot | null {
  if (!isRecord(payload)) {
    return null;
  }

  const enforceWorkspaceFilter =
    currentWorkspaceOnly && workspaceUris.length > 0;
  const { primary } = selectPrimaryCandidate(
    payload,
    workspaceUris,
    referencedSubagentIds,
    currentWorkspaceOnly,
    nowMs ?? Date.now(),
    pinnedCascadeId,
  );

  if (!primary) {
    if (enforceWorkspaceFilter) {
      return {
        agentState: 'idle',
        activeChat: null,
        subagents: [],
        recentChats: [],
        pinnedCascadeId: null,
        matchesWorkspace: false,
        clearWorkspaceFeed: true,
      };
    }
    return null;
  }

  let agentState =
    mapRawStatusToAgentState(
      primary.status ??
        primary.state ??
        primary.runStatus ??
        payload.status ??
        payload.state ??
        payload.runStatus,
    );

  let activeStepLabel =
    extractStepLabel(primary.activeStepLabel, 'thinking') ??
    extractStepLabel(primary.currentStepLabel, 'thinking') ??
    extractStepLabel(primary.activeStep, 'thinking') ??
    extractStepLabel(primary.currentStep, 'thinking') ??
    extractStepLabel(primary.stepLabel, 'thinking') ??
    extractStepLabel(primary.statusMessage, 'thinking') ??
    extractStepLabel(payload.activeStepLabel, 'thinking') ??
    extractStepLabel(payload.currentStepLabel, 'thinking') ??
    extractStepLabel(payload.activeStep, 'thinking') ??
    extractStepLabel(payload.currentStep, 'thinking');

  const completedStepLabels = extractStringArray(
    primary.completedStepLabels ?? payload.completedStepLabels,
  );
  const completedSteps: CompletedStepSignal[] = [];
  const warningMessages = extractStringArray(
    primary.warningMessages ??
      primary.warnings ??
      payload.warningMessages ??
      payload.warnings,
  );

  const rawSteps = Array.isArray(primary.steps)
    ? primary.steps
    : Array.isArray(payload.steps)
      ? payload.steps
      : undefined;

  if (rawSteps) {
    const MAX_TAIL_COMPLETED = 12;
    for (let i = rawSteps.length - 1; i >= 0; i -= 1) {
      const step = rawSteps[i];
      if (!isRecord(step)) {
        continue;
      }
      const stepState = mapRawStatusToAgentState(step.status ?? step.state);
      const label = extractStepLabel(step, stepState);
      const timestamp = extractStepTimestampMs(step);

      if (isWaitingForUserStep(step, stepState)) {
        const prevAgentState = agentState;
        agentState = 'waiting_for_input';
        if (
          !activeStepLabel ||
          (prevAgentState !== 'waiting_for_input' && label)
        ) {
          activeStepLabel = label ?? 'Waiting for your input...';
        }
      } else if (stepState === 'thinking') {
        if (!agentState || agentState === 'idle') {
          agentState = 'thinking';
        }
        if (!activeStepLabel && label) {
          activeStepLabel = label;
        }
      } else if (stepState === 'idle' && label) {
        if (
          completedSteps.length < MAX_TAIL_COMPLETED &&
          !completedStepLabels.includes(label)
        ) {
          completedStepLabels.unshift(label);
          completedSteps.unshift({ label, timestamp });
        }
      }
    }
  }

  if (!activeStepLabel && agentState === 'thinking') {
    activeStepLabel = extractStepLabel(primary.summary ?? primary.title);
  }
  if (!activeStepLabel && agentState === 'waiting_for_input') {
    activeStepLabel = 'Waiting for your input...';
  }

  const cascadeId = asNonEmptyString(
    primary.cascadeId ??
      primary.trajectoryId ??
      payload.cascadeId ??
      payload.trajectoryId,
  );
  const matchesWorkspace = candidateMatchesWorkspace(primary, workspaceUris);

  let activeChat =
    extractActiveChatFromRecord(primary, nowMs) ??
    extractActiveChatFromRecord(payload, nowMs);
  if (activeChat !== null) {
    if (cascadeId) {
      activeChat.cascadeId = cascadeId;
    }
    activeChat.matchesWorkspace = matchesWorkspace;
  } else if (cascadeId) {
    const annotations = isRecord(primary.annotations)
      ? primary.annotations
      : undefined;
    const title = asNonEmptyString(
      primary.summary ??
        primary.title ??
        primary.name ??
        annotations?.title ??
        payload.summary ??
        payload.title ??
        payload.name,
    );
    const modelLabel =
      extractModelLabelFromRecord(primary) ??
      extractModelLabelFromRecord(payload);
    const updatedAt =
      parseTimestampMs(
        primary.lastModifiedTime ??
          primary.updatedAt ??
          primary.updateTime ??
          primary.createdAt ??
          payload.lastModifiedTime ??
          payload.updatedAt ??
          payload.updateTime,
      ) ?? (nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : undefined);

    activeChat = {
      usedTokens: 0,
      maxTokens: 0,
      percentage: 0,
      formattedUsage: '—',
      cascadeId,
      matchesWorkspace,
    };
    if (title) {
      activeChat.title = title;
    }
    if (modelLabel) {
      activeChat.modelLabel = modelLabel;
    }
    if (updatedAt !== undefined) {
      activeChat.updatedAt = updatedAt;
    }
  }

  const hasSignal =
    agentState !== undefined ||
    activeStepLabel !== undefined ||
    completedStepLabels.length > 0 ||
    completedSteps.length > 0 ||
    warningMessages.length > 0 ||
    activeChat !== null;

  if (!hasSignal) {
    return null;
  }

  const snapshot: ActivitySignalSnapshot = {};
  if (agentState !== undefined) {
    snapshot.agentState = agentState;
  }
  if (activeStepLabel !== undefined) {
    snapshot.activeStepLabel = activeStepLabel;
  }
  if (completedStepLabels.length > 0) {
    snapshot.completedStepLabels = completedStepLabels;
  }
  if (completedSteps.some((step) => step.timestamp !== undefined)) {
    snapshot.completedSteps = completedSteps;
  }
  if (warningMessages.length > 0) {
    snapshot.warningMessages = warningMessages;
  }
  if (activeChat !== null) {
    snapshot.activeChat = activeChat;
  }
  if (cascadeId) {
    snapshot.cascadeId = cascadeId;
  }
  snapshot.matchesWorkspace = matchesWorkspace;
  return snapshot;
}

function areRecentChatsEqual(
  a: readonly RecentChatSummary[],
  b: readonly RecentChatSummary[],
): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i];
    const cb = b[i];
    if (
      ca.cascadeId !== cb.cascadeId ||
      ca.title !== cb.title ||
      ca.status !== cb.status ||
      ca.updatedAt !== cb.updatedAt ||
      ca.matchesWorkspace !== cb.matchesWorkspace
    ) {
      return false;
    }
  }
  return true;
}

function areActiveChatsEqual(
  a: ActiveChatContext | null,
  b: ActiveChatContext | null,
): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return (
    a.usedTokens === b.usedTokens &&
    a.maxTokens === b.maxTokens &&
    a.percentage === b.percentage &&
    a.formattedUsage === b.formattedUsage &&
    a.title === b.title &&
    a.modelLabel === b.modelLabel &&
    a.cascadeId === b.cascadeId &&
    a.matchesWorkspace === b.matchesWorkspace
  );
}

function subagentStatusRank(status: AgentActivityState): number {
  if (status === 'thinking') {
    return 0;
  }
  if (status === 'waiting_for_input') {
    return 1;
  }
  return 2;
}

function isActiveSubagent(sub: SubagentActivitySummary): boolean {
  return sub.status === 'thinking' || sub.status === 'waiting_for_input';
}

function sortAndCapSubagents(
  subagents: readonly SubagentActivitySummary[],
): SubagentActivitySummary[] {
  const deduped = new Map<string, SubagentActivitySummary>();
  for (const sub of subagents) {
    if (!sub.cascadeId) {
      continue;
    }
    const existing = deduped.get(sub.cascadeId);
    if (!existing) {
      deduped.set(sub.cascadeId, sub);
    } else {
      const existingRank = subagentStatusRank(existing.status);
      const nextRank = subagentStatusRank(sub.status);
      if (
        nextRank < existingRank ||
        (nextRank === existingRank && sub.updatedAt > existing.updatedAt)
      ) {
        deduped.set(sub.cascadeId, sub);
      }
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => {
      const rankDiff = subagentStatusRank(a.status) - subagentStatusRank(b.status);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return b.updatedAt - a.updatedAt;
    })
    .slice(0, MAX_SUBAGENTS)
    .map((sub) => ({
      ...sub,
      activities: sub.activities.slice(0, MAX_SUBAGENT_ACTIVITIES).map((item) => ({
        ...item,
      })),
    }));
}

function areSubagentsEqual(
  a: readonly SubagentActivitySummary[],
  b: readonly SubagentActivitySummary[],
): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    const sa = a[i];
    const sb = b[i];
    if (
      sa.id !== sb.id ||
      sa.cascadeId !== sb.cascadeId ||
      sa.parentCascadeId !== sb.parentCascadeId ||
      sa.role !== sb.role ||
      sa.title !== sb.title ||
      sa.modelLabel !== sb.modelLabel ||
      sa.status !== sb.status ||
      sa.currentStep !== sb.currentStep ||
      sa.updatedAt !== sb.updatedAt ||
      sa.matchesWorkspace !== sb.matchesWorkspace ||
      sa.activities.length !== sb.activities.length
    ) {
      return false;
    }
    for (let j = 0; j < sa.activities.length; j += 1) {
      const aa = sa.activities[j];
      const ab = sb.activities[j];
      if (
        aa.kind !== ab.kind ||
        aa.message !== ab.message ||
        aa.timestamp !== ab.timestamp ||
        aa.cascadeId !== ab.cascadeId ||
        aa.matchesWorkspace !== ab.matchesWorkspace
      ) {
        return false;
      }
    }
  }
  return true;
}

function extractSubagentRole(record: UnknownRecord): string {
  const metadata = isRecord(record.metadata) ? record.metadata : undefined;
  const trajectoryMetadata = isRecord(record.trajectoryMetadata)
    ? record.trajectoryMetadata
    : undefined;
  const annotations = isRecord(record.annotations) ? record.annotations : undefined;

  const rawRole = asNonEmptyString(
    record.role ??
      record.subagentRole ??
      record.agentName ??
      metadata?.role ??
      metadata?.subagentRole ??
      trajectoryMetadata?.role ??
      annotations?.role ??
      record.title ??
      record.summary,
  );
  return truncateLabel(rawRole ?? 'Subagent', MAX_SUBAGENT_ROLE_LEN);
}

function extractSubagentTitle(
  record: UnknownRecord,
  role: string,
): string | undefined {
  const annotations = isRecord(record.annotations)
    ? record.annotations
    : undefined;
  const rawTitle =
    asNonEmptyString(record.title) ??
    asNonEmptyString(record.summary) ??
    asNonEmptyString(annotations?.title);
  if (!rawTitle) {
    return undefined;
  }
  const title = truncateLabel(rawTitle, MAX_SUBAGENT_TITLE_LEN);
  if (!title || title.toLowerCase() === role.trim().toLowerCase()) {
    return undefined;
  }
  return title;
}

function extractCandidateActiveStepLabel(record: UnknownRecord): string | undefined {
  return (
    extractStepLabel(record.activeStepLabel, 'thinking') ??
    extractStepLabel(record.currentStepLabel, 'thinking') ??
    extractStepLabel(record.activeStep, 'thinking') ??
    extractStepLabel(record.currentStep, 'thinking') ??
    extractStepLabel(record.stepLabel, 'thinking') ??
    extractStepLabel(record.statusMessage, 'thinking')
  );
}

function inferCandidateStatus(record: UnknownRecord): AgentActivityState {
  let status =
    mapRawStatusToAgentState(
      record.status ?? record.state ?? record.runStatus,
    ) ?? 'idle';

  if (Array.isArray(record.steps)) {
    for (let i = record.steps.length - 1; i >= 0; i -= 1) {
      const step = record.steps[i];
      if (!isRecord(step)) {
        continue;
      }
      const stepState = mapRawStatusToAgentState(step.status ?? step.state);
      if (isWaitingForUserStep(step, stepState)) {
        return 'waiting_for_input';
      }
      if (stepState === 'thinking') {
        if (status === 'idle') {
          status = 'thinking';
        }
      }
    }
  }

  return status;
}

function buildSubagentSummary(
  record: UnknownRecord,
  cascadeId: string,
  parentCascadeId: string | undefined,
  workspaceUris: readonly string[],
  nowMs: number,
): SubagentActivitySummary {
  const status = inferCandidateStatus(record);
  const updatedAt =
    parseTimestampMs(
      record.lastModifiedTime ??
        record.updatedAt ??
        record.updateTime ??
        record.createdAt,
    ) ?? nowMs;
  const matchesWorkspace = candidateMatchesWorkspace(record, workspaceUris);
  const role = extractSubagentRole(record);
  const modelLabel = extractModelLabelFromRecord(record);
  const title = extractSubagentTitle(record, role);

  const activities: ActivityItem[] = [];
  let activeStepFromSteps: string | undefined;
  let latestStepLabel: string | undefined;

  if (Array.isArray(record.steps)) {
    for (let i = record.steps.length - 1; i >= 0; i -= 1) {
      const step = record.steps[i];
      if (!isRecord(step)) {
        continue;
      }
      const rawStepState = mapRawStatusToAgentState(step.status ?? step.state);
      const stepState = isWaitingForUserStep(step, rawStepState)
        ? 'waiting_for_input'
        : rawStepState;
      const label = extractStepLabel(step, stepState);
      if (!label) {
        continue;
      }
      if (!latestStepLabel) {
        latestStepLabel = label;
      }
      if (
        (stepState === 'thinking' || stepState === 'waiting_for_input') &&
        !activeStepFromSteps
      ) {
        activeStepFromSteps = label;
      }
      if (activities.length < MAX_SUBAGENT_ACTIVITIES) {
        const kind: ActivityItemKind =
          stepState === 'thinking'
            ? 'thinking'
            : stepState === 'waiting_for_input'
              ? 'warning'
              : 'completed';
        const timestamp = extractStepTimestampMs(step) ?? updatedAt;
        activities.push({
          id: `subagent-${cascadeId}-${i}-${timestamp}`,
          kind,
          message: label,
          timestamp,
          cascadeId,
          matchesWorkspace,
        });
      }
    }
  }

  const explicitActiveStep = extractCandidateActiveStepLabel(record);
  let currentStep: string | undefined;
  if (status === 'thinking' || status === 'waiting_for_input') {
    currentStep =
      explicitActiveStep ??
      activeStepFromSteps ??
      (status === 'thinking'
        ? extractStepLabel(record.summary ?? record.title) ?? 'Thinking...'
        : latestStepLabel);

    if (currentStep && activities[0]?.message !== currentStep) {
      activities.unshift({
        id: `subagent-${cascadeId}-active-${updatedAt}`,
        kind: status === 'thinking' ? 'thinking' : 'warning',
        message: currentStep,
        timestamp: updatedAt,
        cascadeId,
        matchesWorkspace,
      });
      if (activities.length > MAX_SUBAGENT_ACTIVITIES) {
        activities.length = MAX_SUBAGENT_ACTIVITIES;
      }
    }
  } else {
    currentStep = explicitActiveStep ?? latestStepLabel;
  }

  const summary: SubagentActivitySummary = {
    id: cascadeId,
    cascadeId,
    role,
    status,
    updatedAt,
    matchesWorkspace,
    activities,
  };
  if (parentCascadeId) {
    summary.parentCascadeId = parentCascadeId;
  }
  if (title) {
    summary.title = title;
  }
  if (modelLabel) {
    summary.modelLabel = modelLabel;
  }
  if (currentStep) {
    summary.currentStep = currentStep;
  }
  return summary;
}

function mergeTrajectoryDetail(
  summaryRecord: UnknownRecord,
  detailPayload: UnknownRecord,
  cascadeId: string,
): UnknownRecord {
  const innerTrajectory = isRecord(detailPayload.trajectory)
    ? detailPayload.trajectory
    : detailPayload;
  const summaryWorkspaces =
    Array.isArray(summaryRecord.workspaces) &&
    summaryRecord.workspaces.length > 0
      ? summaryRecord.workspaces
      : undefined;
  return {
    ...summaryRecord,
    ...innerTrajectory,
    cascadeId:
      summaryRecord.cascadeId ?? innerTrajectory.cascadeId ?? cascadeId,
    workspaces:
      summaryWorkspaces ??
      innerTrajectory.workspaces ??
      summaryRecord.workspaces,
    trajectoryMetadata:
      summaryRecord.trajectoryMetadata ?? innerTrajectory.trajectoryMetadata,
    metadata: summaryRecord.metadata ?? innerTrajectory.metadata,
    steps:
      innerTrajectory.steps ?? detailPayload.steps ?? summaryRecord.steps,
    generatorMetadata:
      innerTrajectory.generatorMetadata ??
      detailPayload.generatorMetadata ??
      summaryRecord.generatorMetadata,
    status:
      detailPayload.status ?? innerTrajectory.status ?? summaryRecord.status,
    summary: summaryRecord.summary ?? innerTrajectory.summary,
    annotations: summaryRecord.annotations ?? innerTrajectory.annotations,
    lastModifiedTime:
      summaryRecord.lastModifiedTime ?? innerTrajectory.lastModifiedTime,
  };
}

/**
 * Monitors local Antigravity server status and read-only session metadata to
 * stream bounded activity feed items, active chat context usage, and debounced
 * `taskCompleted` transition events.
 */
export class ActivityListener {
  private readonly client?: ActivityListenerOptions['client'];
  private readonly pollIntervalMs: number;
  private readonly maxItems: number;
  private readonly minThinkingDurationMs: number;
  private readonly completionCooldownMs: number;
  private readonly multiInstanceFailoverCooldownMs: number;
  private readonly now: () => number;
  private readonly brainRootDir: string | null;
  private readonly getWorkspaceUris?: () => string[];
  private readonly readLocalState?: () => Promise<ActivitySignalSnapshot | null>;
  private readonly onUpdateCallback?: (update: ActivityUpdate) => void;
  private readonly onDebugLog?: (message: string) => void;
  private readonly taskCompletedListeners = new Set<
    (event: TaskCompletedEvent) => void
  >();
  private hasLoggedBrainFallback = false;

  private agentState: AgentActivityState = 'idle';
  private connectionStatus: ConnectionStatus = 'disconnected';
  private hasConnectedOnce = false;
  private cachedConnection: ServerConnectionInfo | null = null;
  private activities: ActivityItem[] = [];
  private activeChat: ActiveChatContext | null = null;

  private thinkingStartedAt: number | null = null;
  private lastCompletedEmittedAt: number | null = null;
  private lastThinkingMessage: string | undefined;
  private lastObservedBrainMtimeMs = 0;
  private activeBrainSession = false;
  private seenCompletedSteps = new Set<string>();
  private hasSeededCompletedSteps = false;
  private activeRootCascadeId: string | null = null;
  private subagents: SubagentActivitySummary[] = [];
  private recentChats: RecentChatSummary[] = [];
  private pinnedCascadeId: string | null = null;
  private updateSeq = 0;
  private subagentDetailCache = new Map<
    string,
    { fetchKey: string; summary: SubagentActivitySummary }
  >();
  private subagentTrackers = new Map<
    string,
    {
      state: AgentActivityState;
      thinkingStartedAt: number | null;
      lastThinkingMessage?: string;
      lastCompletedEmittedAt: number | null;
    }
  >();
  private lastRootReferencedSubagentIds = new Set<string>();
  private lastTrajectoryFetchKey: string | null = null;
  private lastTrajectorySnapshot: ActivitySignalSnapshot | null = null;
  private lastMultiInstanceFailoverAt: number | null = null;
  private pendingServerRediscover = false;
  private currentWorkspaceOnly: boolean;
  private itemSeq = 0;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private activeAbortController: AbortController | null = null;
  private inFlightRefresh: Promise<void> | null = null;
  private running = false;
  private disposed = false;

  public constructor(options: ActivityListenerOptions = {}) {
    this.client = options.client;
    this.pollIntervalMs =
      options.pollIntervalMs !== undefined &&
      Number.isFinite(options.pollIntervalMs) &&
      options.pollIntervalMs > 0
        ? options.pollIntervalMs
        : DEFAULT_ACTIVITY_POLL_MS;
    this.maxItems =
      options.maxItems !== undefined &&
      Number.isFinite(options.maxItems) &&
      options.maxItems >= 1
        ? Math.floor(options.maxItems)
        : MAX_ACTIVITY_ITEMS;
    this.minThinkingDurationMs =
      options.minThinkingDurationMs !== undefined &&
      Number.isFinite(options.minThinkingDurationMs) &&
      options.minThinkingDurationMs >= 0
        ? options.minThinkingDurationMs
        : DEFAULT_MIN_THINKING_MS;
    this.completionCooldownMs =
      options.completionCooldownMs !== undefined &&
      Number.isFinite(options.completionCooldownMs) &&
      options.completionCooldownMs >= 0
        ? options.completionCooldownMs
        : DEFAULT_COMPLETION_COOLDOWN_MS;
    this.multiInstanceFailoverCooldownMs =
      options.multiInstanceFailoverCooldownMs !== undefined &&
      Number.isFinite(options.multiInstanceFailoverCooldownMs) &&
      options.multiInstanceFailoverCooldownMs >= 0
        ? options.multiInstanceFailoverCooldownMs
        : MULTI_INSTANCE_FAILOVER_COOLDOWN_MS;
    this.now = options.now ?? (() => Date.now());
    this.brainRootDir =
      options.brainRootDir === undefined
        ? path.join(os.homedir(), '.gemini', 'antigravity', 'brain')
        : options.brainRootDir;
    this.getWorkspaceUris = options.getWorkspaceUris;
    this.currentWorkspaceOnly = options.currentWorkspaceOnly ?? true;
    this.readLocalState = options.readLocalState;
    this.onUpdateCallback = options.onUpdate;
    this.onDebugLog = options.onDebugLog;
    if (options.onTaskCompleted) {
      this.taskCompletedListeners.add(options.onTaskCompleted);
    }
  }

  private logDebug(message: string): void {
    try {
      this.onDebugLog?.(message);
    } catch {
      // Ignore debug logger errors.
    }
  }

  private shouldEnforceWorkspaceFilter(
    workspaceUris: readonly string[],
  ): boolean {
    return this.currentWorkspaceOnly && workspaceUris.length > 0;
  }

  public isCurrentWorkspaceOnly(): boolean {
    return this.currentWorkspaceOnly;
  }

  public setCurrentWorkspaceOnly(enabled: boolean): void {
    if (this.disposed || this.currentWorkspaceOnly === enabled) {
      return;
    }
    this.currentWorkspaceOnly = enabled;

    this.lastTrajectoryFetchKey = null;
    this.lastTrajectorySnapshot = null;
    this.lastRootReferencedSubagentIds.clear();
    this.subagentDetailCache.clear();
    this.lastMultiInstanceFailoverAt = null;

    this.thinkingStartedAt = null;
    this.lastThinkingMessage = undefined;
    this.subagentTrackers.clear();
    this.seenCompletedSteps.clear();
    this.hasSeededCompletedSteps = false;
    this.activeBrainSession = false;

    const workspaceUris = this.getWorkspaceUris?.() ?? [];
    if (this.shouldEnforceWorkspaceFilter(workspaceUris)) {
      this.activities = [];
      this.activeChat = null;
      this.subagents = [];
      this.recentChats = [];
      this.pinnedCascadeId = null;
      this.activeRootCascadeId = null;
      if (this.agentState !== 'disconnected') {
        this.agentState = 'idle';
      }
      this.emitUpdate();
    }

    if (this.running || this.connectionStatus === 'connected') {
      this.activeAbortController?.abort();
      this.activeAbortController = null;
      this.inFlightRefresh = null;
      void this.refresh();
    }
  }

  public handleWorkspaceFoldersChanged(): void {
    if (this.disposed) {
      return;
    }

    this.lastTrajectoryFetchKey = null;
    this.lastTrajectorySnapshot = null;
    this.lastRootReferencedSubagentIds.clear();
    this.subagentDetailCache.clear();
    this.lastMultiInstanceFailoverAt = null;

    this.thinkingStartedAt = null;
    this.lastThinkingMessage = undefined;
    this.subagentTrackers.clear();
    this.activeBrainSession = false;

    const workspaceUris = this.getWorkspaceUris?.() ?? [];
    if (this.shouldEnforceWorkspaceFilter(workspaceUris)) {
      this.activities = [];
      this.activeChat = null;
      this.subagents = [];
      this.recentChats = [];
      this.pinnedCascadeId = null;
      this.activeRootCascadeId = null;
      this.seenCompletedSteps.clear();
      this.hasSeededCompletedSteps = false;
      if (this.agentState !== 'disconnected') {
        this.agentState = 'idle';
      }
      this.emitUpdate();
    }

    if (this.running || this.connectionStatus === 'connected') {
      this.activeAbortController?.abort();
      this.activeAbortController = null;
      this.inFlightRefresh = null;
      void this.refresh();
    }
  }

  public onTaskCompleted(
    listener: (event: TaskCompletedEvent) => void,
  ): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.taskCompletedListeners.add(listener);
    return () => {
      this.taskCompletedListeners.delete(listener);
    };
  }

  public getPinnedCascadeId(): string | null {
    return this.pinnedCascadeId;
  }

  public getState(): ActivityUpdate {
    return {
      agentStatus: this.agentState,
      activities: this.activities.map((item) => ({ ...item })),
      activeChat: this.activeChat ? { ...this.activeChat } : null,
      subagents: this.subagents.map((sub) => ({
        ...sub,
        activities: sub.activities.map((item) => ({ ...item })),
      })),
      recentChats: this.recentChats.map((chat) => ({ ...chat })),
      pinnedCascadeId: this.pinnedCascadeId,
    };
  }

  public getWorkspaceMatchedCascadeIds(): ReadonlySet<string> {
    const ids = new Set<string>();
    if (
      this.activeChat?.matchesWorkspace === true &&
      typeof this.activeChat.cascadeId === 'string' &&
      this.activeChat.cascadeId.trim().length > 0
    ) {
      ids.add(this.activeChat.cascadeId.trim());
    }
    for (const item of this.activities) {
      if (
        item.matchesWorkspace === true &&
        typeof item.cascadeId === 'string' &&
        item.cascadeId.trim().length > 0
      ) {
        ids.add(item.cascadeId.trim());
      }
    }
    for (const sub of this.subagents) {
      if (
        sub.matchesWorkspace === true &&
        typeof sub.cascadeId === 'string' &&
        sub.cascadeId.trim().length > 0
      ) {
        ids.add(sub.cascadeId.trim());
      }
    }
    return ids;
  }

  public start(): void {
    if (this.disposed || this.running) {
      return;
    }
    this.running = true;
    void this.refresh();
  }

  private clearTrajectoryCaches(): void {
    this.lastTrajectoryFetchKey = null;
    this.lastTrajectorySnapshot = null;
    this.lastRootReferencedSubagentIds.clear();
    this.subagentDetailCache.clear();
  }

  public stop(): void {
    this.running = false;
    this.pendingServerRediscover = false;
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
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    this.clearTimer();

    const promise = this.executeRefresh().finally(() => {
      if (this.inFlightRefresh === promise) {
        this.inFlightRefresh = null;
      }
    });

    this.inFlightRefresh = promise;
    return promise;
  }

  /**
   * Manually selects or unpins (`null`) the active root chat, resetting
   * transition state so switching chats never emits false task-completed alerts.
   */
  public async selectChat(cascadeId: string | null): Promise<void> {
    if (this.disposed) {
      return;
    }
    const prevPin = this.pinnedCascadeId;
    const prevAgentState = this.agentState;
    const prevActiveChat = this.activeChat;

    let nextPin: string | null = null;
    if (cascadeId !== null) {
      if (typeof cascadeId !== 'string' || hasControlCharacters(cascadeId)) {
        return;
      }
      const candidatePin = asNonEmptyString(cascadeId);
      if (!candidatePin || candidatePin.length > 256) {
        return;
      }
      const enforceWorkspaceFilter = this.shouldEnforceWorkspaceFilter(
        this.getWorkspaceUris?.() ?? [],
      );
      const matchedRecent = this.recentChats.find(
        (chat) => chat.cascadeId === candidatePin,
      );
      if (
        !matchedRecent ||
        (enforceWorkspaceFilter && matchedRecent.matchesWorkspace !== true)
      ) {
        return;
      }
      nextPin = candidatePin;
    }

    this.pinnedCascadeId = nextPin;

    this.lastTrajectoryFetchKey = null;
    this.lastTrajectorySnapshot = null;
    this.lastRootReferencedSubagentIds.clear();
    this.subagentDetailCache.clear();
    this.thinkingStartedAt = null;
    this.lastThinkingMessage = undefined;
    if (this.agentState !== 'disconnected') {
      this.agentState = 'idle';
    }
    this.finalizeActiveThinkingItems('info');
    this.seenCompletedSteps.clear();
    this.hasSeededCompletedSteps = false;
    this.activeChat = null;
    this.subagentTrackers.clear();
    this.activeBrainSession = false;

    let emittedImmediately = false;
    if (this.connectionStatus !== 'connected' || !this.client) {
      this.emitUpdate();
      emittedImmediately = true;
    }

    if (
      this.running ||
      this.connectionStatus === 'connected' ||
      this.client !== undefined ||
      this.readLocalState !== undefined
    ) {
      this.activeAbortController?.abort();
      this.activeAbortController = null;
      this.inFlightRefresh = null;

      const seqBeforeRefresh = this.updateSeq;
      await this.refresh();
      if (
        !this.disposed &&
        !emittedImmediately &&
        (this.pinnedCascadeId !== prevPin ||
          this.agentState !== prevAgentState ||
          !areActiveChatsEqual(prevActiveChat, this.activeChat)) &&
        this.updateSeq === seqBeforeRefresh
      ) {
        this.emitUpdate();
      }
    }
  }

  /**
   * Invalidates cached trajectory snapshots and immediately triggers a fresh
   * poll, optionally clearing the manual chat pin first.
   */
  public async forceRefresh(options?: { clearPin?: boolean }): Promise<void> {
    if (this.disposed) {
      return;
    }
    const prevPin = this.pinnedCascadeId;
    const prevAgentState = this.agentState;
    const prevActiveChat = this.activeChat;
    const isUnpinning = options?.clearPin === true && prevPin !== null;

    if (isUnpinning) {
      this.pinnedCascadeId = null;
      this.thinkingStartedAt = null;
      this.lastThinkingMessage = undefined;
      if (this.agentState !== 'disconnected') {
        this.agentState = 'idle';
      }
      this.finalizeActiveThinkingItems('info');
      this.seenCompletedSteps.clear();
      this.hasSeededCompletedSteps = false;
      this.activeChat = null;
      this.subagentTrackers.clear();
      this.activeBrainSession = false;
    }

    this.clearTrajectoryCaches();
    this.lastMultiInstanceFailoverAt = null;
    this.pendingServerRediscover = true;

    this.activeAbortController?.abort();
    this.activeAbortController = null;
    this.inFlightRefresh = null;

    const seqBeforeRefresh = this.updateSeq;
    await this.refresh();
    if (
      !this.disposed &&
      (prevPin !== this.pinnedCascadeId ||
        prevAgentState !== this.agentState ||
        !areActiveChatsEqual(prevActiveChat, this.activeChat)) &&
      this.updateSeq === seqBeforeRefresh
    ) {
      this.emitUpdate();
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stop();
    this.taskCompletedListeners.clear();
  }

  public recordActivity(
    kind: ActivityItemKind,
    message: string,
    timestamp?: number,
    meta?: { cascadeId?: string; matchesWorkspace?: boolean },
  ): ActivityItem {
    const ts =
      timestamp !== undefined && Number.isFinite(timestamp)
        ? timestamp
        : this.now();
    const cleanMessage = message.trim() || kind;
    const cascadeId = asNonEmptyString(meta?.cascadeId);
    const hasMatchesWorkspace = typeof meta?.matchesWorkspace === 'boolean';

    if (kind === 'thinking' && this.activities[0]?.kind === 'thinking') {
      if (this.activities[0].message === cleanMessage) {
        const updated: ActivityItem = {
          ...this.activities[0],
          timestamp: ts,
        };
        if (cascadeId) {
          updated.cascadeId = cascadeId;
        }
        if (hasMatchesWorkspace) {
          updated.matchesWorkspace = meta.matchesWorkspace;
        }
        this.activities[0] = updated;
        return updated;
      }
      this.activities[0] = {
        ...this.activities[0],
        kind: 'completed',
        timestamp: ts,
      };
    }

    this.itemSeq += 1;
    const item: ActivityItem = {
      id: `activity-${ts}-${this.itemSeq}`,
      kind,
      message: cleanMessage,
      timestamp: ts,
    };
    if (cascadeId) {
      item.cascadeId = cascadeId;
    }
    if (hasMatchesWorkspace) {
      item.matchesWorkspace = meta.matchesWorkspace;
    }
    this.activities = [item, ...this.activities].slice(0, this.maxItems);
    return item;
  }

  public handlePollerUpdate(
    update: QuotaPollerUpdate,
    connection?: ServerConnectionInfo | null,
  ): void {
    if (this.disposed) {
      return;
    }

    if (update.connectionStatus === 'connected') {
      const resolvedConnection =
        connection ??
        this.client?.getCachedConnection() ??
        this.cachedConnection;
      if (
        resolvedConnection &&
        this.cachedConnection &&
        !isSameServerConnection(this.cachedConnection, resolvedConnection)
      ) {
        this.clearTrajectoryCaches();
      }
      this.cachedConnection = resolvedConnection;

      if (this.connectionStatus !== 'connected') {
        const reconnecting = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        this.hasLoggedBrainFallback = false;
        this.connectionStatus = 'connected';
        if (this.agentState === 'disconnected') {
          this.agentState = 'idle';
        }

        const port = resolvedConnection?.port;
        const message = reconnecting
          ? port
            ? `Reconnected to local server :${port}`
            : 'Reconnected to Antigravity language server'
          : port
            ? `Attached to local server :${port}`
            : 'Connected to Antigravity language server';
        this.recordMilestone('connection', message);
        this.emitUpdate();
        this.start();
      }
      return;
    }

    if (
      update.connectionStatus === 'disconnected' ||
      update.connectionStatus === 'error'
    ) {
      const wasConnected = this.connectionStatus === 'connected';
      const stateChanged =
        this.connectionStatus !== update.connectionStatus ||
        this.agentState !== 'disconnected';

      this.connectionStatus = update.connectionStatus;
      this.cachedConnection = null;
      this.lastMultiInstanceFailoverAt = null;
      this.stop();

      this.thinkingStartedAt = null;
      this.lastThinkingMessage = undefined;
      this.finalizeActiveThinkingItems('info');
      this.resetSubagentsOnDisconnect();
      this.agentState = 'disconnected';

      if (wasConnected) {
        this.recordMilestone(
          'warning',
          'Disconnected from Antigravity server',
        );
      }

      if (wasConnected || stateChanged) {
        this.emitUpdate();
      }
      return;
    }

    this.connectionStatus = update.connectionStatus;
  }

  public applySignal(signal: ActivitySignalSnapshot): void {
    if (this.disposed) {
      return;
    }

    const nowMs = this.now();
    const previousState = this.agentState;
    const prevTopId = this.activities[0]?.id;
    const prevTopKind = this.activities[0]?.kind;
    const prevTopMessage = this.activities[0]?.message;
    const prevTopCascadeId = this.activities[0]?.cascadeId;
    const prevTopMatchesWorkspace = this.activities[0]?.matchesWorkspace;
    const prevLength = this.activities.length;
    const prevActiveChat = this.activeChat;
    const prevSubagents = this.subagents;
    const prevRecentChats = this.recentChats;
    const prevPinnedCascadeId = this.pinnedCascadeId;

    if (signal.clearWorkspaceFeed === true) {
      this.thinkingStartedAt = null;
      this.lastThinkingMessage = undefined;
      this.activities = [];
      this.activeChat = null;
      this.subagents = [];
      this.recentChats = [];
      this.pinnedCascadeId = null;
      this.activeRootCascadeId = null;
      this.seenCompletedSteps.clear();
      this.hasSeededCompletedSteps = false;
      this.subagentTrackers.clear();
      this.agentState = signal.agentState ?? 'idle';

      const clearedChanged =
        this.agentState !== previousState ||
        prevLength !== 0 ||
        prevActiveChat !== null ||
        prevSubagents.length !== 0 ||
        prevRecentChats.length !== 0 ||
        prevPinnedCascadeId !== null;

      if (clearedChanged) {
        this.emitUpdate();
      }
      return;
    }

    const enforceWorkspaceFilter = this.shouldEnforceWorkspaceFilter(
      this.getWorkspaceUris?.() ?? [],
    );
    if (enforceWorkspaceFilter && signal.matchesWorkspace === false) {
      return;
    }

    if (signal.activeChat !== undefined) {
      this.activeChat = signal.activeChat;
    }

    const meta = {
      cascadeId:
        signal.cascadeId ??
        signal.activeChat?.cascadeId ??
        this.activeChat?.cascadeId,
      matchesWorkspace:
        signal.matchesWorkspace ??
        signal.activeChat?.matchesWorkspace ??
        this.activeChat?.matchesWorkspace,
    };

    const nextRootCascadeId = asNonEmptyString(meta.cascadeId);
    const rootChatSwitched = Boolean(
      nextRootCascadeId &&
        this.activeRootCascadeId !== null &&
        nextRootCascadeId !== this.activeRootCascadeId,
    );
    if (rootChatSwitched) {
      this.subagents = [];
      this.subagentDetailCache.clear();
      this.subagentTrackers.clear();
      this.thinkingStartedAt = null;
      this.lastThinkingMessage = undefined;
      this.seenCompletedSteps.clear();
      this.hasSeededCompletedSteps = false;
      this.finalizeActiveThinkingItems('info');
      if (signal.activeChat === undefined) {
        this.activeChat = null;
      }
    }
    if (nextRootCascadeId) {
      this.activeRootCascadeId = nextRootCascadeId;
    }

    if (signal.warningMessages) {
      for (const warning of signal.warningMessages) {
        this.recordMilestone('warning', warning, nowMs, meta);
      }
    }

    let hasNewCompletedStep = false;
    const completedEntries: CompletedStepSignal[] =
      signal.completedSteps && signal.completedSteps.length > 0
        ? signal.completedSteps
        : (signal.completedStepLabels ?? []).map((label) => ({ label }));

    if (completedEntries.length > 0) {
      const shouldSeedInitial = !this.hasSeededCompletedSteps;
      this.hasSeededCompletedSteps = true;
      for (const entry of completedEntries) {
        const cleanLabel = entry.label.trim();
        if (!cleanLabel) {
          continue;
        }
        const stepKey =
          entry.timestamp !== undefined
            ? `${cleanLabel}@${entry.timestamp}`
            : cleanLabel;
        const wasKnown =
          this.seenCompletedSteps.has(stepKey) ||
          this.seenCompletedSteps.has(cleanLabel);
        if (!wasKnown) {
          this.seenCompletedSteps.add(stepKey);
          this.seenCompletedSteps.add(cleanLabel);
          hasNewCompletedStep = true;
          const stepTs = entry.timestamp ?? nowMs;
          if (
            this.activities[0]?.kind === 'thinking' &&
            this.activities[0].message === cleanLabel
          ) {
            const promoted: ActivityItem = {
              ...this.activities[0],
              kind: 'completed',
              timestamp: stepTs,
            };
            const cascadeId = asNonEmptyString(meta.cascadeId);
            if (cascadeId) {
              promoted.cascadeId = cascadeId;
            }
            if (typeof meta.matchesWorkspace === 'boolean') {
              promoted.matchesWorkspace = meta.matchesWorkspace;
            }
            this.activities[0] = promoted;
          } else if (previousState === 'thinking' || shouldSeedInitial) {
            this.recordMilestone('completed', cleanLabel, stepTs, meta);
          }
        }
      }
    }

    const nextState = signal.agentState ?? previousState;

    if (nextState === 'thinking') {
      if (previousState !== 'thinking') {
        this.thinkingStartedAt = nowMs;
      }
      const stepMessage =
        signal.activeStepLabel?.trim() ||
        this.lastThinkingMessage ||
        'Thinking...';
      this.recordActivity('thinking', stepMessage, nowMs, meta);
      this.lastThinkingMessage = stepMessage;
      this.agentState = 'thinking';
    } else if (nextState === 'disconnected') {
      this.thinkingStartedAt = null;
      this.lastThinkingMessage = undefined;
      this.finalizeActiveThinkingItems('info');
      this.resetSubagentsOnDisconnect();
      this.agentState = 'disconnected';
    } else {
      // idle or waiting_for_input
      if (previousState === 'thinking') {
        if (!rootChatSwitched) {
          this.finalizeActiveThinkingItems('completed', nowMs);

          const startedAt = this.thinkingStartedAt ?? nowMs;
          const durationMs = Math.max(0, nowMs - startedAt);
          const meetsDuration =
            durationMs >= this.minThinkingDurationMs || hasNewCompletedStep;
          const meetsCooldown =
            this.lastCompletedEmittedAt === null ||
            nowMs - this.lastCompletedEmittedAt >= this.completionCooldownMs;
          const canEmitRootCompletion =
            !enforceWorkspaceFilter || meta.matchesWorkspace === true;

          if (meetsDuration && meetsCooldown && canEmitRootCompletion) {
            const event: TaskCompletedEvent = {
              previousState: 'thinking',
              nextState,
              startedAt,
              completedAt: nowMs,
              durationMs,
              lastStepMessage: this.lastThinkingMessage,
              isSubagent: false,
            };
            if (nextRootCascadeId) {
              event.cascadeId = nextRootCascadeId;
            }
            this.lastCompletedEmittedAt = nowMs;
            this.emitTaskCompleted(event);
          }
        }

        this.thinkingStartedAt = null;
        this.lastThinkingMessage = undefined;
      }
      if (nextState === 'waiting_for_input') {
        const waitingMessage =
          signal.activeStepLabel?.trim() || 'Waiting for your input...';
        const latest = this.activities[0];
        const isDuplicateWaiting =
          previousState === 'waiting_for_input' &&
          !rootChatSwitched &&
          latest?.kind === 'info' &&
          latest.message === waitingMessage &&
          latest.cascadeId === nextRootCascadeId;
        if (!isDuplicateWaiting) {
          this.recordMilestone('info', waitingMessage, nowMs, meta);
        }
      }
      this.agentState = nextState;
    }

    if (signal.subagents !== undefined) {
      const scopedSubagents = enforceWorkspaceFilter
        ? signal.subagents.filter(
            (sub) =>
              sub.matchesWorkspace === true ||
              (this.activeRootCascadeId !== null &&
                sub.parentCascadeId === this.activeRootCascadeId),
          )
        : signal.subagents;
      this.updateSubagentTrackers(
        scopedSubagents,
        nowMs,
        enforceWorkspaceFilter,
      );
      this.subagents = sortAndCapSubagents(
        scopedSubagents.filter(isActiveSubagent),
      );
    }

    if (signal.recentChats !== undefined) {
      this.recentChats = signal.recentChats.slice(0, MAX_RECENT_CHATS);
    }
    if (signal.pinnedCascadeId !== undefined) {
      this.pinnedCascadeId = signal.pinnedCascadeId;
    }

    const changed =
      this.agentState !== previousState ||
      this.activities.length !== prevLength ||
      this.activities[0]?.id !== prevTopId ||
      this.activities[0]?.kind !== prevTopKind ||
      this.activities[0]?.message !== prevTopMessage ||
      this.activities[0]?.cascadeId !== prevTopCascadeId ||
      this.activities[0]?.matchesWorkspace !== prevTopMatchesWorkspace ||
      !areActiveChatsEqual(prevActiveChat, this.activeChat) ||
      !areSubagentsEqual(prevSubagents, this.subagents) ||
      !areRecentChatsEqual(prevRecentChats, this.recentChats) ||
      prevPinnedCascadeId !== this.pinnedCascadeId;

    if (changed) {
      this.emitUpdate();
    }
  }

  private async executeRefresh(): Promise<void> {
    if (this.disposed) {
      return;
    }

    const abortController = new AbortController();
    this.activeAbortController = abortController;

    try {
      const snapshot = await this.probeSignal(abortController.signal);
      if (this.disposed || abortController.signal.aborted) {
        return;
      }
      if (snapshot !== null) {
        this.applySignal(snapshot);
      }
    } catch (error: unknown) {
      if (
        this.disposed ||
        abortController.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
    } finally {
      if (this.activeAbortController === abortController) {
        this.activeAbortController = null;
      }
      if (
        this.running &&
        !this.disposed &&
        !abortController.signal.aborted
      ) {
        this.scheduleNextPoll();
      }
    }
  }

  private async probeSignal(
    signal: AbortSignal,
  ): Promise<ActivitySignalSnapshot | null> {
    let didForceRediscover = false;
    if (this.pendingServerRediscover) {
      this.pendingServerRediscover = false;
      if (
        this.client &&
        typeof this.client.selectBestConnection === 'function'
      ) {
        didForceRediscover = true;
        const currentConnection =
          this.cachedConnection ?? this.client.getCachedConnection() ?? null;
        try {
          const selected = await this.client.selectBestConnection({
            signal,
            forceRediscover: true,
            currentConnection,
          });
          if (signal.aborted || this.disposed) {
            return null;
          }
          if (selected !== null) {
            if (
              !currentConnection ||
              !isSameServerConnection(currentConnection, selected)
            ) {
              const previousLabel = currentConnection
                ? `pid=${currentConnection.pid} port=${currentConnection.port}`
                : 'none';
              this.logDebug(
                `[ActivityListener] Force-refresh switched active server from ${previousLabel} to pid=${selected.pid} port=${selected.port}`,
              );
              this.clearTrajectoryCaches();
            }
            this.cachedConnection = selected;
          }
        } catch (error: unknown) {
          if (isAbortError(error)) {
            throw error;
          }
          const detail =
            error instanceof Error ? error.message : String(error);
          this.logDebug(
            `[ActivityListener] Force-refresh server evaluation failed: ${detail}`,
          );
        }
        if (signal.aborted || this.disposed) {
          return null;
        }
        this.lastMultiInstanceFailoverAt = this.now();
      }
    }

    const connection =
      this.cachedConnection ?? this.client?.getCachedConnection() ?? null;

    if (this.client && connection) {
      const rpcSignal = await this.probeLocalRpc(
        connection,
        signal,
        !didForceRediscover,
      );
      if (signal.aborted || this.disposed) {
        return null;
      }
      if (rpcSignal !== null) {
        this.hasLoggedBrainFallback = false;
        return rpcSignal;
      }
    }

    if (this.readLocalState) {
      try {
        const local = await this.readLocalState();
        if (signal.aborted || this.disposed) {
          return null;
        }
        if (local !== null) {
          return local;
        }
      } catch {
        // Fallback readers are strictly best-effort.
      }
    }

    if (this.brainRootDir !== null) {
      if (this.client && connection && !this.hasLoggedBrainFallback) {
        this.hasLoggedBrainFallback = true;
        this.logDebug(
          '[ActivityListener] probeLocalRpc returned null; falling back to readBrainFallback()',
        );
      }
      return this.readBrainFallback(signal);
    }

    return null;
  }

  private async probeLocalRpc(
    connection: ServerConnectionInfo,
    signal: AbortSignal,
    allowFailover = true,
  ): Promise<ActivitySignalSnapshot | null> {
    if (!this.client) {
      return null;
    }

    try {
      let raw: unknown;
      try {
        raw = await this.client.callRpc(
          connection,
          RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES,
          { metadata: CLIENT_METADATA },
          { signal, timeoutMs: 10_000 },
        );
      } catch (firstError: unknown) {
        if (isAbortError(firstError)) {
          throw firstError;
        }
        const isUnsupportedOrFatal =
          firstError instanceof AntigravityClientError &&
          ((firstError.code === 'http_error' &&
            (firstError.statusCode === 404 || firstError.statusCode === 501)) ||
            firstError.code === 'auth_failed' ||
            firstError.code === 'connection_refused' ||
            firstError.code === 'timeout');
        if (isUnsupportedOrFatal) {
          throw firstError;
        }
        const detail =
          firstError instanceof Error ? firstError.message : String(firstError);
        this.logDebug(
          `[ActivityListener] GetAllCascadeTrajectories with metadata failed (${detail}); retrying with {}`,
        );
        raw = await this.client.callRpc(
          connection,
          RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES,
          {},
          { signal, timeoutMs: 10_000 },
        );
      }
      if (signal.aborted || this.disposed) {
        return null;
      }

      const workspaceUris = this.getWorkspaceUris?.() ?? [];
      const enforceWorkspaceFilter =
        this.shouldEnforceWorkspaceFilter(workspaceUris);
      const nowMs = this.now();

      if (
        allowFailover &&
        typeof this.client.selectBestConnection === 'function'
      ) {
        const isEmpty = !isRecord(raw) || !hasRealTrajectoryCandidates(raw);
        const candidates =
          !isEmpty && isRecord(raw) ? collectTrajectoryCandidates(raw) : [];
        const workspaceCandidates =
          workspaceUris.length > 0
            ? candidates.filter((candidate) =>
                candidateMatchesWorkspace(candidate, workspaceUris),
              )
            : candidates;
        const noWorkspaceMatch =
          !isEmpty &&
          workspaceUris.length > 0 &&
          workspaceCandidates.length === 0;
        const allWorkspaceIdle =
          !isEmpty &&
          workspaceCandidates.length > 0 &&
          !workspaceCandidates.some((candidate) => {
            const state = inferCandidateStatus(candidate);
            return state === 'thinking' || state === 'waiting_for_input';
          });

        if (isEmpty || noWorkspaceMatch || allWorkspaceIdle) {
          const cooldownElapsed =
            this.lastMultiInstanceFailoverAt === null ||
            nowMs - this.lastMultiInstanceFailoverAt >=
              this.multiInstanceFailoverCooldownMs;
          if (cooldownElapsed) {
            this.lastMultiInstanceFailoverAt = nowMs;
            const reason = isEmpty
              ? 'empty trajectories'
              : noWorkspaceMatch
                ? 'no workspace-matched trajectories'
                : 'all workspace trajectories idle';
            this.logDebug(
              `[ActivityListener] Server pid=${connection.pid} port=${connection.port} returned ${reason}; evaluating sibling language_server instances`,
            );

            let nextConnection: ServerConnectionInfo | null = null;
            try {
              nextConnection = await this.client.selectBestConnection({
                signal,
                forceRediscover: true,
                currentConnection: connection,
              });
            } catch (failoverError: unknown) {
              if (isAbortError(failoverError)) {
                throw failoverError;
              }
              const detail =
                failoverError instanceof Error
                  ? failoverError.message
                  : String(failoverError);
              this.logDebug(
                `[ActivityListener] Multi-instance server evaluation failed: ${detail}`,
              );
              nextConnection = null;
            }

            if (signal.aborted || this.disposed) {
              return null;
            }

            if (
              nextConnection !== null &&
              !isSameServerConnection(connection, nextConnection)
            ) {
              this.cachedConnection = nextConnection;
              this.clearTrajectoryCaches();
              this.logDebug(
                `[ActivityListener] Switched active server from pid=${connection.pid} port=${connection.port} to pid=${nextConnection.pid} port=${nextConnection.port}`,
              );
              return await this.probeLocalRpc(nextConnection, signal, false);
            }
          }
        }
      }

      if (isRecord(raw)) {
        const { primary: initialPrimary, pinnedMatched } = selectPrimaryCandidate(
          raw,
          workspaceUris,
          undefined,
          this.currentWorkspaceOnly,
          nowMs,
          this.pinnedCascadeId,
        );
        let resolvedPinnedCascadeId = this.pinnedCascadeId;
        if (resolvedPinnedCascadeId !== null && !pinnedMatched) {
          resolvedPinnedCascadeId = null;
        }
        if (enforceWorkspaceFilter && !initialPrimary) {
          return {
            agentState: 'idle',
            activeChat: null,
            subagents: [],
            recentChats: [],
            pinnedCascadeId: null,
            matchesWorkspace: false,
            clearWorkspaceFeed: true,
          };
        }
        const initialRootId = initialPrimary
          ? asNonEmptyString(
              initialPrimary.cascadeId ?? initialPrimary.trajectoryId,
            )
          : undefined;

        const hasInlineSteps =
          initialPrimary !== undefined &&
          Array.isArray(initialPrimary.steps) &&
          initialPrimary.steps.length > 0;
        const hasInlineGenMeta =
          initialPrimary !== undefined &&
          Array.isArray(initialPrimary.generatorMetadata) &&
          initialPrimary.generatorMetadata.length > 0;
        const hasInlineDetails =
          initialPrimary !== undefined &&
          (hasInlineSteps ||
            hasInlineGenMeta ||
            extractActiveChatFromRecord(initialPrimary, nowMs) !== null);

        let rootSnapshot: ActivitySignalSnapshot | null = null;
        let referencedSubagentIds = new Set<string>();
        let rootCascadeId = initialRootId;

        if (initialPrimary && initialRootId && !hasInlineDetails) {
          const stepCount = asFiniteNumber(initialPrimary.stepCount) ?? -1;
          const lastMod =
            asNonEmptyString(
              initialPrimary.lastModifiedTime ?? initialPrimary.updatedAt,
            ) ?? '';
          const statusStr =
            asNonEmptyString(
              initialPrimary.status ??
                initialPrimary.state ??
                initialPrimary.runStatus,
            ) ?? '';
          const workspaceScopeKey = enforceWorkspaceFilter
            ? workspaceUris.map(normalizeWorkspaceUri).join('|')
            : '';
          const fetchKey = `${initialRootId}:${stepCount}:${lastMod}:${statusStr}:${this.currentWorkspaceOnly ? '1' : '0'}:${workspaceScopeKey}:${resolvedPinnedCascadeId ?? ''}`;

          if (
            fetchKey === this.lastTrajectoryFetchKey &&
            this.lastTrajectorySnapshot !== null
          ) {
            rootSnapshot = { ...this.lastTrajectorySnapshot };
            referencedSubagentIds = new Set(this.lastRootReferencedSubagentIds);
          } else {
            const detailPayload = await this.fetchTrajectoryDetails(
              connection,
              initialRootId,
              signal,
            );
            if (signal.aborted || this.disposed) {
              return null;
            }

            if (isRecord(detailPayload)) {
              const merged = mergeTrajectoryDetail(
                initialPrimary,
                detailPayload,
                initialRootId,
              );
              referencedSubagentIds = extractReferencedSubagentIds(
                merged.steps,
                initialRootId,
              );
              const parsed = parseCascadeActivityPayload(
                merged,
                nowMs,
                workspaceUris,
                referencedSubagentIds,
                this.currentWorkspaceOnly,
                resolvedPinnedCascadeId,
              );
              if (parsed !== null) {
                this.lastTrajectoryFetchKey = fetchKey;
                this.lastTrajectorySnapshot = parsed;
                this.lastRootReferencedSubagentIds = new Set(
                  referencedSubagentIds,
                );
                rootSnapshot = { ...parsed };
              }
            }
          }
        }

        if (rootSnapshot === null) {
          const inlineSteps = Array.isArray(initialPrimary?.steps)
            ? initialPrimary.steps
            : Array.isArray(raw.steps)
              ? raw.steps
              : undefined;
          referencedSubagentIds = extractReferencedSubagentIds(
            inlineSteps,
            initialRootId,
          );
          rootSnapshot = parseCascadeActivityPayload(
            raw,
            nowMs,
            workspaceUris,
            referencedSubagentIds,
            this.currentWorkspaceOnly,
            resolvedPinnedCascadeId,
          );
          if (rootSnapshot?.cascadeId) {
            rootCascadeId = rootSnapshot.cascadeId;
          }
        } else if (rootSnapshot.cascadeId) {
          rootCascadeId = rootSnapshot.cascadeId;
        }

        if (rootSnapshot === null) {
          const keys = Object.keys(raw).slice(0, 10).join(',');
          this.logDebug(
            `[ActivityListener] GetAllCascadeTrajectories returned unparsed payload (keys=[${keys}])`,
          );
          return null;
        }

        const subagents = await this.collectSubagentsFromPayload(
          raw,
          connection,
          signal,
          workspaceUris,
          nowMs,
          rootCascadeId,
          referencedSubagentIds,
          enforceWorkspaceFilter,
        );
        if (signal.aborted || this.disposed) {
          return null;
        }

        const recentChats = extractRecentChats(
          raw,
          workspaceUris,
          referencedSubagentIds,
          this.currentWorkspaceOnly,
        );
        rootSnapshot.subagents = subagents;
        rootSnapshot.recentChats = recentChats;
        rootSnapshot.pinnedCascadeId = resolvedPinnedCascadeId;
        return rootSnapshot;
      }

      const fallbackParsed = parseCascadeActivityPayload(
        raw,
        nowMs,
        workspaceUris,
        undefined,
        this.currentWorkspaceOnly,
        this.pinnedCascadeId,
      );
      if (fallbackParsed === null) {
        this.logDebug(
          `[ActivityListener] GetAllCascadeTrajectories returned unexpected payload type (${typeof raw})`,
        );
      }
      return fallbackParsed;
    } catch (error: unknown) {
      if (isAbortError(error)) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logDebug(`[ActivityListener] probeLocalRpc failed: ${message}`);
      return null;
    }
  }

  private async fetchTrajectoryDetails(
    connection: ServerConnectionInfo,
    cascadeId: string,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (!this.client) {
      return null;
    }

    for (const endpoint of [
      RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY,
      RPC_ENDPOINTS.GET_CASCADE_TRAJECTORY_STEPS,
    ]) {
      try {
        const resp = await this.client.callRpc(
          connection,
          endpoint,
          { cascadeId },
          { signal },
        );
        if (signal.aborted || this.disposed) {
          return null;
        }
        if (isRecord(resp)) {
          return resp;
        }
        this.logDebug(
          `[ActivityListener] ${endpoint} for ${cascadeId} returned unexpected payload type (${typeof resp})`,
        );
      } catch (error: unknown) {
        if (isAbortError(error)) {
          throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        this.logDebug(
          `[ActivityListener] ${endpoint} failed for ${cascadeId}: ${message}`,
        );
        // Try next detail endpoint or fall back to summary-only parsing.
      }
    }

    return null;
  }

  private async collectSubagentsFromPayload(
    raw: UnknownRecord,
    connection: ServerConnectionInfo,
    signal: AbortSignal,
    workspaceUris: readonly string[],
    nowMs: number,
    rootCascadeId: string | undefined,
    referencedSubagentIds: ReadonlySet<string>,
    enforceWorkspaceFilter = false,
  ): Promise<SubagentActivitySummary[]> {
    if (enforceWorkspaceFilter && rootCascadeId === undefined) {
      return [];
    }

    const allCandidates = collectTrajectoryCandidates(raw);
    const candidatesById = new Map<string, UnknownRecord>();

    for (const candidate of allCandidates) {
      const cascadeId = asNonEmptyString(
        candidate.cascadeId ?? candidate.trajectoryId,
      );
      if (!cascadeId || cascadeId === rootCascadeId) {
        continue;
      }
      if (!isSubagentCandidate(candidate, referencedSubagentIds)) {
        continue;
      }

      const parentCascadeId = extractParentCascadeId(candidate);
      const isReferenced = referencedSubagentIds.has(cascadeId);
      const matchesWs = candidateMatchesWorkspace(candidate, workspaceUris);
      const belongsToRoot =
        (rootCascadeId !== undefined && parentCascadeId === rootCascadeId) ||
        isReferenced;
      const associated = enforceWorkspaceFilter
        ? belongsToRoot || (parentCascadeId === undefined && matchesWs)
        : belongsToRoot ||
          (parentCascadeId === undefined &&
            (!this.currentWorkspaceOnly ||
              workspaceUris.length === 0 ||
              matchesWs));

      if (!associated) {
        continue;
      }

      const existing = candidatesById.get(cascadeId);
      if (!existing || (!Array.isArray(existing.steps) && Array.isArray(candidate.steps))) {
        candidatesById.set(cascadeId, candidate);
      }
    }

    if (candidatesById.size === 0) {
      return [];
    }

    // Prune detail cache for subagents no longer present under the active root
    for (const cachedId of this.subagentDetailCache.keys()) {
      if (!candidatesById.has(cachedId)) {
        this.subagentDetailCache.delete(cachedId);
      }
    }

    const preliminary: Array<{
      cascadeId: string;
      candidate: UnknownRecord;
      parentCascadeId: string | undefined;
      status: AgentActivityState;
      updatedAt: number;
      matchesWorkspace: boolean;
    }> = [];

    for (const [cascadeId, candidate] of candidatesById.entries()) {
      const parentCascadeId =
        extractParentCascadeId(candidate) ??
        (referencedSubagentIds.has(cascadeId) ? rootCascadeId : undefined);
      const status = inferCandidateStatus(candidate);
      const updatedAt =
        parseTimestampMs(
          candidate.lastModifiedTime ??
            candidate.updatedAt ??
            candidate.updateTime ??
            candidate.createdAt,
        ) ?? nowMs;
      const matchesWorkspace = candidateMatchesWorkspace(
        candidate,
        workspaceUris,
      );
      preliminary.push({
        cascadeId,
        candidate,
        parentCascadeId,
        status,
        updatedAt,
        matchesWorkspace,
      });
    }

    // Sort BEFORE fetching details so we only fetch details for the top MAX_SUBAGENTS
    preliminary.sort((a, b) => {
      const rankDiff =
        subagentStatusRank(a.status) - subagentStatusRank(b.status);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return b.updatedAt - a.updatedAt;
    });

    const topCandidates = preliminary.slice(0, MAX_SUBAGENTS);
    const summaries: SubagentActivitySummary[] = [];

    for (const entry of topCandidates) {
      if (signal.aborted || this.disposed) {
        return summaries;
      }

      const { cascadeId, candidate, parentCascadeId, matchesWorkspace } = entry;
      const stepCount =
        asFiniteNumber(candidate.stepCount) ??
        (Array.isArray(candidate.steps) ? candidate.steps.length : -1);
      const lastMod =
        asNonEmptyString(
          candidate.lastModifiedTime ??
            candidate.updatedAt ??
            candidate.updateTime,
        ) ?? '';
      const statusStr =
        asNonEmptyString(
          candidate.status ?? candidate.state ?? candidate.runStatus,
        ) ?? '';
      const fetchKey = `${cascadeId}:${stepCount}:${lastMod}:${statusStr}:${matchesWorkspace ? '1' : '0'}:${enforceWorkspaceFilter ? '1' : '0'}`;

      const cached = this.subagentDetailCache.get(cascadeId);
      if (cached && cached.fetchKey === fetchKey) {
        summaries.push(cached.summary);
        continue;
      }

      let recordForDetail = candidate;
      if (!Array.isArray(candidate.steps) && this.client) {
        const detailPayload = await this.fetchTrajectoryDetails(
          connection,
          cascadeId,
          signal,
        );
        if (signal.aborted || this.disposed) {
          return summaries;
        }
        if (isRecord(detailPayload)) {
          recordForDetail = mergeTrajectoryDetail(
            candidate,
            detailPayload,
            cascadeId,
          );
        }
      }

      const summary = buildSubagentSummary(
        recordForDetail,
        cascadeId,
        parentCascadeId,
        workspaceUris,
        nowMs,
      );
      this.subagentDetailCache.set(cascadeId, { fetchKey, summary });
      summaries.push(summary);
    }

    const scopedSummaries = enforceWorkspaceFilter
      ? summaries.filter(
          (summary) =>
            summary.matchesWorkspace === true ||
            (rootCascadeId !== undefined &&
              summary.parentCascadeId === rootCascadeId),
        )
      : summaries;
    return sortAndCapSubagents(scopedSummaries);
  }

  private updateSubagentTrackers(
    nextSubagents: readonly SubagentActivitySummary[],
    nowMs: number,
    enforceWorkspaceFilter = false,
  ): void {
    const activeIds = new Set<string>();

    for (const sub of nextSubagents) {
      activeIds.add(sub.cascadeId);
      let tracker = this.subagentTrackers.get(sub.cascadeId);
      if (!tracker) {
        tracker = {
          state: 'idle',
          thinkingStartedAt: null,
          lastCompletedEmittedAt: null,
        };
        this.subagentTrackers.set(sub.cascadeId, tracker);
      }

      if (sub.status === 'thinking') {
        if (tracker.state !== 'thinking') {
          tracker.thinkingStartedAt = nowMs;
        }
        const stepMsg =
          asNonEmptyString(sub.currentStep) ??
          asNonEmptyString(sub.activities[0]?.message);
        if (stepMsg) {
          tracker.lastThinkingMessage = stepMsg;
        }
        tracker.state = 'thinking';
      } else if (sub.status === 'idle' || sub.status === 'waiting_for_input') {
        if (tracker.state === 'thinking') {
          const startedAt = tracker.thinkingStartedAt ?? nowMs;
          const durationMs = Math.max(0, nowMs - startedAt);
          const meetsDuration = durationMs >= this.minThinkingDurationMs;
          const meetsCooldown =
            tracker.lastCompletedEmittedAt === null ||
            nowMs - tracker.lastCompletedEmittedAt >= this.completionCooldownMs;
          const canEmitSubagentCompletion =
            !enforceWorkspaceFilter ||
            sub.matchesWorkspace === true ||
            (this.activeRootCascadeId !== null &&
              sub.parentCascadeId === this.activeRootCascadeId);

          if (meetsDuration && meetsCooldown && canEmitSubagentCompletion) {
            const lastStepMessage =
              tracker.lastThinkingMessage ??
              asNonEmptyString(sub.currentStep) ??
              asNonEmptyString(sub.activities[0]?.message);
            const event: TaskCompletedEvent = {
              previousState: 'thinking',
              nextState: sub.status,
              startedAt,
              completedAt: nowMs,
              durationMs,
              isSubagent: true,
              cascadeId: sub.cascadeId,
              subagentRole: sub.role,
            };
            if (lastStepMessage !== undefined) {
              event.lastStepMessage = lastStepMessage;
            }
            tracker.lastCompletedEmittedAt = nowMs;
            this.emitTaskCompleted(event);
          }

          tracker.thinkingStartedAt = null;
          tracker.lastThinkingMessage = undefined;
        }
        tracker.state = sub.status;
      } else {
        tracker.thinkingStartedAt = null;
        tracker.lastThinkingMessage = undefined;
        tracker.state = sub.status;
      }
    }

    for (const trackedId of this.subagentTrackers.keys()) {
      if (!activeIds.has(trackedId)) {
        this.subagentTrackers.delete(trackedId);
      }
    }
  }

  private resetSubagentsOnDisconnect(): void {
    for (const tracker of this.subagentTrackers.values()) {
      tracker.thinkingStartedAt = null;
      tracker.lastThinkingMessage = undefined;
      tracker.state = 'disconnected';
    }
    if (this.subagents.length > 0) {
      this.subagents = this.subagents.map((sub) => ({
        ...sub,
        status: sub.status === 'thinking' ? 'disconnected' : sub.status,
        activities: sub.activities.map((item) =>
          item.kind === 'thinking' ? { ...item, kind: 'info' } : { ...item },
        ),
      }));
    }
  }

  private async readBrainFallback(
    signal: AbortSignal,
  ): Promise<ActivitySignalSnapshot | null> {
    if (
      this.brainRootDir === null ||
      signal.aborted ||
      this.disposed ||
      this.shouldEnforceWorkspaceFilter(this.getWorkspaceUris?.() ?? [])
    ) {
      return null;
    }

    try {
      const entries = await fs.readdir(this.brainRootDir, {
        withFileTypes: true,
      });
      if (signal.aborted || this.disposed) {
        return null;
      }

      let latestMtimeMs = 0;
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) {
          continue;
        }
        const dirPath = path.join(this.brainRootDir, entry.name);
        try {
          const dirStat = await fs.stat(dirPath);
          if (dirStat.mtimeMs > latestMtimeMs) {
            latestMtimeMs = dirStat.mtimeMs;
          }
          const transcriptPath = path.join(
            dirPath,
            '.system_generated',
            'logs',
            'transcript.jsonl',
          );
          const transcriptStat = await fs.stat(transcriptPath).catch(() => null);
          if (transcriptStat && transcriptStat.mtimeMs > latestMtimeMs) {
            latestMtimeMs = transcriptStat.mtimeMs;
          }
        } catch {
          // Ignore individual unreadable directories.
        }
      }

      if (latestMtimeMs <= 0) {
        return null;
      }

      const nowMs = this.now();
      const isRecent = nowMs - latestMtimeMs <= BRAIN_RECENT_ACTIVITY_WINDOW_MS;
      const mtimeAdvanced =
        this.lastObservedBrainMtimeMs > 0 &&
        latestMtimeMs > this.lastObservedBrainMtimeMs;
      this.lastObservedBrainMtimeMs = latestMtimeMs;

      if (mtimeAdvanced && isRecent) {
        this.activeBrainSession = true;
        return {
          agentState: 'thinking',
          activeStepLabel: 'Working in Antigravity...',
        };
      }

      if (this.activeBrainSession && !isRecent) {
        this.activeBrainSession = false;
        return { agentState: 'idle' };
      }

      return null;
    } catch {
      return null;
    }
  }

  private recordMilestone(
    kind: ActivityItemKind,
    message: string,
    timestamp?: number,
    meta?: { cascadeId?: string; matchesWorkspace?: boolean },
  ): void {
    const ts =
      timestamp !== undefined && Number.isFinite(timestamp)
        ? timestamp
        : this.now();
    const clean = message.trim();
    if (!clean) {
      return;
    }
    const latest = this.activities[0];
    if (
      latest &&
      latest.kind === kind &&
      latest.message === clean &&
      Math.abs(ts - latest.timestamp) < MILESTONE_DEDUPE_WINDOW_MS
    ) {
      return;
    }
    this.recordActivity(kind, clean, ts, meta);
  }

  private finalizeActiveThinkingItems(
    nextKind: Extract<ActivityItemKind, 'completed' | 'info'>,
    timestamp?: number,
  ): void {
    for (let i = 0; i < this.activities.length; i += 1) {
      const item = this.activities[i];
      if (item.kind === 'thinking') {
        this.activities[i] = {
          ...item,
          kind: nextKind,
          timestamp: timestamp !== undefined ? timestamp : item.timestamp,
        };
      }
    }
  }

  private scheduleNextPoll(): void {
    this.clearTimer();
    if (!this.running || this.disposed) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running && !this.disposed) {
        void this.refresh();
      }
    }, this.pollIntervalMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private emitUpdate(): void {
    if (this.disposed) {
      return;
    }
    this.updateSeq += 1;
    if (!this.onUpdateCallback) {
      return;
    }
    this.onUpdateCallback(this.getState());
  }

  private emitTaskCompleted(event: TaskCompletedEvent): void {
    if (this.disposed) {
      return;
    }
    for (const listener of this.taskCompletedListeners) {
      listener(event);
    }
  }
}
