import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const vscodeMocks = vi.hoisted(() => {
  const posixJoin = (base: string, ...segments: string[]): string => {
    const parts = [base, ...segments]
      .join('/')
      .replace(/\\/g, '/')
      .split('/');
    const stack: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') {
        continue;
      }
      if (part === '..') {
        stack.pop();
      } else {
        stack.push(part);
      }
    }
    return `/${stack.join('/')}`;
  };

  class MockUri {
    public readonly scheme: string;
    public readonly authority = '';
    public readonly query = '';
    public readonly fragment = '';
    public readonly fsPath: string;
    public readonly path: string;

    private constructor(scheme: string, fsPath: string) {
      this.scheme = scheme;
      this.fsPath = fsPath;
      this.path = fsPath.replace(/\\/g, '/');
    }

    public static file(filePath: string): MockUri {
      return new MockUri('file', filePath);
    }

    public static parse(raw: string): MockUri {
      return new MockUri('vscode-webview-resource', raw);
    }

    public static joinPath(base: MockUri, ...segments: string[]): MockUri {
      const joined = posixJoin(base.path, ...segments);
      return new MockUri(base.scheme, joined);
    }

    public with(change: {
      scheme?: string;
      authority?: string;
      path?: string;
      query?: string;
      fragment?: string;
    }): MockUri {
      return new MockUri(
        change.scheme ?? this.scheme,
        change.path ?? this.fsPath,
      );
    }

    public toJSON(): Record<string, unknown> {
      return {
        scheme: this.scheme,
        authority: this.authority,
        path: this.path,
        query: this.query,
        fragment: this.fragment,
      };
    }

    public toString(): string {
      return this.scheme === 'file' ? `file://${this.path}` : this.path;
    }
  }

  class MockRelativePattern {
    public readonly base: unknown;
    public readonly pattern: string;

    public constructor(base: unknown, pattern: string) {
      this.base = base;
      this.pattern = pattern;
    }
  }

  class MockFileSystemError extends Error {
    public readonly code: string;

    public constructor(code: string, message?: string) {
      super(message ?? code);
      this.code = code;
      this.name = 'FileSystemError';
    }

    public static FileNotFound(message?: string): MockFileSystemError {
      return new MockFileSystemError('FileNotFound', message ?? 'FileNotFound');
    }
  }

  const workspaceState = {
    workspaceFolders: undefined as
      | Array<{ uri: MockUri; name: string; index: number }>
      | undefined,
  };

  const findFiles = vi.fn();
  const readFile = vi.fn();
  const createFileSystemWatcher = vi.fn();
  const showQuickPick = vi.fn();
  const showTextDocument = vi.fn();
  const showInformationMessage = vi.fn();
  const showWarningMessage = vi.fn();

  const getWorkspaceFolder = vi.fn((uri: MockUri) => {
    const folders = workspaceState.workspaceFolders ?? [];
    return folders.find((folder) => {
      const prefix = folder.uri.path.endsWith('/')
        ? folder.uri.path
        : `${folder.uri.path}/`;
      return uri.path === folder.uri.path || uri.path.startsWith(prefix);
    });
  });

  const asRelativePath = vi.fn((uri: MockUri) => {
    const folder = getWorkspaceFolder(uri);
    if (!folder) {
      return uri.path;
    }
    const prefix = folder.uri.path.endsWith('/')
      ? folder.uri.path
      : `${folder.uri.path}/`;
    return uri.path.startsWith(prefix)
      ? uri.path.slice(prefix.length)
      : uri.path;
  });

  return {
    MockUri,
    MockRelativePattern,
    MockFileSystemError,
    workspaceState,
    findFiles,
    readFile,
    createFileSystemWatcher,
    showQuickPick,
    showTextDocument,
    showInformationMessage,
    showWarningMessage,
    getWorkspaceFolder,
    asRelativePath,
  };
});

