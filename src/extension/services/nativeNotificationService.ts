import { execFile } from 'node:child_process';

export const DEFAULT_ACTIVATE_BUNDLE_ID = 'com.google.antigravity';
export const DEFAULT_NOTIFICATION_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_TEXT_LENGTH = 200;
const FALLBACK_TITLE = 'AIStatus for Antigravity';

export interface NativeNotificationPayload {
  title: string;
  subtitle?: string;
  message: string;
  silent: boolean;
}

export type ExecFileRunner = (
  file: string,
  args: readonly string[],
  options: { timeout: number },
) => Promise<void>;

export interface NativeNotificationServiceOptions {
  platform?: NodeJS.Platform;
  execFile?: ExecFileRunner;
  activateBundleId?: string;
  timeoutMs?: number;
}

/**
 * Strips ASCII control characters, collapses whitespace, and caps length for safe
 * notification display.
 */
export function sanitizeNotificationText(
  value: string,
  maxLength = DEFAULT_MAX_TEXT_LENGTH,
): string {
  if (typeof value !== 'string' || maxLength <= 0) {
    return '';
  }

  let cleaned = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    cleaned += code <= 0x1f || code === 0x7f ? ' ' : value[i];
  }

  return cleaned
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function defaultExecFileRunner(
  file: string,
  args: readonly string[],
  options: { timeout: number },
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    execFile(
      file,
      [...args],
      { timeout: options.timeout, windowsHide: true },
      (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      },
    );
  });
}

function isErrnoWithCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === code
  );
}

/**
 * Dispatches macOS native notification banners via `terminal-notifier` when available,
 * falling back to `/usr/bin/osascript` with explicit `argv` arguments.
 */
export class NativeNotificationService {
  private readonly platform: NodeJS.Platform;
  private readonly execFile: ExecFileRunner;
  private readonly activateBundleId: string;
  private readonly timeoutMs: number;
  private terminalNotifierAvailable: boolean | undefined;

  public constructor(options: NativeNotificationServiceOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.execFile = options.execFile ?? defaultExecFileRunner;
    this.activateBundleId =
      options.activateBundleId ?? DEFAULT_ACTIVATE_BUNDLE_ID;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_NOTIFICATION_TIMEOUT_MS;
  }

  public async notify(payload: NativeNotificationPayload): Promise<boolean> {
    if (this.platform !== 'darwin') {
      return false;
    }

    const sanitizedTitle = sanitizeNotificationText(payload.title);
    const title = sanitizedTitle.length > 0 ? sanitizedTitle : FALLBACK_TITLE;
    const message = sanitizeNotificationText(payload.message);
    if (message.length === 0) {
      return false;
    }

    const sanitizedSubtitle =
      payload.subtitle !== undefined
        ? sanitizeNotificationText(payload.subtitle)
        : '';
    const subtitle = sanitizedSubtitle.length > 0 ? sanitizedSubtitle : undefined;

    if (this.terminalNotifierAvailable !== false) {
      const terminalNotifierArgs: string[] = [
        '-title',
        title,
        '-message',
        message,
      ];
      if (subtitle) {
        terminalNotifierArgs.push('-subtitle', subtitle);
      }
      if (this.activateBundleId) {
        terminalNotifierArgs.push('-activate', this.activateBundleId);
      }
      if (!payload.silent) {
        terminalNotifierArgs.push('-sound', 'default');
      }

      try {
        await this.execFile('terminal-notifier', terminalNotifierArgs, {
          timeout: this.timeoutMs,
        });
        return true;
      } catch (error) {
        if (isErrnoWithCode(error, 'ENOENT')) {
          this.terminalNotifierAvailable = false;
        }
      }
    }

    const baseScript = subtitle
      ? 'display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)'
      : 'display notification (item 1 of argv) with title (item 2 of argv)';
    const scriptBody = payload.silent
      ? baseScript
      : `${baseScript} sound name "default"`;

    const osascriptArgs: string[] = [
      '-e',
      'on run argv',
      '-e',
      scriptBody,
      '-e',
      'end run',
      '--',
      message,
      title,
      ...(subtitle ? [subtitle] : []),
    ];

    try {
      await this.execFile('/usr/bin/osascript', osascriptArgs, {
        timeout: this.timeoutMs,
      });
      return true;
    } catch {
      return false;
    }
  }
}
