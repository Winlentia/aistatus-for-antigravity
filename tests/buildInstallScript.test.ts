import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoScriptPath = path.join(repoRoot, 'scripts', 'build-and-install.sh');
const repoPackageJsonPath = path.join(repoRoot, 'package.json');
const repoVscodeIgnorePath = path.join(repoRoot, '.vscodeignore');

const tempDirs: string[] = [];

interface TempWorkspace {
  rootDir: string;
  binDir: string;
  scriptPath: string;
  packageJsonPath: string;
  logPath: string;
}

function createTempWorkspace(options?: {
  includeCode?: boolean;
  includeAntigravity?: boolean;
  dirPrefix?: string;
}): TempWorkspace {
  const includeCode = options?.includeCode ?? true;
  const includeAntigravity = options?.includeAntigravity ?? false;
  const dirPrefix = options?.dirPrefix ?? 'aistatus-build-test-';

  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), dirPrefix));
  tempDirs.push(rootDir);

  const scriptsDir = path.join(rootDir, 'scripts');
  const binDir = path.join(rootDir, 'bin');
  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const scriptPath = path.join(scriptsDir, 'build-and-install.sh');
  fs.copyFileSync(repoScriptPath, scriptPath);
  fs.chmodSync(scriptPath, 0o755);

  const packageJsonPath = path.join(rootDir, 'package.json');
  fs.writeFileSync(
    packageJsonPath,
    `${JSON.stringify({ name: 'aistatus-for-antigravity', version: '0.1.0' }, null, 2)}\n`,
    'utf8',
  );

  const logPath = path.join(rootDir, 'invocations.log');
  fs.writeFileSync(logPath, '', 'utf8');

  const fakeNpmScript = `#!/usr/bin/env bash
set -euo pipefail
echo "npm $*" >> "${logPath}"

if [ "\${1:-}" = "version" ]; then
  bump="\${2:-}"
  node -e '
    const fs = require("node:fs");
    const pkgPath = process.argv[1];
    const bump = process.argv[2];
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const parts = pkg.version.split(".").map(Number);
    if (bump === "patch") {
      pkg.version = [parts[0], parts[1], parts[2] + 1].join(".");
    } else if (bump === "minor") {
      pkg.version = [parts[0], parts[1] + 1, 0].join(".");
    } else if (bump === "major") {
      pkg.version = [parts[0] + 1, 0, 0].join(".");
    } else {
      pkg.version = bump;
    }
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\\n", "utf8");
  ' "${packageJsonPath}" "$bump"
  exit 0
fi

if [ "\${1:-}" = "run" ] && [ "\${2:-}" = "build" ]; then
  if [ "\${FAKE_FAIL_BUILD:-0}" = "1" ]; then
    echo "Simulated build failure" >&2
    exit 1
  fi
  exit 0
fi

if [ "\${1:-}" = "run" ] && { [ "\${2:-}" = "typecheck" ] || [ "\${2:-}" = "lint" ] || [ "\${2:-}" = "test" ]; }; then
  if [ "\${FAKE_FAIL_CHECK:-}" = "\${2:-}" ]; then
    echo "Simulated check failure: \${2:-}" >&2
    exit 1
  fi
  exit 0
fi

exit 0
`;
  const fakeNpmPath = path.join(binDir, 'npm');
  fs.writeFileSync(fakeNpmPath, fakeNpmScript, 'utf8');
  fs.chmodSync(fakeNpmPath, 0o755);

  const fakeNpxScript = `#!/usr/bin/env bash
set -euo pipefail
echo "npx $*" >> "${logPath}"

if [ "\${FAKE_FAIL_VSCE:-0}" = "1" ]; then
  echo "Simulated vsce packaging failure" >&2
  exit 1
fi

out_path=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o)
      out_path="\${2:-}"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done

if [ -n "$out_path" ]; then
  mkdir -p "$(dirname "$out_path")"
  if [ "\${FAKE_EMPTY_VSIX:-0}" = "1" ]; then
    : > "$out_path"
  else
    printf 'fake-vsix-archive' > "$out_path"
  fi
fi
`;
  const fakeNpxPath = path.join(binDir, 'npx');
  fs.writeFileSync(fakeNpxPath, fakeNpxScript, 'utf8');
  fs.chmodSync(fakeNpxPath, 0o755);

  if (includeCode) {
    const fakeCodeScript = `#!/usr/bin/env bash
set -euo pipefail
echo "code $*" >> "${logPath}"
`;
    const fakeCodePath = path.join(binDir, 'code');
    fs.writeFileSync(fakeCodePath, fakeCodeScript, 'utf8');
    fs.chmodSync(fakeCodePath, 0o755);
  }

  if (includeAntigravity) {
    const fakeAgScript = `#!/usr/bin/env bash
set -euo pipefail
echo "antigravity $*" >> "${logPath}"
`;
    const fakeAgPath = path.join(binDir, 'antigravity');
    fs.writeFileSync(fakeAgPath, fakeAgScript, 'utf8');
    fs.chmodSync(fakeAgPath, 0o755);
  }

  return {
    rootDir,
    binDir,
    scriptPath,
    packageJsonPath,
    logPath,
  };
}

