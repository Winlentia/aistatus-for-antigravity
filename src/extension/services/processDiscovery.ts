import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  DiscoveryErrorCode,
  DiscoveryResult,
  ServerConnectionInfo,
  ServerProtocol,
} from '../../shared/types';

export interface ProcessCandidate {
  pid: number;
  commandLine: string;
  csrfToken: string;
  explicitPorts: number[];
}

export interface ParsedProcessList {
  matchedProcesses: number;
  candidates: ProcessCandidate[];
}

export interface DaemonDiscoveryFile {
  filePath: string;
  mtimeMs: number;
  rawContent: string;
}

export interface DaemonDiscoveryEntry {
  pid: number;
  csrfToken: string;
  ports: number[];
  mtimeMs: number;
}

export type DiscoveryCommandRunner = (
  command: string,
  args: string[],
  timeoutMs?: number,
) => Promise<string>;

export type PortProbeFn = (
  port: number,
  csrfToken: string,
  timeoutMs?: number,
) => Promise<ServerProtocol | null>;

export type DaemonFileReader = (
  dirs: readonly string[],
) => Promise<DaemonDiscoveryFile[]>;

export type PidAliveChecker = (pid: number) => boolean;

export interface DiscoverServerOptions {
  platform?: NodeJS.Platform;
  runCommand?: DiscoveryCommandRunner;
  probePort?: PortProbeFn;
  timeoutMs?: number;
  now?: () => Date;
  daemonDirs?: readonly string[];
  readDaemonFiles?: DaemonFileReader;
  isPidAlive?: PidAliveChecker;
  env?: NodeJS.ProcessEnv;
}

const DEFAULT_TIMEOUT_MS = 2000;
const DEFAULT_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const UNLEASH_PATH = '/exa.language_server_pb.LanguageServerService/GetUnleashData';
const HEARTBEAT_PATH = '/exa.language_server_pb.LanguageServerService/Heartbeat';
const USER_STATUS_PATH =
  '/exa.language_server_pb.LanguageServerService/GetUserStatus';
const USER_STATUS_PROBE_BODY = JSON.stringify({
  metadata: {
    ideName: 'antigravity',
    extensionName: 'antigravity',
    locale: 'en',
  },
});

