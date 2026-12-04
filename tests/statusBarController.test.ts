import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderQuota, QuotaBucket, QuotaSnapshot } from '../src/shared/types';

const vscodeMocks = vi.hoisted(() => {
  class MockThemeColor {
    public readonly id: string;

    public constructor(id: string) {
      this.id = id;
    }
  }

  class MockMarkdownString {
    public value: string;
    public isTrusted?: boolean;

    public constructor(value = '') {
      this.value = value;
    }
  }

  const createStatusBarItem = vi.fn();

  return {
    MockThemeColor,
    MockMarkdownString,
    createStatusBarItem,
    StatusBarAlignment: {
      Left: 1,
      Right: 2,
    } as const,
  };
});

vi.mock('vscode', () => ({
  StatusBarAlignment: vscodeMocks.StatusBarAlignment,
  ThemeColor: vscodeMocks.MockThemeColor,
  MarkdownString: vscodeMocks.MockMarkdownString,
  window: {
    createStatusBarItem: vscodeMocks.createStatusBarItem,
  },
}));

import {
  FOCUS_SIDEBAR_COMMAND,
  formatStatusBarPresentation,
  StatusBarController,
  type StatusBarQuotaUpdate,
} from '../src/extension/services/statusBarController';

interface MockStatusBarItem {
  alignment: number;
  priority: number | undefined;
  name: string | undefined;
  text: string;
  tooltip: unknown;
  command: string | undefined;
  backgroundColor: unknown;
  show: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

function createBucket(overrides?: Partial<QuotaBucket>): QuotaBucket {
  return {
    remainingFraction: 0.75,
    remainingPercent: 75,
    used: 25,
    limit: 100,
    resetAt: '2026-12-03T00:00:00.000Z',
    resetsInLabel: '5h 20m',
    available: true,
    ...overrides,
  };
}

function createProvider(
  provider: 'gemini' | 'claude',
  overrides?: {
    daily?: Partial<QuotaBucket>;
    weekly?: Partial<QuotaBucket>;
  },
): ProviderQuota {
  return {
    provider,
    daily: createBucket(overrides?.daily),
    weekly: createBucket({
      remainingFraction: 0.8,
      remainingPercent: 80,
      used: 200,
      limit: 1000,
      resetsInLabel: '4d 2h',
      ...overrides?.weekly,
    }),
    models: [],
  };
}

function createSnapshot(overrides?: {
  planName?: string;
  gemini?: { daily?: Partial<QuotaBucket>; weekly?: Partial<QuotaBucket> };
  claude?: { daily?: Partial<QuotaBucket>; weekly?: Partial<QuotaBucket> };
}): QuotaSnapshot {
  return {
    gemini: createProvider('gemini', {
      daily: {
        remainingFraction: 0.71,
        remainingPercent: 71,
        used: 29,
        limit: 100,
        resetsInLabel: '3h 15m',
        ...overrides?.gemini?.daily,
      },
      weekly: {
        remainingFraction: 0.85,
        remainingPercent: 85,
        used: 150,
        limit: 1000,
        resetsInLabel: '5d 1h',
        ...overrides?.gemini?.weekly,
      },
    }),
    claude: createProvider('claude', {
      daily: {
        remainingFraction: 0.84,
        remainingPercent: 84,
        used: 16,
        limit: 100,
        resetsInLabel: '4h 10m',
        ...overrides?.claude?.daily,
      },
      weekly: {
        remainingFraction: 0.9,
        remainingPercent: 90,
        used: 100,
        limit: 1000,
        resetsInLabel: '6d 2h',
        ...overrides?.claude?.weekly,
      },
    }),
    fetchedAt: '2026-12-02T14:00:00.000Z',
    sourceEndpoint: 'https://127.0.0.1:42000/GetUserStatus',
    planName: overrides && 'planName' in overrides ? overrides.planName : 'Pro',
  };
}

function createConnectedUpdate(
  snapshotOverrides?: Parameters<typeof createSnapshot>[0],
): StatusBarQuotaUpdate {
  return {
    connectionStatus: 'connected',
    connectionMessage: 'Connected',
    snapshot: createSnapshot(snapshotOverrides),
  };
}

function createMockStatusBarItem(
  alignment: number,
  priority?: number,
): MockStatusBarItem {
  return {
    alignment,
    priority,
    name: undefined,
    text: '',
    tooltip: undefined,
    command: undefined,
    backgroundColor: undefined,
    show: vi.fn(),
    dispose: vi.fn(),
  };
}

describe('FOCUS_SIDEBAR_COMMAND', () => {
  it('exposes the expected VS Code sidebar focus command ID', () => {
    expect(FOCUS_SIDEBAR_COMMAND).toBe('aiStatus.sidebarView.focus');
  });
});

describe('formatStatusBarPresentation', () => {
  it('formats connected presentation with full Gemini and Claude daily/weekly quotas', () => {
    const presentation = formatStatusBarPresentation(createConnectedUpdate());

    expect(presentation.text).toBe('$(sparkle) AG: G 71% · C 84%');
    expect(presentation.isWarning).toBe(false);
    expect(presentation.tooltipMarkdown).toBe(
      [
        '**AIStatus for Antigravity** (Pro)',
        [
          '**Gemini**',
          '- Daily: 71% remaining · (71 / 100) · Resets in 3h 15m',
          '- Weekly: 85% remaining · (850 / 1000) · Resets in 5d 1h',
        ].join('\n'),
        [
          '**Claude**',
          '- Daily: 84% remaining · (84 / 100) · Resets in 4h 10m',
          '- Weekly: 90% remaining · (900 / 1000) · Resets in 6d 2h',
        ].join('\n'),
        '_Click to open AIStatus sidebar_',
      ].join('\n\n'),
    );
  });

  it('prefers daily remaining percentage, falls back to weekly when daily is unavailable, and renders -- when both are unavailable', () => {
    const weeklyFallback = formatStatusBarPresentation(
      createConnectedUpdate({
        gemini: {
          daily: { available: false, remainingPercent: 10 },
          weekly: { available: true, remainingPercent: 62 },
        },
        claude: {
          daily: { available: false, remainingPercent: 5 },
          weekly: { available: false, remainingPercent: 0 },
        },
      }),
    );

    expect(weeklyFallback.text).toBe('$(sparkle) AG: G 62% · C --');
    expect(weeklyFallback.isWarning).toBe(false);

    const bothUnavailable = formatStatusBarPresentation(
      createConnectedUpdate({
        gemini: {
          daily: { available: false, remainingPercent: 0 },
          weekly: { available: false, remainingPercent: 0 },
        },
        claude: {
          daily: { available: true, remainingPercent: 50 },
          weekly: { available: false, remainingPercent: 0 },
        },
      }),
    );

    expect(bothUnavailable.text).toBe('$(sparkle) AG: G -- · C 50%');
  });

  it('escalates to warning when any available bucket meets or exceeds the default 80% usage threshold (<= 20% remaining)', () => {
    const buckets: Array<
      ['gemini' | 'claude', 'daily' | 'weekly']
    > = [
      ['gemini', 'daily'],
      ['gemini', 'weekly'],
      ['claude', 'daily'],
      ['claude', 'weekly'],
    ];

    for (const [provider, window] of buckets) {
      const update = createConnectedUpdate({
        [provider]: {
          [window]: { remainingPercent: 20, available: true },
        },
      });
      const presentation = formatStatusBarPresentation(update);

      expect(presentation.isWarning).toBe(true);
      expect(presentation.text.startsWith('$(warning) AG:')).toBe(true);
    }

    const justBelowThreshold = formatStatusBarPresentation(
      createConnectedUpdate({
        gemini: { daily: { remainingPercent: 20.4, available: true } },
      }),
    );
    expect(justBelowThreshold.isWarning).toBe(false);
    expect(justBelowThreshold.text).toBe('$(sparkle) AG: G 20% · C 84%');
  });

  it('respects custom warning usage thresholds', () => {
    const fifteenPctRemaining = createConnectedUpdate({
      claude: { weekly: { remainingPercent: 15, available: true } },
    });
    expect(formatStatusBarPresentation(fifteenPctRemaining, 90)).toMatchObject({
      isWarning: false,
      text: '$(sparkle) AG: G 71% · C 84%',
    });

    const tenPctRemaining = createConnectedUpdate({
      claude: { weekly: { remainingPercent: 10, available: true } },
    });
    expect(formatStatusBarPresentation(tenPctRemaining, 90)).toMatchObject({
      isWarning: true,
      text: '$(warning) AG: G 71% · C 84%',
    });
  });

  it('renders unavailable buckets cleanly and never triggers warnings from them', () => {
    const presentation = formatStatusBarPresentation(
      createConnectedUpdate({
        gemini: {
          daily: { available: false, remainingPercent: 0, used: 100, limit: 100 },
          weekly: { available: true, remainingPercent: 60 },
        },
        claude: {
          daily: { available: true, remainingPercent: 75 },
          weekly: { available: false, remainingPercent: 0, used: 100, limit: 100 },
        },
      }),
    );

    expect(presentation.isWarning).toBe(false);
    expect(presentation.text).toBe('$(sparkle) AG: G 60% · C 75%');
    expect(presentation.tooltipMarkdown).toContain('- Daily: Unavailable');
    expect(presentation.tooltipMarkdown).toContain('- Weekly: Unavailable');
  });

  it('handles missing or non-finite counts, dash/blank reset labels, fractional counts, and blank plan names', () => {
    const presentation = formatStatusBarPresentation(
      createConnectedUpdate({
        planName: '   ',
        gemini: {
          daily: {
            remainingPercent: 55,
            used: null,
            limit: null,
            resetsInLabel: '—',
          },
          weekly: {
            remainingPercent: 65,
            used: 12.25,
            limit: 50.5,
            resetsInLabel: '   ',
          },
        },
        claude: {
          daily: {
            remainingPercent: 45,
            used: 150,
            limit: 100,
            resetsInLabel: ' 2h ',
          },
          weekly: {
            remainingPercent: 70,
            used: Number.NaN,
            limit: 0,
            resetsInLabel: '3d',
          },
        },
      }),
    );

    expect(presentation.tooltipMarkdown).toContain('**AIStatus for Antigravity**\n\n');
    expect(presentation.tooltipMarkdown).not.toContain('**AIStatus for Antigravity** (');
    expect(presentation.tooltipMarkdown).toContain('- Daily: 55% remaining\n');
    expect(presentation.tooltipMarkdown).toContain(
      '- Weekly: 65% remaining · (38.3 / 50.5)\n',
    );
    expect(presentation.tooltipMarkdown).toContain(
      '- Daily: 45% remaining · (0 / 100) · Resets in 2h\n',
    );
    expect(presentation.tooltipMarkdown).toContain(
      '- Weekly: 70% remaining · Resets in 3d\n',
    );
  });

  it('clamps non-finite and out-of-range percentages and thresholds safely', () => {
    const outOfRange = formatStatusBarPresentation(
      createConnectedUpdate({
        gemini: {
          daily: { remainingPercent: 142.7, available: true },
          weekly: { remainingPercent: 90, available: true },
        },
        claude: {
          daily: { remainingPercent: -12, available: true },
          weekly: { remainingPercent: 90, available: true },
        },
      }),
      Number.NaN,
    );

    expect(outOfRange.text).toBe('$(warning) AG: G 100% · C 0%');
    expect(outOfRange.isWarning).toBe(true);

    const nanPercent = formatStatusBarPresentation(
      createConnectedUpdate({
        gemini: {
          daily: { remainingPercent: Number.NaN, available: true },
          weekly: { remainingPercent: 90, available: true },
        },
        claude: {
          daily: { remainingPercent: 85, available: true },
          weekly: { remainingPercent: 90, available: true },
        },
      }),
      150, // clamped to 100 -> 100% used triggers warning
    );

    expect(nanPercent.text).toBe('$(warning) AG: G 0% · C 85%');
    expect(nanPercent.isWarning).toBe(true);

    const negativeThreshold = formatStatusBarPresentation(
      createConnectedUpdate(),
      -20, // clamped to 0 -> any available bucket triggers warning
    );
    expect(negativeThreshold.isWarning).toBe(true);
    expect(negativeThreshold.text).toBe('$(warning) AG: G 71% · C 84%');
  });

  it('formats connecting state with snapshot === null using spinner icon and message fallback', () => {
    const withMessage = formatStatusBarPresentation({
      connectionStatus: 'connecting',
      connectionMessage: '  Probing local port...  ',
      snapshot: null,
    });

    expect(withMessage).toEqual({
      text: '$(sync~spin) AG: ...',
      tooltipMarkdown:
        '**AIStatus for Antigravity**\n\nProbing local port...\n\n_Click to open AIStatus sidebar_',
      isWarning: false,
    });

    const withoutMessage = formatStatusBarPresentation({
      connectionStatus: 'connecting',
      connectionMessage: '   ',
      snapshot: null,
    });

    expect(withoutMessage).toEqual({
      text: '$(sync~spin) AG: ...',
      tooltipMarkdown:
        '**AIStatus for Antigravity**\n\nConnecting to Antigravity language server...\n\n_Click to open AIStatus sidebar_',
      isWarning: false,
    });
  });

  it('formats disconnected and error states with -- text and Disconnected fallback', () => {
    const disconnectedBlank = formatStatusBarPresentation({
      connectionStatus: 'disconnected',
      connectionMessage: '   ',
      snapshot: null,
    });

    expect(disconnectedBlank).toEqual({
      text: '$(sparkle) AG: --',
      tooltipMarkdown:
        '**AIStatus for Antigravity**\n\nDisconnected\n\n_Click to open AIStatus sidebar_',
      isWarning: false,
    });

    const errorWithMessage = formatStatusBarPresentation({
      connectionStatus: 'error',
      connectionMessage: 'Language server unreachable',
      snapshot: null,
    });

    expect(errorWithMessage).toEqual({
      text: '$(sparkle) AG: --',
      tooltipMarkdown:
        '**AIStatus for Antigravity**\n\nLanguage server unreachable\n\n_Click to open AIStatus sidebar_',
      isWarning: false,
    });
  });
});

describe('StatusBarController', () => {
  let createdItems: MockStatusBarItem[];

  beforeEach(() => {
    createdItems = [];
    vscodeMocks.createStatusBarItem.mockReset();
    vscodeMocks.createStatusBarItem.mockImplementation(
      (alignment: number, priority?: number) => {
        const item = createMockStatusBarItem(alignment, priority);
        createdItems.push(item);
        return item;
      },
    );
  });

  it('creates a right-aligned status bar item with priority 100, initializes disconnected presentation, and shows it', () => {
    const controller = new StatusBarController();

    expect(vscodeMocks.createStatusBarItem).toHaveBeenCalledTimes(1);
    expect(vscodeMocks.createStatusBarItem).toHaveBeenCalledWith(
      vscodeMocks.StatusBarAlignment.Right,
      100,
    );

    const item = createdItems[0];
    expect(item.name).toBe('AIStatus Quota');
    expect(item.command).toBe(FOCUS_SIDEBAR_COMMAND);
    expect(item.text).toBe('$(sparkle) AG: --');
    expect(item.tooltip).toBeInstanceOf(vscodeMocks.MockMarkdownString);
    expect((item.tooltip as InstanceType<typeof vscodeMocks.MockMarkdownString>).value).toContain(
      'Disconnected',
    );
    expect(
      (item.tooltip as InstanceType<typeof vscodeMocks.MockMarkdownString>).isTrusted,
    ).toBe(false);
    expect(item.backgroundColor).toBeUndefined();
    expect(item.show).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('updates text, untrusted MarkdownString tooltip, and warning backgroundColor on update()', () => {
    const controller = new StatusBarController();
    const item = createdItems[0];

    controller.update(createConnectedUpdate());

    expect(item.text).toBe('$(sparkle) AG: G 71% · C 84%');
    expect(item.tooltip).toBeInstanceOf(vscodeMocks.MockMarkdownString);
    expect((item.tooltip as InstanceType<typeof vscodeMocks.MockMarkdownString>).value).toContain(
      '**AIStatus for Antigravity** (Pro)',
    );
    expect(
      (item.tooltip as InstanceType<typeof vscodeMocks.MockMarkdownString>).isTrusted,
    ).toBe(false);
    expect(item.backgroundColor).toBeUndefined();

    controller.update(
      createConnectedUpdate({
        gemini: { daily: { remainingPercent: 15, available: true } },
      }),
    );

    expect(item.text).toBe('$(warning) AG: G 15% · C 84%');
    expect(item.backgroundColor).toBeInstanceOf(vscodeMocks.MockThemeColor);
    expect(
      (item.backgroundColor as InstanceType<typeof vscodeMocks.MockThemeColor>).id,
    ).toBe('statusBarItem.warningBackground');

    controller.update(createConnectedUpdate());

    expect(item.text).toBe('$(sparkle) AG: G 71% · C 84%');
    expect(item.backgroundColor).toBeUndefined();

    controller.dispose();
  });

  it('re-renders the last update immediately when setWarningThresholdPct() is called', () => {
    const controller = new StatusBarController(90);
    const item = createdItems[0];

    controller.update(
      createConnectedUpdate({
        claude: { daily: { remainingPercent: 15, available: true } },
      }),
    );

    expect(item.text).toBe('$(sparkle) AG: G 71% · C 15%');
    expect(item.backgroundColor).toBeUndefined();

    // Lower threshold to 80% (remaining <= 20% triggers warning) -> re-renders immediately
    controller.setWarningThresholdPct(80);

    expect(item.text).toBe('$(warning) AG: G 71% · C 15%');
    expect(item.backgroundColor).toBeInstanceOf(vscodeMocks.MockThemeColor);
    expect(
      (item.backgroundColor as InstanceType<typeof vscodeMocks.MockThemeColor>).id,
    ).toBe('statusBarItem.warningBackground');

    // Raise threshold back to 90% -> clears warning immediately
    controller.setWarningThresholdPct(90);

    expect(item.text).toBe('$(sparkle) AG: G 71% · C 15%');
    expect(item.backgroundColor).toBeUndefined();

    controller.dispose();
  });

  it('disposes the underlying item once and ignores subsequent update() and setWarningThresholdPct() calls', () => {
    const controller = new StatusBarController();
    const item = createdItems[0];

    controller.update(createConnectedUpdate());
    expect(item.text).toBe('$(sparkle) AG: G 71% · C 84%');

    controller.dispose();
    controller.dispose();

    expect(item.dispose).toHaveBeenCalledTimes(1);

    controller.update(
      createConnectedUpdate({
        gemini: { daily: { remainingPercent: 5, available: true } },
      }),
    );
    controller.setWarningThresholdPct(10);

    expect(item.text).toBe('$(sparkle) AG: G 71% · C 84%');
    expect(item.backgroundColor).toBeUndefined();
  });
});
