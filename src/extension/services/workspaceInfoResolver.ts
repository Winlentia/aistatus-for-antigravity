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
  onDidOpenRepository?: (
    listener: (repo: GitRepositoryLike) => void,
  ) => vscode.Disposable;
  onDidCloseRepository?: (
    listener: (repo: GitRepositoryLike) => void,
  ) => vscode.Disposable;
}

interface GitExtensionExportsLike {
  getAPI?: (version: number) => GitApiLike;
}

export interface WorkspaceInfoResolverOptions {
  onChange: (info: StatusBarWorkspaceInfo | null) => void;
}

const HEX_SHA_REGEX = /^[0-9a-fA-F]{7,64}$/;
const GITDIR_LINE_REGEX = /^gitdir:\s*(.+)$/im;
const UNC_OR_NETWORK_PATH_REGEX = /^(\\\\|\/\/)/;
const MAX_BRANCH_NAME_LENGTH = 128;
const MAX_DOT_GIT_FILE_BYTES = 4096;
const MAX_HEAD_FILE_BYTES = 1024;
const MAX_PARENT_WALK_DEPTH = 64;

function stripControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 0x1f && (code < 0x7f || code > 0x9f)) {
      out += value[i];
    }
  }
  return out;
}

function normalizePathForComparison(fsPath: string): string {
  const resolved = path.resolve(fsPath);
  if (process.platform === 'win32' || process.platform === 'darwin') {
    return resolved.toLowerCase();
  }
  return resolved;
}

async function readSmallRegularFile(
  filePath: string,
  maxBytes: number,
): Promise<string | null> {
  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile()) {
      return null;
    }

    const handle = await fs.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(maxBytes);
      const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/**
 * Parses raw `.git/HEAD` content into a branch name or short detached commit SHA.
 */
export function parseGitHeadContent(rawContent: string): string | null {
  const firstLine = rawContent.split(/\r?\n/, 1)[0] ?? '';
  const sanitized = stripControlChars(firstLine).trim();
  if (!sanitized) {
    return null;
  }

  if (sanitized.toLowerCase().startsWith('ref:')) {
    const refTarget = sanitized.slice(4).trim();
    if (!refTarget) {
      return null;
    }
    const stripped = refTarget.startsWith('refs/heads/')
      ? refTarget.slice('refs/heads/'.length).trim()
      : refTarget;
    const branchName = stripControlChars(stripped)
      .trim()
      .slice(0, MAX_BRANCH_NAME_LENGTH);
    return branchName.length > 0 ? branchName : null;
  }

  if (HEX_SHA_REGEX.test(sanitized)) {
    return sanitized.slice(0, 7);
  }

  return null;
}

/**
 * Resolves the `.git` directory for `<folderFsPath>` by walking up parent directories
 * and safely validating worktree/submodule `gitdir:` pointer files.
 */
