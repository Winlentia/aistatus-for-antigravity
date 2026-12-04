import { describe, expect, it } from 'vitest';
import type { QuotaSnapshot } from '../src/shared/types';
import {
  classifyProvider,
  classifyQuotaWindow,
  createUnavailableQuotaBucket,
  formatResetsIn,
  mergeQuotaSnapshots,
  normalizeQuotaPayload,
  quotaSnapshotToProviderLimits,
} from '../src/extension/services/quotaNormalizer';

const FIXED_NOW = new Date('2026-12-02T12:00:00.000Z');
const FIXED_NOW_MS = FIXED_NOW.getTime();

describe('createUnavailableQuotaBucket', () => {
  it('returns canonical unavailable bucket defaults', () => {
    expect(createUnavailableQuotaBucket()).toEqual({
      remainingFraction: 0,
      remainingPercent: 0,
      used: null,
      limit: null,
      resetAt: null,
      resetsInLabel: '—',
      available: false,
    });
  });
});

describe('formatResetsIn', () => {
  it('returns em-dash for missing, blank, or invalid timestamps', () => {
    expect(formatResetsIn(null, FIXED_NOW_MS)).toBe('—');
    expect(formatResetsIn(undefined, FIXED_NOW_MS)).toBe('—');
    expect(formatResetsIn('', FIXED_NOW_MS)).toBe('—');
    expect(formatResetsIn('   ', FIXED_NOW_MS)).toBe('—');
    expect(formatResetsIn('not-a-timestamp', FIXED_NOW_MS)).toBe('—');
    expect(formatResetsIn('2026-12-02T13:00:00.000Z', Number.NaN)).toBe('—');
  });

  it('returns Now when reset time is at or before now', () => {
    expect(formatResetsIn('2026-12-02T12:00:00.000Z', FIXED_NOW_MS)).toBe('Now');
    expect(formatResetsIn('2026-12-02T11:45:00.000Z', FIXED_NOW_MS)).toBe('Now');
  });

  it('returns <1m for positive durations under one minute', () => {
    expect(formatResetsIn('2026-12-02T12:00:01.000Z', FIXED_NOW_MS)).toBe('<1m');
    expect(formatResetsIn('2026-12-02T12:00:59.999Z', FIXED_NOW_MS)).toBe('<1m');
  });

  it('formats minutes, hours, and days cleanly', () => {
    expect(formatResetsIn('2026-12-02T12:01:00.000Z', FIXED_NOW_MS)).toBe('1m');
    expect(formatResetsIn('2026-12-02T12:45:30.000Z', FIXED_NOW_MS)).toBe('45m');
    expect(formatResetsIn('2026-12-02T13:00:00.000Z', FIXED_NOW_MS)).toBe('1h');
    expect(formatResetsIn('2026-12-02T14:15:00.000Z', FIXED_NOW_MS)).toBe('2h 15m');
    expect(formatResetsIn('2026-12-03T12:00:00.000Z', FIXED_NOW_MS)).toBe('1d');
    expect(formatResetsIn('2026-12-05T17:30:00.000Z', FIXED_NOW_MS)).toBe('3d 5h');
  });
});

describe('classifyProvider', () => {
  it('identifies Gemini/Google and Claude/Anthropic case-insensitively', () => {
    expect(classifyProvider('gemini-2.5-pro')).toBe('gemini');
    expect(classifyProvider('GOOGLE_FLASH_MODEL')).toBe('gemini');
    expect(classifyProvider('claude-3-7-sonnet')).toBe('claude');
    expect(classifyProvider('Anthropic Opus 4')).toBe('claude');
  });

  it('returns null for unrecognized or empty identifiers', () => {
    expect(classifyProvider('gpt-4o')).toBeNull();
    expect(classifyProvider('llama-3.3-70b')).toBeNull();
    expect(classifyProvider('')).toBeNull();
  });
});