const LEGACY_LANGUAGE_SERVER_BINARY_RE =
  /(?:^|[\s/\\"'])language_server_(?:macos|linux|windows)(?:[_-][a-z0-9]+)*(?:\.exe)?(?=$|[\s"'])/i;
const STANDALONE_LANGUAGE_SERVER_BINARY_RE =
  /(?:^|[\s/\\"'])language_server(?:\.exe)?(?=$|[\s"'])/i;
const APP_DATA_DIR_FLAG_RE = /(?:^|\s)--app_data_dir(?:=|\s|$)/i;
const ANTIGRAVITY_REF_RE = /antigravity/i;
const CSRF_TOKEN_FLAG_RE = /(?:^|\s)--csrf_token(?:=|\s|$)/i;
const CSRF_TOKEN_VALUE_RE =
  /(?:^|\s)--csrf_token(?:(=)|\s+)(?:"([^"]*)"|'([^']*)'|([^\s"']+))/;
const EXPLICIT_PORT_RE =
  /(?:^|\s)--(?:https_server_port|extension_server_port|server_port|port)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/g;
const LOOPBACK_OR_WILDCARD_PORT_RE =
  /^(?:127\.0\.0\.1|\[::1\]|\*|localhost|0\.0\.0\.0|\[::\]):(\d+)$/i;

function isValidPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

function parseStrictPort(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const port = Number(trimmed);
  return isValidPort(port) ? port : null;
}

function parseStrictPositiveInt(raw: string | number): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function pushUniquePort(target: number[], port: number | null): void {
  if (port !== null && !target.includes(port)) {
    target.push(port);
  }
}

export function isAntigravityLanguageServerCommand(
  commandLine: string,
): boolean {
  if (!commandLine) {
    return false;
  }

  if (LEGACY_LANGUAGE_SERVER_BINARY_RE.test(commandLine)) {
    if (APP_DATA_DIR_FLAG_RE.test(commandLine)) {
      return (
        ANTIGRAVITY_REF_RE.test(commandLine) ||
        CSRF_TOKEN_FLAG_RE.test(commandLine)
      );
    }

    return true;
  }

  if (STANDALONE_LANGUAGE_SERVER_BINARY_RE.test(commandLine)) {
    return ANTIGRAVITY_REF_RE.test(commandLine);
  }

  return false;
}

export function extractCsrfToken(commandLine: string): string | null {
  if (!commandLine) {
    return null;
  }

  const match = CSRF_TOKEN_VALUE_RE.exec(commandLine);
  if (!match) {
    return null;
  }

  const hasEqualsSeparator = match[1] === '=';
  const quotedDouble = match[2];
  const quotedSingle = match[3];
  const unquoted = match[4];

  if (quotedDouble !== undefined) {
    const trimmed = quotedDouble.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (quotedSingle !== undefined) {
    const trimmed = quotedSingle.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (unquoted !== undefined) {
    const trimmed = unquoted.trim();
    if (!trimmed) {
      return null;
    }
    if (!hasEqualsSeparator && trimmed.startsWith('--')) {
      return null;
    }
    return trimmed;
  }

  return null;
}

export function extractExplicitPorts(commandLine: string): number[] {
  if (!commandLine) {
    return [];
  }

  const ports: number[] = [];
  EXPLICIT_PORT_RE.lastIndex = 0;

  let match: RegExpExecArray | null = EXPLICIT_PORT_RE.exec(commandLine);
  while (match !== null) {
    const rawValue = match[1] ?? match[2] ?? match[3] ?? '';
    pushUniquePort(ports, parseStrictPort(rawValue));
    match = EXPLICIT_PORT_RE.exec(commandLine);
  }

  return ports;
}

function recordCandidate(
  result: ParsedProcessList,
  pid: number,
  commandLine: string,
): void {
  if (!isAntigravityLanguageServerCommand(commandLine)) {
    return;
  }

  result.matchedProcesses += 1;
  const csrfToken = extractCsrfToken(commandLine);
  if (csrfToken === null) {
    return;
  }

  result.candidates.push({
    pid,
    commandLine,
    csrfToken,
    explicitPorts: extractExplicitPorts(commandLine),
  });
}

export function parseUnixPsOutput(output: string): ParsedProcessList {
  const result: ParsedProcessList = {
    matchedProcesses: 0,
    candidates: [],
  };

  if (!output) {
    return result;
  }

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    const match = /^(\d+)\s+(.+)$/.exec(line);
    if (!match) {
      continue;
    }

    const pid = parseStrictPositiveInt(match[1]);
    if (pid === null) {
      continue;
    }

    recordCandidate(result, pid, match[2]);
  }

  return result;
}

function parseWindowsJsonProcesses(trimmed: string): ParsedProcessList | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const result: ParsedProcessList = {
    matchedProcesses: 0,
    candidates: [],
  };

  if (parsed === null || parsed === undefined) {
    return result;
  }

  const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }

    const record = item as Record<string, unknown>;
    const rawPid = record['ProcessId'];
    const rawCommandLine = record['CommandLine'];

    if (
      (typeof rawPid !== 'number' && typeof rawPid !== 'string') ||
      typeof rawCommandLine !== 'string'
    ) {
      continue;
    }

    const pid = parseStrictPositiveInt(rawPid);
    if (pid === null) {
      continue;
    }

    recordCandidate(result, pid, rawCommandLine);
  }

  return result;
}

function parseWindowsWmicProcesses(output: string): ParsedProcessList {
  const result: ParsedProcessList = {
    matchedProcesses: 0,
    candidates: [],
  };

  const normalized = output.replace(/\r+\n/g, '\n').replace(/\r/g, '\n');
  let currentPid: number | null = null;
  let currentCommandLine: string | null = null;

  const flushCurrent = (): void => {
    if (currentPid !== null && currentCommandLine !== null) {
      recordCandidate(result, currentPid, currentCommandLine);
    }
    currentPid = null;
    currentCommandLine = null;
  };

  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      flushCurrent();
      continue;
    }

    if (line.startsWith('CommandLine=')) {
      if (currentCommandLine !== null) {
        flushCurrent();
      }
      currentCommandLine = line.slice('CommandLine='.length).trim();
    } else if (line.startsWith('ProcessId=')) {
      if (currentPid !== null) {
        flushCurrent();
      }
      currentPid = parseStrictPositiveInt(line.slice('ProcessId='.length));
    }
  }

  flushCurrent();
  return result;
}