export async function resolveGitDirPath(
  folderFsPath: string,
): Promise<string | null> {
  if (!folderFsPath) {
    return null;
  }

  let currentDir = path.resolve(folderFsPath);
  for (let depth = 0; depth < MAX_PARENT_WALK_DEPTH; depth += 1) {
    const dotGitPath = path.join(currentDir, '.git');
    try {
      const stat = await fs.lstat(dotGitPath);
      if (stat.isDirectory()) {
        return dotGitPath;
      }
      if (stat.isFile()) {
        const dotGitContent = await readSmallRegularFile(
          dotGitPath,
          MAX_DOT_GIT_FILE_BYTES,
        );
        if (!dotGitContent) {
          return null;
        }
        const match = GITDIR_LINE_REGEX.exec(dotGitContent);
        const rawGitDir = match?.[1]?.trim();
        if (
          !rawGitDir ||
          rawGitDir.includes('\0') ||
          UNC_OR_NETWORK_PATH_REGEX.test(rawGitDir)
        ) {
          return null;
        }
        const candidate = path.isAbsolute(rawGitDir)
          ? path.normalize(rawGitDir)
          : path.resolve(currentDir, rawGitDir);
        const candidateStat = await fs.stat(candidate);
        return candidateStat.isDirectory() ? candidate : null;
      }
    } catch {
      // .git not present or unreadable at this directory level; continue walking up
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }

  return null;
}

async function readHeadBranchFromGitDir(
  gitDir: string,
): Promise<string | null> {
  const headPath = path.join(gitDir, 'HEAD');
  const headContent = await readSmallRegularFile(headPath, MAX_HEAD_FILE_BYTES);
  if (headContent === null) {
    return null;
  }
  return parseGitHeadContent(headContent);
}

/**
 * Resolves the active Git branch (or short detached SHA) for `<folderFsPath>`.
 * Handles standard `.git/` directories, nested monorepo subdirectories, and `.git` worktree pointer files.
 */
export async function resolveGitBranchForFolder(
  folderFsPath: string,
): Promise<string | null> {
  const gitDir = await resolveGitDirPath(folderFsPath);
  if (!gitDir) {
    return null;
  }
  return readHeadBranchFromGitDir(gitDir);
}

function findMatchingGitRepository(
  api: GitApiLike,
  folder: vscode.WorkspaceFolder,
): GitRepositoryLike | null {
  const folderPath = normalizePathForComparison(folder.uri.fsPath);
  const repos = Array.isArray(api.repositories) ? api.repositories : [];

  let exactMatch: GitRepositoryLike | null = null;
  let longestAncestorMatch: GitRepositoryLike | null = null;
  let longestAncestorLength = -1;

  for (const repo of repos) {
    const rawRoot = repo.rootUri?.fsPath;
    if (!rawRoot) {
      continue;
    }
    const repoRoot = normalizePathForComparison(rawRoot);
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
  private watchedTargetPath: string | null = null;
  private gitStateSub: vscode.Disposable | null = null;
  private subscribedRepo: GitRepositoryLike | null = null;
  private gitApiSubs: vscode.Disposable[] = [];
  private subscribedGitApi: GitApiLike | null = null;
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
      this.disposeGitApiSubscriptions();
      this.emitIfChanged(null);
      return null;
    }

    const folderName = folder.name || path.basename(folder.uri.fsPath);
    let branch = this.resolveBranchFromGitExtension(folder);
    const resolvedGitDir = await resolveGitDirPath(folder.uri.fsPath);

    if (this.disposed || currentSeq !== this.refreshSeq) {
      return this.lastInfo;
    }

    this.ensureWatcher(folder, resolvedGitDir ?? undefined);

    if (branch === null && resolvedGitDir) {
      branch = await readHeadBranchFromGitDir(resolvedGitDir);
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
    this.disposeGitApiSubscriptions();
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
        this.disposeGitApiSubscriptions();
        return null;
      }

      const api = gitExt.exports.getAPI(1);
      if (!api) {
        this.disposeGitSubscription();
        this.disposeGitApiSubscriptions();
        return null;
      }

      this.ensureGitApiSubscriptions(api);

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
      this.disposeGitApiSubscriptions();
      return null;
    }
  }

  private ensureGitApiSubscriptions(api: GitApiLike): void {
    if (this.subscribedGitApi === api) {
      return;
    }
    this.disposeGitApiSubscriptions();
    this.subscribedGitApi = api;

    const triggerRefresh = (): void => {
      if (!this.disposed) {
        void this.refresh();
      }
    };

    if (typeof api.onDidOpenRepository === 'function') {
      this.gitApiSubs.push(api.onDidOpenRepository(triggerRefresh));
    }
    if (typeof api.onDidCloseRepository === 'function') {
      this.gitApiSubs.push(api.onDidCloseRepository(triggerRefresh));
    }
  }

  private ensureWatcher(
    folder: vscode.WorkspaceFolder,
    resolvedGitDir?: string,
  ): void {
    if (typeof vscode.workspace.createFileSystemWatcher !== 'function') {
      return;
    }

    const folderPath = path.resolve(folder.uri.fsPath);
    const defaultDotGitDir = path.join(folderPath, '.git');
    const normalizedResolvedGitDir = resolvedGitDir
      ? path.resolve(resolvedGitDir)
      : null;
    const useExternalGitDir =
      normalizedResolvedGitDir !== null &&
      normalizePathForComparison(normalizedResolvedGitDir) !==
        normalizePathForComparison(defaultDotGitDir);

    const watchedTargetPath = useExternalGitDir
      ? path.join(normalizedResolvedGitDir, 'HEAD')
      : path.join(defaultDotGitDir, 'HEAD');

    if (this.watcher && this.watchedTargetPath === watchedTargetPath) {
      return;
    }

    this.disposeWatcher();

    let pattern: vscode.GlobPattern;
    if (typeof vscode.RelativePattern === 'function') {
      if (useExternalGitDir) {
        const base =
          typeof vscode.Uri?.file === 'function'
            ? vscode.Uri.file(normalizedResolvedGitDir)
            : (normalizedResolvedGitDir as unknown as vscode.Uri);
        pattern = new vscode.RelativePattern(base, 'HEAD');
      } else {
        pattern = new vscode.RelativePattern(folder, '.git/HEAD');
      }
    } else {
      pattern = watchedTargetPath;
    }

    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    this.watcher = watcher;
    this.watchedTargetPath = watchedTargetPath;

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
    this.watchedTargetPath = null;
  }

  private disposeGitSubscription(): void {
    this.gitStateSub?.dispose();
    this.gitStateSub = null;
    this.subscribedRepo = null;
  }

  private disposeGitApiSubscriptions(): void {
    for (const sub of this.gitApiSubs) {
      sub.dispose();
    }
    this.gitApiSubs = [];
    this.subscribedGitApi = null;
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
