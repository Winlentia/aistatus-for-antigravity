import { EventEmitter } from 'node:events';
import * as fs from 'node:fs/promises';
import type * as http from 'node:http';
import type * as https from 'node:https';
import * as os from 'node:os';
import * as path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type RequestHandler = (
  options: https.RequestOptions,
  body: string,
) => {
  statusCode?: number;
  error?: Error;
  timeout?: boolean;
};

const { mockState, createMockRequest } = vi.hoisted(() => {
  const state: {
    httpsHandler: RequestHandler | null;
    httpHandler: RequestHandler | null;
    agentInstances: Array<{
      options: https.AgentOptions | undefined;
      destroyed: boolean;
    }>;
  } = {
    httpsHandler: null,
    httpHandler: null,
    agentInstances: [],
  };

  function makeRequest(
    handler: RequestHandler | null,
    options: https.RequestOptions,
    callback?: (res: http.IncomingMessage) => void,
  ): http.ClientRequest {
    const req = new EventEmitter() as unknown as http.ClientRequest & {
      destroyed: boolean;
    };
    const chunks: string[] = [];
    let timeoutCb: (() => void) | undefined;

    req.destroyed = false;
    req.write = ((chunk: string | Uint8Array) => {
      chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    }) as http.ClientRequest['write'];

    req.setTimeout = ((_ms: number, cb?: () => void) => {
      timeoutCb = cb;
      return req;
    }) as http.ClientRequest['setTimeout'];

    req.destroy = (() => {
      req.destroyed = true;
      return req;
    }) as http.ClientRequest['destroy'];

    req.end = (() => {
      queueMicrotask(() => {
        const outcome = handler
          ? handler(options, chunks.join(''))
          : { error: new Error('ECONNREFUSED') };

        if (outcome.timeout) {
          timeoutCb?.();
          return;
        }
        if (outcome.error) {
          (req as unknown as EventEmitter).emit('error', outcome.error);
          return;
        }

        const res = new EventEmitter() as unknown as http.IncomingMessage;
        res.statusCode = outcome.statusCode ?? 500;
        res.resume = (() => res) as http.IncomingMessage['resume'];
        callback?.(res);
      });
      return req;
    }) as http.ClientRequest['end'];

    return req;
  }

  return { mockState: state, createMockRequest: makeRequest };
});

vi.mock('node:https', () => {
  class MockAgent {
    options: https.AgentOptions | undefined;
    destroyed = false;
    constructor(options?: https.AgentOptions) {
      this.options = options;
      mockState.agentInstances.push(this);
    }
    destroy(): void {
      this.destroyed = true;
    }
  }

  return {
    Agent: MockAgent,
    request: (
      options: https.RequestOptions,
      callback?: (res: http.IncomingMessage) => void,
    ) => createMockRequest(mockState.httpsHandler, options, callback),
  };
});

vi.mock('node:http', () => ({
  request: (
    options: https.RequestOptions,
    callback?: (res: http.IncomingMessage) => void,
  ) => createMockRequest(mockState.httpHandler, options, callback),
}));

import {
  defaultReadDaemonFiles,
  discoverAllLanguageServers,
  discoverLanguageServer,
  extractCsrfToken,
  extractExplicitPorts,
  getDefaultDaemonDirs,
  isAntigravityLanguageServerCommand,
  parseDaemonDiscoveryFile,
  parseEnvServerCandidate,
  parseProcessList,
  parseUnixListeningPorts,
  parseUnixPsOutput,
  parseWindowsListeningPorts,
  parseWindowsProcessOutput,
  probeLoopbackPort,
  type DaemonDiscoveryFile,
  type DiscoveryCommandRunner,
  type PortProbeFn,
} from '../src/extension/services/processDiscovery';

describe('isAntigravityLanguageServerCommand', () => {
  it('matches macOS, Linux, and Windows language_server binaries', () => {
    expect(
      isAntigravityLanguageServerCommand(
        '/path/to/language_server_macos_arm --extension_server_port 41234 --csrf_token abc123',
      ),
    ).toBe(true);
    expect(
      isAntigravityLanguageServerCommand(
        '/usr/share/antigravity/bin/language_server_linux_x64 --server_port=45000 --csrf_token=tok1',
      ),
    ).toBe(true);
    expect(
      isAntigravityLanguageServerCommand(
        '"C:\\Program Files\\Antigravity\\bin\\LANGUAGE_SERVER_WINDOWS_X64.EXE" --csrf_token "win-tok"',
      ),
    ).toBe(true);
  });

  it('guards against unrelated editors using --app_data_dir without antigravity or csrf token', () => {
    expect(
      isAntigravityLanguageServerCommand(
        '/Applications/OtherEditor.app/Contents/Resources/bin/language_server_macos_arm --app_data_dir /Users/u/.othereditor --extension_server_port 41234',
      ),
    ).toBe(false);
    expect(
      isAntigravityLanguageServerCommand(
        '/Applications/Antigravity.app/Contents/Resources/bin/language_server_macos_arm --app_data_dir /Users/u/.gemini/antigravity',
      ),
    ).toBe(true);
    expect(
      isAntigravityLanguageServerCommand(
        '/tmp/language_server_linux_x64 --app_data_dir /tmp/custom --csrf_token custom-tok',
      ),
    ).toBe(true);
  });

  it('rejects unrelated processes', () => {
    expect(
      isAntigravityLanguageServerCommand('/usr/bin/node /app/server.js'),
    ).toBe(false);
    expect(
      isAntigravityLanguageServerCommand('/usr/local/bin/language_server --stdio'),
    ).toBe(false);
    expect(isAntigravityLanguageServerCommand('')).toBe(false);
  });

  it('matches Antigravity 2.x standalone language_server binaries with antigravity context', () => {
    expect(
      isAntigravityLanguageServerCommand(
        '/Applications/Antigravity.app/Contents/Resources/bin/language_server --standalone --override_ide_name antigravity --subclient_type hub --https_server_port 0 --app_data_dir antigravity',
      ),
    ).toBe(true);
    expect(
      isAntigravityLanguageServerCommand(
        '"C:\\Program Files\\Antigravity\\bin\\language_server.exe" --app_data_dir antigravity',
      ),
    ).toBe(true);
  });
});

