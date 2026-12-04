import type {
  ModelQuotaDetail,
  ProviderId,
  ProviderLimits,
  ProviderQuota,
  QuotaBucket,
  QuotaPool,
  QuotaSnapshot,
} from '../../shared/types';
import { PROVIDER_IDS } from '../../shared/types';

export interface NormalizeQuotaOptions {
  sourceEndpoint?: string;
  now?: Date;
}

type UnknownRecord = Record<string, unknown>;

const MS_PER_MINUTE = 60_000;
const WEEKLY_RESET_THRESHOLD_MS = 36 * 60 * 60 * 1000;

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

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function parseValidTimestamp(value: unknown): string | null {
  const str = asNonEmptyString(value);
  if (!str) {
    return null;
  }
  const parsed = Date.parse(str);
  return Number.isNaN(parsed) ? null : str;
}

export function createUnavailableQuotaBucket(): QuotaBucket {
  return {
    remainingFraction: 0,
    remainingPercent: 0,
    used: null,
    limit: null,
    resetAt: null,
    resetsInLabel: '—',
    available: false,
  };
}

export function formatResetsIn(
  resetAtIso: string | null | undefined,
  nowMs = Date.now(),
): string {
  const validIso = parseValidTimestamp(resetAtIso);
  if (!validIso || !Number.isFinite(nowMs)) {
    return '—';
  }

  const targetMs = Date.parse(validIso);
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return 'Now';
  }
  if (diffMs < MS_PER_MINUTE) {
    return '<1m';
  }

  const totalMinutes = Math.floor(diffMs / MS_PER_MINUTE);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

export function classifyProvider(modelIdOrLabel: string): ProviderId | null {
  const normalized = modelIdOrLabel.toLowerCase();
  if (normalized.includes('gemini') || normalized.includes('google')) {
    return 'gemini';
  }
  if (normalized.includes('claude') || normalized.includes('anthropic')) {
    return 'claude';
  }
  return null;
}

export function classifyQuotaWindow(
  input: {
    modelId?: string;
    label?: string;
    window?: string;
    resetAt?: string | null;
  },
  nowMs = Date.now(),
): 'daily' | 'weekly' {
  const explicitWindow = input.window?.trim();
  if (explicitWindow) {
    if (/week|7d/i.test(explicitWindow)) {
      return 'weekly';
    }
    if (/day|daily|24h|5h|hour/i.test(explicitWindow)) {
      return 'daily';
    }
  }

  const modelOrLabel = `${input.modelId ?? ''} ${input.label ?? ''}`;
  if (/weekly|7-day|7d/i.test(modelOrLabel)) {
    return 'weekly';
  }

  const validResetAt = parseValidTimestamp(input.resetAt);
  if (validResetAt && Number.isFinite(nowMs)) {
    const diffMs = Date.parse(validResetAt) - nowMs;
    if (diffMs > WEEKLY_RESET_THRESHOLD_MS) {
      return 'weekly';
    }
  }

  return 'daily';
}

interface ParsedMetrics {
  remainingFraction: number;
  remainingPercent: number;
  used: number | null;
  limit: number | null;
  resetAt: string | null;
  resetsInLabel: string;
}

function extractQuotaMetrics(
  record: UnknownRecord,
  nowMs: number,
): ParsedMetrics | null {
  const rawLimit = asFiniteNumber(record.limit ?? record.quotaLimit ?? record.total);
  const rawUsed = asFiniteNumber(record.used ?? record.consumed);
  const rawRemaining = asFiniteNumber(record.remaining ?? record.remainingCount);
  const rawRemainingFraction = asFiniteNumber(record.remainingFraction);
  const rawRemainingPercent = asFiniteNumber(
    record.remainingPercent ?? record.remainingPercentage,
  );
  const rawUsedPercent = asFiniteNumber(
    record.usedPercent ?? record.usedPercentage,
  );

  let used: number | null = null;
  let limit: number | null = null;

  if (rawLimit !== null && rawLimit > 0) {
    if (rawUsed !== null) {
      limit = rawLimit;
      used = Math.max(0, rawUsed);
    } else if (rawRemaining !== null) {
      limit = rawLimit;
      used = Math.max(0, rawLimit - Math.max(0, rawRemaining));
    }
  }

  let remainingFraction: number | null = null;

  if (rawRemainingFraction !== null) {
    remainingFraction = clamp(rawRemainingFraction, 0, 1);
  } else if (rawRemainingPercent !== null) {
    remainingFraction = clamp(rawRemainingPercent / 100, 0, 1);
  } else if (rawUsedPercent !== null) {
    remainingFraction = clamp(1 - rawUsedPercent / 100, 0, 1);
  } else if (limit !== null && limit > 0) {
    if (rawRemaining !== null) {
      remainingFraction = clamp(rawRemaining / limit, 0, 1);
    } else if (used !== null) {
      remainingFraction = clamp((limit - used) / limit, 0, 1);
    }
  }

  if (remainingFraction === null) {
    return null;
  }

  const remainingPercent = clamp(Math.round(remainingFraction * 100), 0, 100);
  const resetAt = parseValidTimestamp(
    record.resetAt ??
      record.resetTime ??
      record.resetsAt ??
      record.resetsAtIso ??
      record.nextResetAt,
  );

  return {
    remainingFraction,
    remainingPercent,
    used,
    limit,
    resetAt,
    resetsInLabel: formatResetsIn(resetAt, nowMs),
  };
}

