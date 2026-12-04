import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const vscodeState = vi.hoisted(() => {
  class MockRelativePattern {
    public readonly base: unknown;
    public readonly pattern: string;

    public constructor(base: unknown, pattern: string) {
      this.base = base;
      this.pattern = pattern;
    }
  }

  return {
    MockRelativePattern,
    workspaceFolders: undefined as
      | Array<{ name: string; uri: { fsPath: string } }>
      | undefined,
    createFileSystemWatcher: vi.fn(),
    getExtension: vi.fn(),
  };
});

vi.mock('vscode', () => ({
  RelativePattern: vscodeState.MockRelativePattern,
  workspace: {
    get workspaceFolders() {
      return vscodeState.workspaceFolders;
    },
    createFileSystemWatcher: vscodeState.createFileSystemWatcher,
  },
  extensions: {
    getExtension: vscodeState.getExtension,
  },
}));

import {
  parseGitHeadContent,
  resolveGitBranchForFolder,
  WorkspaceInfoResolver,
  type StatusBarWorkspaceInfo,
} from '../src/extension/services/workspaceInfoResolver';

interface MockWatcher {
  pattern: unknown;
  onDidCreate: ReturnType<typeof vi.fn>;
  onDidChange: ReturnType<typeof vi.fn>;
  onDidDelete: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  fireCreate: () => void;
  fireChange: () => void;
  fireDelete: () => void;
}

function createMockWatcher(pattern: unknown): MockWatcher {
  let createListener: (() => void) | undefined;
  let changeListener: (() => void) | undefined;
  let deleteListener: (() => void) | undefined;

  return {
    pattern,
    onDidCreate: vi.fn((cb: () => void) => {
      createListener = cb;
      return { dispose: vi.fn() };
    }),
    onDidChange: vi.fn((cb: () => void) => {
      changeListener = cb;
      return { dispose: vi.fn() };
    }),
    onDidDelete: vi.fn((cb: () => void) => {
      deleteListener = cb;
      return { dispose: vi.fn() };
    }),
    dispose: vi.fn(),
    fireCreate: () => createListener?.(),
    fireChange: () => changeListener?.(),
    fireDelete: () => deleteListener?.(),
  };
}

describe('parseGitHeadContent', () => {
  it('parses standard refs/heads branch references', () => {
    expect(parseGitHeadContent('ref: refs/heads/main\n')).toBe('main');
    expect(
      parseGitHeadContent('  REF:   refs/heads/feature/phase-19/status-bar \r\n'),
    ).toBe('feature/phase-19/status-bar');
  });

  it('preserves non-heads symbolic refs when non-empty', () => {
    expect(parseGitHeadContent('ref: refs/tags/v1.0.0\n')).toBe(
      'refs/tags/v1.0.0',
    );
  });

  it('returns 7-char short SHA for detached HEAD hex commits', () => {
    expect(
      parseGitHeadContent('a1b2c3d4e5f60718293a4b5c6d7e8f9012345678\n'),
    ).toBe('a1b2c3d');
    expect(parseGitHeadContent('ABCDEF1')).toBe('ABCDEF1');
  });

  it('returns null for empty or invalid HEAD contents', () => {
    expect(parseGitHeadContent('')).toBeNull();
    expect(parseGitHeadContent('   \n\t ')).toBeNull();
    expect(parseGitHeadContent('ref:   ')).toBeNull();
    expect(parseGitHeadContent('ref: refs/heads/   ')).toBeNull();
    expect(parseGitHeadContent('not-a-valid-sha')).toBeNull();
    expect(parseGitHeadContent('abc123')).toBeNull();
  });
});