describe('extractCsrfToken', () => {
  it('extracts tokens across all supported flag and quote styles', () => {
    expect(
      extractCsrfToken('/bin/language_server_macos_arm --csrf_token=tok-eq'),
    ).toBe('tok-eq');
    expect(
      extractCsrfToken('/bin/language_server_macos_arm --csrf_token tok-space'),
    ).toBe('tok-space');
    expect(
      extractCsrfToken(
        '/bin/language_server_macos_arm --csrf_token="tok-dq-eq"',
      ),
    ).toBe('tok-dq-eq');
    expect(
      extractCsrfToken(
        "/bin/language_server_macos_arm --csrf_token='tok-sq-eq'",
      ),
    ).toBe('tok-sq-eq');
    expect(
      extractCsrfToken(
        '/bin/language_server_macos_arm --csrf_token "tok-dq-sp"',
      ),
    ).toBe('tok-dq-sp');
    expect(
      extractCsrfToken(
        "/bin/language_server_macos_arm --csrf_token 'tok-sq-sp'",
      ),
    ).toBe('tok-sq-sp');
  });

  it('trims quoted whitespace and rejects empty or missing tokens', () => {
    expect(
      extractCsrfToken(
        '/bin/language_server_linux_x64 --csrf_token="  padded-tok  " --port 9000',
      ),
    ).toBe('padded-tok');
    expect(
      extractCsrfToken('/bin/language_server_linux_x64 --csrf_token=""'),
    ).toBeNull();
    expect(
      extractCsrfToken('/bin/language_server_linux_x64 --csrf_token "   "'),
    ).toBeNull();
    expect(
      extractCsrfToken(
        '/bin/language_server_linux_x64 --csrf_token --port 9000',
      ),
    ).toBeNull();
    expect(
      extractCsrfToken('/bin/language_server_linux_x64 --port 9000'),
    ).toBeNull();
  });
});

describe('extractExplicitPorts', () => {
  it('extracts valid ports in order and deduplicates across supported flags', () => {
    const cmd =
      '/bin/language_server_macos_arm --https_server_port=44100 --extension_server_port 44101 --server_port="44102" --port 44101 --port=44103';
    expect(extractExplicitPorts(cmd)).toEqual([44100, 44101, 44102, 44103]);
  });

  it('ignores invalid port numbers', () => {
    const cmd =
      '/bin/language_server_linux_x64 --port 0 --server_port=65536 --https_server_port=-5 --extension_server_port 123abc --port 8080';
    expect(extractExplicitPorts(cmd)).toEqual([8080]);
  });
});

describe('parseUnixPsOutput', () => {
  it('parses macOS and Linux ps output and tracks processes missing a CSRF token', () => {
    const psOutput = [
      '  101 /sbin/launchd',
      ' 2020 /Applications/Antigravity.app/Contents/Resources/app/extensions/antigravity/bin/language_server_macos_arm --extension_server_port 41234',
      ' 3030 /opt/antigravity/bin/language_server_linux_x64 --https_server_port=42000 --csrf_token linux-secret',
      ' 4040 /Users/dev/bin/language_server_macos_arm --extension_server_port 43000 --csrf_token="mac-secret"',
    ].join('\n');

    const parsed = parseUnixPsOutput(psOutput);
    expect(parsed.matchedProcesses).toBe(3);
    expect(parsed.candidates).toEqual([
      {
        pid: 3030,
        commandLine:
          '/opt/antigravity/bin/language_server_linux_x64 --https_server_port=42000 --csrf_token linux-secret',
        csrfToken: 'linux-secret',
        explicitPorts: [42000],
      },
      {
        pid: 4040,
        commandLine:
          '/Users/dev/bin/language_server_macos_arm --extension_server_port 43000 --csrf_token="mac-secret"',
        csrfToken: 'mac-secret',
        explicitPorts: [43000],
      },
    ]);
  });
});

describe('parseWindowsProcessOutput', () => {
  it('parses PowerShell JSON array output and ignores null CommandLines', () => {
    const jsonOutput = JSON.stringify([
      { ProcessId: 4, CommandLine: null },
      {
        ProcessId: 5120,
        CommandLine:
          '"C:\\Users\\dev\\AppData\\Local\\Programs\\Antigravity\\bin\\language_server_windows_x64.exe" --extension_server_port 49100 --csrf_token "win-json-tok"',
      },
      {
        ProcessId: 5121,
        CommandLine:
          'C:\\Antigravity\\language_server_windows_x64.exe --port 49101',
      },
    ]);

    const parsed = parseWindowsProcessOutput(jsonOutput);
    expect(parsed.matchedProcesses).toBe(2);
    expect(parsed.candidates).toEqual([
      {
        pid: 5120,
        commandLine:
          '"C:\\Users\\dev\\AppData\\Local\\Programs\\Antigravity\\bin\\language_server_windows_x64.exe" --extension_server_port 49100 --csrf_token "win-json-tok"',
        csrfToken: 'win-json-tok',
        explicitPorts: [49100],
      },
    ]);
  });

  it('parses PowerShell single-object JSON output', () => {
    const singleJson = JSON.stringify({
      ProcessId: 8888,
      CommandLine:
        'C:\\Antigravity\\language_server_windows_x64.exe --csrf_token=single-obj-tok',
    });

    const parsed = parseProcessList(singleJson, 'win32');
    expect(parsed.matchedProcesses).toBe(1);
    expect(parsed.candidates).toHaveLength(1);
    expect(parsed.candidates[0]?.pid).toBe(8888);
    expect(parsed.candidates[0]?.csrfToken).toBe('single-obj-tok');
  });

  it('parses WMIC /format:list blocks with CRLF/CRCRLF line endings in any key order', () => {
    const wmicOutput = [
      'CommandLine=C:\\Windows\\System32\\svchost.exe -k netsvcs',
      'ProcessId=700',
      '',
      'CommandLine="C:\\Antigravity\\language_server_windows_x64.exe" --server_port=51000 --csrf_token=wmic-tok-1',
      'ProcessId=7100',
      '',
      'ProcessId=7200',
      'CommandLine=C:\\Antigravity\\language_server_windows_x64.exe --port 52000',
      '',
    ].join('\r\r\n');

    const parsed = parseWindowsProcessOutput(wmicOutput);
    expect(parsed.matchedProcesses).toBe(2);
    expect(parsed.candidates).toEqual([
      {
        pid: 7100,
        commandLine:
          '"C:\\Antigravity\\language_server_windows_x64.exe" --server_port=51000 --csrf_token=wmic-tok-1',
        csrfToken: 'wmic-tok-1',
        explicitPorts: [51000],
      },
    ]);
  });
});

