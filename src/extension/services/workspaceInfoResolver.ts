import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

export interface StatusBarWorkspaceInfo {
  folderName: string;
  branch: string | null;
}

interface GitHeadRef {
  name?: string;
  commit?: string;
}

interface GitRepositoryLike {
  rootUri?: vscode.Uri;
  state?: {
    HEAD?: GitHeadRef;
    onDidChange?: (listener: () => void) => vscode.Disposable;
  };
}

interface GitApiLike {
  repositories?: GitRepositoryLike[];
  getRepository?: (uri: vscode.Uri) => GitRepositoryLike | null | undefined;
}

interface GitExtensionExportsLike {
  getAPI?: (version: number) => GitApiLike;
}

export interface WorkspaceInfoResolverOptions {
  onChange: (info: StatusBarWorkspaceInfo | null) => void;
}

const HEX_SHA_REGEX = /^[0-9a-fA-F]{7,40}$/;
const GITDIR_LINE_REGEX = /^gitdir:\s*(.+)$/im;

/**
 * Parses raw `.git/HEAD` content into a branch name or short detached commit SHA.
 */
export function parseGitHeadContent(rawContent: string): string | null {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.toLowerCase().startsWith('ref:')) {
    const refTarget = trimmed.slice(4).trim();
    if (!refTarget) {
      return null;
    }
    const branchName = refTarget.startsWith('refs/heads/')
      ? refTarget.slice('refs/heads/'.length).trim()
      : refTarget;
    return branchName.length > 0 ? branchName : null;
  }

  if (HEX_SHA_REGEX.test(trimmed)) {
    return trimmed.slice(0, 7);
  }

  return null;
}

/**
 * Resolves the active Git branch (or short detached SHA) from `<folderFsPath>/.git`.
 * Handles both standard `.git/` directories and `.git` worktree/submodule pointer files.
 */
export async function resolveGitBranchForFolder(
  folderFsPath: string,
): Promise<string | null> {
  if (!folderFsPath) {
    return null;
  }

  const dotGitPath = path.join(folderFsPath, '.git');
  try {
    const stat = await fs.stat(dotGitPath);
    let headPath: string;

    if (stat.isDirectory()) {
      headPath = path.join(dotGitPath, 'HEAD');
    } else if (stat.isFile()) {
      const dotGitContent = await fs.readFile(dotGitPath, 'utf8');
      const match = GITDIR_LINE_REGEX.exec(dotGitContent);
      const rawGitDir = match?.[1]?.trim();
      if (!rawGitDir) {
        return null;
      }
      const resolvedGitDir = path.isAbsolute(rawGitDir)
        ? rawGitDir
        : path.resolve(folderFsPath, rawGitDir);
      headPath = path.join(resolvedGitDir, 'HEAD');
    } else {
      return null;
    }

    const headContent = await fs.readFile(headPath, 'utf8');
    return parseGitHeadContent(headContent);
  } catch {
    return null;
  }
}

function findMatchingGitRepository(
  api: GitApiLike,
  folder: vscode.WorkspaceFolder,
): GitRepositoryLike | null {
  const folderPath = path.resolve(folder.uri.fsPath);
  const repos = Array.isArray(api.repositories) ? api.repositories : [];

  let exactMatch: GitRepositoryLike | null = null;
  let longestAncestorMatch: GitRepositoryLike | null = null;
  let longestAncestorLength = -1;

  for (const repo of repos) {
    const rawRoot = repo.rootUri?.fsPath;
    if (!rawRoot) {
      continue;
    }
    const repoRoot = path.resolve(rawRoot);
    if (repoRoot === folderPath) {
      exactMatch = repo;
      break;
    }
    const prefix = repoRoot.endsWith(path.sep) ? repoRoot : `${repoRoot}${path.sep}`;
    if (folderPath.startsWith(prefix) && repoRoot.length > longestAncestorLength) {
      longestAncestorMatch = repo;
      longestAncestorLength = repoRoot.length;
    }
  }

  if (exactMatch) {
    return exactMatch;
  }
  if (longestAncestorMatch) {
    return longestAncestorMatch;
  }
  if (typeof api.getRepository === 'function') {
    return api.getRepository(folder.uri) ?? null;
  }
  return null;
}

function areWorkspaceInfosEqual(
  a: StatusBarWorkspaceInfo | null,
  b: StatusBarWorkspaceInfo | null,
): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return a.folderName === b.folderName && a.branch === b.branch;
}

/**
 * Resolves the primary workspace folder name and active Git branch via `vscode.git`
 * with a lightweight `.git/HEAD` filesystem fallback and file watcher.
 */
export class WorkspaceInfoResolver implements vscode.Disposable {
  private readonly onChange: (info: StatusBarWorkspaceInfo | null) => void;
  private watcher: vscode.FileSystemWatcher | null = null;
  private watcherSubs: vscode.Disposable[] = [];
  private watchedFolderPath: string | null = null;
  private gitStateSub: vscode.Disposable | null = null;
  private subscribedRepo: GitRepositoryLike | null = null;
  private lastInfo: StatusBarWorkspaceInfo | null = null;
  private hasEmitted = false;
  private refreshSeq = 0;
  private disposed = false;

