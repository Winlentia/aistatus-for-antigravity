import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  createInitialMdPreviewState,
  type MdPreviewMode,
  type MdPreviewState,
} from '../../shared/types';

export const MD_PREVIEW_STATE_KEY = 'aiStatus.mdPreviewState';
export const MAX_PREVIEW_BYTES = 512 * 1024;
export const BINARY_CHECK_BYTES = 8 * 1024;
export const WATCHER_DEBOUNCE_MS = 150;

const EXCLUDE_GLOB = '**/{node_modules,.git,dist,build,.next,out,.venv}/**';
const MAX_FIND_FILES = 2000;
const IGNORED_IMAGE_SCHEMES = [
  'http:',
  'https:',
  'data:',
  'mailto:',
  'javascript:',
  'vscode-webview-resource:',
];

export interface PersistedMdPreviewState {
  workspaceFolderUri: string;
  relativePath: string;
  collapsed: boolean;
  scrollTop: number;
}

export interface MdPreviewServiceOptions {
  workspaceState?: vscode.Memento;
  onStateChanged?: (state: MdPreviewState) => void;
  asWebviewUri?: (uri: vscode.Uri) => vscode.Uri;
}

interface WorkspaceFileQuickPickItem extends vscode.QuickPickItem {
  uri: vscode.Uri;
  relativePath: string;
  fileName: string;
}

export function detectPreviewMode(filePath: string): MdPreviewMode {
  const normalized = filePath.trim().toLowerCase();
  if (normalized.endsWith('.md') || normalized.endsWith('.markdown')) {
    return 'markdown';
  }
  return 'plaintext';
}

export function isBinaryBuffer(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, BINARY_CHECK_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (bytes[i] === 0) {
      return true;
    }
  }
  return false;
}

function isIgnoredImageTarget(target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  return IGNORED_IMAGE_SCHEMES.some((scheme) => lower.startsWith(scheme));
}

function parseMarkdownImageTarget(
  markdown: string,
  openParenIndex: number,
): { target: string; nextIndex: number } | null {
  let cursor = openParenIndex + 1;
  while (cursor < markdown.length && /[ \t]/.test(markdown[cursor] ?? '')) {
    cursor += 1;
  }
  if (cursor >= markdown.length) {
    return null;
  }

  if (markdown[cursor] === '<') {
    cursor += 1;
    const start = cursor;
    while (cursor < markdown.length && markdown[cursor] !== '>') {
      if (markdown[cursor] === '\n' || markdown[cursor] === '\r') {
        return null;
      }
      if (markdown[cursor] === '\\' && cursor + 1 < markdown.length) {
        cursor += 2;
        continue;
      }
      cursor += 1;
    }
    if (cursor >= markdown.length) {
      return null;
    }
    const target = markdown.slice(start, cursor).trim();
    const closeParen = markdown.indexOf(')', cursor + 1);
    if (closeParen === -1) {
      return null;
    }
    return { target, nextIndex: closeParen + 1 };
  }

  const start = cursor;
  let parenDepth = 1;
  while (cursor < markdown.length) {
    const ch = markdown[cursor];
    if (ch === '\n' || ch === '\r') {
      return null;
    }
    if (ch === '\\' && cursor + 1 < markdown.length) {
      cursor += 2;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      cursor += 1;
      continue;
    }
    if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        return {
          target: markdown.slice(start, cursor).trim(),
          nextIndex: cursor + 1,
        };
      }
      cursor += 1;
      continue;
    }
    if (parenDepth === 1 && (ch === ' ' || ch === '\t')) {
      const target = markdown.slice(start, cursor).trim();
      const closeParen = markdown.indexOf(')', cursor + 1);
      if (closeParen === -1) {
        return null;
      }
      return { target, nextIndex: closeParen + 1 };
    }
    cursor += 1;
  }

  return null;
}

