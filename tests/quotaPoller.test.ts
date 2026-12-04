import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuotaSnapshot } from '../src/shared/types';
import {
  AntigravityClientError,
  type AntigravityClientErrorCode,
} from '../src/extension/services/antigravityClient';
import { quotaSnapshotToProviderLimits } from '../src/extension/services/quotaNormalizer';
import {
  QuotaPoller,
  type QuotaPollerOptions,
  type QuotaPollerUpdate,
} from '../src/extension/services/quotaPoller';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function createSnapshot(overrides?: Partial<QuotaSnapshot>): QuotaSnapshot {
  const fetchedAt = overrides?.fetchedAt ?? '2026-12-02T14:00:00.000Z';
  return {
    gemini: {
      provider: 'gemini',
      daily: {
        remainingFraction: 0.75,
        remainingPercent: 75,
        used: 25,
        limit: 100,
        resetAt: '2026-12-03T00:00:00.000Z',
        resetsInLabel: '10h',
        available: true,
      },
      weekly: {
        remainingFraction: 0.8,
        remainingPercent: 80,
        used: 160,
        limit: 800,
        resetAt: '2026-12-08T00:00:00.000Z',
        resetsInLabel: '5d 10h',
        available: true,
      },
      models: [],
    },
    claude: {
      provider: 'claude',
      daily: {
        remainingFraction: 0.5,
        remainingPercent: 50,
        used: null,
        limit: null,
        resetAt: '2026-12-03T00:00:00.000Z',
        resetsInLabel: '10h',
        available: true,
      },
      weekly: {
        remainingFraction: 0,
        remainingPercent: 0,
        used: null,
        limit: null,
        resetAt: null,
        resetsInLabel: '—',
        available: false,
      },
      models: [],
    },
    fetchedAt,
    sourceEndpoint: '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    ...overrides,
  };
}

