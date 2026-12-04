import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AntigravityClient,
  AntigravityClientError,
  isAbortError,
  RPC_ENDPOINTS,
  type RpcTransportFn,
} from '../src/extension/services/antigravityClient';
import type {
  DiscoveryErrorCode,
  DiscoveryResult,
  ServerConnectionInfo,
} from '../src/shared/types';

function makeConnection(
  overrides: Partial<ServerConnectionInfo> = {},
): ServerConnectionInfo {
  return {
    pid: 12345,
    port: 41234,
    protocol: 'http',
    csrfToken: 'secret-csrf-token-12345',
    discoveredAt: '2026-12-02T12:00:00.000Z',
    ...overrides,
  };
}

function makeUserStatusPayload(
  geminiRemaining = 0.8,
  claudeRemaining = 0.6,
  includeWeekly = true,
): Record<string, unknown> {
  const configs: Array<Record<string, unknown>> = [
    {
      modelOrAlias: { model: 'gemini-2.5-pro' },
      label: 'Gemini 2.5 Pro',
      quotaInfo: {
        remainingFraction: geminiRemaining,
        resetTime: '2026-12-03T12:00:00.000Z',
      },
    },
    {
      modelOrAlias: { model: 'claude-sonnet-4' },
      label: 'Claude Sonnet 4',
      quotaInfo: {
        remainingFraction: claudeRemaining,
        resetTime: '2026-12-03T12:00:00.000Z',
      },
    },
  ];

  if (includeWeekly) {
    configs.push(
      {
        modelOrAlias: { model: 'gemini-weekly' },
        label: 'Gemini Weekly',
        quotaInfo: {
          window: 'weekly',
          remainingFraction: geminiRemaining,
          resetTime: '2026-12-09T12:00:00.000Z',
        },
      },
      {
        modelOrAlias: { model: 'claude-weekly' },
        label: 'Claude Weekly',
        quotaInfo: {
          window: 'weekly',
          remainingFraction: claudeRemaining,
          resetTime: '2026-12-09T12:00:00.000Z',
        },
      },
    );
  }

  return {
    userStatus: {
      planStatus: {
        planInfo: {
          planName: 'Pro',
        },
      },
      cascadeModelConfigData: {
        clientModelConfigs: configs,
      },
    },
  };
}

function makeCommandModelConfigsPayload(
  remainingFraction = 0.75,
): Record<string, unknown> {
  return {
    cascadeModelConfigData: {
      clientModelConfigs: [
        {
          modelOrAlias: { model: 'gemini-2.5-flash' },
          label: 'Gemini 2.5 Flash',
          quotaInfo: {
            remainingFraction,
            resetTime: '2026-12-03T12:00:00.000Z',
          },
        },
        {
          modelOrAlias: { model: 'gemini-weekly' },
          label: 'Gemini Weekly',
          quotaInfo: {
            window: 'weekly',
            remainingFraction,
            resetTime: '2026-12-09T12:00:00.000Z',
          },
        },
        {
          modelOrAlias: { model: 'claude-weekly' },
          label: 'Claude Weekly',
          quotaInfo: {
            window: 'weekly',
            remainingFraction,
            resetTime: '2026-12-09T12:00:00.000Z',
          },
        },
      ],
    },
  };
}

function makeQuotaSummaryPayload(
  remainingFraction = 0.5,
): Record<string, unknown> {
  return {
    quotaSummary: {
      providers: {
        claude: {
          daily: {
            remainingFraction,
            used: 50,
            limit: 100,
            resetAt: '2026-12-03T12:00:00.000Z',
          },
        },
      },
    },
  };
}

interface CapturedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
  parsedBody: unknown;
}

interface EphemeralServer {
  port: number;
  requests: CapturedRequest[];
  close: () => Promise<void>;
}

async function startLoopbackServer(
  handler: (
    req: CapturedRequest,
    res: http.ServerResponse,
  ) => void | Promise<void>,
): Promise<EphemeralServer> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsedBody: unknown;
      try {
        parsedBody = rawBody.length > 0 ? JSON.parse(rawBody) : undefined;
      } catch {
        parsedBody = undefined;
      }

      const captured: CapturedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        rawBody,
        parsedBody,
      };
      requests.push(captured);

      Promise.resolve(handler(captured, res)).catch(() => {
        if (!res.headersSent) {
          res.statusCode = 500;
        }
        res.end();
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo | null;
  if (!address) {
    throw new Error('Failed to bind ephemeral loopback server');
  }

  return {
    port: address.port,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      }),
  };
}

async function getUnusedLoopbackPort(): Promise<number> {
  const server = await startLoopbackServer((_req, res) => {
    res.statusCode = 200;
    res.end('{}');
  });
  const port = server.port;
  await server.close();
  return port;
}

