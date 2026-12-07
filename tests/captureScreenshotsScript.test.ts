import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '..');
const SCRIPT_PATH = path.join(ROOT_DIR, 'scripts', 'capture-screenshots.mjs');
const SCREENSHOTS_DIR = path.join(ROOT_DIR, 'media', 'screenshots');

interface ParsedCliResult {
  scenarios: Array<{ id: string; filename: string; viewport: { width: number; height: number } }>;
  skipBuild: boolean;
}

interface CaptureScriptExports {
  parseCliArgs: (argv: string[]) => ParsedCliResult;
  resolveChromeExecutable: () => string;
  injectFloatingWindowMode: (html: string) => string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function loadCaptureScript(): Promise<CaptureScriptExports> {
  const imported: unknown = await import(/* @vite-ignore */ pathToFileURL(SCRIPT_PATH).href);
  if (
    !isRecord(imported) ||
    typeof imported.parseCliArgs !== 'function' ||
    typeof imported.resolveChromeExecutable !== 'function' ||
    typeof imported.injectFloatingWindowMode !== 'function'
  ) {
    throw new Error('scripts/capture-screenshots.mjs did not export expected helpers');
  }
  return imported as unknown as CaptureScriptExports;
}

describe('Phase 22: capture-screenshots.mjs CLI, HTML injection, Chrome resolution & PNG outputs', () => {
  let script: CaptureScriptExports;
  const originalChromePath = process.env.CHROME_PATH;

  beforeAll(async () => {
    script = await loadCaptureScript();
  });

  afterEach(() => {
    if (originalChromePath === undefined) {
      delete process.env.CHROME_PATH;
    } else {
      process.env.CHROME_PATH = originalChromePath;
    }
  });

  it('returns all 9 scenarios with skipBuild=false when invoked with no flags', () => {
    const result = script.parseCliArgs([]);
    expect(result.skipBuild).toBe(false);
    expect(result.scenarios).toHaveLength(9);
  });

  it('supports --skip-build and --only with space or equals syntax', () => {
    const spaceResult = script.parseCliArgs([
      '--skip-build',
      '--only',
      'floating-window,dashboard-overview',
    ]);
    expect(spaceResult.skipBuild).toBe(true);
    expect(spaceResult.scenarios.map((s) => s.id)).toEqual([
      'dashboard-overview',
      'floating-window',
    ]);

    const equalsResult = script.parseCliArgs(['--only=md-previewer']);
    expect(equalsResult.skipBuild).toBe(false);
    expect(equalsResult.scenarios.map((s) => s.id)).toEqual(['md-previewer']);
  });

  it('rejects unknown flags, missing --only values, empty --only lists, and unknown scenario IDs', () => {
    expect(() => script.parseCliArgs(['--unknown'])).toThrow(/Unknown argument/i);
    expect(() => script.parseCliArgs(['--only'])).toThrow(/Missing value for --only/i);
    expect(() => script.parseCliArgs(['--only', '--skip-build'])).toThrow(
      /Missing value for --only/i,
    );
    expect(() => script.parseCliArgs(['--only='])).toThrow(/Empty value for --only=/i);
    expect(() => script.parseCliArgs(['--only= , '])).toThrow(/No scenario IDs provided/i);
    expect(() => script.parseCliArgs(['--only=not-a-real-scenario'])).toThrow(
      /Unknown scenario ID/i,
    );
  });

  it('injects data-window-mode="floating" onto <div id="root"> and throws if missing', () => {
    const html = '<!doctype html><html><body><div id="root"></div></body></html>';
    expect(script.injectFloatingWindowMode(html)).toContain(
      '<div id="root" data-window-mode="floating"></div>',
    );
    expect(() => script.injectFloatingWindowMode('<html><body></body></html>')).toThrow(
      /Could not find <div id="root">/i,
    );
  });

  it('respects CHROME_PATH when valid and throws clearly when CHROME_PATH does not exist', () => {
    process.env.CHROME_PATH = SCRIPT_PATH;
    expect(script.resolveChromeExecutable()).toBe(SCRIPT_PATH);

    process.env.CHROME_PATH = path.join(ROOT_DIR, 'does-not-exist-chrome-binary');
    expect(() => script.resolveChromeExecutable()).toThrow(/CHROME_PATH is set/i);
  });

  it('produces valid 680px-wide (@2x) PNGs for all 9 scenarios with zero superseded .jpg files remaining', () => {
    const files = readdirSync(SCREENSHOTS_DIR);
    expect(files.filter((file) => file.toLowerCase().endsWith('.jpg'))).toEqual([]);
    expect(files).toContain('status-bar.png');

    const { scenarios } = script.parseCliArgs([]);
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    for (const scenario of scenarios) {
      const filePath = path.join(SCREENSHOTS_DIR, scenario.filename);
      const buffer = readFileSync(filePath);
      expect(buffer.subarray(0, 8).equals(pngSignature)).toBe(true);
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      expect(width).toBe(scenario.viewport.width * 2);
      expect(height).toBe(scenario.viewport.height * 2);
    }
  });
});