describe('QuotaPoller', () => {
  const activePollers: QuotaPoller[] = [];

  function trackPoller(poller: QuotaPoller): QuotaPoller {
    activePollers.push(poller);
    return poller;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    while (activePollers.length > 0) {
      activePollers.pop()?.dispose();
    }
    vi.useRealTimers();
  });

  describe('start and steady-state polling', () => {
    it('emits connecting before initial poll, then connected with mapped limits and plan name', async () => {
      const snapshot = createSnapshot({ planName: 'Antigravity Pro' });
      const deferred = createDeferred<QuotaSnapshot>();
      const fetchQuotaSnapshot = vi.fn<
        QuotaPollerOptions['client']['fetchQuotaSnapshot']
      >(() => deferred.promise);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();

      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      expect(fetchQuotaSnapshot.mock.calls[0]?.[0]?.signal).toBeInstanceOf(
        AbortSignal,
      );
      expect(updates).toEqual([
        {
          connectionStatus: 'connecting',
          connectionMessage: 'Connecting to Antigravity language server...',
          snapshot: null,
          limits: null,
          lastUpdatedIso: null,
        },
      ]);

      deferred.resolve(snapshot);
      await flushMicrotasks();

      expect(updates).toHaveLength(2);
      expect(updates[1]).toEqual({
        connectionStatus: 'connected',
        connectionMessage: 'Connected (Antigravity Pro)',
        snapshot,
        limits: quotaSnapshotToProviderLimits(snapshot),
        lastUpdatedIso: snapshot.fetchedAt,
      });
    });

    it('uses generic connected message when planName is missing or empty', async () => {
      const snapshotWithoutPlan = createSnapshot();
      const snapshotWithEmptyPlan = createSnapshot({
        planName: '',
        fetchedAt: '2026-12-02T14:00:30.000Z',
      });
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValueOnce(snapshotWithoutPlan)
        .mockResolvedValueOnce(snapshotWithEmptyPlan);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      await flushMicrotasks();

      expect(updates[1]?.connectionMessage).toBe(
        'Connected to Antigravity language server',
      );

      await vi.advanceTimersByTimeAsync(30_000);
      expect(updates).toHaveLength(3);
      expect(updates[2]).toEqual({
        connectionStatus: 'connected',
        connectionMessage: 'Connected to Antigravity language server',
        snapshot: snapshotWithEmptyPlan,
        limits: quotaSnapshotToProviderLimits(snapshotWithEmptyPlan),
        lastUpdatedIso: snapshotWithEmptyPlan.fetchedAt,
      });
    });

    it('schedules recurring polls at pollingIntervalSec without emitting connecting again', async () => {
      const snap1 = createSnapshot({ fetchedAt: '2026-12-02T14:00:00.000Z' });
      const snap2 = createSnapshot({ fetchedAt: '2026-12-02T14:00:15.000Z' });
      const snap3 = createSnapshot({ fetchedAt: '2026-12-02T14:00:30.000Z' });
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValueOnce(snap1)
        .mockResolvedValueOnce(snap2)
        .mockResolvedValueOnce(snap3);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 15,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(14_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(15_000);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);

      expect(updates.map((u) => u.connectionStatus)).toEqual([
        'connecting',
        'connected',
        'connected',
        'connected',
      ]);
      expect(updates[3]?.lastUpdatedIso).toBe(snap3.fetchedAt);
    });

    it('treats repeated start() calls as idempotent while running', async () => {
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValue(createSnapshot());
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      poller.start();
      await flushMicrotasks();
      poller.start();

      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      expect(updates.map((u) => u.connectionStatus)).toEqual([
        'connecting',
        'connected',
      ]);
    });
  });

  describe('refresh deduplication and status transitions', () => {
    it('deduplicates concurrent refresh() calls and shares the same promise', async () => {
      const deferred = createDeferred<QuotaSnapshot>();
      const fetchQuotaSnapshot = vi.fn(() => deferred.promise);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      const p1 = poller.refresh();
      const p2 = poller.refresh();
      const p3 = poller.refresh();

      expect(p1).toBe(p2);
      expect(p2).toBe(p3);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      const snapshot = createSnapshot();
      deferred.resolve(snapshot);
      await Promise.all([p1, p2, p3]);

      expect(updates.map((u) => u.connectionStatus)).toEqual([
        'connecting',
        'connected',
      ]);

      // Subsequent refresh after completion starts a new poll
      const nextSnapshot = createSnapshot({
        fetchedAt: '2026-12-02T14:01:00.000Z',
      });
      fetchQuotaSnapshot.mockResolvedValueOnce(nextSnapshot);
      const p4 = poller.refresh();
      expect(p4).not.toBe(p1);
      await p4;

      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);
    });

    it('deduplicates refresh() with an in-flight start() poll', async () => {
      const deferred = createDeferred<QuotaSnapshot>();
      const fetchQuotaSnapshot = vi.fn(() => deferred.promise);

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: () => {},
        }),
      );

      poller.start();
      const refreshPromise = poller.refresh();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      deferred.resolve(createSnapshot());
      await refreshPromise;

      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
    });

    it('does not flicker to connecting on manual refresh() when already connected, and resets timer', async () => {
      const snap1 = createSnapshot({ fetchedAt: '2026-12-02T14:00:00.000Z' });
      const snap2 = createSnapshot({ fetchedAt: '2026-12-02T14:00:10.000Z' });
      const snap3 = createSnapshot({ fetchedAt: '2026-12-02T14:00:40.000Z' });
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValueOnce(snap1)
        .mockResolvedValueOnce(snap2)
        .mockResolvedValueOnce(snap3);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      await flushMicrotasks();

      // Advance 10s into the 30s interval, then trigger manual refresh
      await vi.advanceTimersByTimeAsync(10_000);
      await poller.refresh();

      expect(updates.map((u) => u.connectionStatus)).toEqual([
        'connecting',
        'connected',
        'connected',
      ]);
      expect(updates[2]?.snapshot).toBe(snap2);

      // Original 30s mark (20s later) must NOT fire because timer was reset
      await vi.advanceTimersByTimeAsync(29_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);
    });

    it('emits connecting on manual refresh() when recovering from disconnected or error, preserving cached data', async () => {
      const initialSnap = createSnapshot({
        fetchedAt: '2026-12-02T14:00:00.000Z',
        planName: 'Pro',
      });
      const recoveredSnap1 = createSnapshot({
        fetchedAt: '2026-12-02T14:01:00.000Z',
        planName: 'Pro',
      });
      const recoveredSnap2 = createSnapshot({
        fetchedAt: '2026-12-02T14:02:00.000Z',
        planName: 'Pro',
      });

      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValueOnce(initialSnap)
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Server stopped'),
        )
        .mockResolvedValueOnce(recoveredSnap1)
        .mockRejectedValueOnce(
          new AntigravityClientError('http_error', 'HTTP 500', 500),
        )
        .mockResolvedValueOnce(recoveredSnap2);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      await flushMicrotasks();

      // Trigger failure -> disconnected
      await vi.advanceTimersByTimeAsync(30_000);
      expect(updates[2]?.connectionStatus).toBe('disconnected');

      // Manual recovery from disconnected -> emits connecting with preserved snapshot
      await poller.refresh();
      expect(updates[3]).toEqual({
        connectionStatus: 'connecting',
        connectionMessage: 'Connecting to Antigravity language server...',
        snapshot: initialSnap,
        limits: quotaSnapshotToProviderLimits(initialSnap),
        lastUpdatedIso: initialSnap.fetchedAt,
      });
      expect(updates[4]?.connectionStatus).toBe('connected');
      expect(updates[4]?.snapshot).toBe(recoveredSnap1);

      // Trigger failure -> error
      await vi.advanceTimersByTimeAsync(30_000);
      expect(updates[5]?.connectionStatus).toBe('error');

      // Manual recovery from error -> emits connecting with preserved snapshot
      await poller.refresh();
      expect(updates[6]).toEqual({
        connectionStatus: 'connecting',
        connectionMessage: 'Connecting to Antigravity language server...',
        snapshot: recoveredSnap1,
        limits: quotaSnapshotToProviderLimits(recoveredSnap1),
        lastUpdatedIso: recoveredSnap1.fetchedAt,
      });
      expect(updates[7]?.connectionStatus).toBe('connected');
      expect(updates[7]?.snapshot).toBe(recoveredSnap2);
    });

    it('does not emit connecting during automatic timer retries after a failure', async () => {
      const recovered = createSnapshot();
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockRejectedValueOnce(
          new AntigravityClientError('connection_refused', 'Refused'),
        )
        .mockResolvedValueOnce(recovered);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          minBackoffMs: 5000,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      await flushMicrotasks();

      await vi.advanceTimersByTimeAsync(5000);

      expect(updates.map((u) => u.connectionStatus)).toEqual([
        'connecting',
        'disconnected',
        'connected',
      ]);
    });

    it('passes forceRediscover: true on manual refresh() and forceRediscover: false on initial/scheduled polls', async () => {
      const fetchQuotaSnapshot = vi
        .fn<QuotaPollerOptions['client']['fetchQuotaSnapshot']>()
        .mockResolvedValue(createSnapshot());

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 15,
          onUpdate: () => {},
        }),
      );

      // Initial poll -> forceRediscover: false
      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ forceRediscover: false }),
      );

      // Scheduled poll -> forceRediscover: false
      await vi.advanceTimersByTimeAsync(15_000);
      expect(fetchQuotaSnapshot).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ forceRediscover: false }),
      );

      // Manual refresh() -> forceRediscover: true
      await poller.refresh();
      expect(fetchQuotaSnapshot).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ forceRediscover: true }),
      );
    });
  });

  describe('failure classification and cached state preservation', () => {
    const disconnectedCodes: AntigravityClientErrorCode[] = [
      'not_running',
      'no_listening_port',
      'connection_refused',
      'probe_failed',
    ];

    const errorCodes: AntigravityClientErrorCode[] = [
      'auth_failed',
      'timeout',
      'http_error',
      'invalid_response',
      'no_csrf_token',
    ];

    it.each(disconnectedCodes)(
      'classifies AntigravityClientError(%s) as disconnected',
      async (code) => {
        const updates: QuotaPollerUpdate[] = [];
        const poller = trackPoller(
          new QuotaPoller({
            client: {
              fetchQuotaSnapshot: vi.fn().mockRejectedValueOnce(
                new AntigravityClientError(code, `Msg for ${code}`),
              ),
            },
            pollingIntervalSec: 30,
            onUpdate: (update) => updates.push(update),
          }),
        );

        await poller.refresh();

        expect(updates).toEqual([
          {
            connectionStatus: 'connecting',
            connectionMessage: 'Connecting to Antigravity language server...',
            snapshot: null,
            limits: null,
            lastUpdatedIso: null,
          },
          {
            connectionStatus: 'disconnected',
            connectionMessage: `Msg for ${code}`,
            snapshot: null,
            limits: null,
            lastUpdatedIso: null,
          },
        ]);
      },
    );

    it.each(errorCodes)(
      'classifies AntigravityClientError(%s) as error',
      async (code) => {
        const updates: QuotaPollerUpdate[] = [];
        const poller = trackPoller(
          new QuotaPoller({
            client: {
              fetchQuotaSnapshot: vi.fn().mockRejectedValueOnce(
                new AntigravityClientError(code, `Err for ${code}`),
              ),
            },
            pollingIntervalSec: 30,
            onUpdate: (update) => updates.push(update),
          }),
        );

        await poller.refresh();

        expect(updates[1]).toEqual({
          connectionStatus: 'error',
          connectionMessage: `Err for ${code}`,
          snapshot: null,
          limits: null,
          lastUpdatedIso: null,
        });
      },
    );

    it('classifies generic Error and non-Error thrown values as error', async () => {
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockRejectedValueOnce(new Error('Unexpected failure'))
        .mockRejectedValueOnce('raw string failure');
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      await poller.refresh();
      expect(updates[1]?.connectionStatus).toBe('error');
      expect(updates[1]?.connectionMessage).toBe('Unexpected failure');

      await poller.refresh();
      expect(updates[3]?.connectionStatus).toBe('error');
      expect(updates[3]?.connectionMessage).toBe(
        'Failed to fetch Antigravity quota',
      );
    });

    it('preserves lastSnapshot, lastLimits, and lastUpdatedIso across transient disconnects and errors', async () => {
      const snapshot = createSnapshot({
        fetchedAt: '2026-12-02T14:05:00.000Z',
        planName: 'Team',
      });
      const expectedLimits = quotaSnapshotToProviderLimits(snapshot);

      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValueOnce(snapshot)
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Process exited'),
        )
        .mockRejectedValueOnce(
          new AntigravityClientError('timeout', 'Timed out'),
        );
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 10,
          minBackoffMs: 5000,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      await flushMicrotasks();

      await vi.advanceTimersByTimeAsync(10_000);
      expect(updates[2]).toEqual({
        connectionStatus: 'disconnected',
        connectionMessage: 'Process exited',
        snapshot,
        limits: expectedLimits,
        lastUpdatedIso: snapshot.fetchedAt,
      });

      await vi.advanceTimersByTimeAsync(5000);
      expect(updates[3]).toEqual({
        connectionStatus: 'error',
        connectionMessage: 'Timed out',
        snapshot,
        limits: expectedLimits,
        lastUpdatedIso: snapshot.fetchedAt,
      });
    });
  });

  describe('exponential backoff and recovery', () => {
    it('applies exponential backoff (5s -> 10s -> 20s -> 40s -> 60s cap) and resets to normal interval on success', async () => {
      const recoverySnap = createSnapshot({
        fetchedAt: '2026-12-02T14:10:00.000Z',
      });
      const secondSnap = createSnapshot({
        fetchedAt: '2026-12-02T14:10:30.000Z',
      });

      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Fail 1'),
        )
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Fail 2'),
        )
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Fail 3'),
        )
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Fail 4'),
        )
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Fail 5'),
        )
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Fail 6'),
        )
        .mockResolvedValueOnce(recoverySnap)
        .mockResolvedValueOnce(secondSnap)
        .mockRejectedValueOnce(
          new AntigravityClientError('not_running', 'Fail after recovery'),
        )
        .mockResolvedValueOnce(secondSnap);

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: () => {},
        }),
      );

      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      // Failure 1 -> 5,000ms
      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      // Failure 2 -> 10,000ms
      await vi.advanceTimersByTimeAsync(9999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);

      // Failure 3 -> 20,000ms
      await vi.advanceTimersByTimeAsync(19_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(4);

      // Failure 4 -> 40,000ms
      await vi.advanceTimersByTimeAsync(39_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(5);

      // Failure 5 -> 80,000ms capped at 60,000ms
      await vi.advanceTimersByTimeAsync(59_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(5);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(6);

      // Failure 6 -> still capped at 60,000ms, then succeeds
      await vi.advanceTimersByTimeAsync(59_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(6);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(7);

      // After recovery, resumes normal 30,000ms interval
      await vi.advanceTimersByTimeAsync(29_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(7);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(8);

      // Next poll fails -> backoff starts fresh at 5,000ms (not 60,000ms)
      await vi.advanceTimersByTimeAsync(30_000);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(9);

      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(9);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(10);
    });

    it('honors custom minBackoffMs and maxBackoffMs options', async () => {
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockRejectedValueOnce(new Error('Fail 1'))
        .mockRejectedValueOnce(new Error('Fail 2'))
        .mockRejectedValueOnce(new Error('Fail 3'))
        .mockResolvedValueOnce(createSnapshot());

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 60,
          minBackoffMs: 1000,
          maxBackoffMs: 2500,
          onUpdate: () => {},
        }),
      );

      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      // Fail 1 -> 1000ms
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      // Fail 2 -> 2000ms
      await vi.advanceTimersByTimeAsync(1999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);

      // Fail 3 -> 4000ms capped at 2500ms
      await vi.advanceTimersByTimeAsync(2499);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(4);
    });
  });

  describe('setPollingIntervalSec clamping and rescheduling', () => {
    it('clamps constructor intervals to [5, 300] and defaults non-finite values to 30s', async () => {
      const testCases: Array<{ input: number; expectedMs: number }> = [
        { input: 1, expectedMs: 5_000 },
        { input: -20, expectedMs: 5_000 },
        { input: 4.4, expectedMs: 5_000 },
        { input: 500, expectedMs: 300_000 },
        { input: 12.6, expectedMs: 13_000 },
        { input: Number.NaN, expectedMs: 30_000 },
        { input: Number.POSITIVE_INFINITY, expectedMs: 30_000 },
        { input: Number.NEGATIVE_INFINITY, expectedMs: 30_000 },
      ];

      for (const { input, expectedMs } of testCases) {
        const fetchQuotaSnapshot = vi
          .fn<() => Promise<QuotaSnapshot>>()
          .mockResolvedValue(createSnapshot());

        const poller = trackPoller(
          new QuotaPoller({
            client: { fetchQuotaSnapshot },
            pollingIntervalSec: input,
            onUpdate: () => {},
          }),
        );

        poller.start();
        await flushMicrotasks();
        expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(expectedMs - 1);
        expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1);
        expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

        poller.dispose();
      }
    });

    it('clamps setPollingIntervalSec values and reschedules active non-backoff timer immediately', async () => {
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValue(createSnapshot());

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 60,
          onUpdate: () => {},
        }),
      );

      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      // Advance 10s into 60s timer, then clamp below min (2 -> 5s)
      await vi.advanceTimersByTimeAsync(10_000);
      poller.setPollingIntervalSec(2);

      // Rescheduled immediately for 5,000ms from now
      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      // Clamp above max (999 -> 300s)
      poller.setPollingIntervalSec(999);
      await vi.advanceTimersByTimeAsync(299_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);

      // Non-finite resets to 30s
      poller.setPollingIntervalSec(Number.NaN);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(4);
    });

    it('does not override an active backoff timer when setPollingIntervalSec is called, then applies new interval on recovery', async () => {
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockRejectedValueOnce(new Error('Transient failure'))
        .mockResolvedValueOnce(createSnapshot())
        .mockResolvedValueOnce(createSnapshot());

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          minBackoffMs: 5000,
          onUpdate: () => {},
        }),
      );

      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      // In backoff (5s pending); changing interval to 12s must NOT override the 5s backoff timer
      poller.setPollingIntervalSec(12);

      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      // Now recovered; next poll should use the updated 12s interval
      await vi.advanceTimersByTimeAsync(11_999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(3);
    });

    it('uses updated interval when setPollingIntervalSec is called while a poll is in flight', async () => {
      const deferred = createDeferred<QuotaSnapshot>();
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockReturnValueOnce(deferred.promise)
        .mockResolvedValueOnce(createSnapshot());

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: () => {},
        }),
      );

      poller.start();
      poller.setPollingIntervalSec(8);

      deferred.resolve(createSnapshot());
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(7999);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);
    });
  });

  describe('stop, dispose, and AbortController lifecycle', () => {
    it('stop() cancels pending timers without affecting future start()', async () => {
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockResolvedValue(createSnapshot());
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 10,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      poller.stop();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      // Can restart after stop() (not disposed)
      poller.start();
      await flushMicrotasks();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);
      // Since hasPolledOnce is true, automatic poll on restart does not emit connecting
      expect(updates.map((u) => u.connectionStatus)).toEqual([
        'connecting',
        'connected',
        'connected',
      ]);
    });

    it('stop() aborts in-flight signal and suppresses onUpdate when the aborted request resolves or rejects', async () => {
      const firstDeferred = createDeferred<QuotaSnapshot>();
      const secondDeferred = createDeferred<QuotaSnapshot>();
      const signals: AbortSignal[] = [];
      let abortEventFired = false;

      const fetchQuotaSnapshot = vi.fn(
        (options?: { signal?: AbortSignal }) => {
          if (options?.signal) {
            signals.push(options.signal);
          }
          return signals.length === 1
            ? firstDeferred.promise
            : secondDeferred.promise;
        },
      );
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 10,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      expect(signals).toHaveLength(1);
      signals[0]!.addEventListener('abort', () => {
        abortEventFired = true;
      });

      poller.stop();
      expect(signals[0]!.aborted).toBe(true);
      expect(abortEventFired).toBe(true);
      expect(updates).toHaveLength(1); // Only initial connecting

      // Late resolution after stop() must not emit or schedule a timer
      firstDeferred.resolve(createSnapshot());
      await flushMicrotasks();
      await vi.advanceTimersByTimeAsync(30_000);

      expect(updates).toHaveLength(1);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);

      // Repeat with late rejection after stop()
      void poller.refresh();
      expect(signals).toHaveLength(2);
      expect(updates).toHaveLength(2); // connecting emitted for new refresh
      poller.stop();
      expect(signals[1]!.aborted).toBe(true);

      secondDeferred.reject(new AntigravityClientError('timeout', 'Late error'));
      await flushMicrotasks();

      expect(updates).toHaveLength(2);
    });

    it('handles stop() followed immediately by refresh() without the old aborted promise clearing the new inFlightRefresh', async () => {
      const firstDeferred = createDeferred<QuotaSnapshot>();
      const secondDeferred = createDeferred<QuotaSnapshot>();
      const fetchQuotaSnapshot = vi
        .fn<() => Promise<QuotaSnapshot>>()
        .mockReturnValueOnce(firstDeferred.promise)
        .mockReturnValueOnce(secondDeferred.promise);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 30,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      poller.stop();

      const refreshPromise = poller.refresh();
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      // Settle old aborted request first
      firstDeferred.resolve(createSnapshot({ planName: 'Stale' }));
      await flushMicrotasks();

      // Concurrent refresh() must still deduplicate against the second in-flight request
      const deduplicatedRefresh = poller.refresh();
      expect(deduplicatedRefresh).toBe(refreshPromise);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(2);

      const freshSnapshot = createSnapshot({ planName: 'Fresh' });
      secondDeferred.resolve(freshSnapshot);
      await refreshPromise;

      const connectedUpdates = updates.filter(
        (u) => u.connectionStatus === 'connected',
      );
      expect(connectedUpdates).toHaveLength(1);
      expect(connectedUpdates[0]?.connectionMessage).toBe('Connected (Fresh)');
    });

    it('dispose() cancels timers, aborts in-flight requests, prevents further emissions, and makes subsequent calls no-ops', async () => {
      const deferred = createDeferred<QuotaSnapshot>();
      const fetchQuotaSnapshot = vi.fn(() => deferred.promise);
      const updates: QuotaPollerUpdate[] = [];
      let signalRef: AbortSignal | undefined;

      fetchQuotaSnapshot.mockImplementation((options?: { signal?: AbortSignal }) => {
        signalRef = options?.signal;
        return deferred.promise;
      });

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 10,
          onUpdate: (update) => updates.push(update),
        }),
      );

      poller.start();
      expect(updates).toHaveLength(1);
      expect(signalRef?.aborted).toBe(false);

      poller.dispose();
      poller.dispose(); // idempotent

      expect(signalRef?.aborted).toBe(true);

      // Late resolution after dispose() emits nothing
      deferred.resolve(createSnapshot());
      await flushMicrotasks();
      expect(updates).toHaveLength(1);

      // start(), refresh(), setPollingIntervalSec() after dispose() are no-ops
      poller.start();
      poller.setPollingIntervalSec(5);
      await expect(poller.refresh()).resolves.toBeUndefined();

      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchQuotaSnapshot).toHaveBeenCalledTimes(1);
      expect(updates).toHaveLength(1);
    });

    it('suppresses onUpdate when in-flight request rejects with AbortError or generic Error after dispose()', async () => {
      const deferred = createDeferred<QuotaSnapshot>();
      const fetchQuotaSnapshot = vi.fn(() => deferred.promise);
      const updates: QuotaPollerUpdate[] = [];

      const poller = trackPoller(
        new QuotaPoller({
          client: { fetchQuotaSnapshot },
          pollingIntervalSec: 10,
          onUpdate: (update) => updates.push(update),
        }),
      );

      const refreshPromise = poller.refresh();
      poller.dispose();

      const abortError = new Error('The operation was aborted');
      abortError.name = 'AbortError';
      deferred.reject(abortError);
      await refreshPromise;

      expect(updates).toHaveLength(1); // Only initial connecting before dispose
    });
  });
});