export function parseWindowsProcessOutput(output: string): ParsedProcessList {
  if (!output) {
    return { matchedProcesses: 0, candidates: [] };
  }

  const trimmed = output.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return { matchedProcesses: 0, candidates: [] };
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const jsonParsed = parseWindowsJsonProcesses(trimmed);
    if (jsonParsed !== null) {
      return jsonParsed;
    }
  }

  return parseWindowsWmicProcesses(output);
}

export function parseProcessList(
  output: string,
  platform: NodeJS.Platform,
): ParsedProcessList {
  return platform === 'win32'
    ? parseWindowsProcessOutput(output)
    : parseUnixPsOutput(output);
}

function extractPortFromHostPortToken(token: string): number | null {
  const match = LOOPBACK_OR_WILDCARD_PORT_RE.exec(token.trim());
  if (!match) {
    return null;
  }
  return parseStrictPort(match[1]);
}

function lineMatchesSsPid(line: string, pid: number): boolean {
  const pidRe = /\bpid=(\d+)\b/g;
  let match = pidRe.exec(line);
  while (match !== null) {
    if (parseStrictPositiveInt(match[1]) === pid) {
      return true;
    }
    match = pidRe.exec(line);
  }
  return false;
}

export function parseUnixListeningPorts(output: string, pid: number): number[] {
  if (!output || !Number.isInteger(pid) || pid <= 0) {
    return [];
  }

  const ports: number[] = [];

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    if (
      line.startsWith('COMMAND ') ||
      line.startsWith('State ') ||
      line.startsWith('Netid ')
    ) {
      continue;
    }

    // Handle `ss -ltnp` lines
    if (line.includes('users:(') || /\bpid=\d+\b/.test(line)) {
      if (!/^LISTEN\b/i.test(line) || !lineMatchesSsPid(line, pid)) {
        continue;
      }

      const fields = line.split(/\s+/);
      // Standard `ss -ltnp` has: State Recv-Q Send-Q Local Peer Process
      if (fields.length >= 4 && fields[3].includes(':')) {
        pushUniquePort(ports, extractPortFromHostPortToken(fields[3]));
        continue;
      }

      for (const field of fields.slice(1)) {
        if (field.startsWith('users:')) {
          break;
        }
        const candidatePort = extractPortFromHostPortToken(field);
        if (candidatePort !== null) {
          pushUniquePort(ports, candidatePort);
          break;
        }
      }
      continue;
    }

    // Handle `lsof -nP -iTCP -sTCP:LISTEN -a -p <pid>` lines
    const lsofPidMatch = /^\S+\s+(\d+)\s+/.exec(line);
    if (!lsofPidMatch) {
      continue;
    }
    if (parseStrictPositiveInt(lsofPidMatch[1]) !== pid) {
      continue;
    }
    if (line.includes('->') || /\((?!LISTEN\b)[^)]+\)/i.test(line)) {
      continue;
    }
    if (!/\bTCP\b/i.test(line) && !/\(LISTEN\)/i.test(line)) {
      continue;
    }

    const fields = line.split(/\s+/);
    for (const field of fields) {
      const candidatePort = extractPortFromHostPortToken(field);
      if (candidatePort !== null) {
        pushUniquePort(ports, candidatePort);
        break;
      }
    }
  }

  return ports;
}

export function parseWindowsListeningPorts(
  output: string,
  pid: number,
): number[] {
  if (!output || !Number.isInteger(pid) || pid <= 0) {
    return [];
  }

  const ports: number[] = [];

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    const fields = line.split(/\s+/);
    if (fields.length < 5) {
      continue;
    }

    if (fields[0].toUpperCase() !== 'TCP') {
      continue;
    }
    if (fields[3].toUpperCase() !== 'LISTENING') {
      continue;
    }
    if (parseStrictPositiveInt(fields[4]) !== pid) {
      continue;
    }

    pushUniquePort(ports, extractPortFromHostPortToken(fields[1]));
  }

  return ports;
}