export function extractRelativeImagePaths(markdown: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();

  const addTarget = (raw: string | undefined): void => {
    if (!raw) {
      return;
    }
    const trimmed = raw.trim();
    if (isIgnoredImageTarget(trimmed) || seen.has(trimmed)) {
      return;
    }
    seen.add(trimmed);
    results.push(trimmed);
  };

  let index = 0;
  while (index < markdown.length) {
    const bangIndex = markdown.indexOf('![', index);
    if (bangIndex === -1) {
      break;
    }
    if (bangIndex > 0 && markdown[bangIndex - 1] === '\\') {
      index = bangIndex + 2;
      continue;
    }

    let cursor = bangIndex + 2;
    let foundCloseBracket = false;
    while (cursor < markdown.length) {
      const ch = markdown[cursor];
      if (ch === '\\' && cursor + 1 < markdown.length) {
        cursor += 2;
        continue;
      }
      if (ch === ']') {
        foundCloseBracket = true;
        break;
      }
      cursor += 1;
    }

    if (!foundCloseBracket || markdown[cursor + 1] !== '(') {
      index = bangIndex + 2;
      continue;
    }

    const parsed = parseMarkdownImageTarget(markdown, cursor + 1);
    if (!parsed) {
      index = cursor + 2;
      continue;
    }
    addTarget(parsed.target);
    index = parsed.nextIndex;
  }

  const htmlImgPattern =
    /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = htmlImgPattern.exec(markdown)) !== null) {
    addTarget(match[1] ?? match[2] ?? match[3]);
  }

  return results;
}

export function resolveSafeWorkspaceImagePath(
  workspaceRootPath: string,
  fileRelativePath: string,
  rawImageSrc: string,
): string | null {
  const trimmed = rawImageSrc.trim();
  if (!trimmed) {
    return null;
  }

  const queryOrHashIndex = trimmed.search(/[?#]/);
  const withoutQueryHash =
    queryOrHashIndex >= 0 ? trimmed.slice(0, queryOrHashIndex) : trimmed;
  if (!withoutQueryHash) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutQueryHash);
  } catch {
    decoded = withoutQueryHash;
  }

  const decodedTrimmed = decoded.trim();
  if (!decodedTrimmed) {
    return null;
  }

  if (
    decodedTrimmed.startsWith('/') ||
    decodedTrimmed.startsWith('\\') ||
    /^[a-zA-Z]:/.test(decodedTrimmed) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decodedTrimmed)
  ) {
    return null;
  }

  const posixTarget = decodedTrimmed.replace(/\\/g, '/');
  const normalizedFileRel = fileRelativePath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  const fileDir = path.posix.dirname(normalizedFileRel);
  const joinedRel =
    fileDir === '.' ? posixTarget : path.posix.join(fileDir, posixTarget);
  const normalizedRel = path.posix.normalize(joinedRel);

  if (
    !normalizedRel ||
    normalizedRel === '.' ||
    normalizedRel === '..' ||
    normalizedRel.startsWith('../') ||
    normalizedRel.startsWith('/') ||
    normalizedRel.endsWith('/')
  ) {
    return null;
  }

  const normalizedRoot = workspaceRootPath
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  if (normalizedRoot) {
    const resolvedFull = path.posix.join(normalizedRoot, normalizedRel);
    const relativeToRoot = path.posix.relative(normalizedRoot, resolvedFull);
    if (
      !relativeToRoot ||
      relativeToRoot === '.' ||
      relativeToRoot === '..' ||
      relativeToRoot.startsWith('../') ||
      path.posix.isAbsolute(relativeToRoot)
    ) {
      return null;
    }
  }

  return normalizedRel;
}

export function sortWorkspaceFilesForQuickPick<
  T extends { relativePath: string; fileName: string },
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const aIsMd = detectPreviewMode(a.relativePath) === 'markdown';
    const bIsMd = detectPreviewMode(b.relativePath) === 'markdown';
    if (aIsMd !== bIsMd) {
      return aIsMd ? -1 : 1;
    }

    const aLower = a.relativePath.toLowerCase();
    const bLower = b.relativePath.toLowerCase();
    if (aLower < bLower) {
      return -1;
    }
    if (aLower > bLower) {
      return 1;
    }
    return a.relativePath.localeCompare(b.relativePath);
  });
}

export function normalizeScrollTop(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value);
}

function isPersistedMdPreviewState(
  value: unknown,
): value is PersistedMdPreviewState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspaceFolderUri === 'string' &&
    record.workspaceFolderUri.length > 0 &&
    typeof record.relativePath === 'string' &&
    record.relativePath.length > 0 &&
    typeof record.collapsed === 'boolean' &&
    typeof record.scrollTop === 'number'
  );
}

function isFileNotFoundError(error: unknown): boolean {
  if (
    typeof vscode.FileSystemError === 'function' &&
    error instanceof vscode.FileSystemError &&
    error.code === 'FileNotFound'
  ) {
    return true;
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as { code?: unknown; name?: unknown; message?: unknown };
    if (record.code === 'FileNotFound' || record.code === 'ENOENT') {
      return true;
    }
    if (typeof record.name === 'string' && /FileNotFound/i.test(record.name)) {
      return true;
    }
    if (
      typeof record.message === 'string' &&
      /FileNotFound|ENOENT/i.test(record.message)
    ) {
      return true;
    }
  }
  return false;
}