vi.mock('vscode', () => ({
  Uri: vscodeMocks.MockUri,
  RelativePattern: vscodeMocks.MockRelativePattern,
  FileSystemError: vscodeMocks.MockFileSystemError,
  workspace: {
    get workspaceFolders() {
      return vscodeMocks.workspaceState.workspaceFolders;
    },
    findFiles: vscodeMocks.findFiles,
    getWorkspaceFolder: vscodeMocks.getWorkspaceFolder,
    asRelativePath: vscodeMocks.asRelativePath,
    createFileSystemWatcher: vscodeMocks.createFileSystemWatcher,
    fs: {
      readFile: vscodeMocks.readFile,
    },
  },
  window: {
    showQuickPick: vscodeMocks.showQuickPick,
    showTextDocument: vscodeMocks.showTextDocument,
    showInformationMessage: vscodeMocks.showInformationMessage,
    showWarningMessage: vscodeMocks.showWarningMessage,
  },
}));

import {
  BINARY_CHECK_BYTES,
  detectPreviewMode,
  extractRelativeImagePaths,
  isBinaryBuffer,
  MAX_PREVIEW_BYTES,
  MD_PREVIEW_STATE_KEY,
  MdPreviewService,
  normalizeScrollTop,
  type PersistedMdPreviewState,
  resolveSafeWorkspaceImagePath,
  sortWorkspaceFilesForQuickPick,
  WATCHER_DEBOUNCE_MS,
} from '../src/extension/services/mdPreviewService';

interface MockMemento {
  get: <T>(key: string) => T | undefined;
  update: (key: string, value: unknown) => Promise<void>;
  keys: () => readonly string[];
  store: Map<string, unknown>;
}

function createMockMemento(initial?: Record<string, unknown>): MockMemento {
  const store = new Map<string, unknown>(Object.entries(initial ?? {}));
  return {
    store,
    keys: () => [...store.keys()],
    get: <T>(key: string): T | undefined => store.get(key) as T | undefined,
    update: async (key: string, value: unknown): Promise<void> => {
      if (value === undefined) {
        store.delete(key);
      } else {
        store.set(key, value);
      }
    },
  };
}

function createMockWatcher() {
  let changeHandler: (() => void) | undefined;
  let createHandler: (() => void) | undefined;
  let deleteHandler: (() => void) | undefined;

  return {
    onDidChange: vi.fn((cb: () => void) => {
      changeHandler = cb;
      return { dispose: vi.fn() };
    }),
    onDidCreate: vi.fn((cb: () => void) => {
      createHandler = cb;
      return { dispose: vi.fn() };
    }),
    onDidDelete: vi.fn((cb: () => void) => {
      deleteHandler = cb;
      return { dispose: vi.fn() };
    }),
    dispose: vi.fn(),
    fireChange: () => changeHandler?.(),
    fireCreate: () => createHandler?.(),
    fireDelete: () => deleteHandler?.(),
  };
}