describe('parseUnixListeningPorts', () => {
  it('extracts loopback and wildcard listening ports from lsof output for the target PID', () => {
    const lsofOutput = [
      'COMMAND     PID USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME',
      'language_  4321 dev   10u  IPv4 0x1111111111111111      0t0  TCP 127.0.0.1:42100 (LISTEN)',
      'language_  4321 dev   11u  IPv6 0x2222222222222222      0t0  TCP [::1]:42101 (LISTEN)',
      'language_  4321 dev   12u  IPv4 0x3333333333333333      0t0  TCP *:42102 (LISTEN)',
      'language_  4321 dev   13u  IPv4 0x4444444444444444      0t0  TCP localhost:42103 (LISTEN)',
      'language_  4321 dev   14u  IPv4 0x5555555555555555      0t0  TCP 127.0.0.1:42100 (LISTEN)',
      'language_  4321 dev   15u  IPv4 0x6666666666666666      0t0  TCP 192.168.1.25:42104 (LISTEN)',
      'language_  4321 dev   16u  IPv4 0x7777777777777777      0t0  TCP 127.0.0.1:42105->127.0.0.1:59000 (ESTABLISHED)',
      'language_  9999 dev   17u  IPv4 0x8888888888888888      0t0  TCP 127.0.0.1:49999 (LISTEN)',
    ].join('\n');

    expect(parseUnixListeningPorts(lsofOutput, 4321)).toEqual([
      42100, 42101, 42102, 42103,
    ]);
  });

  it('extracts loopback and wildcard listening ports from ss -ltnp output for the target PID', () => {
    const ssOutput = [
      'State   Recv-Q  Send-Q   Local Address:Port   Peer Address:Port  Process',
      'LISTEN  0       128          127.0.0.1:43100       0.0.0.0:*      users:(("language_server",pid=5555,fd=10))',
      'LISTEN  0       128              [::1]:43101          [::]:*      users:(("language_server",pid=5555,fd=11))',
      'LISTEN  0       128                  *:43102             *:*      users:(("language_server",pid=5555,fd=12))',
      'LISTEN  0       128            0.0.0.0:43103       0.0.0.0:*      users:(("language_server",pid=5555,fd=13))',
      'LISTEN  0       128           10.0.0.8:43104       0.0.0.0:*      users:(("language_server",pid=5555,fd=14))',
      'LISTEN  0       128          127.0.0.1:43105       0.0.0.0:*      users:(("language_server",pid=7777,fd=15))',
    ].join('\n');

    expect(parseUnixListeningPorts(ssOutput, 5555)).toEqual([
      43100, 43101, 43102, 43103,
    ]);
  });
});

describe('parseWindowsListeningPorts', () => {
  it('extracts loopback and wildcard LISTENING ports matching target PID from netstat -ano', () => {
    const netstatOutput = [
      '',
      'Active Connections',
      '',
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    127.0.0.1:50100        0.0.0.0:0              LISTENING       6100',
      '  TCP    [::1]:50101            [::]:0                 LISTENING       6100',
      '  TCP    0.0.0.0:50102          0.0.0.0:0              LISTENING       6100',
      '  TCP    192.168.0.10:50103     0.0.0.0:0              LISTENING       6100',
      '  TCP    127.0.0.1:50104        127.0.0.1:60000        ESTABLISHED     6100',
      '  TCP    127.0.0.1:50105        0.0.0.0:0              LISTENING       9999',
    ].join('\r\n');

    expect(parseWindowsListeningPorts(netstatOutput, 6100)).toEqual([
      50100, 50101, 50102,
    ]);
  });
});