function extractModelId(record: UnknownRecord): string | undefined {
  if (isRecord(record.modelOrAlias)) {
    const nested = asNonEmptyString(
      record.modelOrAlias.model ??
        record.modelOrAlias.modelId ??
        record.modelOrAlias.alias,
    );
    if (nested) {
      return nested;
    }
  }
  return asNonEmptyString(
    record.modelId ?? record.model ?? record.id ?? record.name,
  );
}

function extractWindowHint(
  record: UnknownRecord,
  quotaRecord: UnknownRecord,
): string | undefined {
  return asNonEmptyString(
    quotaRecord.window ??
      quotaRecord.quotaWindow ??
      quotaRecord.period ??
      record.window ??
      record.quotaWindow ??
      record.period,
  );
}

function parseModelQuotaEntry(
  entry: unknown,
  nowMs: number,
  providerHint?: ProviderId,
): ModelQuotaDetail | null {
  if (!isRecord(entry)) {
    return null;
  }

  const modelId = extractModelId(entry);
  const label = asNonEmptyString(entry.label ?? entry.displayName ?? entry.title) ?? modelId ?? '';
  const explicitProvider = asNonEmptyString(entry.provider ?? entry.providerId);

  const provider =
    providerHint ??
    (explicitProvider ? classifyProvider(explicitProvider) : null) ??
    (modelId ? classifyProvider(modelId) : null) ??
    (label ? classifyProvider(label) : null);

  if (!provider) {
    return null;
  }

  const quotaSource = isRecord(entry.quotaInfo)
    ? entry.quotaInfo
    : isRecord(entry.quota)
      ? entry.quota
      : entry;

  const metrics = extractQuotaMetrics(quotaSource, nowMs);
  if (!metrics) {
    return null;
  }

  const resolvedModelId = modelId ?? (label || `${provider}-model`);
  const resolvedLabel = label || resolvedModelId;
  const windowHint = extractWindowHint(entry, quotaSource);
  const window = classifyQuotaWindow(
    {
      modelId: resolvedModelId,
      label: resolvedLabel,
      window: windowHint,
      resetAt: metrics.resetAt,
    },
    nowMs,
  );

  return {
    modelId: resolvedModelId,
    label: resolvedLabel,
    provider,
    window,
    remainingFraction: metrics.remainingFraction,
    remainingPercent: metrics.remainingPercent,
    used: metrics.used,
    limit: metrics.limit,
    resetAt: metrics.resetAt,
    resetsInLabel: metrics.resetsInLabel,
  };
}

function parseBucketEntry(entry: unknown, nowMs: number): QuotaBucket | null {
  if (!isRecord(entry)) {
    return null;
  }
  const source = isRecord(entry.quotaInfo)
    ? entry.quotaInfo
    : isRecord(entry.quota)
      ? entry.quota
      : entry;
  const metrics = extractQuotaMetrics(source, nowMs);
  if (!metrics) {
    return null;
  }
  return {
    ...metrics,
    available: true,
  };
}

function pickMoreConservativeBucket(
  current: QuotaBucket | null,
  candidate: QuotaBucket,
): QuotaBucket {
  if (!current || !current.available) {
    return candidate;
  }
  if (candidate.remainingFraction < current.remainingFraction) {
    return candidate;
  }
  if (candidate.remainingFraction > current.remainingFraction) {
    return current;
  }

  const currentResetMs = current.resetAt ? Date.parse(current.resetAt) : Number.POSITIVE_INFINITY;
  const candidateResetMs = candidate.resetAt
    ? Date.parse(candidate.resetAt)
    : Number.POSITIVE_INFINITY;

  if (candidateResetMs < currentResetMs) {
    return candidate;
  }
  return current;
}