  public constructor(options: WorkspaceInfoResolverOptions) {
    this.onChange = options.onChange;
  }

  public async refresh(): Promise<StatusBarWorkspaceInfo | null> {
    if (this.disposed) {
      return null;
    }

    const currentSeq = ++this.refreshSeq;
    const folder = vscode.workspace.workspaceFolders?.[0];

    if (!folder) {
      this.disposeWatcher();
      this.disposeGitSubscription();
      this.emitIfChanged(null);
      return null;
    }

    this.ensureWatcher(folder);

    const folderName = folder.name || path.basename(folder.uri.fsPath);
    let branch = this.resolveBranchFromGitExtension(folder);

    if (branch === null) {
      branch = await resolveGitBranchForFolder(folder.uri.fsPath);
    }

    if (this.disposed || currentSeq !== this.refreshSeq) {
      return this.lastInfo;
    }

    const nextInfo: StatusBarWorkspaceInfo = {
      folderName,
      branch,
    };
    this.emitIfChanged(nextInfo);
    return nextInfo;
  }

  public handleWorkspaceFoldersChanged(): void {
    if (this.disposed) {
      return;
    }
    this.disposeWatcher();
    this.disposeGitSubscription();
    void this.refresh();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.disposeWatcher();
    this.disposeGitSubscription();
  }

  private resolveBranchFromGitExtension(
    folder: vscode.WorkspaceFolder,
  ): string | null {
    try {
      const gitExt = vscode.extensions?.getExtension?.('vscode.git') as
        | vscode.Extension<GitExtensionExportsLike>
        | undefined;
      if (!gitExt?.isActive || typeof gitExt.exports?.getAPI !== 'function') {
        this.disposeGitSubscription();
        return null;
      }

      const api = gitExt.exports.getAPI(1);
      if (!api) {
        this.disposeGitSubscription();
        return null;
      }

      const repo = findMatchingGitRepository(api, folder);
      if (!repo) {
        this.disposeGitSubscription();
        return null;
      }

      if (this.subscribedRepo !== repo) {
        this.disposeGitSubscription();
        if (typeof repo.state?.onDidChange === 'function') {
          this.subscribedRepo = repo;
          this.gitStateSub = repo.state.onDidChange(() => {
            if (!this.disposed) {
              void this.refresh();
            }
          });
        }
      }

      const headName =
        typeof repo.state?.HEAD?.name === 'string'
          ? repo.state.HEAD.name.trim()
          : '';
      if (headName.length > 0) {
        return headName;
      }

      const headCommit =
        typeof repo.state?.HEAD?.commit === 'string'
          ? repo.state.HEAD.commit.trim()
          : '';
      if (headCommit.length > 0) {
        return headCommit.slice(0, 7);
      }

      return null;
    } catch {
      this.disposeGitSubscription();
      return null;
    }
  }

  private ensureWatcher(folder: vscode.WorkspaceFolder): void {
    if (typeof vscode.workspace.createFileSystemWatcher !== 'function') {
      return;
    }
    const folderPath = folder.uri.fsPath;
    if (this.watcher && this.watchedFolderPath === folderPath) {
      return;
    }

    this.disposeWatcher();

    const pattern =
      typeof vscode.RelativePattern === 'function'
        ? new vscode.RelativePattern(folder, '.git/HEAD')
        : path.join(folderPath, '.git', 'HEAD');

    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    this.watcher = watcher;
    this.watchedFolderPath = folderPath;

    const triggerRefresh = (): void => {
      if (!this.disposed) {
        void this.refresh();
      }
    };

    if (typeof watcher.onDidCreate === 'function') {
      this.watcherSubs.push(watcher.onDidCreate(triggerRefresh));
    }
    if (typeof watcher.onDidChange === 'function') {
      this.watcherSubs.push(watcher.onDidChange(triggerRefresh));
    }
    if (typeof watcher.onDidDelete === 'function') {
      this.watcherSubs.push(watcher.onDidDelete(triggerRefresh));
    }
  }

  private disposeWatcher(): void {
    for (const sub of this.watcherSubs) {
      sub.dispose();
    }
    this.watcherSubs = [];
    this.watcher?.dispose();
    this.watcher = null;
    this.watchedFolderPath = null;
  }

  private disposeGitSubscription(): void {
    this.gitStateSub?.dispose();
    this.gitStateSub = null;
    this.subscribedRepo = null;
  }

  private emitIfChanged(info: StatusBarWorkspaceInfo | null): void {
    if (this.hasEmitted && areWorkspaceInfosEqual(this.lastInfo, info)) {
      return;
    }
    this.hasEmitted = true;
    this.lastInfo = info;
    this.onChange(info);
  }
}
