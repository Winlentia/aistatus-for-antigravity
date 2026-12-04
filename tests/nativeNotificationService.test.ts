import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACTIVATE_BUNDLE_ID,
  NativeNotificationService,
  sanitizeNotificationText,
  type ExecFileRunner,
} from '../src/extension/services/nativeNotificationService';

function createEnoentError(): NodeJS.ErrnoException {
  const err = new Error('spawn terminal-notifier ENOENT') as NodeJS.ErrnoException;
  err.code = 'ENOENT';
  return err;
}

describe('sanitizeNotificationText', () => {
  it('strips ASCII control characters, collapses whitespace, trims, and caps at 200 chars', () => {
    const dirty = '  Hello\r\n\t\x00World\x1f!\x7f   How   are you?  ';
    expect(sanitizeNotificationText(dirty)).toBe('Hello World ! How are you?');

    const longInput = `prefix ${'a'.repeat(250)}`;
    const sanitized = sanitizeNotificationText(longInput);
    expect(sanitized).toHaveLength(200);
    expect(sanitized.startsWith('prefix aaaa')).toBe(true);
  });
});

describe('NativeNotificationService', () => {
  it('no-ops cleanly on non-darwin platforms without calling execFile', async () => {
    for (const platform of ['linux', 'win32'] as const) {
      const execFile = vi.fn<ExecFileRunner>(async () => undefined);
      const service = new NativeNotificationService({ platform, execFile });

      const result = await service.notify({
        title: 'AIStatus for Antigravity',
        subtitle: 'Task Finished',
        message: 'Done',
        silent: false,
      });

      expect(result).toBe(false);
      expect(execFile).not.toHaveBeenCalled();
    }
  });

  it('returns false without calling execFile when message is empty after sanitization', async () => {
    const execFile = vi.fn<ExecFileRunner>(async () => undefined);
    const service = new NativeNotificationService({ platform: 'darwin', execFile });

    const result = await service.notify({
      title: 'AIStatus for Antigravity',
      message: ' \r\n\t\x00 ',
      silent: true,
    });

    expect(result).toBe(false);
    expect(execFile).not.toHaveBeenCalled();
  });

  it('prefers terminal-notifier on darwin with expected args and silent/sound flags', async () => {
    const execFile = vi.fn<ExecFileRunner>(async () => undefined);
    const service = new NativeNotificationService({
      platform: 'darwin',
      execFile,
      timeoutMs: 3500,
    });

    const silentOk = await service.notify({
      title: 'AIStatus for Antigravity',
      subtitle: 'Task Finished',
      message: 'Task complete',
      silent: true,
    });

    expect(silentOk).toBe(true);
    expect(execFile).toHaveBeenCalledTimes(1);
    expect(execFile).toHaveBeenNthCalledWith(
      1,
      'terminal-notifier',
      [
        '-title',
        'AIStatus for Antigravity',
        '-message',
        'Task complete',
        '-subtitle',
        'Task Finished',
        '-activate',
        DEFAULT_ACTIVATE_BUNDLE_ID,
      ],
      { timeout: 3500 },
    );

    const loudOk = await service.notify({
      title: '   ',
      message: 'Needs approval',
      silent: false,
    });

    expect(loudOk).toBe(true);
    expect(execFile).toHaveBeenCalledTimes(2);
    expect(execFile).toHaveBeenNthCalledWith(
      2,
      'terminal-notifier',
      [
        '-title',
        'AIStatus for Antigravity',
        '-message',
        'Needs approval',
        '-activate',
        DEFAULT_ACTIVATE_BUNDLE_ID,
        '-sound',
        'default',
      ],
      { timeout: 3500 },
    );
  });

  it('omits -activate when activateBundleId is empty string', async () => {
    const execFile = vi.fn<ExecFileRunner>(async () => undefined);
    const service = new NativeNotificationService({
      platform: 'darwin',
      execFile,
      activateBundleId: '',
    });

    await service.notify({
      title: 'Title',
      message: 'Body',
      silent: true,
    });

    expect(execFile).toHaveBeenCalledWith(
      'terminal-notifier',
      ['-title', 'Title', '-message', 'Body'],
      { timeout: 5000 },
    );
  });

  it('falls back to /usr/bin/osascript with explicit argv on ENOENT and caches terminal-notifier unavailability', async () => {
    const execFile = vi.fn<ExecFileRunner>(async (file) => {
      if (file === 'terminal-notifier') {
        throw createEnoentError();
      }
    });
    const service = new NativeNotificationService({ platform: 'darwin', execFile });

    const first = await service.notify({
      title: 'AIStatus for Antigravity',
      subtitle: 'Question / Approval',
      message: 'Waiting for input',
      silent: false,
    });

    expect(first).toBe(true);
    expect(execFile).toHaveBeenCalledTimes(2);
    expect(execFile.mock.calls[0]?.[0]).toBe('terminal-notifier');
    expect(execFile.mock.calls[1]).toEqual([
      '/usr/bin/osascript',
      [
        '-e',
        'on run argv',
        '-e',
        'display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv) sound name "default"',
        '-e',
        'end run',
        '--',
        'Waiting for input',
        'AIStatus for Antigravity',
        'Question / Approval',
      ],
      { timeout: 5000 },
    ]);

    const second = await service.notify({
      title: 'AIStatus for Antigravity',
      message: 'Second banner',
      silent: true,
    });

    expect(second).toBe(true);
    expect(execFile).toHaveBeenCalledTimes(3);
    expect(execFile.mock.calls[2]).toEqual([
      '/usr/bin/osascript',
      [
        '-e',
        'on run argv',
        '-e',
        'display notification (item 1 of argv) with title (item 2 of argv)',
        '-e',
        'end run',
        '--',
        'Second banner',
        'AIStatus for Antigravity',
      ],
      { timeout: 5000 },
    ]);
  });

  it('keeps quotes, backticks, and $(...) in argv without interpolating into AppleScript source', async () => {
    const execFile = vi.fn<ExecFileRunner>(async (file) => {
      if (file === 'terminal-notifier') {
        throw createEnoentError();
      }
    });
    const service = new NativeNotificationService({ platform: 'darwin', execFile });

    const payloadTitle = `Quote "test" \n \`uname -a\``;
    const payloadSubtitle = `Sub $(touch /tmp/pwned)\r\n"ok"`;
    const payloadMessage = `Hello "world" \`id\` $(whoami)\n\t${'x'.repeat(250)}`;

    const ok = await service.notify({
      title: payloadTitle,
      subtitle: payloadSubtitle,
      message: payloadMessage,
      silent: true,
    });

    expect(ok).toBe(true);
    const osascriptCall = execFile.mock.calls[1];
    expect(osascriptCall?.[0]).toBe('/usr/bin/osascript');
    const args = osascriptCall?.[1] ?? [];
    const separatorIndex = args.indexOf('--');
    expect(separatorIndex).toBeGreaterThan(-1);

    const scriptArgs = args.slice(0, separatorIndex);
    const argvValues = args.slice(separatorIndex + 1);

    expect(scriptArgs.join(' ')).not.toContain('uname');
    expect(scriptArgs.join(' ')).not.toContain('whoami');
    expect(scriptArgs.join(' ')).not.toContain('touch /tmp/pwned');

    expect(argvValues[0]).toHaveLength(200);
    expect(argvValues[0]).toContain('"world" `id` $(whoami)');
    expect(argvValues[0]).not.toMatch(/[\r\n\t]/);
    expect(argvValues[1]).toBe('Quote "test" `uname -a`');
    expect(argvValues[2]).toBe('Sub $(touch /tmp/pwned) "ok"');
  });

  it('swallows errors cleanly and returns false when both terminal-notifier and osascript fail', async () => {
    const execFile = vi.fn<ExecFileRunner>(async () => {
      throw new Error('notification daemon unavailable');
    });
    const service = new NativeNotificationService({ platform: 'darwin', execFile });

    await expect(
      service.notify({
        title: 'AIStatus for Antigravity',
        message: 'Task complete',
        silent: false,
      }),
    ).resolves.toBe(false);

    expect(execFile).toHaveBeenCalledTimes(2);
  });
});