function aggregateModelsToBucket(
  models: ModelQuotaDetail[],
  window: 'daily' | 'weekly',
): QuotaBucket {
  let best: QuotaBucket | null = null;
  for (const model of models) {
    if (model.window !== window) {
      continue;
    }
    const candidate: QuotaBucket = {
      remainingFraction: model.remainingFraction,
      remainingPercent: model.remainingPercent,
      used: model.used,
      limit: model.limit,
      resetAt: model.resetAt,
      resetsInLabel: model.resetsInLabel,
      available: true,
    };
    best = pickMoreConservativeBucket(best, candidate);
  }
  return best ?? createUnavailableQuotaBucket();
}

function extractPlanName(payload: UnknownRecord): string | undefined {
  if (isRecord(payload.userStatus)) {
    const userStatus = payload.userStatus;
    if (isRecord(userStatus.planStatus)) {
      if (isRecord(userStatus.planStatus.planInfo)) {
        const planName = asNonEmptyString(userStatus.planStatus.planInfo.planName);
        if (planName) {
          return planName;
        }
      }
      const fallbackPlanName = asNonEmptyString(userStatus.planStatus.planName);
      if (fallbackPlanName) {
        return fallbackPlanName;
      }
    }
    const directUserPlan = asNonEmptyString(userStatus.planName);
    if (directUserPlan) {
      return directUserPlan;
    }
  }

  if (isRecord(payload.quotaSummary)) {
    const summaryPlan = asNonEmptyString(payload.quotaSummary.planName);
    if (summaryPlan) {
      return summaryPlan;
    }
  }

  return asNonEmptyString(payload.planName);
}

interface ProviderBucketsAccumulator {
  daily: QuotaBucket | null;
  weekly: QuotaBucket | null;
  models: ModelQuotaDetail[];
}

function createProviderAccumulators(): Record<ProviderId, ProviderBucketsAccumulator> {
  return {
    gemini: { daily: null, weekly: null, models: [] },
    claude: { daily: null, weekly: null, models: [] },
  };
}

function collectModelArray(
  items: unknown,
  nowMs: number,
  acc: Record<ProviderId, ProviderBucketsAccumulator>,
  providerHint?: ProviderId,
): void {
  if (!Array.isArray(items)) {
    return;
  }
  for (const item of items) {
    const parsed = parseModelQuotaEntry(item, nowMs, providerHint);
    if (parsed) {
      acc[parsed.provider].models.push(parsed);
    }
  }
}

function collectProviderEntry(
  providerId: ProviderId,
  entry: unknown,
  nowMs: number,
  acc: Record<ProviderId, ProviderBucketsAccumulator>,
): void {
  if (!isRecord(entry)) {
    return;
  }
  const target = acc[providerId];

  const dailyBucket = parseBucketEntry(entry.daily ?? entry.dailyQuota, nowMs);
  if (dailyBucket) {
    target.daily = pickMoreConservativeBucket(target.daily, dailyBucket);
  }

  const weeklyBucket = parseBucketEntry(entry.weekly ?? entry.weeklyQuota, nowMs);
  if (weeklyBucket) {
    target.weekly = pickMoreConservativeBucket(target.weekly, weeklyBucket);
  }

  collectModelArray(entry.models, nowMs, acc, providerId);
}

function classifyGroupProvider(group: UnknownRecord): ProviderId | null {
  const candidates = [
    group.provider,
    group.providerId,
    group.displayName,
    group.name,
    group.id,
    group.description,
  ];
  for (const candidate of candidates) {
    const str = asNonEmptyString(candidate);
    if (str) {
      const classified = classifyProvider(str);
      if (classified) {
        return classified;
      }
    }
  }
  return null;
}

function classifyBucketProvider(
  bucket: UnknownRecord,
  groupProvider: ProviderId | null,
): ProviderId | null {
  if (groupProvider) {
    return groupProvider;
  }
  const bucketId = asNonEmptyString(bucket.bucketId ?? bucket.id);
  if (bucketId) {
    const classified = classifyProvider(bucketId);
    if (classified) {
      return classified;
    }
    if (/^3p[-_]/i.test(bucketId)) {
      return 'claude';
    }
  }
  const displayName = asNonEmptyString(bucket.displayName ?? bucket.label);
  if (displayName) {
    return classifyProvider(displayName);
  }
  return null;
}