describe('resolveGitBranchForFolder', () => {
  let tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aistatus-git-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs = [];
  });

  it('reads branch name and detached SHA from a standard .git/HEAD directory', async () => {
    const repoDir = await makeTempDir();
    const dotGitDir = path.join(repoDir, '.git');
    await fs.mkdir(dotGitDir, { recursive: true });
    await fs.writeFile(
      path.join(dotGitDir, 'HEAD'),
      'ref: refs/heads/feat/status-bar\n',
      'utf8',
    );

    expect(await resolveGitBranchForFolder(repoDir)).toBe('feat/status-bar');

    await fs.writeFile(
      path.join(dotGitDir, 'HEAD'),
      '9876543210fedcba9876543210fedcba98765432\n',
      'utf8',
    );

    expect(await resolveGitBranchForFolder(repoDir)).toBe('9876543');
  });

  it('resolves worktree .git files with relative and absolute gitdir paths', async () => {
    const rootDir = await makeTempDir();
    const gitWorktreeAdmin = path.join(rootDir, 'main-repo', '.git', 'worktrees', 'wt-1');
    await fs.mkdir(gitWorktreeAdmin, { recursive: true });
    await fs.writeFile(
      path.join(gitWorktreeAdmin, 'HEAD'),
      'ref: refs/heads/worktree-branch\n',
      'utf8',
    );

    const relativeWorktreeDir = path.join(rootDir, 'wt-relative');
    await fs.mkdir(relativeWorktreeDir, { recursive: true });
    await fs.writeFile(
      path.join(relativeWorktreeDir, '.git'),
      'gitdir: ../main-repo/.git/worktrees/wt-1\n',
      'utf8',
    );

    expect(await resolveGitBranchForFolder(relativeWorktreeDir)).toBe(
      'worktree-branch',
    );

    const absoluteWorktreeDir = path.join(rootDir, 'wt-absolute');
    await fs.mkdir(absoluteWorktreeDir, { recursive: true });
    await fs.writeFile(
      path.join(absoluteWorktreeDir, '.git'),
      `gitdir: ${gitWorktreeAdmin}\n`,
      'utf8',
    );

    expect(await resolveGitBranchForFolder(absoluteWorktreeDir)).toBe(
      'worktree-branch',
    );
  });

  it('returns null for non-git directories, invalid .git files, and empty paths', async () => {
    const plainDir = await makeTempDir();
    expect(await resolveGitBranchForFolder(plainDir)).toBeNull();
    expect(await resolveGitBranchForFolder('')).toBeNull();

    await fs.writeFile(
      path.join(plainDir, '.git'),
      'invalid content without pointer',
      'utf8',
    );
    expect(await resolveGitBranchForFolder(plainDir)).toBeNull();
  });
});

