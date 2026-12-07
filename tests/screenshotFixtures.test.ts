import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { isHostToWebviewMessage } from '../src/shared/protocol';

const ROOT_DIR = path.resolve(__dirname, '..');
const FIXTURES_PATH = path.join(ROOT_DIR, 'scripts', 'screenshot-fixtures.mjs');
const README_PATH = path.join(ROOT_DIR, 'README.md');

const EXPECTED_SCENARIO_IDS = [
  'dashboard-overview',
  'dashboard-live-activity',
  'dashboard-subagents',
  'dashboard-needs-input',
  'dashboard-collapsed-cards',
  'floating-window',
  'md-previewer',
  'alerts-sound',
  'settings-view',
] as const;

interface ScreenshotViewport {
  width: number;
  height: number;
}

interface ScreenshotScenarioFixture {
  id: string;
  filename: string;
  viewport: ScreenshotViewport;
  windowMode: string;
  persistedState?: Record<string, unknown>;
  messages: unknown[];
  postActions?: unknown[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScenarioFixture(value: unknown): value is ScreenshotScenarioFixture {
  if (!isRecord(value)) {
    return false;
  }
  const viewport = value.viewport;
  return (
    typeof value.id === 'string' &&
    typeof value.filename === 'string' &&
    isRecord(viewport) &&
    typeof viewport.width === 'number' &&
    typeof viewport.height === 'number' &&
    typeof value.windowMode === 'string' &&
    Array.isArray(value.messages)
  );
}

async function loadScreenshotScenarios(): Promise<ScreenshotScenarioFixture[]> {
  const moduleUrl = pathToFileURL(FIXTURES_PATH).href;
  const imported: unknown = await import(/* @vite-ignore */ moduleUrl);
  if (!isRecord(imported) || !Array.isArray(imported.SCREENSHOT_SCENARIOS)) {
    throw new Error(
      'scripts/screenshot-fixtures.mjs must export SCREENSHOT_SCENARIOS array',
    );
  }

  const rawScenarios: unknown[] = imported.SCREENSHOT_SCENARIOS;
  const scenarios: ScreenshotScenarioFixture[] = [];
  for (const entry of rawScenarios) {
    if (!isScenarioFixture(entry)) {
      throw new Error(
        `Invalid screenshot scenario entry in SCREENSHOT_SCENARIOS: ${JSON.stringify(entry)}`,
      );
    }
    scenarios.push(entry);
  }
  return scenarios;
}

describe('Phase 22: screenshot fixtures and README screenshot inventory', () => {
  let scenarios: ScreenshotScenarioFixture[] = [];

  beforeAll(async () => {
    scenarios = await loadScreenshotScenarios();
  });

  it('defines all 9 expected scenarios with unique IDs, .png filenames, valid viewports, and window modes', () => {
    expect(scenarios).toHaveLength(EXPECTED_SCENARIO_IDS.length);

    const ids = scenarios.map((scenario) => scenario.id);
    expect(new Set(ids).size).toBe(EXPECTED_SCENARIO_IDS.length);
    expect(ids).toEqual([...EXPECTED_SCENARIO_IDS]);

    const filenames = scenarios.map((scenario) => scenario.filename);
    expect(new Set(filenames).size).toBe(EXPECTED_SCENARIO_IDS.length);

    for (const scenario of scenarios) {
      expect(scenario.filename).toBe(`${scenario.id}.png`);
      expect(scenario.filename.endsWith('.png')).toBe(true);
      expect(scenario.viewport.width).toBe(340);
      expect(Number.isFinite(scenario.viewport.height)).toBe(true);
      expect(scenario.viewport.height).toBeGreaterThan(0);
      expect(['sidebar', 'floating']).toContain(scenario.windowMode);
      expect(scenario.messages.length).toBeGreaterThan(0);
    }
  });

  it('validates every scenario message with isHostToWebviewMessage', () => {
    for (const scenario of scenarios) {
      for (const message of scenario.messages) {
        expect(
          isHostToWebviewMessage(message),
          `Scenario "${scenario.id}" contains invalid HostToWebviewMessage: ${JSON.stringify(message)}`,
        ).toBe(true);
      }
    }
  });

  it('configures floating-window and settings-view scenarios with their required host messages', () => {
    const floatingScenario = scenarios.find(
      (scenario) => scenario.id === 'floating-window',
    );
    expect(floatingScenario).toBeDefined();
    expect(floatingScenario?.windowMode).toBe('floating');
    const hasFloatingContextMsg = floatingScenario?.messages.some((message) => {
      if (!isRecord(message) || message.type !== 'window:context') {
        return false;
      }
      const payload = message.payload;
      return (
        isRecord(payload) &&
        payload.mode === 'floating' &&
        payload.alwaysOnTop === true
      );
    });
    expect(hasFloatingContextMsg).toBe(true);

    const settingsScenario = scenarios.find(
      (scenario) => scenario.id === 'settings-view',
    );
    expect(settingsScenario).toBeDefined();
    const hasOpenSettingsMsg = settingsScenario?.messages.some(
      (message) => isRecord(message) && message.type === 'ui:openSettings',
    );
    expect(hasOpenSettingsMsg).toBe(true);
  });

  it('contains zero private user filesystem paths in SCREENSHOT_SCENARIOS', () => {
    const serialized = JSON.stringify(scenarios);
    expect(serialized).not.toMatch(/\/Users\/|\/home\/|C:\\+Users\\+/i);
  });

  it('references all 9 scenario .png files + status-bar.png in README.md with zero .jpg leftovers and all paths present on disk', () => {
    const readme = readFileSync(README_PATH, 'utf8');

    expect(readme).not.toMatch(/\.jpg\b/i);

    const referencedPaths = Array.from(
      new Set(readme.match(/media\/screenshots\/[a-zA-Z0-9._-]+/g) ?? []),
    );
    expect(referencedPaths.length).toBeGreaterThanOrEqual(
      EXPECTED_SCENARIO_IDS.length + 1,
    );

    for (const relPath of referencedPaths) {
      const fullPath = path.join(ROOT_DIR, relPath);
      expect(
        existsSync(fullPath),
        `Referenced screenshot path does not exist on disk: ${relPath}`,
      ).toBe(true);
    }

    for (const scenario of scenarios) {
      expect(referencedPaths).toContain(`media/screenshots/${scenario.filename}`);
    }
    expect(referencedPaths).toContain('media/screenshots/status-bar.png');
  });
});