function collectSummaryGroups(
  groups: unknown,
  nowMs: number,
  acc: Record<ProviderId, ProviderBucketsAccumulator>,
): void {
  if (!Array.isArray(groups)) {
    return;
  }

  for (const group of groups) {
    if (!isRecord(group)) {
      continue;
    }

    const groupProvider = classifyGroupProvider(group);
    if (groupProvider) {
      collectProviderEntry(groupProvider, group, nowMs, acc);
    }

    if (!Array.isArray(group.buckets)) {
      continue;
    }

    for (const bucket of group.buckets) {
      if (!isRecord(bucket)) {
        continue;
      }

      const providerId = classifyBucketProvider(bucket, groupProvider);
      if (!providerId) {
        continue;
      }

      const parsedBucket = parseBucketEntry(bucket, nowMs);
      if (!parsedBucket) {
        continue;
      }

      const bucketId = asNonEmptyString(bucket.bucketId ?? bucket.id);
      const bucketLabel = asNonEmptyString(bucket.displayName ?? bucket.label);
      const bucketWindow = asNonEmptyString(
        bucket.window ?? bucket.quotaWindow ?? bucket.period,
      );
      const window = classifyQuotaWindow(
        {
          modelId: bucketId,
          label: bucketLabel,
          window: bucketWindow,
          resetAt: parsedBucket.resetAt,
        },
        nowMs,
      );

      const target = acc[providerId];
      if (window === 'weekly') {
        target.weekly = pickMoreConservativeBucket(target.weekly, parsedBucket);
      } else {
        target.daily = pickMoreConservativeBucket(target.daily, parsedBucket);
      }
    }
  }
}

function collectSummaryRoot(
  root: UnknownRecord,
  nowMs: number,
  acc: Record<ProviderId, ProviderBucketsAccumulator>,
): void {
  collectSummaryGroups(root.groups, nowMs, acc);

  if (Array.isArray(root.providers)) {
    for (const item of root.providers) {
      if (!isRecord(item)) {
        continue;
      }
      const rawProvider = asNonEmptyString(
        item.provider ?? item.providerId ?? item.name ?? item.id,
      );
      const providerId = rawProvider ? classifyProvider(rawProvider) : null;
      if (providerId) {
        collectProviderEntry(providerId, item, nowMs, acc);
      }
    }
  } else if (isRecord(root.providers)) {
    for (const [key, value] of Object.entries(root.providers)) {
      const providerId = classifyProvider(key);
      if (providerId) {
        collectProviderEntry(providerId, value, nowMs, acc);
      }
    }
  }

  for (const providerId of PROVIDER_IDS) {
    if (isRecord(root[providerId])) {
      collectProviderEntry(providerId, root[providerId], nowMs, acc);
    }
  }

  collectModelArray(root.models, nowMs, acc);
  collectModelArray(root.clientModelConfigs, nowMs, acc);
}

function finalizeProviderQuota(
  provider: ProviderId,
  acc: ProviderBucketsAccumulator,
): ProviderQuota {
  const daily = acc.daily ?? aggregateModelsToBucket(acc.models, 'daily');
  const weekly = acc.weekly ?? aggregateModelsToBucket(acc.models, 'weekly');
  return {
    provider,
    daily,
    weekly,
    models: acc.models,
  };
}

export function normalizeQuotaPayload(
  payload: unknown,
  options?: NormalizeQuotaOptions,
): QuotaSnapshot {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const fetchedAt = now.toISOString();
  const sourceEndpoint = options?.sourceEndpoint ?? '';
  const acc = createProviderAccumulators();

  let planName: string | undefined;

  if (isRecord(payload)) {
    planName = extractPlanName(payload);

    // 1. GetUserStatus shape
    if (isRecord(payload.userStatus)) {
      const userStatus = payload.userStatus;
      if (isRecord(userStatus.cascadeModelConfigData)) {
        collectModelArray(
          userStatus.cascadeModelConfigData.clientModelConfigs,
          nowMs,
          acc,
        );
      }
      collectModelArray(userStatus.clientModelConfigs, nowMs, acc);
    }

    // 2. GetCommandModelConfigs shape
    if (isRecord(payload.cascadeModelConfigData)) {
      collectModelArray(
        payload.cascadeModelConfigData.clientModelConfigs,
        nowMs,
        acc,
      );
    }

    // 3. RetrieveUserQuotaSummary shape (wrapped in response/quotaSummary or top-level)
    if (isRecord(payload.response)) {
      collectSummaryRoot(payload.response, nowMs, acc);
    }
    if (isRecord(payload.quotaSummary)) {
      collectSummaryRoot(payload.quotaSummary, nowMs, acc);
    }
    collectSummaryRoot(payload, nowMs, acc);
  }

  const snapshot: QuotaSnapshot = {
    gemini: finalizeProviderQuota('gemini', acc.gemini),
    claude: finalizeProviderQuota('claude', acc.claude),
    fetchedAt,
    sourceEndpoint,
  };

  if (planName) {
    snapshot.planName = planName;
  }

  return snapshot;
}