describe('AntigravityClient', () => {
  const activeServers: EphemeralServer[] = [];
  const activeClients: AntigravityClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      activeClients.pop()?.dispose();
    }
    while (activeServers.length > 0) {
      const server = activeServers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  function trackClient(client: AntigravityClient): AntigravityClient {
    activeClients.push(client);
    return client;
  }

  describe('discovery and connection caching', () => {
    it('calls discover() once on first fetchQuotaSnapshot() and reuses cached ServerConnectionInfo', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async () =>
        makeUserStatusPayload(),
      );

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      const first = await client.fetchQuotaSnapshot();
      const second = await client.fetchQuotaSnapshot();

      expect(discover).toHaveBeenCalledTimes(1);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(transport).toHaveBeenNthCalledWith(
        1,
        connection,
        RPC_ENDPOINTS.GET_USER_STATUS,
        {
          metadata: {
            ideName: 'antigravity',
            extensionName: 'antigravity',
            locale: 'en',
          },
        },
        expect.objectContaining({ signal: undefined }),
      );
      expect(first.gemini.daily.remainingPercent).toBe(80);
      expect(second.claude.daily.remainingPercent).toBe(60);
    });

    it('bypasses cache and invokes discover() again on forceRediscover: true and clearConnection()', async () => {
      const firstConn = makeConnection({ port: 41001, pid: 101 });
      const secondConn = makeConnection({ port: 41002, pid: 102 });
      const thirdConn = makeConnection({ port: 41003, pid: 103 });

      const discover = vi
        .fn<() => Promise<DiscoveryResult>>()
        .mockResolvedValueOnce({ ok: true, connection: firstConn })
        .mockResolvedValueOnce({ ok: true, connection: secondConn })
        .mockResolvedValueOnce({ ok: true, connection: thirdConn });

      const transport = vi.fn<RpcTransportFn>(async () =>
        makeUserStatusPayload(),
      );

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      await client.fetchQuotaSnapshot();
      await client.fetchQuotaSnapshot({ forceRediscover: true });
      client.clearConnection();
      await client.fetchQuotaSnapshot();

      expect(discover).toHaveBeenCalledTimes(3);
      expect(transport.mock.calls[0]?.[0]).toEqual(firstConn);
      expect(transport.mock.calls[1]?.[0]).toEqual(secondConn);
      expect(transport.mock.calls[2]?.[0]).toEqual(thirdConn);
    });

    it.each<DiscoveryErrorCode>([
      'not_running',
      'no_csrf_token',
      'no_listening_port',
      'probe_failed',
    ])(
      'propagates discovery failure "%s" as AntigravityClientError with matching code',
      async (code) => {
        const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
          ok: false,
          error: {
            code,
            message: `Discovery failed with ${code}`,
          },
        }));
        const transport = vi.fn<RpcTransportFn>();
        const client = trackClient(
          new AntigravityClient({ discover, transport }),
        );

        await expect(client.fetchQuotaSnapshot()).rejects.toMatchObject({
          name: 'AntigravityClientError',
          code,
          message: `Discovery failed with ${code}`,
        });
        expect(transport).not.toHaveBeenCalled();
      },
    );
  });

  describe('endpoint fallback sequence', () => {
    it('uses GET_USER_STATUS first and returns normalized QuotaSnapshot with matching sourceEndpoint', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async () =>
        makeUserStatusPayload(0.85, 0.4),
      );

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(transport).toHaveBeenCalledTimes(1);
      expect(transport).toHaveBeenCalledWith(
        connection,
        RPC_ENDPOINTS.GET_USER_STATUS,
        {
          metadata: {
            ideName: 'antigravity',
            extensionName: 'antigravity',
            locale: 'en',
          },
        },
        expect.any(Object),
      );
      expect(snapshot.sourceEndpoint).toBe(RPC_ENDPOINTS.GET_USER_STATUS);
      expect(snapshot.planName).toBe('Pro');
      expect(snapshot.gemini.daily.remainingPercent).toBe(85);
      expect(snapshot.claude.daily.remainingPercent).toBe(40);
    });

    it('enriches GET_USER_STATUS with RETRIEVE_USER_QUOTA_SUMMARY when weekly buckets are missing', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async (_conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_USER_STATUS) {
          return makeUserStatusPayload(0.63, 1, false);
        }
        if (methodPath === RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY) {
          return {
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
                      remainingFraction: 0.95,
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
          };
        }
        throw new Error(`Unexpected endpoint: ${methodPath}`);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(transport).toHaveBeenCalledTimes(2);
      expect(transport.mock.calls[0]?.[1]).toBe(RPC_ENDPOINTS.GET_USER_STATUS);
      expect(transport.mock.calls[1]?.[1]).toBe(
        RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY,
      );
      expect(snapshot.planName).toBe('Pro');
      expect(snapshot.sourceEndpoint).toBe(RPC_ENDPOINTS.GET_USER_STATUS);
      expect(snapshot.gemini.weekly.available).toBe(true);
      expect(snapshot.gemini.weekly.remainingPercent).toBe(79);
      expect(snapshot.gemini.daily.remainingPercent).toBe(62);
      expect(snapshot.gemini.models).toHaveLength(1);
      expect(snapshot.claude.weekly.available).toBe(true);
      expect(snapshot.claude.weekly.remainingPercent).toBe(95);
      expect(snapshot.claude.daily.remainingPercent).toBe(100);
    });

    it('returns primary GET_USER_STATUS snapshot cleanly if RETRIEVE_USER_QUOTA_SUMMARY enrichment fails', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async (_conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_USER_STATUS) {
          return makeUserStatusPayload(0.85, 0.4, false);
        }
        throw new AntigravityClientError('http_error', 'HTTP 501', 501);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(transport).toHaveBeenCalledTimes(2);
      expect(snapshot.gemini.daily.remainingPercent).toBe(85);
      expect(snapshot.gemini.weekly.available).toBe(false);
      expect(snapshot.claude.daily.remainingPercent).toBe(40);
      expect(snapshot.claude.weekly.available).toBe(false);
    });

    it.each<number>([404, 501])(
      'falls back to GET_COMMAND_MODEL_CONFIGS when GET_USER_STATUS returns HTTP %i',
      async (statusCode) => {
        const connection = makeConnection();
        const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
          ok: true,
          connection,
        }));
        const transport = vi.fn<RpcTransportFn>(async (_conn, methodPath) => {
          if (methodPath === RPC_ENDPOINTS.GET_USER_STATUS) {
            throw new AntigravityClientError(
              'http_error',
              `HTTP ${statusCode}`,
              statusCode,
            );
          }
          if (methodPath === RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS) {
            return makeCommandModelConfigsPayload(0.72);
          }
          throw new Error(`Unexpected endpoint: ${methodPath}`);
        });

        const client = trackClient(
          new AntigravityClient({ discover, transport }),
        );

        const snapshot = await client.fetchQuotaSnapshot();

        expect(transport).toHaveBeenCalledTimes(2);
        expect(transport.mock.calls[0]?.[1]).toBe(
          RPC_ENDPOINTS.GET_USER_STATUS,
        );
        expect(transport.mock.calls[1]?.[1]).toBe(
          RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS,
        );
        expect(transport.mock.calls[1]?.[2]).toEqual({
          metadata: {
            ideName: 'antigravity',
            extensionName: 'antigravity',
            locale: 'en',
          },
        });
        expect(snapshot.sourceEndpoint).toBe(
          RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS,
        );
        expect(snapshot.gemini.daily.remainingPercent).toBe(72);
      },
    );

    it('falls back to GET_COMMAND_MODEL_CONFIGS when GET_USER_STATUS returns an empty payload', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async (_conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_USER_STATUS) {
          return { userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } };
        }
        return makeCommandModelConfigsPayload(0.66);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(transport).toHaveBeenCalledTimes(2);
      expect(snapshot.sourceEndpoint).toBe(
        RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS,
      );
      expect(snapshot.gemini.daily.remainingPercent).toBe(66);
    });

    it('falls back to RETRIEVE_USER_QUOTA_SUMMARY when both prior endpoints return 404 or empty', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async (_conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_USER_STATUS) {
          throw new AntigravityClientError('http_error', 'Not found', 404);
        }
        if (methodPath === RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS) {
          return {};
        }
        return makeQuotaSummaryPayload(0.5);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(transport).toHaveBeenCalledTimes(3);
      expect(transport.mock.calls[2]?.[1]).toBe(
        RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY,
      );
      expect(transport.mock.calls[2]?.[2]).toEqual({});
      expect(snapshot.sourceEndpoint).toBe(
        RPC_ENDPOINTS.RETRIEVE_USER_QUOTA_SUMMARY,
      );
      expect(snapshot.claude.daily.remainingPercent).toBe(50);
      expect(snapshot.claude.daily.used).toBe(50);
      expect(snapshot.claude.daily.limit).toBe(100);
    });

    it('throws http_error when all endpoints fail with 404/501', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async (_conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_USER_STATUS) {
          throw new AntigravityClientError('http_error', 'HTTP 404', 404);
        }
        if (methodPath === RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS) {
          throw new AntigravityClientError('http_error', 'HTTP 501', 501);
        }
        throw new AntigravityClientError('http_error', 'HTTP 404', 404);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      await expect(client.fetchQuotaSnapshot()).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'http_error',
        statusCode: 404,
      });
      expect(transport).toHaveBeenCalledTimes(3);
    });

    it('returns empty snapshot if at least one endpoint returned 200 with empty data while others return 404/501', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async (_conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_USER_STATUS) {
          throw new AntigravityClientError('http_error', 'HTTP 404', 404);
        }
        if (methodPath === RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS) {
          return { clientModelConfigs: [] };
        }
        throw new AntigravityClientError('http_error', 'HTTP 501', 501);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(transport).toHaveBeenCalledTimes(3);
      expect(snapshot.sourceEndpoint).toBe(
        RPC_ENDPOINTS.GET_COMMAND_MODEL_CONFIGS,
      );
      expect(snapshot.gemini.daily.available).toBe(false);
      expect(snapshot.claude.daily.available).toBe(false);
    });

    it('does NOT fall back on non-404/501 HTTP errors (e.g., 500)', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async () => {
        throw new AntigravityClientError('http_error', 'Server Error', 500);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      await expect(client.fetchQuotaSnapshot()).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'http_error',
        statusCode: 500,
      });
      expect(transport).toHaveBeenCalledTimes(1);
    });

    it('does NOT fall back on timeout errors', async () => {
      const connection = makeConnection();
      const discover = vi.fn<() => Promise<DiscoveryResult>>(async () => ({
        ok: true,
        connection,
      }));
      const transport = vi.fn<RpcTransportFn>(async () => {
        throw new AntigravityClientError('timeout', 'Timed out');
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      await expect(client.fetchQuotaSnapshot()).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'timeout',
      });
      expect(transport).toHaveBeenCalledTimes(1);
    });
  });

  describe('automatic re-discovery retry', () => {
    it.each<['connection_refused' | 'auth_failed', number | undefined]>([
      ['connection_refused', undefined],
      ['auth_failed', 401],
    ])(
      'clears cache, re-discovers once, and retries once cleanly when cached connection fails with %s',
      async (errorCode, statusCode) => {
        const staleConn = makeConnection({ port: 41111, csrfToken: 'old-tok' });
        const freshConn = makeConnection({ port: 42222, csrfToken: 'new-tok' });

        const discover = vi
          .fn<() => Promise<DiscoveryResult>>()
          .mockResolvedValueOnce({ ok: true, connection: staleConn })
          .mockResolvedValueOnce({ ok: true, connection: freshConn });

        let callCount = 0;
        const transport = vi.fn<RpcTransportFn>(async (conn) => {
          callCount += 1;
          if (callCount === 1) {
            return makeUserStatusPayload(0.9, 0.9);
          }
          if (conn.port === staleConn.port) {
            throw new AntigravityClientError(
              errorCode,
              `Failed with ${errorCode}`,
              statusCode,
            );
          }
          return makeUserStatusPayload(0.55, 0.45);
        });

        const client = trackClient(
          new AntigravityClient({ discover, transport }),
        );

        // First call populates the cached connection.
        await client.fetchQuotaSnapshot();
        expect(discover).toHaveBeenCalledTimes(1);

        // Second call uses stale cached connection, fails, clears cache, re-discovers, and succeeds.
        const retried = await client.fetchQuotaSnapshot();

        expect(discover).toHaveBeenCalledTimes(2);
        expect(transport).toHaveBeenCalledTimes(3);
        expect(transport.mock.calls[1]?.[0]).toEqual(staleConn);
        expect(transport.mock.calls[2]?.[0]).toEqual(freshConn);
        expect(retried.gemini.daily.remainingPercent).toBe(55);
      },
    );

    it.each<['connection_refused' | 'auth_failed', number | undefined]>([
      ['connection_refused', undefined],
      ['auth_failed', 403],
    ])(
      'clears cache and throws immediately without retry loop when freshly discovered connection fails with %s',
      async (errorCode, statusCode) => {
        const firstConn = makeConnection({ port: 41111 });
        const secondConn = makeConnection({ port: 42222 });

        const discover = vi
          .fn<() => Promise<DiscoveryResult>>()
          .mockResolvedValueOnce({ ok: true, connection: firstConn })
          .mockResolvedValueOnce({ ok: true, connection: secondConn });

        const transport = vi.fn<RpcTransportFn>(async (conn) => {
          if (conn.port === firstConn.port) {
            throw new AntigravityClientError(
              errorCode,
              `Immediate ${errorCode}`,
              statusCode,
            );
          }
          return makeUserStatusPayload(0.8, 0.8);
        });

        const client = trackClient(
          new AntigravityClient({ discover, transport }),
        );

        await expect(client.fetchQuotaSnapshot()).rejects.toMatchObject({
          name: 'AntigravityClientError',
          code: errorCode,
        });
        expect(discover).toHaveBeenCalledTimes(1);
        expect(transport).toHaveBeenCalledTimes(1);

        // Cache must have been cleared on failure so next call invokes discover() again.
        const recovered = await client.fetchQuotaSnapshot();
        expect(discover).toHaveBeenCalledTimes(2);
        expect(recovered.gemini.daily.remainingPercent).toBe(80);
      },
    );

    it('clears cache and rethrows when cached-connection retry also fails', async () => {
      const firstConn = makeConnection({ port: 41111 });
      const secondConn = makeConnection({ port: 42222 });
      const thirdConn = makeConnection({ port: 43333 });

      const discover = vi
        .fn<() => Promise<DiscoveryResult>>()
        .mockResolvedValueOnce({ ok: true, connection: firstConn })
        .mockResolvedValueOnce({ ok: true, connection: secondConn })
        .mockResolvedValueOnce({ ok: true, connection: thirdConn });

      let firstCall = true;
      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (firstCall) {
          firstCall = false;
          return makeUserStatusPayload();
        }
        if (conn.port !== thirdConn.port) {
          throw new AntigravityClientError('connection_refused', 'Refused');
        }
        return makeUserStatusPayload(0.7, 0.7);
      });

      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      await client.fetchQuotaSnapshot();

      await expect(client.fetchQuotaSnapshot()).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'connection_refused',
      });
      expect(discover).toHaveBeenCalledTimes(2);
      expect(transport).toHaveBeenCalledTimes(3);

      // Next call should re-discover rather than reusing failed secondConn.
      const recovered = await client.fetchQuotaSnapshot();
      expect(discover).toHaveBeenCalledTimes(3);
      expect(recovered.gemini.daily.remainingPercent).toBe(70);
    });
  });

  describe('real local loopback HTTP transport integration (defaultTransport)', () => {
    it('sends POST with required Connect-RPC headers and JSON body, and parses response', async () => {
      const secretToken = 'csrf-secret-value-abc123';
      const server = await startLoopbackServer((_req, res) => {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(makeUserStatusPayload(0.88, 0.42)));
      });
      activeServers.push(server);

      const connection = makeConnection({
        port: server.port,
        protocol: 'http',
        csrfToken: secretToken,
      });

      const client = trackClient(
        new AntigravityClient({
          discover: async () => ({ ok: true, connection }),
        }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(server.requests).toHaveLength(1);
      const captured = server.requests[0];
      expect(captured?.method).toBe('POST');
      expect(captured?.url).toBe(RPC_ENDPOINTS.GET_USER_STATUS);
      expect(captured?.headers['x-codeium-csrf-token']).toBe(secretToken);
      expect(captured?.headers['x-antigravity-csrf-token']).toBe(secretToken);
      expect(captured?.headers['connect-protocol-version']).toBe('1');
      expect(captured?.headers['content-type']).toBe('application/json');
      expect(captured?.parsedBody).toEqual({
        metadata: {
          ideName: 'antigravity',
          extensionName: 'antigravity',
          locale: 'en',
        },
      });
      expect(snapshot.gemini.daily.remainingPercent).toBe(88);
      expect(snapshot.claude.daily.remainingPercent).toBe(42);
    });

    it.each<number>([401, 403])(
      'maps HTTP %i to AntigravityClientError("auth_failed") and never leaks CSRF token in error.message',
      async (statusCode) => {
        const secretToken = 'top-secret-csrf-do-not-leak-999';
        const server = await startLoopbackServer((_req, res) => {
          res.statusCode = statusCode;
          res.end(JSON.stringify({ error: 'unauthorized' }));
        });
        activeServers.push(server);

        const connection = makeConnection({
          port: server.port,
          protocol: 'http',
          csrfToken: secretToken,
        });
        const client = trackClient(new AntigravityClient());

        let caught: unknown;
        try {
          await client.callRpc(connection, RPC_ENDPOINTS.GET_USER_STATUS, {});
        } catch (error: unknown) {
          caught = error;
        }

        expect(caught).toBeInstanceOf(AntigravityClientError);
        const clientErr = caught as AntigravityClientError;
        expect(clientErr.code).toBe('auth_failed');
        expect(clientErr.statusCode).toBe(statusCode);
        expect(clientErr.message).not.toContain(secretToken);
      },
    );

    it('maps HTTP 500 to AntigravityClientError("http_error", ..., 500)', async () => {
      const server = await startLoopbackServer((_req, res) => {
        res.statusCode = 500;
        res.end('Internal Server Error');
      });
      activeServers.push(server);

      const connection = makeConnection({ port: server.port, protocol: 'http' });
      const client = trackClient(new AntigravityClient());

      await expect(
        client.callRpc(connection, RPC_ENDPOINTS.GET_USER_STATUS, {}),
      ).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'http_error',
        statusCode: 500,
      });
    });

    it('maps malformed JSON response body to AntigravityClientError("invalid_response")', async () => {
      const server = await startLoopbackServer((_req, res) => {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end('{not-valid-json');
      });
      activeServers.push(server);

      const connection = makeConnection({ port: server.port, protocol: 'http' });
      const client = trackClient(new AntigravityClient());

      await expect(
        client.callRpc(connection, RPC_ENDPOINTS.GET_USER_STATUS, {}),
      ).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'invalid_response',
        statusCode: 200,
      });
    });

    it('maps slow server exceeding requestTimeoutMs to AntigravityClientError("timeout")', async () => {
      const server = await startLoopbackServer((_req, res) => {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.statusCode = 200;
            res.end('{}');
          }
        }, 250);
      });
      activeServers.push(server);

      const connection = makeConnection({ port: server.port, protocol: 'http' });
      const client = trackClient(
        new AntigravityClient({ requestTimeoutMs: 50 }),
      );

      await expect(
        client.callRpc(connection, RPC_ENDPOINTS.GET_USER_STATUS, {}),
      ).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'timeout',
      });
    });

    it('supports AbortController abort before sending a request', async () => {
      const server = await startLoopbackServer((_req, res) => {
        res.statusCode = 200;
        res.end('{}');
      });
      activeServers.push(server);

      const connection = makeConnection({ port: server.port, protocol: 'http' });
      const client = trackClient(new AntigravityClient());
      const controller = new AbortController();
      controller.abort();

      let caught: unknown;
      try {
        await client.callRpc(
          connection,
          RPC_ENDPOINTS.GET_USER_STATUS,
          {},
          { signal: controller.signal },
        );
      } catch (error: unknown) {
        caught = error;
      }

      expect(isAbortError(caught)).toBe(true);
      expect(server.requests).toHaveLength(0);
    });

    it('supports AbortController abort during an in-flight request', async () => {
      let requestArrivedResolve: (() => void) | undefined;
      const requestArrived = new Promise<void>((resolve) => {
        requestArrivedResolve = resolve;
      });

      const server = await startLoopbackServer((_req, res) => {
        requestArrivedResolve?.();
        setTimeout(() => {
          if (!res.writableEnded) {
            res.statusCode = 200;
            res.end('{}');
          }
        }, 300);
      });
      activeServers.push(server);

      const connection = makeConnection({ port: server.port, protocol: 'http' });
      const client = trackClient(
        new AntigravityClient({ requestTimeoutMs: 2000 }),
      );
      const controller = new AbortController();

      const pending = client.callRpc(
        connection,
        RPC_ENDPOINTS.GET_USER_STATUS,
        {},
        { signal: controller.signal },
      );

      await requestArrived;
      controller.abort();

      let caught: unknown;
      try {
        await pending;
      } catch (error: unknown) {
        caught = error;
      }

      expect(isAbortError(caught)).toBe(true);
    });

    it('maps ECONNREFUSED on closed loopback port to AntigravityClientError("connection_refused")', async () => {
      const unusedPort = await getUnusedLoopbackPort();
      const connection = makeConnection({
        port: unusedPort,
        protocol: 'http',
      });
      const client = trackClient(new AntigravityClient());

      await expect(
        client.callRpc(connection, RPC_ENDPOINTS.GET_USER_STATUS, {}),
      ).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'connection_refused',
      });
    });
  });

  describe('disposal and utilities', () => {
    it('rejects callRpc() and fetchQuotaSnapshot() with connection_refused after dispose(), and dispose() is idempotent', async () => {
      const discover = vi.fn<() => Promise<DiscoveryResult>>();
      const transport = vi.fn<RpcTransportFn>();
      const client = trackClient(
        new AntigravityClient({ discover, transport }),
      );

      client.dispose();
      client.dispose();

      await expect(
        client.callRpc(makeConnection(), RPC_ENDPOINTS.GET_USER_STATUS, {}),
      ).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'connection_refused',
      });

      await expect(client.fetchQuotaSnapshot()).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'connection_refused',
      });

      expect(discover).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
    });

    it('isAbortError identifies AbortError instances without matching non-abort errors', () => {
      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';

      expect(isAbortError(abortErr)).toBe(true);
      expect(isAbortError(new Error('normal'))).toBe(false);
      expect(
        isAbortError(new AntigravityClientError('timeout', 'timed out')),
      ).toBe(false);
      expect(isAbortError({ name: 'AbortError' })).toBe(false);
      expect(isAbortError(null)).toBe(false);
    });
  });

  describe('multi-instance workspace-aware selection', () => {
    it('prefers server whose trajectories match getWorkspaceUris even when a background server appears first', async () => {
      const desktopBgServer = makeConnection({ pid: 1001, port: 41001 });
      const activeIdeServer = makeConnection({ pid: 1002, port: 41002 });
      const debugLogs: string[] = [];

      const discoverAll = vi.fn<() => Promise<ServerConnectionInfo[]>>(
        async () => [desktopBgServer, activeIdeServer],
      );
      const transport = vi.fn<RpcTransportFn>(async (conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.pid === desktopBgServer.pid) {
            return {
              trajectorySummaries: {
                'bg-chat': {
                  lastModifiedTime: '2026-12-04T12:00:00.000Z',
                  workspaces: [
                    { workspaceFolderAbsoluteUri: 'file:///Users/dev/other-repo' },
                  ],
                },
              },
            };
          }
          return {
            trajectorySummaries: {
              'ide-chat': {
                lastModifiedTime: '2026-12-04T10:00:00.000Z',
                trajectoryMetadata: {
                  workspaces: [
                    {
                      workspaceFolderAbsoluteUri:
                        'file:///Users/dev/My%20Project/',
                    },
                  ],
                },
              },
            },
          };
        }
        return makeUserStatusPayload(0.9, 0.8);
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll,
          getWorkspaceUris: () => ['file:///Users/dev/my project'],
          transport,
          onDebugLog: (msg) => debugLogs.push(msg),
        }),
      );

      const snapshot = await client.fetchQuotaSnapshot();

      expect(snapshot.gemini.daily.remainingPercent).toBe(90);
      expect(client.getCachedConnection()).toEqual(activeIdeServer);
      expect(
        transport.mock.calls.some(
          ([conn, method]) =>
            conn.pid === activeIdeServer.pid &&
            method === RPC_ENDPOINTS.GET_USER_STATUS,
        ),
      ).toBe(true);
      expect(
        debugLogs.some((line) =>
          line.includes(
            'Selected server pid=1002 port=41002 from 2 candidates (workspaceMatch=true, matches=1, trajectories=1)',
          ),
        ),
      ).toBe(true);
    });

    it('breaks ties among workspace-matched servers by latest matched trajectory timestamp then match count', async () => {
      const olderMatchServer = makeConnection({ pid: 2001, port: 42001 });
      const newerMatchServer = makeConnection({ pid: 2002, port: 42002 });

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === olderMatchServer.pid) {
          return {
            trajectories: [
              {
                cascadeId: 'a1',
                updatedAt: '2026-12-04T09:00:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
              {
                cascadeId: 'a2',
                updatedAt: '2026-12-04T09:30:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
            ],
          };
        }
        return {
          trajectories: [
            {
              cascadeId: 'b1',
              updatedAt: 1796382000, // 2026-12-04T11:00:00.000Z (epoch seconds)
              metadata: {
                workspaces: [{ rootUri: 'file:///workspace/app' }],
              },
            },
          ],
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [olderMatchServer, newerMatchServer],
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(newerMatchServer);
      expect(client.getCachedConnection()).toEqual(newerMatchServer);
    });

    it('falls back to server with non-empty and most recently updated trajectories when no workspace matches', async () => {
      const emptyServer = makeConnection({ pid: 3001, port: 43001 });
      const olderServer = makeConnection({ pid: 3002, port: 43002 });
      const newerServer = makeConnection({ pid: 3003, port: 43003 });

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === emptyServer.pid) {
          return { trajectorySummaries: {} };
        }
        if (conn.pid === olderServer.pid) {
          return {
            trajectorySummaries: {
              'old-1': {
                lastModifiedTime: '2026-12-03T10:00:00.000Z',
                workspaceUris: ['file:///other/one'],
              },
            },
          };
        }
        return {
          activeCascade: {
            cascadeId: 'new-1',
            lastModifiedTime: '2026-12-04T10:00:00.000Z',
            workspaceUris: ['file:///other/two'],
          },
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [emptyServer, olderServer, newerServer],
          getWorkspaceUris: () => ['file:///workspace/current'],
          transport,
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(newerServer);
    });

    it('falls back to first healthy server when all servers return empty trajectories or fail GetAllCascadeTrajectories', async () => {
      const failingServer = makeConnection({ pid: 4001, port: 44001 });
      const healthyEmptyServer1 = makeConnection({ pid: 4002, port: 44002 });
      const healthyEmptyServer2 = makeConnection({ pid: 4003, port: 44003 });

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === failingServer.pid) {
          throw new AntigravityClientError('connection_refused', 'Refused');
        }
        return { trajectorySummaries: {} };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [
            failingServer,
            healthyEmptyServer1,
            healthyEmptyServer2,
          ],
          getWorkspaceUris: () => ['file:///workspace/current'],
          transport,
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(healthyEmptyServer1);
    });

    it('retries GetAllCascadeTrajectories with empty body on non-fatal error, and skips retry on 404', async () => {
      const server404 = makeConnection({ pid: 5001, port: 45001 });
      const serverRetryOk = makeConnection({ pid: 5002, port: 45002 });

      const transport = vi.fn<RpcTransportFn>(async (conn, _method, body) => {
        if (conn.pid === server404.pid) {
          throw new AntigravityClientError('http_error', 'HTTP 404', 404);
        }
        if ('metadata' in body) {
          throw new AntigravityClientError('http_error', 'Bad Request', 400);
        }
        return {
          trajectorySummaries: {
            'c-1': {
              lastModifiedTime: '2026-12-04T11:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
            },
          },
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [server404, serverRetryOk],
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(serverRetryOk);

      const callsFor404 = transport.mock.calls.filter(
        ([conn]) => conn.pid === server404.pid,
      );
      const callsForRetry = transport.mock.calls.filter(
        ([conn]) => conn.pid === serverRetryOk.pid,
      );
      expect(callsFor404).toHaveLength(1);
      expect(callsForRetry).toHaveLength(2);
      expect(callsForRetry[1]?.[2]).toEqual({});
    });

    it('re-evaluates candidates on selectBestConnection({ forceRediscover: true }), updates cached connection, and logs decision', async () => {
      const serverA = makeConnection({ pid: 6001, port: 46001 });
      const serverB = makeConnection({ pid: 6002, port: 46002 });
      const debugLogs: string[] = [];

      const discoverAll = vi
        .fn<() => Promise<ServerConnectionInfo[]>>()
        .mockResolvedValueOnce([serverA])
        .mockResolvedValueOnce([serverA, serverB]);

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === serverA.pid) {
          return { trajectorySummaries: {} };
        }
        return {
          trajectorySummaries: {
            'ws-chat': {
              lastModifiedTime: '2026-12-04T12:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
            },
          },
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll,
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
          onDebugLog: (msg) => debugLogs.push(msg),
        }),
      );

      // Single candidate initially: selects serverA without probing trajectories.
      const first = await client.selectBestConnection();
      expect(first).toEqual(serverA);
      expect(client.getCachedConnection()).toEqual(serverA);
      expect(transport).not.toHaveBeenCalled();
      expect(
        debugLogs.some((line) =>
          line.includes('Selected single discovered server pid=6001 port=46001'),
        ),
      ).toBe(true);

      // Without forceRediscover, returns cached serverA without re-discovering.
      const cached = await client.selectBestConnection();
      expect(cached).toEqual(serverA);
      expect(discoverAll).toHaveBeenCalledTimes(1);

      // With forceRediscover: true, probes both and switches to serverB.
      const second = await client.selectBestConnection({
        forceRediscover: true,
        currentConnection: serverA,
      });
      expect(second).toEqual(serverB);
      expect(client.getCachedConnection()).toEqual(serverB);
      expect(discoverAll).toHaveBeenCalledTimes(2);
      expect(
        debugLogs.some((line) =>
          line.includes('Selected server pid=6002 port=46002 from 2 candidates'),
        ),
      ).toBe(true);
    });

    it('preserves backward-compatible single-instance behavior and discovery errors when discoverAll returns empty', async () => {
      const legacyConn = makeConnection({ pid: 7001, port: 47001 });
      const legacyClient = trackClient(
        new AntigravityClient({
          discover: async () => ({ ok: true, connection: legacyConn }),
          transport: async () => makeUserStatusPayload(),
        }),
      );

      expect(await legacyClient.selectBestConnection()).toBeNull();
      await legacyClient.fetchQuotaSnapshot();
      expect(await legacyClient.selectBestConnection()).toEqual(legacyConn);

      const errorClient = trackClient(
        new AntigravityClient({
          discoverAll: async () => [],
          discover: async () => ({
            ok: false,
            error: {
              code: 'not_running',
              message: 'No Antigravity server found',
            },
          }),
        }),
      );

      await expect(errorClient.fetchQuotaSnapshot()).rejects.toMatchObject({
        name: 'AntigravityClientError',
        code: 'not_running',
        message: 'No Antigravity server found',
      });
    });

    it('respects AbortSignal and disposed state in selectBestConnection()', async () => {
      const controller = new AbortController();
      controller.abort();

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [makeConnection()],
        }),
      );

      await expect(
        client.selectBestConnection({ signal: controller.signal }),
      ).rejects.toMatchObject({ name: 'AbortError' });

      client.dispose();
      expect(await client.selectBestConnection()).toBeNull();
    });

    it('handles malformed % workspace URIs without throwing and still matches cleanly', async () => {
      const otherServer = makeConnection({ pid: 8001, port: 48001 });
      const matchedServer = makeConnection({ pid: 8002, port: 48002 });

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === otherServer.pid) {
          return {
            trajectorySummaries: {
              'other-chat': {
                lastModifiedTime: '2026-12-04T12:00:00.000Z',
                workspaces: [
                  {
                    workspaceFolderAbsoluteUri:
                      'file:///Users/dev/other%E0%A4%A',
                  },
                ],
              },
            },
          };
        }
        return {
          trajectorySummaries: {
            'real-chat': {
              lastModifiedTime: '2026-12-04T10:00:00.000Z',
              workspaces: [
                {
                  workspaceFolderAbsoluteUri: 'file:///Users/dev/100%real/',
                },
              ],
            },
          },
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [otherServer, matchedServer],
          getWorkspaceUris: () => ['file:///Users/dev/100%real'],
          transport,
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(matchedServer);
      expect(client.getCachedConnection()).toEqual(matchedServer);
    });

    it('prefers server with higher workspaceMatchCount when latestWorkspaceMatchTs is identical', async () => {
      const fewerMatchesServer = makeConnection({ pid: 8101, port: 48101 });
      const moreMatchesServer = makeConnection({ pid: 8102, port: 48102 });
      const debugLogs: string[] = [];

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === fewerMatchesServer.pid) {
          return {
            trajectories: [
              {
                cascadeId: 'a1',
                updatedAt: '2026-12-04T11:00:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
              {
                cascadeId: 'a-other',
                updatedAt: '2026-12-04T12:00:00.000Z',
                workspaceUris: ['file:///workspace/unrelated'],
              },
            ],
          };
        }
        return {
          trajectories: [
            {
              cascadeId: 'b1',
              updatedAt: '2026-12-04T11:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
            },
            {
              cascadeId: 'b2',
              updatedAt: '2026-12-04T10:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
            },
          ],
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [fewerMatchesServer, moreMatchesServer],
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
          onDebugLog: (msg) => debugLogs.push(msg),
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(moreMatchesServer);
      expect(client.getCachedConnection()).toEqual(moreMatchesServer);
      expect(
        debugLogs.some((line) =>
          line.includes(
            'Selected server pid=8102 port=48102 from 2 candidates (workspaceMatch=true, matches=2, trajectories=2)',
          ),
        ),
      ).toBe(true);
    });

    it('re-runs discoverAll, switches to serverB, and fetches quota from serverB on fetchQuotaSnapshot({ forceRediscover: true })', async () => {
      const serverA = makeConnection({ pid: 8201, port: 48201 });
      const serverB = makeConnection({ pid: 8202, port: 48202 });

      const discoverAll = vi
        .fn<() => Promise<ServerConnectionInfo[]>>()
        .mockResolvedValueOnce([serverA])
        .mockResolvedValueOnce([serverA, serverB]);

      const transport = vi.fn<RpcTransportFn>(async (conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.pid === serverA.pid) {
            return {
              trajectorySummaries: {
                'other-chat': {
                  lastModifiedTime: '2026-12-04T12:00:00.000Z',
                  workspaceUris: ['file:///workspace/other'],
                },
              },
            };
          }
          return {
            trajectorySummaries: {
              'app-chat': {
                lastModifiedTime: '2026-12-04T11:00:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
            },
          };
        }

        if (conn.pid === serverA.pid) {
          return makeUserStatusPayload(0.4, 0.3);
        }
        return makeUserStatusPayload(0.9, 0.8);
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll,
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
        }),
      );

      const firstSnapshot = await client.fetchQuotaSnapshot();
      expect(discoverAll).toHaveBeenCalledTimes(1);
      expect(client.getCachedConnection()).toEqual(serverA);
      expect(firstSnapshot.gemini.daily.remainingPercent).toBe(40);
      expect(firstSnapshot.claude.daily.remainingPercent).toBe(30);

      const secondSnapshot = await client.fetchQuotaSnapshot({
        forceRediscover: true,
      });
      expect(discoverAll).toHaveBeenCalledTimes(2);
      expect(client.getCachedConnection()).toEqual(serverB);
      expect(secondSnapshot.gemini.daily.remainingPercent).toBe(90);
      expect(secondSnapshot.claude.daily.remainingPercent).toBe(80);
      expect(
        transport.mock.calls.filter(
          ([, method]) => method === RPC_ENDPOINTS.GET_USER_STATUS,
        ).map(([conn]) => conn.pid),
      ).toEqual([serverA.pid, serverB.pid]);
    });

    it('prefers server with an actively running (CASCADE_RUN_STATUS_RUNNING / thinking) workspace-matched trajectory over an idle sibling with more or newer-looking idle workspace trajectories', async () => {
      const staleIdleServer = makeConnection({ pid: 8301, port: 48301 });
      const activeRunningServer = makeConnection({ pid: 8302, port: 48302 });
      const debugLogs: string[] = [];

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === staleIdleServer.pid) {
          return {
            trajectories: [
              {
                cascadeId: 'idle-1',
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-04T12:05:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
              {
                cascadeId: 'idle-2',
                status: 'completed',
                lastModifiedTime: '2026-12-04T11:00:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
            ],
          };
        }
        return {
          trajectories: [
            {
              cascadeId: 'active-1',
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-04T12:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
            },
          ],
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [staleIdleServer, activeRunningServer],
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
          onDebugLog: (msg) => debugLogs.push(msg),
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(activeRunningServer);
      expect(client.getCachedConnection()).toEqual(activeRunningServer);
      expect(
        debugLogs.some((line) =>
          line.includes(
            'Selected server pid=8302 port=48302 from 2 candidates (workspaceMatch=true, matches=1, trajectories=1) activeWs=true',
          ),
        ),
      ).toBe(true);
    });

    it('prefers server with a waiting_for_input (WAITING_FOR_USER) workspace-matched trajectory over an idle sibling server', async () => {
      const staleIdleServer = makeConnection({ pid: 8401, port: 48401 });
      const waitingServer = makeConnection({ pid: 8402, port: 48402 });

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === staleIdleServer.pid) {
          return {
            trajectorySummaries: {
              'idle-chat': {
                status: 'CASCADE_RUN_STATUS_DONE',
                lastModifiedTime: '2026-12-04T12:30:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
            },
          };
        }
        return {
          trajectorySummaries: {
            'waiting-chat': {
              status: 'CASCADE_RUN_STATUS_WAITING_FOR_USER',
              lastModifiedTime: '2026-12-04T12:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
            },
          },
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [staleIdleServer, waitingServer],
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(waitingServer);
      expect(client.getCachedConnection()).toEqual(waitingServer);
    });

    it('detects active inline steps and ignores explicit inactive status substrings when scoring candidates', async () => {
      const inactiveServer = makeConnection({ pid: 8451, port: 48451 });
      const inlineStepServer = makeConnection({ pid: 8452, port: 48452 });

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === inactiveServer.pid) {
          return {
            trajectories: [
              {
                cascadeId: 'cancelled-active',
                status: 'cancelled_while_running',
                lastModifiedTime: '2026-12-04T12:30:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
            ],
          };
        }
        return {
          trajectories: [
            {
              cascadeId: 'step-pending',
              lastModifiedTime: '2026-12-04T12:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
              steps: [{ status: 'CORTEX_STEP_STATUS_PENDING' }],
            },
          ],
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll: async () => [inactiveServer, inlineStepServer],
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
        }),
      );

      const selected = await client.selectBestConnection();
      expect(selected).toEqual(inlineStepServer);
    });

    it('deduplicates concurrent selectBestConnection({ forceRediscover: true }) calls into a single discoverAll() probe while honoring per-caller AbortSignal', async () => {
      const oldServer = makeConnection({ pid: 8501, port: 48501 });
      const newServer = makeConnection({ pid: 8502, port: 48502 });

      let resolveDiscover!: (servers: ServerConnectionInfo[]) => void;
      const secondDiscoverDeferred = new Promise<ServerConnectionInfo[]>(
        (resolve) => {
          resolveDiscover = resolve;
        },
      );

      const discoverAll = vi
        .fn<() => Promise<ServerConnectionInfo[]>>()
        .mockResolvedValueOnce([oldServer])
        .mockReturnValueOnce(secondDiscoverDeferred);

      const transport = vi.fn<RpcTransportFn>(async (conn) => {
        if (conn.pid === oldServer.pid) {
          return {
            trajectorySummaries: {
              old: {
                status: 'CASCADE_RUN_STATUS_IDLE',
                lastModifiedTime: '2026-12-04T10:00:00.000Z',
                workspaceUris: ['file:///workspace/app'],
              },
            },
          };
        }
        return {
          trajectorySummaries: {
            fresh: {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              lastModifiedTime: '2026-12-04T12:00:00.000Z',
              workspaceUris: ['file:///workspace/app'],
            },
          },
        };
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll,
          getWorkspaceUris: () => ['file:///workspace/app'],
          transport,
        }),
      );

      // Prime cached connection on oldServer.
      expect(await client.selectBestConnection()).toEqual(oldServer);
      expect(discoverAll).toHaveBeenCalledTimes(1);

      // Trigger two concurrent forceRediscover calls (plus one aborted caller).
      const abortController = new AbortController();
      const caller1 = client.selectBestConnection({ forceRediscover: true });
      const caller2 = client.selectBestConnection({ forceRediscover: true });
      const abortedCaller = client.selectBestConnection({
        forceRediscover: true,
        signal: abortController.signal,
      });

      expect(discoverAll).toHaveBeenCalledTimes(2);

      abortController.abort();
      await expect(abortedCaller).rejects.toMatchObject({ name: 'AbortError' });

      resolveDiscover([oldServer, newServer]);
      const [res1, res2] = await Promise.all([caller1, caller2]);

      expect(res1).toEqual(newServer);
      expect(res2).toEqual(newServer);
      expect(client.getCachedConnection()).toEqual(newServer);
      expect(discoverAll).toHaveBeenCalledTimes(2);
    });

    it('deduplicates concurrent fetchQuotaSnapshot({ forceRediscover: true }) and selectBestConnection({ forceRediscover: true }) and prefers active non-workspace server when no workspace matches', async () => {
      const idleServer = makeConnection({ pid: 8601, port: 48601 });
      const activeOtherWsServer = makeConnection({ pid: 8602, port: 48602 });

      const discoverAll = vi.fn<() => Promise<ServerConnectionInfo[]>>(
        async () => [idleServer, activeOtherWsServer],
      );

      const transport = vi.fn<RpcTransportFn>(async (conn, methodPath) => {
        if (methodPath === RPC_ENDPOINTS.GET_ALL_CASCADE_TRAJECTORIES) {
          if (conn.pid === idleServer.pid) {
            return {
              trajectorySummaries: {
                'other-idle': {
                  status: 'idle',
                  lastModifiedTime: '2026-12-04T12:30:00.000Z',
                  workspaceUris: ['file:///other/repo-a'],
                },
              },
            };
          }
          return {
            trajectorySummaries: {
              'other-active': {
                status: 'thinking',
                lastModifiedTime: '2026-12-04T12:00:00.000Z',
                workspaceUris: ['file:///other/repo-b'],
              },
            },
          };
        }
        return makeUserStatusPayload(0.95, 0.85);
      });

      const client = trackClient(
        new AntigravityClient({
          discoverAll,
          getWorkspaceUris: () => ['file:///workspace/unmatched'],
          transport,
        }),
      );

      const [snapshot, selected] = await Promise.all([
        client.fetchQuotaSnapshot({ forceRediscover: true }),
        client.selectBestConnection({ forceRediscover: true }),
      ]);

      expect(discoverAll).toHaveBeenCalledTimes(1);
      expect(selected).toEqual(activeOtherWsServer);
      expect(client.getCachedConnection()).toEqual(activeOtherWsServer);
      expect(snapshot.gemini.daily.remainingPercent).toBe(95);
    });
  });
});