describe('probeLoopbackPort', () => {
  beforeEach(() => {
    mockState.httpsHandler = null;
    mockState.httpHandler = null;
    mockState.agentInstances.length = 0;
  });

  it('tries https first with rejectUnauthorized: false, sends required headers, and destroys agent', async () => {
    let seenPath: string | undefined;
    let seenHost: string | undefined;
    let seenHeaders: http.OutgoingHttpHeaders | readonly string[] | undefined;
    let seenBody: string | undefined;

    mockState.httpsHandler = (options, body) => {
      seenPath = options.path ?? undefined;
      seenHost = options.hostname ?? undefined;
      seenHeaders = options.headers;
      seenBody = body;
      return { statusCode: 200 };
    };

    const protocol = await probeLoopbackPort(42100, 'probe-secret', 1000);
    expect(protocol).toBe('https');
    expect(seenHost).toBe('127.0.0.1');
    expect(seenPath).toBe(
      '/exa.language_server_pb.LanguageServerService/GetUnleashData',
    );
    expect(seenBody).toBe('{"wrapper_data":{}}');
    expect(seenHeaders).toMatchObject({
      'Content-Type': 'application/json',
      'X-Codeium-Csrf-Token': 'probe-secret',
      'x-antigravity-csrf-token': 'probe-secret',
      'Connect-Protocol-Version': '1',
    });
    expect(mockState.agentInstances).toHaveLength(1);
    expect(mockState.agentInstances[0]?.options).toEqual({
      rejectUnauthorized: false,
    });
    expect(mockState.agentInstances[0]?.destroyed).toBe(true);
  });

  it('falls back to http when https fails and returns http on GetUnleashData 200', async () => {
    mockState.httpsHandler = () => ({ error: new Error('TLS handshake failed') });
    mockState.httpHandler = (options) => {
      if (
        options.path ===
        '/exa.language_server_pb.LanguageServerService/GetUnleashData'
      ) {
        return { statusCode: 200 };
      }
      return { statusCode: 404 };
    };

    const protocol = await probeLoopbackPort(42100, 'probe-secret', 1000);
    expect(protocol).toBe('http');
    expect(mockState.agentInstances[0]?.destroyed).toBe(true);
  });

  it('falls back to Heartbeat when GetUnleashData returns 404 or 400', async () => {
    const requestedPaths: string[] = [];

    mockState.httpsHandler = () => ({ error: new Error('ECONNREFUSED') });
    mockState.httpHandler = (options, body) => {
      requestedPaths.push(`${options.path}:${body}`);
      if (
        options.path ===
        '/exa.language_server_pb.LanguageServerService/GetUnleashData'
      ) {
        return { statusCode: 404 };
      }
      if (
        options.path ===
        '/exa.language_server_pb.LanguageServerService/Heartbeat'
      ) {
        return { statusCode: 204 };
      }
      return { statusCode: 500 };
    };

    await expect(probeLoopbackPort(42100, 'probe-secret', 1000)).resolves.toBe(
      'http',
    );
    expect(requestedPaths).toEqual([
      '/exa.language_server_pb.LanguageServerService/GetUnleashData:{"wrapper_data":{}}',
      '/exa.language_server_pb.LanguageServerService/Heartbeat:{}',
    ]);
  });

  it('falls back to GetUserStatus when both GetUnleashData and Heartbeat return 404 (Antigravity 2.x)', async () => {
    const requestedPaths: string[] = [];

    mockState.httpsHandler = (options) => {
      requestedPaths.push(String(options.path));
      if (
        options.path ===
        '/exa.language_server_pb.LanguageServerService/GetUserStatus'
      ) {
        return { statusCode: 200 };
      }
      return { statusCode: 404 };
    };

    await expect(probeLoopbackPort(59476, 'ag2-secret', 1000)).resolves.toBe(
      'https',
    );
    expect(requestedPaths).toEqual([
      '/exa.language_server_pb.LanguageServerService/GetUnleashData',
      '/exa.language_server_pb.LanguageServerService/Heartbeat',
      '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    ]);
  });

  it('returns null when all health probe endpoints return 404', async () => {
    mockState.httpsHandler = () => ({ statusCode: 404 });
    mockState.httpHandler = () => ({ statusCode: 404 });

    await expect(
      probeLoopbackPort(59476, 'ag2-secret', 1000),
    ).resolves.toBeNull();
  });

  it('returns null when server rejects authentication (401/403) or times out', async () => {
    mockState.httpsHandler = () => ({ statusCode: 403 });
    await expect(
      probeLoopbackPort(42100, 'bad-secret', 1000),
    ).resolves.toBeNull();
    expect(mockState.agentInstances[0]?.destroyed).toBe(true);

    mockState.httpsHandler = () => ({ timeout: true });
    mockState.httpHandler = () => ({ statusCode: 500 });
    await expect(
      probeLoopbackPort(42100, 'bad-secret', 1000),
    ).resolves.toBeNull();
    expect(mockState.agentInstances[1]?.destroyed).toBe(true);
  });
});

describe('parseDaemonDiscoveryFile & parseEnvServerCandidate', () => {
  it('parses Antigravity 2.x daemon JSON files and ignores invalid payloads', () => {
    const valid = parseDaemonDiscoveryFile({
      filePath: '/Users/dev/.gemini/antigravity/daemon/hub_59470.json',
      mtimeMs: 1700000000000,
      rawContent: JSON.stringify({
        pid: 44325,
        httpsPort: 59476,
        httpPort: 59470,
        lsVersion: '2.37.0',
        csrfToken: 'daemon-tok-123',
      }),
    });
    expect(valid).toEqual({
      pid: 44325,
      csrfToken: 'daemon-tok-123',
      ports: [59476, 59470],
      mtimeMs: 1700000000000,
    });

    const snakeCase = parseDaemonDiscoveryFile({
      filePath: '/tmp/ls_1.json',
      mtimeMs: 100,
      rawContent: JSON.stringify({
        pid: '999',
        http_port: 53233,
        csrf_token: 'snake-tok',
      }),
    });
    expect(snakeCase).toEqual({
      pid: 999,
      csrfToken: 'snake-tok',
      ports: [53233],
      mtimeMs: 100,
    });

    expect(
      parseDaemonDiscoveryFile({
        filePath: '/tmp/bad.json',
        mtimeMs: 100,
        rawContent: '{not valid json',
      }),
    ).toBeNull();
    expect(
      parseDaemonDiscoveryFile({
        filePath: '/tmp/no-token.json',
        mtimeMs: 100,
        rawContent: JSON.stringify({ pid: 123, httpPort: 5000 }),
      }),
    ).toBeNull();
    expect(
      parseDaemonDiscoveryFile({
        filePath: '/tmp/zero-port.json',
        mtimeMs: 100,
        rawContent: JSON.stringify({ pid: 123, httpPort: 0, csrfToken: 'tok' }),
      }),
    ).toBeNull();
  });

  it('parses loopback ANTIGRAVITY_LS_ADDRESS env candidate and rejects remote hosts', () => {
    expect(
      parseEnvServerCandidate({
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:53233',
        ANTIGRAVITY_CSRF_TOKEN: 'env-tok',
      }),
    ).toEqual({ port: 53233, csrfToken: 'env-tok' });

    expect(
      parseEnvServerCandidate({
        ANTIGRAVITY_LS_ADDRESS: 'http://localhost:59470/',
        ANTIGRAVITY_SERVER_CSRF_TOKEN: 'env-tok-2',
      }),
    ).toEqual({ port: 59470, csrfToken: 'env-tok-2' });

    expect(
      parseEnvServerCandidate({
        ANTIGRAVITY_LS_ADDRESS: '192.168.1.50:53233',
        ANTIGRAVITY_CSRF_TOKEN: 'env-tok',
      }),
    ).toBeNull();
  });

  it('resolves default daemon dirs with optional ANTIGRAVITY_APP_DATA_DIR and reads only JSON files', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-daemon-test-'));
    try {
      const customDaemonDir = path.join(tmpRoot, 'daemon');
      await fs.mkdir(customDaemonDir, { recursive: true });
      await fs.writeFile(
        path.join(customDaemonDir, 'hub_12345.json'),
        '{"pid":123,"httpPort":12345,"csrfToken":"tok"}',
        'utf8',
      );
      await fs.writeFile(
        path.join(customDaemonDir, 'notes.txt'),
        'ignore me',
        'utf8',
      );
      await fs.mkdir(path.join(customDaemonDir, 'nested.json'));

      const dirs = getDefaultDaemonDirs({ ANTIGRAVITY_APP_DATA_DIR: tmpRoot });
      expect(dirs[0]).toBe(customDaemonDir);
      expect(dirs).toContain(
        path.join(os.homedir(), '.gemini', 'antigravity', 'daemon'),
      );

      const files = await defaultReadDaemonFiles([
        customDaemonDir,
        path.join(tmpRoot, 'does-not-exist'),
      ]);
      expect(files).toHaveLength(1);
      expect(files[0]?.filePath).toBe(
        path.join(customDaemonDir, 'hub_12345.json'),
      );
      expect(files[0]?.rawContent).toContain('"csrfToken":"tok"');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('discoverLanguageServer', () => {
  const isolatedLegacyOpts = {
    daemonDirs: [] as string[],
    env: {} as NodeJS.ProcessEnv,
  };

  it('discovers Antigravity 2.x daemon JSON newest-first, skips stale PIDs, and falls back from httpsPort to httpPort', async () => {
    const daemonFiles: DaemonDiscoveryFile[] = [
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_old.json',
        mtimeMs: 1000,
        rawContent: JSON.stringify({
          pid: 1111,
          httpsPort: 51001,
          httpPort: 51002,
          csrfToken: 'old-live-tok',
        }),
      },
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_stale.json',
        mtimeMs: 3000,
        rawContent: JSON.stringify({
          pid: 9999,
          httpsPort: 59999,
          csrfToken: 'dead-pid-tok',
        }),
      },
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_new.json',
        mtimeMs: 2000,
        rawContent: JSON.stringify({
          pid: 2222,
          httpsPort: 52001,
          httpPort: 52002,
          csrfToken: 'new-live-tok',
        }),
      },
      {
        filePath: '/home/u/.gemini/antigravity/daemon/corrupt.json',
        mtimeMs: 4000,
        rawContent: 'not-json',
      },
    ];

    const probed: Array<{ port: number; token: string }> = [];
    const result = await discoverLanguageServer({
      daemonDirs: ['/home/u/.gemini/antigravity/daemon'],
      readDaemonFiles: async () => daemonFiles,
      isPidAlive: (pid) => pid === 1111 || pid === 2222,
      probePort: async (port, token) => {
        probed.push({ port, token });
        if (port === 52002 && token === 'new-live-tok') {
          return 'http';
        }
        return null;
      },
      runCommand: async () => {
        throw new Error('Should not run ps when daemon JSON succeeds');
      },
      env: {},
      now: () => new Date('2026-12-02T19:15:00.000Z'),
    });

    expect(probed).toEqual([
      { port: 52001, token: 'new-live-tok' },
      { port: 52002, token: 'new-live-tok' },
    ]);
    expect(result).toEqual({
      ok: true,
      connection: {
        pid: 2222,
        port: 52002,
        protocol: 'http',
        csrfToken: 'new-live-tok',
        discoveredAt: '2026-12-02T19:15:00.000Z',
      },
    });
  });

  it('discovers via ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN when daemon files are absent', async () => {
    const result = await discoverLanguageServer({
      daemonDirs: [],
      env: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:59470',
        ANTIGRAVITY_CSRF_TOKEN: 'env-secret',
      },
      probePort: async (port, token) =>
        port === 59470 && token === 'env-secret' ? 'http' : null,
      runCommand: async () => {
        throw new Error('Should not run ps when env discovery succeeds');
      },
      now: () => new Date('2026-12-02T19:16:00.000Z'),
    });

    expect(result).toEqual({
      ok: true,
      connection: {
        pid: 0,
        port: 59470,
        protocol: 'http',
        csrfToken: 'env-secret',
        discoveredAt: '2026-12-02T19:16:00.000Z',
      },
    });
  });

  it('returns probe_failed when a live daemon entry fails probes and CLI scan finds nothing', async () => {
    const result = await discoverLanguageServer({
      daemonDirs: ['/home/u/.gemini/antigravity/daemon'],
      readDaemonFiles: async () => [
        {
          filePath: '/home/u/.gemini/antigravity/daemon/hub_53233.json',
          mtimeMs: 1000,
          rawContent: JSON.stringify({
            pid: 28844,
            httpsPort: 53232,
            httpPort: 53233,
            csrfToken: 'live-but-unresponsive',
          }),
        },
      ],
      isPidAlive: () => true,
      probePort: async () => null,
      runCommand: async () => ' 100 /usr/bin/zsh\n',
      env: {},
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('probe_failed');
      expect(result.error.message).not.toContain('live-but-unresponsive');
    }
  });

  it('discovers macOS server via ps + lsof + probePort', async () => {
    const runCommand: DiscoveryCommandRunner = async (command, args) => {
      if (command === 'ps') {
        return ' 4321 /Applications/Antigravity.app/Contents/Resources/app/extensions/antigravity/bin/language_server_macos_arm --extension_server_port 41234 --csrf_token secret-mac';
      }
      if (command === 'lsof' && args.includes('4321')) {
        return 'language_ 4321 dev 10u IPv4 0x1 0t0 TCP 127.0.0.1:42100 (LISTEN)';
      }
      throw new Error(`Unexpected command: ${command}`);
    };

    const probePort: PortProbeFn = async (port, csrfToken) => {
      if (port === 42100 && csrfToken === 'secret-mac') {
        return 'https';
      }
      return null;
    };

    const fixedDate = new Date('2026-12-02T14:00:00.000Z');
    const result = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'darwin',
      runCommand,
      probePort,
      now: () => fixedDate,
    });

    expect(result).toEqual({
      ok: true,
      connection: {
        pid: 4321,
        port: 42100,
        protocol: 'https',
        csrfToken: 'secret-mac',
        discoveredAt: '2026-12-02T14:00:00.000Z',
      },
    });
  });

  it('falls back to ss on Linux when lsof is unavailable', async () => {
    const runCommand: DiscoveryCommandRunner = async (command) => {
      if (command === 'ps') {
        return ' 5555 /usr/lib/antigravity/language_server_linux_x64 --csrf_token=linux-tok';
      }
      if (command === 'lsof') {
        throw new Error('lsof not found');
      }
      if (command === 'ss') {
        return 'LISTEN 0 128 127.0.0.1:43100 0.0.0.0:* users:(("language_server",pid=5555,fd=10))';
      }
      return '';
    };

    const probePort: PortProbeFn = async (port) =>
      port === 43100 ? 'http' : null;

    const result = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'linux',
      runCommand,
      probePort,
      now: () => new Date('2026-12-02T14:05:00.000Z'),
    });

    expect(result).toEqual({
      ok: true,
      connection: {
        pid: 5555,
        port: 43100,
        protocol: 'http',
        csrfToken: 'linux-tok',
        discoveredAt: '2026-12-02T14:05:00.000Z',
      },
    });
  });

  it('falls back to wmic on Windows when PowerShell fails and uses netstat', async () => {
    const runCommand: DiscoveryCommandRunner = async (command) => {
      if (command === 'powershell') {
        throw new Error('powershell blocked');
      }
      if (command === 'wmic') {
        return [
          'CommandLine="C:\\Antigravity\\language_server_windows_x64.exe" --csrf_token win-tok',
          'ProcessId=6100',
          '',
        ].join('\r\r\n');
      }
      if (command === 'netstat') {
        return '  TCP    127.0.0.1:50100        0.0.0.0:0              LISTENING       6100';
      }
      return '';
    };

    const probePort: PortProbeFn = async (port) =>
      port === 50100 ? 'https' : null;

    const result = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'win32',
      runCommand,
      probePort,
      now: () => new Date('2026-12-02T14:10:00.000Z'),
    });

    expect(result).toEqual({
      ok: true,
      connection: {
        pid: 6100,
        port: 50100,
        protocol: 'https',
        csrfToken: 'win-tok',
        discoveredAt: '2026-12-02T14:10:00.000Z',
      },
    });
  });

  it('probes multiple language_server instances in order and returns the first responsive one', async () => {
    const probedCalls: Array<{ pidOrPort: number; token: string }> = [];

    const runCommand: DiscoveryCommandRunner = async (command, args) => {
      if (command === 'ps') {
        return [
          ' 1001 /path/to/language_server_macos_arm --extension_server_port 41001 --csrf_token stale-token',
          ' 1002 /path/to/language_server_macos_arm --extension_server_port 41002 --csrf_token live-token',
        ].join('\n');
      }
      if (command === 'lsof' && args.includes('1001')) {
        return 'language_ 1001 dev 10u IPv4 0x1 0t0 TCP 127.0.0.1:42001 (LISTEN)';
      }
      if (command === 'lsof' && args.includes('1002')) {
        return 'language_ 1002 dev 10u IPv4 0x2 0t0 TCP 127.0.0.1:42002 (LISTEN)';
      }
      return '';
    };

    const probePort: PortProbeFn = async (port, token) => {
      probedCalls.push({ pidOrPort: port, token });
      if (port === 42002 && token === 'live-token') {
        return 'https';
      }
      return null;
    };

    const result = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'darwin',
      runCommand,
      probePort,
      now: () => new Date('2026-12-02T14:15:00.000Z'),
    });

    expect(probedCalls).toEqual([
      { pidOrPort: 42001, token: 'stale-token' },
      { pidOrPort: 41001, token: 'stale-token' },
      { pidOrPort: 42002, token: 'live-token' },
    ]);
    expect(result).toEqual({
      ok: true,
      connection: {
        pid: 1002,
        port: 42002,
        protocol: 'https',
        csrfToken: 'live-token',
        discoveredAt: '2026-12-02T14:15:00.000Z',
      },
    });
  });

  it('returns not_running when no matching process exists or ps fails', async () => {
    const res1 = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'darwin',
      runCommand: async () => ' 100 /usr/bin/zsh\n',
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe('not_running');
    }

    const res2 = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'darwin',
      runCommand: async () => {
        throw new Error('ps failed');
      },
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.code).toBe('not_running');
    }
  });

  it('returns no_csrf_token when matched process has no --csrf_token', async () => {
    const result = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'darwin',
      runCommand: async () =>
        ' 2222 /path/to/language_server_macos_arm --extension_server_port 41234\n',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('no_csrf_token');
    }
  });

  it('returns no_listening_port when neither OS ports nor explicit ports exist', async () => {
    const secret = 'super-sensitive-csrf-token-999';
    const result = await discoverLanguageServer({
      ...isolatedLegacyOpts,
      platform: 'darwin',
      runCommand: async (command) => {
        if (command === 'ps') {
          return ` 3333 /path/to/language_server_macos_arm --csrf_token ${secret}`;
        }
        return '';
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('no_listening_port');
      expect(result.error.message).not.toContain(secret);
    }
  });

  it('returns probe_failed without leaking csrfToken in errors or console output', async () => {
    const secret = 'ultra-secret-csrf-token-xyz';
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const consoleLogSpy = vi
      .spyOn(console, 'log')
      .mockImplementation(() => {});

    try {
      const result = await discoverLanguageServer({
        ...isolatedLegacyOpts,
        platform: 'darwin',
        runCommand: async (command) => {
          if (command === 'ps') {
            return ` 4444 /path/to/language_server_macos_arm --extension_server_port 41234 --csrf_token ${secret}`;
          }
          return 'language_ 4444 dev 10u IPv4 0x1 0t0 TCP 127.0.0.1:42100 (LISTEN)';
        },
        probePort: async (_port, token) => {
          throw new Error(`Probe blew up for token ${token}`);
        },
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('probe_failed');
        expect(result.error.message).not.toContain(secret);
      }
      expect(consoleErrorSpy).not.toHaveBeenCalled();
      expect(consoleLogSpy).not.toHaveBeenCalled();
    } finally {
      consoleErrorSpy.mockRestore();
      consoleLogSpy.mockRestore();
    }
  });
});

describe('discoverAllLanguageServers', () => {
  it('collects multiple healthy servers from daemon JSON files ordered by mtimeMs descending, skipping dead PIDs and unhealthy ports', async () => {
    const daemonFiles: DaemonDiscoveryFile[] = [
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_older.json',
        mtimeMs: 1000,
        rawContent: JSON.stringify({
          pid: 1001,
          httpsPort: 51001,
          httpPort: 51002,
          csrfToken: 'tok-older',
        }),
      },
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_dead.json',
        mtimeMs: 4000,
        rawContent: JSON.stringify({
          pid: 9999,
          httpsPort: 59999,
          csrfToken: 'tok-dead',
        }),
      },
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_unhealthy.json',
        mtimeMs: 3500,
        rawContent: JSON.stringify({
          pid: 1003,
          httpsPort: 53001,
          httpPort: 53002,
          csrfToken: 'tok-unhealthy',
        }),
      },
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_newest.json',
        mtimeMs: 3000,
        rawContent: JSON.stringify({
          pid: 1002,
          httpsPort: 52001,
          httpPort: 52002,
          csrfToken: 'tok-newest',
        }),
      },
    ];

    const probed: Array<{ port: number; token: string }> = [];
    const connections = await discoverAllLanguageServers({
      daemonDirs: ['/home/u/.gemini/antigravity/daemon'],
      readDaemonFiles: async () => daemonFiles,
      isPidAlive: (pid) => pid === 1001 || pid === 1002 || pid === 1003,
      probePort: async (port, token) => {
        probed.push({ port, token });
        if (port === 52001 && token === 'tok-newest') {
          return 'https';
        }
        if (port === 51002 && token === 'tok-older') {
          return 'http';
        }
        return null;
      },
      runCommand: async () => '',
      env: {},
      now: () => new Date('2026-12-04T08:00:00.000Z'),
    });

    expect(probed).toEqual([
      { port: 53001, token: 'tok-unhealthy' },
      { port: 53002, token: 'tok-unhealthy' },
      { port: 52001, token: 'tok-newest' },
      { port: 51001, token: 'tok-older' },
      { port: 51002, token: 'tok-older' },
    ]);
    expect(connections).toEqual([
      {
        pid: 1002,
        port: 52001,
        protocol: 'https',
        csrfToken: 'tok-newest',
        discoveredAt: '2026-12-04T08:00:00.000Z',
      },
      {
        pid: 1001,
        port: 51002,
        protocol: 'http',
        csrfToken: 'tok-older',
        discoveredAt: '2026-12-04T08:00:00.000Z',
      },
    ]);
  });

  it('collects servers across daemon files, env vars, and legacy ps process scanning together', async () => {
    const daemonFiles: DaemonDiscoveryFile[] = [
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_1.json',
        mtimeMs: 2000,
        rawContent: JSON.stringify({
          pid: 2001,
          httpsPort: 54001,
          csrfToken: 'tok-daemon',
        }),
      },
    ];

    const runCommand: DiscoveryCommandRunner = async (command, args) => {
      if (command === 'ps') {
        return ' 2002 /Applications/Antigravity.app/Contents/Resources/app/extensions/antigravity/bin/language_server_macos_arm --extension_server_port 54003 --csrf_token tok-ps';
      }
      if (command === 'lsof' && args.includes('2002')) {
        return 'language_ 2002 dev 10u IPv4 0x1 0t0 TCP 127.0.0.1:54004 (LISTEN)';
      }
      return '';
    };

    const connections = await discoverAllLanguageServers({
      platform: 'darwin',
      daemonDirs: ['/home/u/.gemini/antigravity/daemon'],
      readDaemonFiles: async () => daemonFiles,
      isPidAlive: (pid) => pid === 2001,
      env: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:54002',
        ANTIGRAVITY_CSRF_TOKEN: 'tok-env',
      },
      runCommand,
      probePort: async (port, token) => {
        if (port === 54001 && token === 'tok-daemon') return 'https';
        if (port === 54002 && token === 'tok-env') return 'http';
        if (port === 54004 && token === 'tok-ps') return 'https';
        return null;
      },
      now: () => new Date('2026-12-04T08:05:00.000Z'),
    });

    expect(connections).toEqual([
      {
        pid: 2001,
        port: 54001,
        protocol: 'https',
        csrfToken: 'tok-daemon',
        discoveredAt: '2026-12-04T08:05:00.000Z',
      },
      {
        pid: 0,
        port: 54002,
        protocol: 'http',
        csrfToken: 'tok-env',
        discoveredAt: '2026-12-04T08:05:00.000Z',
      },
      {
        pid: 2002,
        port: 54004,
        protocol: 'https',
        csrfToken: 'tok-ps',
        discoveredAt: '2026-12-04T08:05:00.000Z',
      },
    ]);
  });

  it('deduplicates by PID and port across daemon files, env vars, and ps output without redundant lsof/probes', async () => {
    const daemonFiles: DaemonDiscoveryFile[] = [
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_3001_new.json',
        mtimeMs: 3000,
        rawContent: JSON.stringify({
          pid: 3001,
          httpsPort: 55001,
          httpPort: 55002,
          csrfToken: 'tok-3001',
        }),
      },
      {
        filePath: '/home/u/.gemini/antigravity/daemon/hub_3001_old.json',
        mtimeMs: 1000,
        rawContent: JSON.stringify({
          pid: 3001,
          httpsPort: 55003,
          csrfToken: 'tok-3001-old',
        }),
      },
    ];

    const lsofPids: string[] = [];
    const probedPorts: number[] = [];

    const runCommand: DiscoveryCommandRunner = async (command, args) => {
      if (command === 'ps') {
        return [
          ' 3001 /Applications/Antigravity.app/Contents/Resources/app/extensions/antigravity/bin/language_server_macos_arm --https_server_port 55001 --csrf_token tok-3001',
          ' 3002 /Applications/Antigravity.app/Contents/Resources/app/extensions/antigravity/bin/language_server_macos_arm --https_server_port 55001 --csrf_token tok-3002',
        ].join('\n');
      }
      if (command === 'lsof') {
        const pidIdx = args.indexOf('-p');
        if (pidIdx !== -1 && args[pidIdx + 1]) {
          lsofPids.push(args[pidIdx + 1]);
        }
        if (args.includes('3002')) {
          return [
            'language_ 3002 dev 10u IPv4 0x1 0t0 TCP 127.0.0.1:55001 (LISTEN)',
            'language_ 3002 dev 11u IPv4 0x2 0t0 TCP 127.0.0.1:55004 (LISTEN)',
          ].join('\n');
        }
      }
      return '';
    };

    const connections = await discoverAllLanguageServers({
      platform: 'darwin',
      daemonDirs: ['/home/u/.gemini/antigravity/daemon'],
      readDaemonFiles: async () => daemonFiles,
      isPidAlive: (pid) => pid === 3001,
      env: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:55001',
        ANTIGRAVITY_CSRF_TOKEN: 'tok-env-dup',
      },
      runCommand,
      probePort: async (port) => {
        probedPorts.push(port);
        if (port === 55001 || port === 55002) {
          return port === 55001 ? 'https' : 'http';
        }
        if (port === 55004) {
          return 'https';
        }
        return null;
      },
      now: () => new Date('2026-12-04T08:10:00.000Z'),
    });

    // PID 3001 was already found via daemon JSON, so lsof is only called for PID 3002.
    expect(lsofPids).toEqual(['3002']);
    // 55001 is probed once for daemon 3001 (skips 55002 after break, skips old 3001 daemon file,
    // skips env 55001, skips 55001 for PID 3002), then probes 55004 for PID 3002.
    expect(probedPorts).toEqual([55001, 55004]);
    expect(connections).toEqual([
      {
        pid: 3001,
        port: 55001,
        protocol: 'https',
        csrfToken: 'tok-3001',
        discoveredAt: '2026-12-04T08:10:00.000Z',
      },
      {
        pid: 3002,
        port: 55004,
        protocol: 'https',
        csrfToken: 'tok-3002',
        discoveredAt: '2026-12-04T08:10:00.000Z',
      },
    ]);
  });

  it('returns an empty array when no healthy servers are running and continues when a source fails', async () => {
    const empty = await discoverAllLanguageServers({
      daemonDirs: [],
      env: {},
      platform: 'darwin',
      runCommand: async () => ' 100 /usr/bin/zsh\n',
    });
    expect(empty).toEqual([]);

    const resilient = await discoverAllLanguageServers({
      daemonDirs: ['/bad/dir'],
      readDaemonFiles: async () => {
        throw new Error('fs failure');
      },
      env: {
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:56001',
        ANTIGRAVITY_CSRF_TOKEN: 'tok-resilient',
      },
      platform: 'darwin',
      runCommand: async () => {
        throw new Error('ps failure');
      },
      probePort: async (port) => (port === 56001 ? 'http' : null),
      now: () => new Date('2026-12-04T08:15:00.000Z'),
    });
    expect(resilient).toEqual([
      {
        pid: 0,
        port: 56001,
        protocol: 'http',
        csrfToken: 'tok-resilient',
        discoveredAt: '2026-12-04T08:15:00.000Z',
      },
    ]);
  });
});