describe('classifyQuotaWindow', () => {
  it('respects explicit window hints first', () => {
    expect(classifyQuotaWindow({ window: 'weekly' }, FIXED_NOW_MS)).toBe('weekly');
    expect(classifyQuotaWindow({ window: '7D_ROLLING' }, FIXED_NOW_MS)).toBe('weekly');
    expect(
      classifyQuotaWindow(
        {
          window: 'daily',
          resetAt: '2026-12-09T12:00:00.000Z',
        },
        FIXED_NOW_MS,
      ),
    ).toBe('daily');
    expect(classifyQuotaWindow({ window: '24h' }, FIXED_NOW_MS)).toBe('daily');
  });

  it('detects weekly markers in modelId or label', () => {
    expect(
      classifyQuotaWindow({ modelId: 'claude-3-7-sonnet-weekly' }, FIXED_NOW_MS),
    ).toBe('weekly');
    expect(
      classifyQuotaWindow({ label: 'Gemini Pro (7-Day Pool)' }, FIXED_NOW_MS),
    ).toBe('weekly');
    expect(classifyQuotaWindow({ label: 'Claude 7d limit' }, FIXED_NOW_MS)).toBe(
      'weekly',
    );
  });

  it('uses the 36-hour reset timestamp heuristic when hints are absent', () => {
    const exactly36h = new Date(FIXED_NOW_MS + 36 * 60 * 60 * 1000).toISOString();
    const over36h = new Date(FIXED_NOW_MS + 36 * 60 * 60 * 1000 + 1000).toISOString();

    expect(classifyQuotaWindow({ resetAt: exactly36h }, FIXED_NOW_MS)).toBe('daily');
    expect(classifyQuotaWindow({ resetAt: over36h }, FIXED_NOW_MS)).toBe('weekly');
    expect(classifyQuotaWindow({ resetAt: 'invalid' }, FIXED_NOW_MS)).toBe('daily');
    expect(classifyQuotaWindow({}, FIXED_NOW_MS)).toBe('daily');
  });
});