function bucketToQuotaPool(
  bucket: QuotaBucket,
  label: string,
  subtitle: string,
): QuotaPool {
  if (!bucket.available) {
    return {
      label,
      subtitle,
      used: 0,
      limit: 0,
      remaining: 0,
      percentage: 0,
      resetsAtIso: null,
      resetsInText: '—',
      available: false,
      hasAbsoluteCounts: false,
    };
  }

  const usedPct = clamp(Math.round((1 - bucket.remainingFraction) * 100), 0, 100);

  if (bucket.used !== null && bucket.limit !== null && bucket.limit > 0) {
    return {
      label,
      subtitle,
      used: bucket.used,
      limit: bucket.limit,
      remaining: Math.max(0, bucket.limit - bucket.used),
      percentage: usedPct,
      resetsAtIso: bucket.resetAt,
      resetsInText: bucket.resetsInLabel,
      available: true,
      hasAbsoluteCounts: true,
    };
  }

  return {
    label,
    subtitle,
    used: usedPct,
    limit: 100,
    remaining: Math.max(0, 100 - usedPct),
    percentage: usedPct,
    resetsAtIso: bucket.resetAt,
    resetsInText: bucket.resetsInLabel,
    available: true,
    hasAbsoluteCounts: false,
  };
}

function mergeBucket(primary: QuotaBucket, summary: QuotaBucket): QuotaBucket {
  if (!summary.available) {
    return primary;
  }
  if (!primary.available) {
    return summary;
  }
  return {
    ...summary,
    resetAt: summary.resetAt ?? primary.resetAt,
    resetsInLabel:
      summary.resetAt !== null ? summary.resetsInLabel : primary.resetsInLabel,
  };
}

function mergeProviderQuota(
  primary: ProviderQuota,
  summary: ProviderQuota,
): ProviderQuota {
  return {
    provider: primary.provider,
    daily: mergeBucket(primary.daily, summary.daily),
    weekly: mergeBucket(primary.weekly, summary.weekly),
    models: primary.models.length > 0 ? primary.models : summary.models,
  };
}

export function mergeQuotaSnapshots(
  primary: QuotaSnapshot,
  summary: QuotaSnapshot,
): QuotaSnapshot {
  const merged: QuotaSnapshot = {
    gemini: mergeProviderQuota(primary.gemini, summary.gemini),
    claude: mergeProviderQuota(primary.claude, summary.claude),
    fetchedAt: primary.fetchedAt,
    sourceEndpoint: primary.sourceEndpoint,
  };

  const planName = primary.planName ?? summary.planName;
  if (planName) {
    merged.planName = planName;
  }

  return merged;
}

export function quotaSnapshotToProviderLimits(
  snapshot: QuotaSnapshot,
): Record<ProviderId, ProviderLimits> {
  return {
    gemini: {
      provider: 'gemini',
      daily: bucketToQuotaPool(
        snapshot.gemini.daily,
        'Daily Limit',
        'Remaining requests',
      ),
      weekly: bucketToQuotaPool(
        snapshot.gemini.weekly,
        'Weekly Limit',
        'Rolling 7-day pool',
      ),
      models: snapshot.gemini.models,
    },
    claude: {
      provider: 'claude',
      daily: bucketToQuotaPool(
        snapshot.claude.daily,
        'Daily Limit',
        'Remaining requests',
      ),
      weekly: bucketToQuotaPool(
        snapshot.claude.weekly,
        'Weekly Limit',
        'Rolling 7-day pool',
      ),
      models: snapshot.claude.models,
    },
  };
}