interface HttpProbeResponse {
  statusCode: number;
}

function sendLoopbackPost(
  protocol: ServerProtocol,
  port: number,
  path: string,
  csrfToken: string,
  body: string,
  timeoutMs: number,
  httpsAgent?: https.Agent,
): Promise<HttpProbeResponse | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: HttpProbeResponse | null): void => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    const requestOptions: https.RequestOptions = {
      hostname: '127.0.0.1',
      port,
      path,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body, 'utf8'),
        'X-Codeium-Csrf-Token': csrfToken,
        'x-antigravity-csrf-token': csrfToken,
        'Connect-Protocol-Version': '1',
      },
      timeout: timeoutMs,
      ...(protocol === 'https' && httpsAgent ? { agent: httpsAgent } : {}),
    };

    const transport = protocol === 'https' ? https : http;
    const req = transport.request(requestOptions, (res) => {
      res.resume();
      const statusCode = res.statusCode ?? 0;
      finish({ statusCode });
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish(null);
    });

    req.on('error', () => {
      finish(null);
    });

    req.write(body);
    req.end();
  });
}

async function probeSingleProtocol(
  protocol: ServerProtocol,
  port: number,
  csrfToken: string,
  timeoutMs: number,
  httpsAgent?: https.Agent,
): Promise<{ matched: boolean; authRejected: boolean }> {
  const unleashRes = await sendLoopbackPost(
    protocol,
    port,
    UNLEASH_PATH,
    csrfToken,
    '{"wrapper_data":{}}',
    timeoutMs,
    httpsAgent,
  );

  if (unleashRes === null) {
    return { matched: false, authRejected: false };
  }

  if (unleashRes.statusCode === 200) {
    return { matched: true, authRejected: false };
  }

  if (unleashRes.statusCode === 401 || unleashRes.statusCode === 403) {
    return { matched: false, authRejected: true };
  }

  if (unleashRes.statusCode === 404 || unleashRes.statusCode === 400) {
    const heartbeatRes = await sendLoopbackPost(
      protocol,
      port,
      HEARTBEAT_PATH,
      csrfToken,
      '{}',
      timeoutMs,
      httpsAgent,
    );

    if (heartbeatRes === null) {
      return { matched: false, authRejected: false };
    }

    if (heartbeatRes.statusCode === 401 || heartbeatRes.statusCode === 403) {
      return { matched: false, authRejected: true };
    }

    if (heartbeatRes.statusCode >= 200 && heartbeatRes.statusCode < 300) {
      return { matched: true, authRejected: false };
    }

    if (heartbeatRes.statusCode === 404 || heartbeatRes.statusCode === 400) {
      const userStatusRes = await sendLoopbackPost(
        protocol,
        port,
        USER_STATUS_PATH,
        csrfToken,
        USER_STATUS_PROBE_BODY,
        timeoutMs,
        httpsAgent,
      );

      if (userStatusRes === null) {
        return { matched: false, authRejected: false };
      }

      if (
        userStatusRes.statusCode === 401 ||
        userStatusRes.statusCode === 403
      ) {
        return { matched: false, authRejected: true };
      }

      if (userStatusRes.statusCode >= 200 && userStatusRes.statusCode < 300) {
        return { matched: true, authRejected: false };
      }
    }
  }

  return { matched: false, authRejected: false };
}

export async function probeLoopbackPort(
  port: number,
  csrfToken: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ServerProtocol | null> {
  if (!isValidPort(port) || !csrfToken.trim()) {
    return null;
  }

  const httpsAgent = new https.Agent({ rejectUnauthorized: false });
  try {
    const httpsAttempt = await probeSingleProtocol(
      'https',
      port,
      csrfToken,
      timeoutMs,
      httpsAgent,
    );
    if (httpsAttempt.matched) {
      return 'https';
    }
    if (httpsAttempt.authRejected) {
      return null;
    }

    const httpAttempt = await probeSingleProtocol(
      'http',
      port,
      csrfToken,
      timeoutMs,
    );
    if (httpAttempt.matched) {
      return 'http';
    }

    return null;
  } finally {
    httpsAgent.destroy();
  }
}

export const defaultRunCommand: DiscoveryCommandRunner = (
  command: string,
  args: string[],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<string> => {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: DEFAULT_MAX_BUFFER_BYTES,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout ?? '');
      },
    );
  });
};

