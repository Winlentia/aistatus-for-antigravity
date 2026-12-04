import * as vscode from 'vscode';

export interface ChatRouterOptions {
  getCommands?: (filterInternal?: boolean) => PromiseLike<string[]> | string[];
  executeCommand?: (
    command: string,
    ...rest: unknown[]
  ) => PromiseLike<unknown> | unknown;
  getAllowedCascadeIds?: () => ReadonlySet<string> | readonly string[] | undefined;
  isActiveChatInWorkspace?: () => boolean;
  onStatusMessage?: (message: string) => void;
}

export interface ChatRouteResult {
  routed: boolean;
  command?: string;
  reason?: 'not_in_workspace' | 'no_command_found' | 'command_failed';
}

const PRIORITY_1_EXACT_COMMANDS = [
  'antigravity.openCascade',
  'antigravity.openConversation',
  'antigravity.focusConversation',
  'antigravity.chat.open',
  'cascade.open',
] as const;

const PRIORITY_2_EXACT_COMMANDS = [
  'antigravity.focusChat',
  'antigravity.openChat',
  'antigravity.chat.focus',
  'antigravity.agentPanel.focus',
  'antigravity.cascadePanel.focus',
  'workbench.panel.chat.view.copilot.focus',
] as const;

const PRIORITY_2_EXACT_SET = new Set<string>(PRIORITY_2_EXACT_COMMANDS);

const PRIORITY_1_REGEXES = [
  /^(antigravity|cascade)\..*(open|focus|show|select).*(cascade|conversation|chat|thread)/i,
  /^antigravity\.(open|focus|show)(cascade|conversation|chat)$/i,
];

const PRIORITY_2_REGEXES = [
  /^antigravity\..*(chat|cascade|agent|conversation).*focus$/i,
  /^antigravity\.(open|show|focus)(chat|agent|cascade|panel)$/i,
];

const NO_COMMAND_MESSAGE = 'No Antigravity chat focus command is registered.';

interface CommandAttempt {
  command: string;
  args: unknown[];
}

function isCascadeIdAllowed(
  allowed: ReadonlySet<string> | readonly string[] | undefined,
  cascadeId: string,
): boolean {
  if (!allowed) {
    return false;
  }
  if (Array.isArray(allowed)) {
    return allowed.includes(cascadeId);
  }
  if (typeof (allowed as ReadonlySet<string>).has === 'function') {
    return (allowed as ReadonlySet<string>).has(cascadeId);
  }
  return false;
}

function matchesAnyRegex(command: string, regexes: readonly RegExp[]): boolean {
  return regexes.some((regex) => regex.test(command));
}

/**
 * Discovers and invokes Antigravity chat/cascade focus commands while enforcing
 * workspace-scoping boundaries.
 */
export class ChatRouter {
  private readonly getCommands?: ChatRouterOptions['getCommands'];
  private readonly executeCommand?: ChatRouterOptions['executeCommand'];
  private readonly getAllowedCascadeIds?: ChatRouterOptions['getAllowedCascadeIds'];
  private readonly isActiveChatInWorkspace?: ChatRouterOptions['isActiveChatInWorkspace'];
  private readonly onStatusMessage?: ChatRouterOptions['onStatusMessage'];

  public constructor(options: ChatRouterOptions = {}) {
    this.getCommands = options.getCommands;
    this.executeCommand = options.executeCommand;
    this.getAllowedCascadeIds = options.getAllowedCascadeIds;
    this.isActiveChatInWorkspace = options.isActiveChatInWorkspace;
    this.onStatusMessage = options.onStatusMessage;
  }

  public async openChat(cascadeId?: string): Promise<ChatRouteResult> {
    const normalizedId =
      typeof cascadeId === 'string' && cascadeId.trim().length > 0
        ? cascadeId.trim()
        : undefined;

    if (normalizedId) {
      if (this.getAllowedCascadeIds) {
        if (!isCascadeIdAllowed(this.getAllowedCascadeIds(), normalizedId)) {
          return { routed: false, reason: 'not_in_workspace' };
        }
      } else if (
        this.isActiveChatInWorkspace &&
        !this.isActiveChatInWorkspace()
      ) {
        return { routed: false, reason: 'not_in_workspace' };
      }
    } else if (
      this.isActiveChatInWorkspace &&
      !this.isActiveChatInWorkspace()
    ) {
      return { routed: false, reason: 'not_in_workspace' };
    }

    let commands: string[];
    try {
      const getCommandsFn =
        this.getCommands ??
        ((filterInternal?: boolean) =>
          vscode.commands.getCommands(filterInternal));
      const rawCommands = await getCommandsFn(true);
      commands = Array.isArray(rawCommands) ? rawCommands : [];
    } catch {
      return { routed: false, reason: 'command_failed' };
    }

    const commandSet = new Set(commands);
    const attempts: CommandAttempt[] = [];
    const scheduled = new Set<string>();

    const scheduleAttempt = (command: string, args: unknown[]): void => {
      if (scheduled.has(command) || !commandSet.has(command)) {
        return;
      }
      scheduled.add(command);
      attempts.push({ command, args });
    };

    if (normalizedId) {
      for (const cmd of PRIORITY_1_EXACT_COMMANDS) {
        scheduleAttempt(cmd, [normalizedId]);
      }
      for (const cmd of commands) {
        if (
          !PRIORITY_2_EXACT_SET.has(cmd) &&
          matchesAnyRegex(cmd, PRIORITY_1_REGEXES)
        ) {
          scheduleAttempt(cmd, [normalizedId]);
        }
      }
    }

    for (const cmd of PRIORITY_2_EXACT_COMMANDS) {
      scheduleAttempt(cmd, []);
    }
    for (const cmd of commands) {
      if (matchesAnyRegex(cmd, PRIORITY_2_REGEXES)) {
        scheduleAttempt(cmd, []);
      }
    }

    if (attempts.length === 0) {
      this.onStatusMessage?.(NO_COMMAND_MESSAGE);
      return { routed: false, reason: 'no_command_found' };
    }

    const executeCommandFn =
      this.executeCommand ??
      ((command: string, ...rest: unknown[]) =>
        vscode.commands.executeCommand(command, ...rest));

    for (const attempt of attempts) {
      try {
        await executeCommandFn(attempt.command, ...attempt.args);
        return { routed: true, command: attempt.command };
      } catch {
        // Try the next discovered command candidate.
      }
    }

    return { routed: false, reason: 'command_failed' };
  }
}