function isolatedEnv(
  binDir: string,
  extra?: Record<string, string | undefined>,
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
    ANTIGRAVITY_IDE_APP_BIN: '',
    ANTIGRAVITY_APP_BIN: '',
    ...extra,
  };
}

function readInvocations(logPath: string): string[] {
  return fs
    .readFileSync(logPath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('scripts/build-and-install.sh', () => {
  it('has valid Bash syntax and is executable', () => {
    fs.accessSync(repoScriptPath, fs.constants.X_OK);

    const syntaxResult = spawnSync('bash', ['-n', repoScriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    expect(syntaxResult.status).toBe(0);
    expect(syntaxResult.stderr).toBe('');
  });

  it('supports --help and -h without mutating package.json', () => {
    const beforePackageJson = fs.readFileSync(repoPackageJsonPath, 'utf8');

    for (const flag of ['--help', '-h']) {
      const result = spawnSync(repoScriptPath, [flag], {
        cwd: repoRoot,
        encoding: 'utf8',
      });

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Usage:');
      expect(result.stdout).toContain('--no-bump');
      expect(result.stdout).toContain('--check');
      expect(result.stdout).toContain('--cli');
      expect(result.stdout).toContain('--no-install');
    }

    const afterPackageJson = fs.readFileSync(repoPackageJsonPath, 'utf8');
    expect(afterPackageJson).toBe(beforePackageJson);
  });

  it('rejects unknown flags, invalid bump args, and conflicting positional args without mutating package.json', () => {
    const beforePackageJson = fs.readFileSync(repoPackageJsonPath, 'utf8');

    const invalidCases: string[][] = [
      ['--unknown-flag'],
      ['invalid-bump'],
      ['patch', 'minor'],
      ['minor', '--no-bump'],
    ];

    for (const args of invalidCases) {
      const result = spawnSync(repoScriptPath, args, {
        cwd: repoRoot,
        encoding: 'utf8',
      });

      expect(result.status).not.toBe(0);
      expect(result.stderr.length).toBeGreaterThan(0);
    }

    const afterPackageJson = fs.readFileSync(repoPackageJsonPath, 'utf8');
    expect(afterPackageJson).toBe(beforePackageJson);
  });

  it('rejects --cli when its binary value is missing', () => {
    const missingValueCases: string[][] = [['--cli'], ['--cli='], ['--cli', '--no-install']];

    for (const args of missingValueCases) {
      const result = spawnSync(repoScriptPath, args, {
        cwd: repoRoot,
        encoding: 'utf8',
      });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('--cli');
    }
  });

  it('fails preflight when --cli points to a missing binary without mutating package.json', () => {
    const beforePackageJson = fs.readFileSync(repoPackageJsonPath, 'utf8');

    const result = spawnSync(repoScriptPath, ['--cli', 'nonexistent-editor-cli-xyz'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('nonexistent-editor-cli-xyz');

    const afterPackageJson = fs.readFileSync(repoPackageJsonPath, 'utf8');
    expect(afterPackageJson).toBe(beforePackageJson);
  });

  it('supports --no-bump --no-install in an isolated workspace', () => {
    const ws = createTempWorkspace();
    const result = spawnSync(ws.scriptPath, ['--no-bump', '--no-install'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${ws.binDir}:${process.env.PATH ?? ''}`,
      },
    });

    expect(result.status).toBe(0);

    const expectedVsix = path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-0.1.0.vsix');
    expect(fs.existsSync(expectedVsix)).toBe(true);
    expect(fs.statSync(expectedVsix).size).toBeGreaterThan(0);

    const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.1.0');

    const invocations = readInvocations(ws.logPath);
    expect(invocations.some((line) => line.startsWith('npm version'))).toBe(false);
    expect(invocations).toContain('npm run build');
    expect(invocations.some((line) => line.startsWith('npx --yes @vscode/vsce package'))).toBe(true);
    expect(invocations.some((line) => line.startsWith('code '))).toBe(false);

    expect(result.stdout).toContain('0.1.0 (unchanged)');
    expect(result.stdout).toContain('Skipped (--no-install)');
  });

  it('performs default patch bump, packages VSIX, and installs via antigravity CLI when available (preferring antigravity over code)', () => {
    const ws = createTempWorkspace({ includeCode: true, includeAntigravity: true });
    const result = spawnSync(ws.scriptPath, [], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: isolatedEnv(ws.binDir),
    });

    expect(result.status).toBe(0);

    const expectedVsix = path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-0.1.1.vsix');
    expect(fs.existsSync(expectedVsix)).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.1.1');

    const invocations = readInvocations(ws.logPath);
    expect(invocations).toContain('npm version patch --no-git-tag-version');
    expect(invocations).toContain('npm run build');
    expect(invocations).toContain(`antigravity --install-extension ${expectedVsix} --force`);
    expect(invocations.some((line) => line.startsWith('code '))).toBe(false);

    expect(result.stdout).toContain('0.1.0 -> 0.1.1');
    expect(result.stdout).toContain('Developer: Reload Window');
  });

  it('auto-detects macOS Antigravity IDE app bundle binary over code when antigravity is not in PATH', () => {
    const ws = createTempWorkspace({ includeCode: true, includeAntigravity: false });
    const fakeAppBin = path.join(ws.rootDir, 'antigravity-ide');
    fs.writeFileSync(
      fakeAppBin,
      `#!/usr/bin/env bash\nset -euo pipefail\necho "antigravity-ide $*" >> "${ws.logPath}"\n`,
      'utf8',
    );
    fs.chmodSync(fakeAppBin, 0o755);

    const nodeDir = path.dirname(process.execPath);
    const restrictedPath = `${ws.binDir}:${nodeDir}:/usr/bin:/bin`;
    const result = spawnSync(ws.scriptPath, ['--no-bump'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: isolatedEnv(ws.binDir, {
        PATH: restrictedPath,
        VSCODE_CLI: '',
        ANTIGRAVITY_IDE_APP_BIN: fakeAppBin,
      }),
    });

    expect(result.status).toBe(0);
    const expectedVsix = path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-0.1.0.vsix');
    expect(readInvocations(ws.logPath)).toContain(
      `antigravity-ide --install-extension ${expectedVsix} --force`,
    );
  });

  it('ignores boolean VSCODE_CLI=1 from VS Code terminals and respects binary VSCODE_CLI overrides', () => {
    const ws = createTempWorkspace({ includeCode: true, includeAntigravity: true });

    const boolEnvResult = spawnSync(ws.scriptPath, ['--no-bump'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: isolatedEnv(ws.binDir, { VSCODE_CLI: '1' }),
    });
    expect(boolEnvResult.status).toBe(0);
    expect(readInvocations(ws.logPath)).toContain(
      `antigravity --install-extension ${path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-0.1.0.vsix')} --force`,
    );

    fs.writeFileSync(ws.logPath, '', 'utf8');
    const overrideResult = spawnSync(ws.scriptPath, ['--no-bump'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: isolatedEnv(ws.binDir, { VSCODE_CLI: 'code' }),
    });
    expect(overrideResult.status).toBe(0);
    expect(readInvocations(ws.logPath)).toContain(
      `code --install-extension ${path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-0.1.0.vsix')} --force`,
    );
  });

  it('falls back to code CLI when antigravity is not available', () => {
    const ws = createTempWorkspace({ includeCode: true, includeAntigravity: false });
    const nodeDir = path.dirname(process.execPath);
    const restrictedPath = `${ws.binDir}:${nodeDir}:/usr/bin:/bin`;

    const result = spawnSync(ws.scriptPath, ['minor'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: isolatedEnv(ws.binDir, {
        PATH: restrictedPath,
        VSCODE_CLI: '',
      }),
    });

    expect(result.status).toBe(0);

    const expectedVsix = path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-0.2.0.vsix');
    expect(fs.existsSync(expectedVsix)).toBe(true);

    const invocations = readInvocations(ws.logPath);
    expect(invocations).toContain('npm version minor --no-git-tag-version');
    expect(invocations).toContain(`code --install-extension ${expectedVsix} --force`);
  });

  it('rolls back package.json version when build fails after bumping', () => {
    const ws = createTempWorkspace();
    const result = spawnSync(ws.scriptPath, ['patch', '--no-install'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${ws.binDir}:${process.env.PATH ?? ''}`,
        FAKE_FAIL_BUILD: '1',
      },
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Rolling back package.json version to 0.1.0');

    const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.1.0');

    const invocations = readInvocations(ws.logPath);
    expect(invocations).toContain('npm version patch --no-git-tag-version');
    expect(invocations).toContain('npm run build');
    expect(invocations).toContain('npm version 0.1.0 --no-git-tag-version --allow-same-version');
  });

  it('runs typecheck, lint, and test before bumping when --check is passed', () => {
    const ws = createTempWorkspace();
    const result = spawnSync(ws.scriptPath, ['--check', '--no-install'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${ws.binDir}:${process.env.PATH ?? ''}`,
      },
    });

    expect(result.status).toBe(0);

    const invocations = readInvocations(ws.logPath);
    const typecheckIdx = invocations.indexOf('npm run typecheck');
    const lintIdx = invocations.indexOf('npm run lint');
    const testIdx = invocations.indexOf('npm test');
    const bumpIdx = invocations.indexOf('npm version patch --no-git-tag-version');

    expect(typecheckIdx).toBeGreaterThanOrEqual(0);
    expect(lintIdx).toBeGreaterThan(typecheckIdx);
    expect(testIdx).toBeGreaterThan(lintIdx);
    expect(bumpIdx).toBeGreaterThan(testIdx);
  });

  it('stops without bumping package.json when --check fails', () => {
    const ws = createTempWorkspace();
    const result = spawnSync(ws.scriptPath, ['--check', '--no-install'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${ws.binDir}:${process.env.PATH ?? ''}`,
        FAKE_FAIL_CHECK: 'lint',
      },
    });

    expect(result.status).not.toBe(0);

    const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.1.0');

    const invocations = readInvocations(ws.logPath);
    expect(invocations).toContain('npm run typecheck');
    expect(invocations).toContain('npm run lint');
    expect(invocations.some((line) => line.startsWith('npm version'))).toBe(false);
  });

  it('supports major bump and --cli=<binary> equals syntax', () => {
    const ws = createTempWorkspace({ includeCode: true, includeAntigravity: true });
    const result = spawnSync(ws.scriptPath, ['major', '--cli=antigravity'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${ws.binDir}:${process.env.PATH ?? ''}`,
      },
    });

    expect(result.status).toBe(0);

    const expectedVsix = path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-1.0.0.vsix');
    expect(fs.existsSync(expectedVsix)).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
    expect(pkg.version).toBe('1.0.0');

    const invocations = readInvocations(ws.logPath);
    expect(invocations).toContain('npm version major --no-git-tag-version');
    expect(invocations).toContain(`antigravity --install-extension ${expectedVsix} --force`);
  });

  it('supports positional none bump without modifying package.json', () => {
    const ws = createTempWorkspace();
    const result = spawnSync(ws.scriptPath, ['none', '--no-install'], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${ws.binDir}:${process.env.PATH ?? ''}`,
      },
    });

    expect(result.status).toBe(0);
    const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.1.0');
    expect(readInvocations(ws.logPath).some((line) => line.startsWith('npm version'))).toBe(false);
  });

  it('rolls back package.json version when vsce packaging fails or outputs an empty VSIX', () => {
    for (const envFlag of [{ FAKE_FAIL_VSCE: '1' }, { FAKE_EMPTY_VSIX: '1' }]) {
      const ws = createTempWorkspace();
      const result = spawnSync(ws.scriptPath, ['patch', '--no-install'], {
        cwd: ws.rootDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${ws.binDir}:${process.env.PATH ?? ''}`,
          ...envFlag,
        },
      });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Rolling back package.json version to 0.1.0');

      const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
      expect(pkg.version).toBe('0.1.0');
    }
  });

  it('fails preflight without mutating package.json when neither antigravity nor code is available', () => {
    const ws = createTempWorkspace({ includeCode: false, includeAntigravity: false });
    const nodeDir = path.dirname(process.execPath);
    const restrictedPath = `${ws.binDir}:${nodeDir}:/usr/bin:/bin`;

    const result = spawnSync(ws.scriptPath, [], {
      cwd: ws.rootDir,
      encoding: 'utf8',
      env: isolatedEnv(ws.binDir, {
        PATH: restrictedPath,
        VSCODE_CLI: '',
      }),
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Neither 'antigravity' nor 'code'");

    const pkg = JSON.parse(fs.readFileSync(ws.packageJsonPath, 'utf8')) as { version: string };
    expect(pkg.version).toBe('0.1.0');
    expect(readInvocations(ws.logPath)).toEqual([]);
  });

  it('works cleanly when workspace path contains spaces and when invoked from another cwd', () => {
    const ws = createTempWorkspace({
      dirPrefix: 'aistatus build test ',
      includeCode: true,
    });
    const nodeDir = path.dirname(process.execPath);
    const restrictedPath = `${ws.binDir}:${nodeDir}:/usr/bin:/bin`;

    const result = spawnSync(ws.scriptPath, ['--no-bump'], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      env: isolatedEnv(ws.binDir, {
        PATH: restrictedPath,
        VSCODE_CLI: '',
      }),
    });

    expect(result.status).toBe(0);
    const expectedVsix = path.join(ws.rootDir, 'production-builds', 'aistatus-for-antigravity-0.1.0.vsix');
    expect(fs.existsSync(expectedVsix)).toBe(true);
    expect(readInvocations(ws.logPath)).toContain(`code --install-extension ${expectedVsix} --force`);
  });
});

describe('.vscodeignore, .gitignore, and package.json packaging config', () => {
  it('excludes source, test, docs, script, and build artifact directories while keeping runtime assets', () => {
    expect(fs.existsSync(repoVscodeIgnorePath)).toBe(true);

    const raw = fs.readFileSync(repoVscodeIgnorePath, 'utf8');
    const rules = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    const requiredExclusions = [
      'src/**',
      'tests/**',
      'winai/**',
      'scripts/**',
      'production-builds/**',
      'node_modules/**',
      'package-lock.json',
    ];

    for (const pattern of requiredExclusions) {
      expect(rules).toContain(pattern);
    }

    const forbiddenExclusions = ['dist/**', 'dist', 'media/**', 'media', 'package.json'];
    for (const pattern of forbiddenExclusions) {
      expect(rules).not.toContain(pattern);
    }
  });

  it('ignores production-builds/ in .gitignore and exposes build:install in package.json', () => {
    const gitignoreLines = fs
      .readFileSync(path.join(repoRoot, '.gitignore'), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(gitignoreLines).toContain('production-builds/');

    const pkg = JSON.parse(fs.readFileSync(repoPackageJsonPath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.['build:install']).toBe('bash ./scripts/build-and-install.sh');
  });
});