describe('normalizeQuotaPayload', () => {
  it('normalizes GetUserStatus payload with fraction-only models and plan name', () => {
    const payload = {
      userStatus: {
        planStatus: {
          planInfo: {
            planName: 'Antigravity Pro',
          },
        },
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Gemini 2.5 Pro',
              modelOrAlias: { model: 'MODEL_PLACEHOLDER_GEMINI_25' },
              quotaInfo: {
                remainingFraction: 0.71,
                resetTime: '2026-12-02T15:30:00.000Z',
              },
            },
            {
              label: 'Claude 3.7 Sonnet (Thinking)',
              modelOrAlias: { model: 'MODEL_PLACEHOLDER_M18' },
              quotaInfo: {
                remainingFraction: 0.4,
                resetTime: '2026-12-06T12:00:00.000Z',
              },
            },
            {
              label: 'Unknown Experimental Model',
              modelOrAlias: { model: 'MODEL_UNKNOWN' },
              quotaInfo: {
                remainingFraction: 0.9,
              },
            },
          ],
        },
      },
    };

    const snapshot = normalizeQuotaPayload(payload, {
      sourceEndpoint: '/exa.language_server_pb.LanguageServerService/GetUserStatus',
      now: FIXED_NOW,
    });

    expect(snapshot.fetchedAt).toBe(FIXED_NOW.toISOString());
    expect(snapshot.sourceEndpoint).toBe(
      '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    );
    expect(snapshot.planName).toBe('Antigravity Pro');

    expect(snapshot.gemini.daily).toEqual({
      remainingFraction: 0.71,
      remainingPercent: 71,
      used: null,
      limit: null,
      resetAt: '2026-12-02T15:30:00.000Z',
      resetsInLabel: '3h 30m',
      available: true,
    });
    expect(snapshot.gemini.weekly).toEqual(createUnavailableQuotaBucket());
    expect(snapshot.gemini.models).toHaveLength(1);

    expect(snapshot.claude.daily).toEqual(createUnavailableQuotaBucket());
    expect(snapshot.claude.weekly).toEqual({
      remainingFraction: 0.4,
      remainingPercent: 40,
      used: null,
      limit: null,
      resetAt: '2026-12-06T12:00:00.000Z',
      resetsInLabel: '4d',
      available: true,
    });
    expect(snapshot.claude.models).toHaveLength(1);
    expect(snapshot.claude.models[0]?.modelId).toBe('MODEL_PLACEHOLDER_M18');
  });

  it('normalizes GetCommandModelConfigs payload', () => {
    const payload = {
      clientModelConfigs: [
        {
          label: 'Gemini 2.5 Flash',
          modelOrAlias: { model: 'gemini-2.5-flash' },
          quotaInfo: {
            remainingFraction: 0.29,
            resetTime: '2026-12-02T14:00:00.000Z',
          },
        },
      ],
    };

    const snapshot = normalizeQuotaPayload(payload, {
      sourceEndpoint:
        '/exa.language_server_pb.LanguageServerService/GetCommandModelConfigs',
      now: FIXED_NOW,
    });

    expect(snapshot.gemini.daily).toEqual({
      remainingFraction: 0.29,
      remainingPercent: 29,
      used: null,
      limit: null,
      resetAt: '2026-12-02T14:00:00.000Z',
      resetsInLabel: '2h',
      available: true,
    });
    expect(snapshot.claude.daily).toEqual(createUnavailableQuotaBucket());
    expect(snapshot.claude.weekly).toEqual(createUnavailableQuotaBucket());
  });

  it('normalizes RetrieveUserQuotaSummary with count-based and provider-map payloads', () => {
    const payload = {
      quotaSummary: {
        planName: 'Team',
        providers: {
          gemini: {
            daily: {
              used: 35,
              limit: 100,
              resetAt: '2026-12-02T18:00:00.000Z',
            },
            weekly: {
              remaining: 400,
              limit: 500,
              resetAt: '2026-12-07T12:00:00.000Z',
            },
          },
          claude: {
            daily: {
              remainingPercent: 60,
              resetAt: '2026-12-02T20:00:00.000Z',
            },
          },
        },
      },
    };

    const snapshot = normalizeQuotaPayload(payload, {
      sourceEndpoint:
        '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary',
      now: FIXED_NOW,
    });

    expect(snapshot.planName).toBe('Team');
    expect(snapshot.gemini.daily).toEqual({
      remainingFraction: 0.65,
      remainingPercent: 65,
      used: 35,
      limit: 100,
      resetAt: '2026-12-02T18:00:00.000Z',
      resetsInLabel: '6h',
      available: true,
    });
    expect(snapshot.gemini.weekly).toEqual({
      remainingFraction: 0.8,
      remainingPercent: 80,
      used: 100,
      limit: 500,
      resetAt: '2026-12-07T12:00:00.000Z',
      resetsInLabel: '5d',
      available: true,
    });
    expect(snapshot.claude.daily).toEqual({
      remainingFraction: 0.6,
      remainingPercent: 60,
      used: null,
      limit: null,
      resetAt: '2026-12-02T20:00:00.000Z',
      resetsInLabel: '8h',
      available: true,
    });
    expect(snapshot.claude.weekly).toEqual(createUnavailableQuotaBucket());
  });

  it('normalizes RetrieveUserQuotaSummary with array providers and models', () => {
    const payload = {
      providers: [
        {
          provider: 'claude',
          models: [
            {
              modelId: 'claude-3-7-sonnet',
              label: 'Claude 3.7 Sonnet',
              window: 'daily',
              usedPercent: 25,
              resetAt: '2026-12-02T12:30:00.000Z',
            },
          ],
        },
      ],
    };

    const snapshot = normalizeQuotaPayload(payload, { now: FIXED_NOW });

    expect(snapshot.claude.daily).toEqual({
      remainingFraction: 0.75,
      remainingPercent: 75,
      used: null,
      limit: null,
      resetAt: '2026-12-02T12:30:00.000Z',
      resetsInLabel: '30m',
      available: true,
    });
    expect(snapshot.claude.models).toHaveLength(1);
  });

  it('aggregates multiple models conservatively by lowest remainingFraction then earliest resetAt', () => {
    const payload = {
      clientModelConfigs: [
        {
          label: 'Gemini 2.5 Pro',
          modelOrAlias: { model: 'gemini-2.5-pro' },
          quotaInfo: {
            remainingFraction: 0.8,
            resetTime: '2026-12-02T14:00:00.000Z',
          },
        },
        {
          label: 'Gemini 2.5 Flash',
          modelOrAlias: { model: 'gemini-2.5-flash' },
          quotaInfo: {
            remainingFraction: 0.35,
            resetTime: '2026-12-02T19:00:00.000Z',
          },
        },
        {
          label: 'Gemini 2.0 Experimental',
          modelOrAlias: { model: 'gemini-2.0-exp' },
          quotaInfo: {
            remainingFraction: 0.35,
            resetTime: '2026-12-02T15:00:00.000Z',
          },
        },
      ],
    };

    const snapshot = normalizeQuotaPayload(payload, { now: FIXED_NOW });

    expect(snapshot.gemini.models).toHaveLength(3);
    expect(snapshot.gemini.daily.remainingFraction).toBe(0.35);
    expect(snapshot.gemini.daily.remainingPercent).toBe(35);
    expect(snapshot.gemini.daily.resetAt).toBe('2026-12-02T15:00:00.000Z');
    expect(snapshot.gemini.daily.resetsInLabel).toBe('3h');
  });

  it('clamps out-of-range fractions and handles malformed payloads without NaN or throwing', () => {
    const clampedSnapshot = normalizeQuotaPayload(
      {
        clientModelConfigs: [
          {
            label: 'Gemini Over',
            modelOrAlias: { model: 'gemini-over' },
            quotaInfo: { remainingFraction: 1.45 },
          },
          {
            label: 'Claude Under',
            modelOrAlias: { model: 'claude-under' },
            quotaInfo: { remainingFraction: -0.25 },
          },
          {
            label: 'Claude Broken',
            modelOrAlias: { model: 'claude-broken' },
            quotaInfo: { remainingFraction: Number.NaN },
          },
          {
            label: 'Gemini Empty Quota',
            modelOrAlias: { model: 'gemini-empty' },
            quotaInfo: {},
          },
          null,
          'unexpected',
        ],
      },
      { now: FIXED_NOW },
    );

    expect(clampedSnapshot.gemini.daily.remainingFraction).toBe(1);
    expect(clampedSnapshot.gemini.daily.remainingPercent).toBe(100);
    expect(clampedSnapshot.claude.daily.remainingFraction).toBe(0);
    expect(clampedSnapshot.claude.daily.remainingPercent).toBe(0);
    expect(Number.isNaN(clampedSnapshot.claude.daily.remainingFraction)).toBe(false);

    for (const malformed of [null, undefined, 42, 'bad', [], {}]) {
      const emptySnapshot = normalizeQuotaPayload(malformed, { now: FIXED_NOW });
      expect(emptySnapshot.gemini.daily).toEqual(createUnavailableQuotaBucket());
      expect(emptySnapshot.gemini.weekly).toEqual(createUnavailableQuotaBucket());
      expect(emptySnapshot.claude.daily).toEqual(createUnavailableQuotaBucket());
      expect(emptySnapshot.claude.weekly).toEqual(createUnavailableQuotaBucket());
    }
  });
});