describe('mdPreviewService pure helpers', () => {
  describe('detectPreviewMode', () => {
    it('detects markdown extensions case-insensitively', () => {
      expect(detectPreviewMode('README.md')).toBe('markdown');
      expect(detectPreviewMode('docs/GUIDE.MD')).toBe('markdown');
      expect(detectPreviewMode('notes/spec.markdown')).toBe('markdown');
      expect(detectPreviewMode('notes/spec.MarkDown')).toBe('markdown');
    });

    it('falls back to plaintext for non-markdown extensions', () => {
      expect(detectPreviewMode('src/index.ts')).toBe('plaintext');
      expect(detectPreviewMode('README.txt')).toBe('plaintext');
      expect(detectPreviewMode('docs/page.mdx')).toBe('plaintext');
      expect(detectPreviewMode('Makefile')).toBe('plaintext');
    });
  });

  describe('isBinaryBuffer', () => {
    it('returns false for empty or UTF-8 text buffers', () => {
      expect(isBinaryBuffer(new Uint8Array(0))).toBe(false);
      expect(isBinaryBuffer(new TextEncoder().encode('# Hello\nWorld'))).toBe(
        false,
      );
    });

    it('returns true when a null byte appears within BINARY_CHECK_BYTES', () => {
      const bytes = new Uint8Array([65, 66, 0, 67]);
      expect(isBinaryBuffer(bytes)).toBe(true);
    });

    it('ignores null bytes after BINARY_CHECK_BYTES', () => {
      const bytes = new Uint8Array(BINARY_CHECK_BYTES + 16);
      bytes.fill(65);
      bytes[BINARY_CHECK_BYTES + 4] = 0;
      expect(isBinaryBuffer(bytes)).toBe(false);
    });
  });

  describe('extractRelativeImagePaths', () => {
    it('extracts deduplicated relative targets from markdown and html images', () => {
      const md = [
        '![logo](./assets/logo.png)',
        '![titled](images/arch.svg "Architecture")',
        "![single](images/flow.jpg 'Flow')",
        '![angle](<./my docs/diagram (1).png> "Diagram")',
        '![paren](img/pic(2).png)',
        '![dup](./assets/logo.png)',
        '<img src="html/banner.webp" alt="Banner" />',
        "<img alt='Thumb' src='html/thumb.png'>",
        '<img data-src="ignored/lazy.png" src="html/real.png">',
      ].join('\n');

      expect(extractRelativeImagePaths(md)).toEqual([
        './assets/logo.png',
        'images/arch.svg',
        'images/flow.jpg',
        './my docs/diagram (1).png',
        'img/pic(2).png',
        'html/banner.webp',
        'html/thumb.png',
        'html/real.png',
      ]);
    });

    it('ignores remote, data, special scheme, protocol-relative, anchor, and empty targets', () => {
      const md = [
        '![http](http://example.com/a.png)',
        '![https](https://example.com/b.png)',
        '![data](data:image/png;base64,AAA)',
        '![mailto](mailto:test@example.com)',
        '![js](javascript:alert(1))',
        '![wv](vscode-webview-resource://host/img.png)',
        '![proto](//cdn.example.com/c.png)',
        '![hash](#section)',
        '![empty]()',
        '<img src="https://example.com/d.png" />',
        '<img src="" />',
      ].join('\n');

      expect(extractRelativeImagePaths(md)).toEqual([]);
    });
  });

  describe('resolveSafeWorkspaceImagePath', () => {
    it('resolves relative paths from nested markdown files and strips query/hash', () => {
      expect(
        resolveSafeWorkspaceImagePath(
          '/workspace/repo',
          'README.md',
          './assets/logo.png?v=1#top',
        ),
      ).toBe('assets/logo.png');

      expect(
        resolveSafeWorkspaceImagePath(
          '/workspace/repo',
          'docs/guides/intro.md',
          '../images/my%20diagram.png#section',
        ),
      ).toBe('docs/images/my diagram.png');
    });

    it('falls back to raw target when decodeURIComponent fails', () => {
      expect(
        resolveSafeWorkspaceImagePath(
          '/workspace/repo',
          'README.md',
          'images/100%ZZ.png',
        ),
      ).toBe('images/100%ZZ.png');
    });

    it('rejects absolute paths, Windows drive paths, traversal escapes, and empty targets', () => {
      expect(
        resolveSafeWorkspaceImagePath('/workspace/repo', 'README.md', '/etc/passwd'),
      ).toBeNull();
      expect(
        resolveSafeWorkspaceImagePath(
          '/workspace/repo',
          'README.md',
          'C:\\secrets\\img.png',
        ),
      ).toBeNull();
      expect(
        resolveSafeWorkspaceImagePath(
          '/workspace/repo',
          'docs/guide.md',
          '../../outside.png',
        ),
      ).toBeNull();
      expect(
        resolveSafeWorkspaceImagePath(
          '/workspace/repo',
          'docs/guide.md',
          '%2e%2e/%2e%2e/outside.png',
        ),
      ).toBeNull();
      expect(
        resolveSafeWorkspaceImagePath('/workspace/repo', 'README.md', './'),
      ).toBeNull();
      expect(
        resolveSafeWorkspaceImagePath('/workspace/repo', 'README.md', '?only=query'),
      ).toBeNull();
    });
  });

  describe('sortWorkspaceFilesForQuickPick', () => {
    it('places markdown files first and sorts alphabetically within groups', () => {
      const items = [
        { relativePath: 'src/index.ts', fileName: 'index.ts' },
        { relativePath: 'notes/zeta.markdown', fileName: 'zeta.markdown' },
        { relativePath: 'a.txt', fileName: 'a.txt' },
        { relativePath: 'README.md', fileName: 'README.md' },
        { relativePath: 'docs/alpha.MD', fileName: 'alpha.MD' },
      ];

      expect(
        sortWorkspaceFilesForQuickPick(items).map((item) => item.relativePath),
      ).toEqual([
        'docs/alpha.MD',
        'notes/zeta.markdown',
        'README.md',
        'a.txt',
        'src/index.ts',
      ]);
    });
  });

  describe('normalizeScrollTop', () => {
    it('clamps invalid or negative values to 0 and rounds positive finite numbers', () => {
      expect(normalizeScrollTop(NaN)).toBe(0);
      expect(normalizeScrollTop(Infinity)).toBe(0);
      expect(normalizeScrollTop(-15)).toBe(0);
      expect(normalizeScrollTop(0)).toBe(0);
      expect(normalizeScrollTop(123.6)).toBe(124);
    });
  });
});