function makeDiscoveryError(
  code: DiscoveryErrorCode,
  message: string,
): DiscoveryResult {
  return {
    ok: false,
    error: { code, message },
  };
}

async function listProcessesRaw(
  platform: NodeJS.Platform,
  runCommand: DiscoveryCommandRunner,
  timeoutMs: number,
): Promise<string | null> {
  if (platform === 'win32') {
    try {
      const psOutput = await runCommand(
        'powershell',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress',
        ],
        timeoutMs,
      );
      const trimmed = psOutput.replace(/^\uFEFF/, '').trim();
      if (
        trimmed === '' ||
        trimmed === 'null' ||
        trimmed.startsWith('[') ||
        trimmed.startsWith('{')
      ) {
        return psOutput;
      }
    } catch {
      // Fallback to wmic below when PowerShell fails or is unavailable.
    }

    try {
      return await runCommand(
        'wmic',
        ['process', 'get', 'ProcessId,CommandLine', '/format:list'],
        timeoutMs,
      );
    } catch {
      return null;
    }
  }

  try {
    return await runCommand('ps', ['-ww', '-eo', 'pid=,args='], timeoutMs);
  } catch {
    return null;
  }
}

async function listCandidateListeningPorts(
  pid: number,
  platform: NodeJS.Platform,
  runCommand: DiscoveryCommandRunner,
  timeoutMs: number,
): Promise<number[]> {
  if (platform === 'win32') {
    try {
      const netstatOutput = await runCommand('netstat', ['-ano'], timeoutMs);
      return parseWindowsListeningPorts(netstatOutput, pid);
    } catch {
      return [];
    }
  }

  const ports: number[] = [];
  try {
    const lsofOutput = await runCommand(
      'lsof',
      ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', String(pid)],
      timeoutMs,
    );
    for (const port of parseUnixListeningPorts(lsofOutput, pid)) {
      pushUniquePort(ports, port);
    }
  } catch {
    // Fallback to ss below on Linux or systems without lsof.
  }

  if (ports.length === 0 && platform !== 'darwin') {
    try {
      const ssOutput = await runCommand('ss', ['-ltnp'], timeoutMs);
      for (const port of parseUnixListeningPorts(ssOutput, pid)) {
        pushUniquePort(ports, port);
      }
    } catch {
      // Ignore ss failure; explicit ports may still be probed.
    }
  }

  return ports;
}

export function getDefaultDaemonDirs(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const dirs: string[] = [];
  const customAppDataDir = env['ANTIGRAVITY_APP_DATA_DIR']?.trim();
  if (customAppDataDir) {
    dirs.push(path.join(customAppDataDir, 'daemon'));
  }

  const defaultDir = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
  if (!dirs.includes(defaultDir)) {
    dirs.push(defaultDir);
  }

  return dirs;
}

export function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined;
    return code === 'EPERM';
  }
}

export async function defaultReadDaemonFiles(
  dirs: readonly string[],
): Promise<DaemonDiscoveryFile[]> {
  const files: DaemonDiscoveryFile[] = [];

  for (const dir of dirs) {
    let entries: string[];
    try {
      entries = await fs.readdir(dir);
    } catch {
      continue;
    }

    for (const entryName of entries) {
      if (!entryName.toLowerCase().endsWith('.json')) {
        continue;
      }

      const filePath = path.join(dir, entryName);
      try {
        const stat = await fs.stat(filePath);
        if (!stat.isFile()) {
          continue;
        }
        const rawContent = await fs.readFile(filePath, 'utf8');
        files.push({
          filePath,
          mtimeMs: stat.mtimeMs,
          rawContent,
        });
      } catch {
        // Ignore unreadable or concurrently removed daemon files.
      }
    }
  }

  return files;
}

function parseOptionalPortField(value: unknown): number | null {
  if (typeof value === 'number') {
    return isValidPort(value) ? value : null;
  }
  if (typeof value === 'string') {
    return parseStrictPort(value);
  }
  return null;
}