describe('quotaSnapshotToProviderLimits', () => {
  it('maps available count-based, fraction-only, and unavailable buckets into ProviderLimits', () => {
    const snapshot: QuotaSnapshot = {
      gemini: {
        provider: 'gemini',
        daily: {
          remainingFraction: 0.71,
          remainingPercent: 71,
          used: null,
          limit: null,
          resetAt: '2026-12-02T15:00:00.000Z',
          resetsInLabel: '3h',
          available: true,
        },
        weekly: createUnavailableQuotaBucket(),
        models: [
          {
            modelId: 'gemini-2.5-pro',
            label: 'Gemini 2.5 Pro',
            provider: 'gemini',
            window: 'daily',
            remainingFraction: 0.71,
            remainingPercent: 71,
            used: null,
            limit: null,
            resetAt: '2026-12-02T15:00:00.000Z',
            resetsInLabel: '3h',
          },
        ],
      },
      claude: {
        provider: 'claude',
        daily: {
          remainingFraction: 0,
          remainingPercent: 0,
          used: 120,
          limit: 100,
          resetAt: '2026-12-02T13:30:00.000Z',
          resetsInLabel: '1h 30m',
          available: true,
        },
        weekly: {
          remainingFraction: 0.8,
          remainingPercent: 80,
          used: 100,
          limit: 500,
          resetAt: '2026-12-08T12:00:00.000Z',
          resetsInLabel: '6d',
          available: true,
        },
        models: [],
      },
      fetchedAt: FIXED_NOW.toISOString(),
      sourceEndpoint: '/test',
    };

    const limits = quotaSnapshotToProviderLimits(snapshot);

    expect(limits.gemini.daily).toEqual({
      label: 'Daily Limit',
      subtitle: 'Remaining requests',
      used: 29,
      limit: 100,
      remaining: 71,
      percentage: 29,
      resetsAtIso: '2026-12-02T15:00:00.000Z',
      resetsInText: '3h',
      available: true,
      hasAbsoluteCounts: false,
    });
    expect(limits.gemini.weekly).toEqual({
      label: 'Weekly Limit',
      subtitle: 'Rolling 7-day pool',
      used: 0,
      limit: 0,
      remaining: 0,
      percentage: 0,
      resetsAtIso: null,
      resetsInText: '—',
      available: false,
      hasAbsoluteCounts: false,
    });
    expect(limits.gemini.models).toHaveLength(1);

    expect(limits.claude.daily).toEqual({
      label: 'Daily Limit',
      subtitle: 'Remaining requests',
      used: 120,
      limit: 100,
      remaining: 0,
      percentage: 100,
      resetsAtIso: '2026-12-02T13:30:00.000Z',
      resetsInText: '1h 30m',
      available: true,
      hasAbsoluteCounts: true,
    });
    expect(limits.claude.weekly).toEqual({
      label: 'Weekly Limit',
      subtitle: 'Rolling 7-day pool',
      used: 100,
      limit: 500,
      remaining: 400,
      percentage: 20,
      resetsAtIso: '2026-12-08T12:00:00.000Z',
      resetsInText: '6d',
      available: true,
      hasAbsoluteCounts: true,
    });
  });
});