describe('WorkspaceInfoResolver', () => {
  let tempDirs: string[] = [];
  let createdWatchers: MockWatcher[];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aistatus-resolver-'));
    tempDirs.push(dir);
    return dir;
  }

  beforeEach(() => {
    createdWatchers = [];
    vscodeState.workspaceFolders = undefined;
    vscodeState.createFileSystemWatcher.mockReset();
    vscodeState.createFileSystemWatcher.mockImplementation((pattern: unknown) => {
      const watcher = createMockWatcher(pattern);
      createdWatchers.push(watcher);
      return watcher;
    });
    vscodeState.getExtension.mockReset();
    vscodeState.getExtension.mockReturnValue(undefined);
  });

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs = [];
  });

  it('emits null once when no workspace folder is open and suppresses duplicate emissions', async () => {
    const emissions: Array<StatusBarWorkspaceInfo | null> = [];
    const resolver = new WorkspaceInfoResolver({
      onChange: (info) => emissions.push(info),
    });

    expect(await resolver.refresh()).toBeNull();
    expect(await resolver.refresh()).toBeNull();

    expect(emissions).toEqual([null]);
    resolver.dispose();
  });

  it('falls back to .git/HEAD, watches for changes, and only emits when values change', async () => {
    const repoDir = await makeTempDir();
    await fs.mkdir(path.join(repoDir, '.git'), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, '.git', 'HEAD'),
      'ref: refs/heads/main\n',
      'utf8',
    );

    vscodeState.workspaceFolders = [
      { name: 'my-project', uri: { fsPath: repoDir } },
    ];

    const emissions: Array<StatusBarWorkspaceInfo | null> = [];
    const resolver = new WorkspaceInfoResolver({
      onChange: (info) => emissions.push(info),
    });

    const first = await resolver.refresh();
    expect(first).toEqual({ folderName: 'my-project', branch: 'main' });
    expect(createdWatchers).toHaveLength(1);
    expect(createdWatchers[0].pattern).toBeInstanceOf(
      vscodeState.MockRelativePattern,
    );

    // Repeating refresh without changes should not re-emit or recreate watcher
    await resolver.refresh();
    expect(createdWatchers).toHaveLength(1);
    expect(emissions).toEqual([{ folderName: 'my-project', branch: 'main' }]);

    // Update HEAD and trigger watcher change
    await fs.writeFile(
      path.join(repoDir, '.git', 'HEAD'),
      'ref: refs/heads/develop\n',
      'utf8',
    );
    createdWatchers[0].fireChange();

    await vi.waitFor(() => {
      expect(emissions).toHaveLength(2);
    });
    expect(emissions[1]).toEqual({ folderName: 'my-project', branch: 'develop' });

    resolver.dispose();
    expect(createdWatchers[0].dispose).toHaveBeenCalledTimes(1);
  });

  it('prefers active vscode.git API and subscribes to repo state changes', async () => {
    const repoDir = await makeTempDir();
    vscodeState.workspaceFolders = [
      { name: 'git-api-repo', uri: { fsPath: repoDir } },
    ];

    let repoHead: { name?: string; commit?: string } = {
      name: 'feature/api-branch',
      commit: '1234567890abcdef',
    };
    let stateChangeListener: (() => void) | undefined;
    const stateSubDispose = vi.fn();
    const mockRepo = {
      rootUri: { fsPath: repoDir },
      state: {
        get HEAD() {
          return repoHead;
        },
        onDidChange: vi.fn((cb: () => void) => {
          stateChangeListener = cb;
          return { dispose: stateSubDispose };
        }),
      },
    };

    vscodeState.getExtension.mockReturnValue({
      isActive: true,
      exports: {
        getAPI: vi.fn((version: number) => {
          expect(version).toBe(1);
          return {
            repositories: [mockRepo],
          };
        }),
      },
    });

    const emissions: Array<StatusBarWorkspaceInfo | null> = [];
    const resolver = new WorkspaceInfoResolver({
      onChange: (info) => emissions.push(info),
    });

    await resolver.refresh();
    expect(emissions).toEqual([
      { folderName: 'git-api-repo', branch: 'feature/api-branch' },
    ]);

    // Simulate detached HEAD in vscode.git
    repoHead = { name: undefined, commit: 'abcdef1234567890' };
    stateChangeListener?.();

    await vi.waitFor(() => {
      expect(emissions).toHaveLength(2);
    });
    expect(emissions[1]).toEqual({
      folderName: 'git-api-repo',
      branch: 'abcdef1',
    });

    resolver.dispose();
    expect(stateSubDispose).toHaveBeenCalledTimes(1);
  });

  it('rebinds watcher on handleWorkspaceFoldersChanged and ignores refreshes after dispose', async () => {
    const dirA = await makeTempDir();
    const dirB = await makeTempDir();
    await fs.mkdir(path.join(dirA, '.git'), { recursive: true });
    await fs.writeFile(
      path.join(dirA, '.git', 'HEAD'),
      'ref: refs/heads/branch-a\n',
      'utf8',
    );
    await fs.mkdir(path.join(dirB, '.git'), { recursive: true });
    await fs.writeFile(
      path.join(dirB, '.git', 'HEAD'),
      'ref: refs/heads/branch-b\n',
      'utf8',
    );

    vscodeState.workspaceFolders = [{ name: 'repo-a', uri: { fsPath: dirA } }];

    const emissions: Array<StatusBarWorkspaceInfo | null> = [];
    const resolver = new WorkspaceInfoResolver({
      onChange: (info) => emissions.push(info),
    });

    await resolver.refresh();
    expect(createdWatchers).toHaveLength(1);

    vscodeState.workspaceFolders = [{ name: 'repo-b', uri: { fsPath: dirB } }];
    resolver.handleWorkspaceFoldersChanged();

    await vi.waitFor(() => {
      expect(emissions).toHaveLength(2);
    });
    expect(createdWatchers[0].dispose).toHaveBeenCalledTimes(1);
    expect(createdWatchers).toHaveLength(2);
    expect(emissions[1]).toEqual({ folderName: 'repo-b', branch: 'branch-b' });

    resolver.dispose();
    resolver.dispose();
    expect(createdWatchers[1].dispose).toHaveBeenCalledTimes(1);

    expect(await resolver.refresh()).toBeNull();
    expect(emissions).toHaveLength(2);
  });
});