export function parseDaemonDiscoveryFile(
  file: DaemonDiscoveryFile,
): DaemonDiscoveryEntry | null {
  if (!file.rawContent) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(file.rawContent.replace(/^\uFEFF/, '').trim());
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const rawPid = record['pid'];
  const pid =
    typeof rawPid === 'number' || typeof rawPid === 'string'
      ? parseStrictPositiveInt(rawPid)
      : null;
  if (pid === null) {
    return null;
  }

  const rawToken =
    typeof record['csrfToken'] === 'string'
      ? record['csrfToken']
      : typeof record['csrf_token'] === 'string'
        ? record['csrf_token']
        : '';
  const csrfToken = rawToken.trim();
  if (!csrfToken) {
    return null;
  }

  const ports: number[] = [];
  pushUniquePort(
    ports,
    parseOptionalPortField(record['httpsPort'] ?? record['https_port']),
  );
  pushUniquePort(
    ports,
    parseOptionalPortField(record['httpPort'] ?? record['http_port']),
  );
  pushUniquePort(ports, parseOptionalPortField(record['port']));

  if (ports.length === 0) {
    return null;
  }

  return {
    pid,
    csrfToken,
    ports,
    mtimeMs: Number.isFinite(file.mtimeMs) ? file.mtimeMs : 0,
  };
}

export function parseEnvServerCandidate(
  env: NodeJS.ProcessEnv = process.env,
): { port: number; csrfToken: string } | null {
  const rawAddress = env['ANTIGRAVITY_LS_ADDRESS']?.trim();
  const rawToken = (
    env['ANTIGRAVITY_CSRF_TOKEN'] ?? env['ANTIGRAVITY_SERVER_CSRF_TOKEN']
  )?.trim();

  if (!rawAddress || !rawToken) {
    return null;
  }

  const normalizedAddress = rawAddress.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const port = extractPortFromHostPortToken(normalizedAddress);
  if (port === null) {
    return null;
  }

  return {
    port,
    csrfToken: rawToken,
  };
}

interface ResolvedDiscoverOptions {
  platform: NodeJS.Platform;
  runCommand: DiscoveryCommandRunner;
  probePort: PortProbeFn;
  timeoutMs: number;
  now: () => Date;
  env: NodeJS.ProcessEnv;
  daemonDirs: readonly string[];
  hasCustomDaemonReader: boolean;
  readDaemonFiles: DaemonFileReader;
  isPidAlive: PidAliveChecker;
}

function resolveDiscoverOptions(
  options?: DiscoverServerOptions,
): ResolvedDiscoverOptions {
  const env = options?.env ?? process.env;
  return {
    platform: options?.platform ?? process.platform,
    runCommand: options?.runCommand ?? defaultRunCommand,
    probePort: options?.probePort ?? probeLoopbackPort,
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    now: options?.now ?? (() => new Date()),
    env,
    daemonDirs: options?.daemonDirs ?? getDefaultDaemonDirs(env),
    hasCustomDaemonReader: options?.readDaemonFiles !== undefined,
    readDaemonFiles: options?.readDaemonFiles ?? defaultReadDaemonFiles,
    isPidAlive: options?.isPidAlive ?? defaultIsPidAlive,
  };
}