describe('Antigravity 2.x RetrieveUserQuotaSummary (response.groups[].buckets[])', () => {
  it('normalizes response.groups[].buckets[] for Gemini and Claude weekly and 5h pools', () => {
    const payload = {
      response: {
        groups: [
          {
            displayName: 'Gemini Models',
            description: 'Models within this group: Gemini 4 Neon, Gemini 4 Hydrogen',
            buckets: [
              {
                bucketId: 'gemini-weekly',
                displayName: 'Weekly Limit Remaining',
                window: 'weekly',
                remainingFraction: 0.7903366,
                resetTime: '2026-12-08T10:13:06Z',
              },
              {
                bucketId: 'gemini-5h',
                displayName: 'Five Hour Limit Remaining',
                window: '5h',
                remainingFraction: 0.62136954,
                resetTime: '2026-12-02T17:52:44Z',
              },
            ],
          },
          {
            displayName: 'Claude and GPT models',
            description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
            buckets: [
              {
                bucketId: '3p-weekly',
                displayName: 'Weekly Limit Remaining',
                window: 'weekly',
                remainingFraction: 1,
                resetTime: '2026-12-03T19:26:17Z',
              },
              {
                bucketId: '3p-5h',
                displayName: 'Five Hour Limit Remaining',
                window: '5h',
                remainingFraction: 0.9,
              },
            ],
          },
        ],
      },
    };

    const snapshot = normalizeQuotaPayload(payload, {
      sourceEndpoint: '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary',
      now: FIXED_NOW,
    });

    expect(snapshot.gemini.weekly.available).toBe(true);
    expect(snapshot.gemini.weekly.remainingPercent).toBe(79);
    expect(snapshot.gemini.weekly.resetAt).toBe('2026-12-08T10:13:06Z');
    expect(snapshot.gemini.daily.available).toBe(true);
    expect(snapshot.gemini.daily.remainingPercent).toBe(62);
    expect(snapshot.gemini.daily.resetAt).toBe('2026-12-02T17:52:44Z');

    expect(snapshot.claude.weekly.available).toBe(true);
    expect(snapshot.claude.weekly.remainingPercent).toBe(100);
    expect(snapshot.claude.weekly.resetAt).toBe('2026-12-03T19:26:17Z');
    expect(snapshot.claude.daily.available).toBe(true);
    expect(snapshot.claude.daily.remainingPercent).toBe(90);
    expect(snapshot.claude.daily.resetAt).toBeNull();
  });

  it('merges GetUserStatus per-model snapshot with RetrieveUserQuotaSummary weekly and 5h buckets', () => {
    const primary = normalizeQuotaPayload(
      {
        userStatus: {
          planStatus: { planInfo: { planName: 'Pro' } },
          cascadeModelConfigData: {
            clientModelConfigs: [
              {
                modelId: 'gemini-4-neon-high',
                label: 'Gemini 4 Neon (High)',
                quotaInfo: {
                  remainingFraction: 0.63,
                  resetTime: '2026-12-02T17:52:44Z',
                },
              },
              {
                modelId: 'claude-sonnet-5-5-high',
                label: 'Claude Sonnet 5.5 (High)',
                quotaInfo: {
                  remainingFraction: 1,
                  resetTime: '2026-12-02T16:00:00Z',
                },
              },
            ],
          },
        },
      },
      {
        sourceEndpoint: '/exa.language_server_pb.LanguageServerService/GetUserStatus',
        now: FIXED_NOW,
      },
    );

    const summary = normalizeQuotaPayload(
      {
        response: {
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                {
                  bucketId: 'gemini-weekly',
                  window: 'weekly',
                  remainingFraction: 0.79,
                  resetTime: '2026-12-08T10:13:06Z',
                },
                {
                  bucketId: 'gemini-5h',
                  window: '5h',
                  remainingFraction: 0.62,
                  resetTime: '2026-12-02T17:52:44Z',
                },
              ],
            },
            {
              displayName: 'Claude and GPT models',
              buckets: [
                {
                  bucketId: '3p-weekly',
                  window: 'weekly',
                  remainingFraction: 0.88,
                  resetTime: '2026-12-03T19:26:17Z',
                },
                {
                  bucketId: '3p-5h',
                  window: '5h',
                  remainingFraction: 1,
                },
              ],
            },
          ],
        },
      },
      {
        sourceEndpoint: '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary',
        now: FIXED_NOW,
      },
    );

    const merged = mergeQuotaSnapshots(primary, summary);

    expect(merged.planName).toBe('Pro');
    expect(merged.sourceEndpoint).toBe(
      '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    );
    expect(merged.gemini.models).toHaveLength(1);
    expect(merged.claude.models).toHaveLength(1);
    expect(merged.gemini.weekly.available).toBe(true);
    expect(merged.gemini.weekly.remainingPercent).toBe(79);
    expect(merged.gemini.daily.remainingPercent).toBe(62);
    expect(merged.claude.weekly.available).toBe(true);
    expect(merged.claude.weekly.remainingPercent).toBe(88);
    // Preserves primary resetAt when summary 5h bucket omits resetTime
    expect(merged.claude.daily.resetAt).toBe('2026-12-02T16:00:00Z');
  });
});