describe('MdPreviewService', () => {
  const workspaceUri = vscodeMocks.MockUri.file('/workspace/project');
  let activeWatcher: ReturnType<typeof createMockWatcher>;

  beforeEach(() => {
    vi.clearAllMocks();
    activeWatcher = createMockWatcher();
    vscodeMocks.createFileSystemWatcher.mockImplementation(() => activeWatcher);
    vscodeMocks.workspaceState.workspaceFolders = [
      { uri: workspaceUri, name: 'project', index: 0 },
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('transitions to no-workspace on initialize when no workspace folders exist', async () => {
    vscodeMocks.workspaceState.workspaceFolders = undefined;
    const onStateChanged = vi.fn();
    const service = new MdPreviewService({ onStateChanged });

    const state = await service.initialize();

    expect(state.status).toBe('no-workspace');
    expect(onStateChanged).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'no-workspace' }),
    );
    service.dispose();
  });

  it('restores persisted file, collapsed, scrollTop, and resolves relative images', async () => {
    const persisted: PersistedMdPreviewState = {
      workspaceFolderUri: workspaceUri.toString(),
      relativePath: 'docs/plan.md',
      collapsed: false,
      scrollTop: 180,
    };
    const memento = createMockMemento({
      [MD_PREVIEW_STATE_KEY]: persisted,
    });
    vscodeMocks.readFile.mockResolvedValue(
      new TextEncoder().encode('# Plan\n![diagram](../assets/arch.png)'),
    );
    const asWebviewUri = vi.fn((uri) =>
      vscodeMocks.MockUri.parse(`https://webview.local${uri.path}`),
    );
    const service = new MdPreviewService({
      workspaceState: memento,
      asWebviewUri,
    });

    const state = await service.initialize();

    expect(state.status).toBe('ready');
    expect(state.fileName).toBe('plan.md');
    expect(state.relativePath).toBe('docs/plan.md');
    expect(state.mode).toBe('markdown');
    expect(state.collapsed).toBe(false);
    expect(state.scrollTop).toBe(180);
    expect(state.resolvedImageMap).toEqual({
      '../assets/arch.png': 'https://webview.local/workspace/project/assets/arch.png',
    });
    expect(vscodeMocks.createFileSystemWatcher).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it('pins a workspace file, resets scroll/collapsed, persists state, and clears cleanly', async () => {
    const memento = createMockMemento();
    const onStateChanged = vi.fn();
    vscodeMocks.readFile.mockResolvedValue(
      new TextEncoder().encode('hello world'),
    );

    const service = new MdPreviewService({
      workspaceState: memento,
      onStateChanged,
    });

    const targetUri = vscodeMocks.MockUri.file('/workspace/project/notes/todo.txt');
    const pinnedState = await service.pinFile(targetUri);

    expect(pinnedState.status).toBe('ready');
    expect(pinnedState.mode).toBe('plaintext');
    expect(pinnedState.fileName).toBe('todo.txt');
    expect(pinnedState.relativePath).toBe('notes/todo.txt');
    expect(pinnedState.collapsed).toBe(false);
    expect(pinnedState.scrollTop).toBe(0);
    expect(memento.get(MD_PREVIEW_STATE_KEY)).toEqual({
      workspaceFolderUri: workspaceUri.toString(),
      relativePath: 'notes/todo.txt',
      collapsed: false,
      scrollTop: 0,
    });

    const clearedState = await service.clearFile();
    expect(clearedState.status).toBe('empty');
    expect(clearedState.fileName).toBeNull();
    expect(memento.get(MD_PREVIEW_STATE_KEY)).toBeUndefined();
    expect(activeWatcher.dispose).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it('warns and ignores files outside the active workspace on pinFile', async () => {
    const service = new MdPreviewService();
    const outsideUri = vscodeMocks.MockUri.file('/elsewhere/outside.md');

    const state = await service.pinFile(outsideUri);

    expect(vscodeMocks.showWarningMessage).toHaveBeenCalledTimes(1);
    expect(state.status).toBe('empty');
    service.dispose();
  });

  it('persists collapsed changes (with emit) and scrollTop changes (without emit)', async () => {
    const memento = createMockMemento();
    const onStateChanged = vi.fn();
    vscodeMocks.readFile.mockResolvedValue(new TextEncoder().encode('# Doc'));
    const service = new MdPreviewService({
      workspaceState: memento,
      onStateChanged,
    });

    await service.pinFile(vscodeMocks.MockUri.file('/workspace/project/README.md'));
    onStateChanged.mockClear();

    await service.setScrollTop(245.4);
    expect(onStateChanged).not.toHaveBeenCalled();
    expect(service.getState().scrollTop).toBe(245);
    expect(memento.get<PersistedMdPreviewState>(MD_PREVIEW_STATE_KEY)?.scrollTop).toBe(
      245,
    );

    await service.setCollapsed(true);
    expect(onStateChanged).toHaveBeenCalledTimes(1);
    expect(service.getState().collapsed).toBe(true);
    expect(memento.get<PersistedMdPreviewState>(MD_PREVIEW_STATE_KEY)?.collapsed).toBe(
      true,
    );
    service.dispose();
  });

  it('enforces size limit and binary guards', async () => {
    const service = new MdPreviewService();

    vscodeMocks.readFile.mockResolvedValueOnce(
      new Uint8Array(MAX_PREVIEW_BYTES + 1).fill(65),
    );
    const tooLarge = await service.pinFile(
      vscodeMocks.MockUri.file('/workspace/project/huge.md'),
    );
    expect(tooLarge.status).toBe('error');
    expect(tooLarge.errorMessage).toBe(
      'File exceeds the 512 KB preview limit. Use Open in Editor to view it.',
    );

    vscodeMocks.readFile.mockResolvedValueOnce(new Uint8Array([137, 80, 78, 71, 0, 10]));
    const binary = await service.pinFile(
      vscodeMocks.MockUri.file('/workspace/project/image.png'),
    );
    expect(binary.status).toBe('error');
    expect(binary.errorMessage).toBe(
      'Binary files cannot be previewed. Use Open in Editor to inspect this file.',
    );
    service.dispose();
  });

  it('handles missing files while preserving file metadata, collapsed, and scrollTop', async () => {
    const memento = createMockMemento({
      [MD_PREVIEW_STATE_KEY]: {
        workspaceFolderUri: workspaceUri.toString(),
        relativePath: 'docs/gone.md',
        collapsed: false,
        scrollTop: 90,
      } satisfies PersistedMdPreviewState,
    });
    vscodeMocks.readFile.mockRejectedValue(
      vscodeMocks.MockFileSystemError.FileNotFound(),
    );

    const service = new MdPreviewService({ workspaceState: memento });
    const state = await service.initialize();

    expect(state.status).toBe('missing');
    expect(state.fileName).toBe('gone.md');
    expect(state.relativePath).toBe('docs/gone.md');
    expect(state.collapsed).toBe(false);
    expect(state.scrollTop).toBe(90);
    expect(state.content).toBe('');
    expect(state.resolvedImageMap).toEqual({});
    service.dispose();
  });

  it('selectFile prioritizes markdown files in QuickPick and handles no-workspace', async () => {
    const service = new MdPreviewService();
    const tsUri = vscodeMocks.MockUri.file('/workspace/project/src/app.ts');
    const mdUri = vscodeMocks.MockUri.file('/workspace/project/docs/spec.md');

    vscodeMocks.findFiles.mockResolvedValue([tsUri, mdUri]);
    vscodeMocks.readFile.mockResolvedValue(new TextEncoder().encode('# Spec'));
    vscodeMocks.showQuickPick.mockImplementation(
      async (items: Array<{ uri: unknown; description: string }>) => {
        expect(items.map((item) => item.description)).toEqual([
          'docs/spec.md',
          'src/app.ts',
        ]);
        return items[0];
      },
    );

    const selected = await service.selectFile();
    expect(selected.status).toBe('ready');
    expect(selected.relativePath).toBe('docs/spec.md');

    vscodeMocks.workspaceState.workspaceFolders = [];
    const noWorkspace = await service.selectFile();
    expect(noWorkspace.status).toBe('no-workspace');
    expect(vscodeMocks.showInformationMessage).toHaveBeenCalledWith(
      'Open a folder to preview project files.',
    );
    service.dispose();
  });

  it('recomputes resolvedImageMap when setWebviewUriResolver is updated and debounces watcher reloads', async () => {
    vi.useFakeTimers();
    const onStateChanged = vi.fn();
    vscodeMocks.readFile.mockResolvedValueOnce(
      new TextEncoder().encode('# Initial\n![img](./pic.png)'),
    );
    const service = new MdPreviewService({ onStateChanged });

    await service.pinFile(vscodeMocks.MockUri.file('/workspace/project/README.md'));
    expect(service.getState().resolvedImageMap).toEqual({});

    service.setWebviewUriResolver((uri) =>
      vscodeMocks.MockUri.parse(`https://wv${uri.path}`),
    );
    expect(service.getState().resolvedImageMap).toEqual({
      './pic.png': 'https://wv/workspace/project/pic.png',
    });

    vscodeMocks.readFile.mockResolvedValueOnce(
      new TextEncoder().encode('# Updated\n![img](./pic2.png)'),
    );
    activeWatcher.fireDelete();
    activeWatcher.fireCreate();
    activeWatcher.fireChange();

    expect(vscodeMocks.readFile).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(WATCHER_DEBOUNCE_MS);
    expect(vscodeMocks.readFile).toHaveBeenCalledTimes(2);
    expect(service.getState().content).toBe('# Updated\n![img](./pic2.png)');
    expect(service.getState().resolvedImageMap).toEqual({
      './pic2.png': 'https://wv/workspace/project/pic2.png',
    });

    service.dispose();
  });

  it('opens pinned file in editor and handles workspace folder transitions', async () => {
    vscodeMocks.readFile.mockResolvedValue(new TextEncoder().encode('content'));
    const service = new MdPreviewService();
    const targetUri = vscodeMocks.MockUri.file('/workspace/project/README.md');

    await service.pinFile(targetUri);
    await service.openInEditor();
    expect(vscodeMocks.showTextDocument).toHaveBeenCalledWith(targetUri, {
      preview: false,
    });

    vscodeMocks.workspaceState.workspaceFolders = [];
    await service.handleWorkspaceFoldersChanged();
    expect(service.getState().status).toBe('no-workspace');

    vscodeMocks.workspaceState.workspaceFolders = [
      { uri: workspaceUri, name: 'project', index: 0 },
    ];
    await service.handleWorkspaceFoldersChanged();
    expect(service.getState().status).toBe('empty');
    service.dispose();
  });
});