async function loadSortedDaemonEntries(
  daemonDirs: readonly string[],
  hasCustomDaemonReader: boolean,
  readDaemonFiles: DaemonFileReader,
): Promise<DaemonDiscoveryEntry[]> {
  if (daemonDirs.length === 0 && !hasCustomDaemonReader) {
    return [];
  }

  let rawFiles: DaemonDiscoveryFile[] = [];
  try {
    rawFiles = await readDaemonFiles(daemonDirs);
  } catch {
    rawFiles = [];
  }

  return rawFiles
    .map((file) => parseDaemonDiscoveryFile(file))
    .filter((entry): entry is DaemonDiscoveryEntry => entry !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function safeProbePort(
  probePort: PortProbeFn,
  port: number,
  csrfToken: string,
  timeoutMs: number,
): Promise<ServerProtocol | null> {
  try {
    return await probePort(port, csrfToken, timeoutMs);
  } catch {
    return null;
  }
}

async function collectCandidatePorts(
  candidate: ProcessCandidate,
  platform: NodeJS.Platform,
  runCommand: DiscoveryCommandRunner,
  timeoutMs: number,
): Promise<number[]> {
  const osListeningPorts = await listCandidateListeningPorts(
    candidate.pid,
    platform,
    runCommand,
    timeoutMs,
  );

  const portsToProbe: number[] = [];
  for (const port of osListeningPorts) {
    pushUniquePort(portsToProbe, port);
  }
  for (const port of candidate.explicitPorts) {
    pushUniquePort(portsToProbe, port);
  }
  return portsToProbe;
}

export async function discoverLanguageServer(
  options?: DiscoverServerOptions,
): Promise<DiscoveryResult> {
  const {
    platform,
    runCommand,
    probePort,
    timeoutMs,
    now,
    env,
    daemonDirs,
    hasCustomDaemonReader,
    readDaemonFiles,
    isPidAlive,
  } = resolveDiscoverOptions(options);

  let anyDaemonPortProbed = false;

  // 1. Antigravity 2.x daemon discovery JSON files (~/.gemini/antigravity/daemon/*.json)
  const daemonEntries = await loadSortedDaemonEntries(
    daemonDirs,
    hasCustomDaemonReader,
    readDaemonFiles,
  );

  for (const entry of daemonEntries) {
    if (!isPidAlive(entry.pid)) {
      continue;
    }

    anyDaemonPortProbed = true;
    for (const port of entry.ports) {
      const protocol = await safeProbePort(
        probePort,
        port,
        entry.csrfToken,
        timeoutMs,
      );

      if (protocol !== null) {
        return {
          ok: true,
          connection: {
            pid: entry.pid,
            port,
            protocol,
            csrfToken: entry.csrfToken,
            discoveredAt: now().toISOString(),
          },
        };
      }
    }
  }

  // 2. Environment variable discovery (ANTIGRAVITY_LS_ADDRESS + ANTIGRAVITY_CSRF_TOKEN)
  const envCandidate = parseEnvServerCandidate(env);
  if (envCandidate !== null) {
    anyDaemonPortProbed = true;
    const protocol = await safeProbePort(
      probePort,
      envCandidate.port,
      envCandidate.csrfToken,
      timeoutMs,
    );

    if (protocol !== null) {
      return {
        ok: true,
        connection: {
          pid: 0,
          port: envCandidate.port,
          protocol,
          csrfToken: envCandidate.csrfToken,
          discoveredAt: now().toISOString(),
        },
      };
    }
  }

  // 3. Legacy CLI process scanning (language_server_<os>* / language_server + --csrf_token)
  const processOutput = await listProcessesRaw(platform, runCommand, timeoutMs);
  if (processOutput === null) {
    if (anyDaemonPortProbed) {
      return makeDiscoveryError(
        'probe_failed',
        'Antigravity language server listening port did not respond to health probe.',
      );
    }
    return makeDiscoveryError(
      'not_running',
      'Failed to inspect running processes for Antigravity language server.',
    );
  }

  const parsed = parseProcessList(processOutput, platform);
  if (parsed.matchedProcesses === 0) {
    if (anyDaemonPortProbed) {
      return makeDiscoveryError(
        'probe_failed',
        'Antigravity language server listening port did not respond to health probe.',
      );
    }
    return makeDiscoveryError(
      'not_running',
      'Antigravity language server process is not running.',
    );
  }

  if (parsed.candidates.length === 0) {
    if (anyDaemonPortProbed) {
      return makeDiscoveryError(
        'probe_failed',
        'Antigravity language server listening port did not respond to health probe.',
      );
    }
    return makeDiscoveryError(
      'no_csrf_token',
      'Antigravity language server process was found, but no CSRF token was present in its arguments.',
    );
  }

  let anyPortFound = anyDaemonPortProbed;

  for (const candidate of parsed.candidates) {
    const portsToProbe = await collectCandidatePorts(
      candidate,
      platform,
      runCommand,
      timeoutMs,
    );

    if (portsToProbe.length === 0) {
      continue;
    }

    anyPortFound = true;

    for (const port of portsToProbe) {
      const protocol = await safeProbePort(
        probePort,
        port,
        candidate.csrfToken,
        timeoutMs,
      );

      if (protocol !== null) {
        return {
          ok: true,
          connection: {
            pid: candidate.pid,
            port,
            protocol,
            csrfToken: candidate.csrfToken,
            discoveredAt: now().toISOString(),
          },
        };
      }
    }
  }

  if (!anyPortFound) {
    return makeDiscoveryError(
      'no_listening_port',
      'Antigravity language server process was found, but no listening TCP port could be determined.',
    );
  }

  return makeDiscoveryError(
    'probe_failed',
    'Antigravity language server listening port did not respond to health probe.',
  );
}

/**
 * Discovers and deduplicates all healthy Antigravity language server instances
 * across daemon discovery JSON files, environment variables, and CLI process scanning.
 */
export async function discoverAllLanguageServers(
  options?: DiscoverServerOptions,
): Promise<ServerConnectionInfo[]> {
  const {
    platform,
    runCommand,
    probePort,
    timeoutMs,
    now,
    env,
    daemonDirs,
    hasCustomDaemonReader,
    readDaemonFiles,
    isPidAlive,
  } = resolveDiscoverOptions(options);

  const results: ServerConnectionInfo[] = [];
  const seenPids = new Set<number>();
  const seenPorts = new Set<number>();

  const addConnection = (conn: ServerConnectionInfo): void => {
    if (seenPorts.has(conn.port)) {
      return;
    }
    if (conn.pid > 0 && seenPids.has(conn.pid)) {
      return;
    }

    seenPorts.add(conn.port);
    if (conn.pid > 0) {
      seenPids.add(conn.pid);
    }
    results.push(conn);
  };

  // Source 1: Antigravity 2.x daemon discovery JSON files
  try {
    const daemonEntries = await loadSortedDaemonEntries(
      daemonDirs,
      hasCustomDaemonReader,
      readDaemonFiles,
    );

    for (const entry of daemonEntries) {
      if (!isPidAlive(entry.pid) || seenPids.has(entry.pid)) {
        continue;
      }

      for (const port of entry.ports) {
        if (seenPorts.has(port)) {
          continue;
        }

        const protocol = await safeProbePort(
          probePort,
          port,
          entry.csrfToken,
          timeoutMs,
        );

        if (protocol !== null) {
          addConnection({
            pid: entry.pid,
            port,
            protocol,
            csrfToken: entry.csrfToken,
            discoveredAt: now().toISOString(),
          });
          break;
        }
      }
    }
  } catch {
    // Continue to remaining discovery sources if daemon discovery fails unexpectedly.
  }

  // Source 2: Environment variable discovery
  try {
    const envCandidate = parseEnvServerCandidate(env);
    if (envCandidate !== null && !seenPorts.has(envCandidate.port)) {
      const protocol = await safeProbePort(
        probePort,
        envCandidate.port,
        envCandidate.csrfToken,
        timeoutMs,
      );

      if (protocol !== null) {
        addConnection({
          pid: 0,
          port: envCandidate.port,
          protocol,
          csrfToken: envCandidate.csrfToken,
          discoveredAt: now().toISOString(),
        });
      }
    }
  } catch {
    // Continue to process scanning if env discovery fails unexpectedly.
  }

  // Source 3: Legacy CLI process scanning
  try {
    const processOutput = await listProcessesRaw(platform, runCommand, timeoutMs);
    if (processOutput !== null) {
      const parsed = parseProcessList(processOutput, platform);

      for (const candidate of parsed.candidates) {
        if (candidate.pid > 0 && seenPids.has(candidate.pid)) {
          continue;
        }

        const portsToProbe = await collectCandidatePorts(
          candidate,
          platform,
          runCommand,
          timeoutMs,
        );

        for (const port of portsToProbe) {
          if (seenPorts.has(port)) {
            continue;
          }

          const protocol = await safeProbePort(
            probePort,
            port,
            candidate.csrfToken,
            timeoutMs,
          );

          if (protocol !== null) {
            addConnection({
              pid: candidate.pid,
              port,
              protocol,
              csrfToken: candidate.csrfToken,
              discoveredAt: now().toISOString(),
            });
            break;
          }
        }
      }
    }
  } catch {
    // Never throw if process scanning fails; return whatever was collected.
  }

  return results;
}