function getWorkspaceRelativePosixPath(
  folder: vscode.WorkspaceFolder,
  uri: vscode.Uri,
): string {
  const folderPath = (folder.uri.path || folder.uri.fsPath || '').replace(
    /\\/g,
    '/',
  );
  const targetPath = (uri.path || uri.fsPath || '').replace(/\\/g, '/');
  if (folderPath && targetPath) {
    const rel = path.posix.relative(folderPath, targetPath);
    if (rel && rel !== '.' && !rel.startsWith('..') && !path.posix.isAbsolute(rel)) {
      return rel;
    }
  }
  return vscode.workspace
    .asRelativePath(uri, false)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

export class MdPreviewService implements vscode.Disposable {
  private readonly workspaceState?: vscode.Memento;
  private readonly onStateChanged?: (state: MdPreviewState) => void;
  private asWebviewUri?: (uri: vscode.Uri) => vscode.Uri;

  private state: MdPreviewState = createInitialMdPreviewState();
  private pinnedFolder: vscode.WorkspaceFolder | undefined;
  private pinnedRelativePath: string | null = null;
  private pinnedUri: vscode.Uri | undefined;

  private watcher: vscode.FileSystemWatcher | undefined;
  private watcherDisposables: vscode.Disposable[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private loadSequence = 0;
  private disposed = false;

  public constructor(options: MdPreviewServiceOptions = {}) {
    this.workspaceState = options.workspaceState;
    this.onStateChanged = options.onStateChanged;
    this.asWebviewUri = options.asWebviewUri;
  }

  public setWebviewUriResolver(
    resolver: ((uri: vscode.Uri) => vscode.Uri) | undefined,
  ): void {
    this.asWebviewUri = resolver;
    if (
      this.state.status === 'ready' &&
      this.state.mode === 'markdown' &&
      this.pinnedFolder &&
      this.pinnedRelativePath
    ) {
      this.state = {
        ...this.state,
        resolvedImageMap: this.buildResolvedImageMap(
          this.state.content,
          this.pinnedFolder,
          this.pinnedRelativePath,
        ),
      };
      this.emitState();
    }
  }

  public getState(): MdPreviewState {
    return {
      ...this.state,
      resolvedImageMap: { ...this.state.resolvedImageMap },
    };
  }

  public async initialize(): Promise<MdPreviewState> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      this.loadSequence += 1;
      this.disposeWatcher();
      this.clearPinnedTarget();
      this.state = {
        ...createInitialMdPreviewState(),
        status: 'no-workspace',
      };
      this.emitState();
      return this.getState();
    }

    const persisted =
      this.workspaceState?.get<unknown>(MD_PREVIEW_STATE_KEY);
    if (isPersistedMdPreviewState(persisted)) {
      const folder = folders.find(
        (candidate) => candidate.uri.toString() === persisted.workspaceFolderUri,
      );
      const normalizedRel = persisted.relativePath
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (folder && normalizedRel && !normalizedRel.startsWith('..')) {
        this.pinnedFolder = folder;
        this.pinnedRelativePath = normalizedRel;
        this.pinnedUri = vscode.Uri.joinPath(
          folder.uri,
          ...normalizedRel.split('/'),
        );
        this.state = {
          ...createInitialMdPreviewState(),
          fileName: path.posix.basename(normalizedRel),
          relativePath: normalizedRel,
          mode: detectPreviewMode(normalizedRel),
          collapsed: persisted.collapsed,
          scrollTop: normalizeScrollTop(persisted.scrollTop),
        };
        this.startWatcher(folder, normalizedRel);
        await this.loadPinnedFile();
        return this.getState();
      }
    }

    this.loadSequence += 1;
    this.disposeWatcher();
    this.clearPinnedTarget();
    this.state = createInitialMdPreviewState();
    this.emitState();
    return this.getState();
  }

  public async selectFile(): Promise<MdPreviewState> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      this.loadSequence += 1;
      this.disposeWatcher();
      this.clearPinnedTarget();
      this.state = {
        ...createInitialMdPreviewState(),
        status: 'no-workspace',
      };
      void vscode.window.showInformationMessage(
        'Open a folder to preview project files.',
      );
      this.emitState();
      return this.getState();
    }

    const uris = await vscode.workspace.findFiles(
      '**/*',
      EXCLUDE_GLOB,
      MAX_FIND_FILES,
    );
    const multiRoot = folders.length > 1;
    const rawItems: WorkspaceFileQuickPickItem[] = [];

    for (const uri of uris) {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (!folder) {
        continue;
      }
      const relativePath = getWorkspaceRelativePosixPath(folder, uri);
      if (!relativePath) {
        continue;
      }
      const fileName = path.posix.basename(relativePath);
      rawItems.push({
        label: fileName,
        description: multiRoot ? `${folder.name}/${relativePath}` : relativePath,
        uri,
        relativePath,
        fileName,
      });
    }

    const sortedItems = sortWorkspaceFilesForQuickPick(rawItems);
    const picked = await vscode.window.showQuickPick(sortedItems, {
      placeHolder: 'Select a workspace file to pin in MD Previewer',
      matchOnDescription: true,
    });

    if (!picked) {
      return this.getState();
    }

    return this.pinFile(picked.uri);
  }

  public async pinFile(uri: vscode.Uri): Promise<MdPreviewState> {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) {
      void vscode.window.showWarningMessage(
        'Only files inside the active workspace can be pinned in MD Previewer.',
      );
      return this.getState();
    }

    const relativePath = getWorkspaceRelativePosixPath(folder, uri);
    if (!relativePath || relativePath.startsWith('..')) {
      void vscode.window.showWarningMessage(
        'Only files inside the active workspace can be pinned in MD Previewer.',
      );
      return this.getState();
    }

    this.pinnedFolder = folder;
    this.pinnedRelativePath = relativePath;
    this.pinnedUri = uri;

    this.state = {
      ...this.state,
      fileName: path.posix.basename(relativePath),
      relativePath,
      mode: detectPreviewMode(relativePath),
      collapsed: false,
      scrollTop: 0,
      errorMessage: undefined,
    };

    await this.persistState();
    this.startWatcher(folder, relativePath);
    await this.loadPinnedFile();
    return this.getState();
  }

  public async clearFile(): Promise<MdPreviewState> {
    this.loadSequence += 1;
    this.disposeWatcher();
    this.clearPinnedTarget();
    await this.workspaceState?.update(MD_PREVIEW_STATE_KEY, undefined);

    const hasWorkspace = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
    this.state = {
      ...createInitialMdPreviewState(),
      status: hasWorkspace ? 'empty' : 'no-workspace',
    };
    this.emitState();
    return this.getState();
  }

  public async openInEditor(): Promise<void> {
    if (!this.pinnedUri) {
      return;
    }
    await vscode.window.showTextDocument(this.pinnedUri, { preview: false });
  }

  public async setCollapsed(collapsed: boolean): Promise<void> {
    this.state = {
      ...this.state,
      collapsed,
    };
    await this.persistState();
    this.emitState();
  }

  public async setScrollTop(scrollTop: number): Promise<void> {
    this.state = {
      ...this.state,
      scrollTop: normalizeScrollTop(scrollTop),
    };
    await this.persistState();
  }

  public async handleWorkspaceFoldersChanged(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      this.loadSequence += 1;
      this.disposeWatcher();
      this.clearPinnedTarget();
      this.state = {
        ...createInitialMdPreviewState(),
        status: 'no-workspace',
      };
      this.emitState();
      return;
    }

    if (this.state.status === 'no-workspace') {
      await this.initialize();
      return;
    }

    if (this.pinnedFolder) {
      const pinnedFolderUri = this.pinnedFolder.uri.toString();
      const stillPresent = folders.some(
        (candidate) => candidate.uri.toString() === pinnedFolderUri,
      );
      if (!stillPresent) {
        await this.initialize();
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.loadSequence += 1;
    this.disposeWatcher();
  }

  private async loadPinnedFile(): Promise<void> {
    const targetUri = this.pinnedUri;
    const folder = this.pinnedFolder;
    const relativePath = this.pinnedRelativePath;
    if (!targetUri || !folder || !relativePath || this.disposed) {
      return;
    }

    const seq = ++this.loadSequence;
    const fileName = path.posix.basename(relativePath);
    const mode = detectPreviewMode(relativePath);

    try {
      const bytes = await vscode.workspace.fs.readFile(targetUri);
      if (this.disposed || seq !== this.loadSequence) {
        return;
      }

      if (bytes.byteLength > MAX_PREVIEW_BYTES) {
        this.state = {
          ...this.state,
          status: 'error',
          fileName,
          relativePath,
          mode,
          content: '',
          resolvedImageMap: {},
          lastUpdatedIso: null,
          errorMessage:
            'File exceeds the 512 KB preview limit. Use Open in Editor to view it.',
        };
        this.emitState();
        return;
      }

      if (isBinaryBuffer(bytes)) {
        this.state = {
          ...this.state,
          status: 'error',
          fileName,
          relativePath,
          mode,
          content: '',
          resolvedImageMap: {},
          lastUpdatedIso: null,
          errorMessage:
            'Binary files cannot be previewed. Use Open in Editor to inspect this file.',
        };
        this.emitState();
        return;
      }

      const content = new TextDecoder('utf-8').decode(bytes);
      const resolvedImageMap =
        mode === 'markdown'
          ? this.buildResolvedImageMap(content, folder, relativePath)
          : {};

      this.state = {
        ...this.state,
        status: 'ready',
        fileName,
        relativePath,
        mode,
        content,
        resolvedImageMap,
        lastUpdatedIso: new Date().toISOString(),
        errorMessage: undefined,
      };
      this.emitState();
    } catch (error: unknown) {
      if (this.disposed || seq !== this.loadSequence) {
        return;
      }

      if (isFileNotFoundError(error)) {
        this.state = {
          ...this.state,
          status: 'missing',
          fileName,
          relativePath,
          mode,
          content: '',
          resolvedImageMap: {},
          lastUpdatedIso: null,
          errorMessage: undefined,
        };
      } else {
        this.state = {
          ...this.state,
          status: 'error',
          fileName,
          relativePath,
          mode,
          content: '',
          resolvedImageMap: {},
          lastUpdatedIso: null,
          errorMessage:
            error instanceof Error ? error.message : 'Failed to read file.',
        };
      }
      this.emitState();
    }
  }

  private buildResolvedImageMap(
    markdown: string,
    folder: vscode.WorkspaceFolder,
    fileRelativePath: string,
  ): Record<string, string> {
    if (!this.asWebviewUri) {
      return {};
    }

    const targets = extractRelativeImagePaths(markdown);
    if (targets.length === 0) {
      return {};
    }

    const workspaceRootPath = folder.uri.path || folder.uri.fsPath || '';
    const map: Record<string, string> = {};

    for (const rawTarget of targets) {
      const safeRelPath = resolveSafeWorkspaceImagePath(
        workspaceRootPath,
        fileRelativePath,
        rawTarget,
      );
      if (!safeRelPath) {
        continue;
      }
      const imageUri = vscode.Uri.joinPath(
        folder.uri,
        ...safeRelPath.split('/'),
      );
      map[rawTarget] = this.asWebviewUri(imageUri).toString();
    }

    return map;
  }

  private startWatcher(
    folder: vscode.WorkspaceFolder,
    relativePath: string,
  ): void {
    this.disposeWatcher();

    const pattern = new vscode.RelativePattern(folder, relativePath);
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);

    const scheduleReload = (): void => {
      if (this.disposed) {
        return;
      }
      if (this.debounceTimer !== undefined) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = undefined;
        void this.loadPinnedFile();
      }, WATCHER_DEBOUNCE_MS);
    };

    this.watcher = watcher;
    this.watcherDisposables = [
      watcher.onDidChange(scheduleReload),
      watcher.onDidCreate(scheduleReload),
      watcher.onDidDelete(scheduleReload),
    ];
  }

  private disposeWatcher(): void {
    if (this.debounceTimer !== undefined) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    while (this.watcherDisposables.length > 0) {
      this.watcherDisposables.pop()?.dispose();
    }
    if (this.watcher) {
      this.watcher.dispose();
      this.watcher = undefined;
    }
  }

  private clearPinnedTarget(): void {
    this.pinnedFolder = undefined;
    this.pinnedRelativePath = null;
    this.pinnedUri = undefined;
  }

  private async persistState(): Promise<void> {
    if (!this.workspaceState || !this.pinnedFolder || !this.pinnedRelativePath) {
      return;
    }
    const payload: PersistedMdPreviewState = {
      workspaceFolderUri: this.pinnedFolder.uri.toString(),
      relativePath: this.pinnedRelativePath,
      collapsed: this.state.collapsed,
      scrollTop: this.state.scrollTop,
    };
    await this.workspaceState.update(MD_PREVIEW_STATE_KEY, payload);
  }

  private emitState(): void {
    if (this.disposed) {
      return;
    }
    this.onStateChanged?.(this.getState());
  }
}
