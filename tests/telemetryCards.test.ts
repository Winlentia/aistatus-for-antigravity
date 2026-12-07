import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActiveChatContext,
  ProviderId,
  ProviderLimits,
  QuotaPool,
} from '../src/shared/types';
import {
  ActiveChatCard,
  type ActiveChatCardProps,
} from '../src/webview/components/ActiveChatCard';
import {
  HeaderBar,
  type HeaderBarProps,
} from '../src/webview/components/HeaderBar';
import {
  LimitsCard,
  type LimitsCardProps,
} from '../src/webview/components/LimitsCard';

const FIXED_NOW_ISO = '2026-12-02T12:00:00.000Z';
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);

function makePool(overrides: Partial<QuotaPool> = {}): QuotaPool {
  return {
    label: 'Daily Limit',
    subtitle: 'Remaining requests',
    used: 58,
    limit: 200,
    remaining: 142,
    percentage: 29,
    resetsAtIso: new Date(FIXED_NOW_MS + 2 * 60 * 60_000 + 30 * 60_000).toISOString(),
    resetsInText: '2h 30m',
    available: true,
    hasAbsoluteCounts: true,
    ...overrides,
  };
}

function makeLimits(
  overrides?: Partial<Record<ProviderId, Partial<ProviderLimits>>>,
): Record<ProviderId, ProviderLimits> {
  return {
    gemini: {
      provider: 'gemini',
      daily: makePool({
        label: 'Daily Limit',
        subtitle: 'Gemini daily pool',
        used: 58,
        limit: 200,
        remaining: 142,
        percentage: 29,
        resetsAtIso: new Date(FIXED_NOW_MS + 2 * 60 * 60_000 + 15 * 60_000).toISOString(),
        resetsInText: '2h 15m',
      }),
      weekly: makePool({
        label: 'Weekly Limit',
        subtitle: 'Gemini weekly pool',
        used: 360,
        limit: 1200,
        remaining: 840,
        percentage: 30,
        resetsAtIso: new Date(FIXED_NOW_MS + (3 * 24 + 4) * 60 * 60_000).toISOString(),
        resetsInText: '3d 4h',
      }),
      ...overrides?.gemini,
    },
    claude: {
      provider: 'claude',
      daily: makePool({
        label: 'Daily Limit',
        subtitle: 'Claude daily pool',
        used: 25,
        limit: 100,
        remaining: 75,
        percentage: 25,
        resetsAtIso: new Date(FIXED_NOW_MS + 45 * 60_000).toISOString(),
        resetsInText: '45m',
      }),
      weekly: makePool({
        label: 'Weekly Limit',
        subtitle: 'Claude weekly pool',
        used: 150,
        limit: 500,
        remaining: 350,
        percentage: 30,
        resetsAtIso: new Date(FIXED_NOW_MS + 2 * 24 * 60 * 60_000).toISOString(),
        resetsInText: '2d',
      }),
      ...overrides?.claude,
    },
  };
}

function renderLimitsCard(overrides: Partial<LimitsCardProps> = {}): string {
  const props: LimitsCardProps = {
    selectedProvider: 'gemini',
    limits: makeLimits(),
    warningThresholdPct: 80,
    onSelectProvider: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(LimitsCard, props));
}

function renderActiveChatCard(
  activeChat: ActiveChatContext | null,
  overrides: Partial<ActiveChatCardProps> = {},
): string {
  const props: ActiveChatCardProps = { activeChat, ...overrides };
  return renderToStaticMarkup(React.createElement(ActiveChatCard, props));
}

function renderHeaderBar(overrides: Partial<HeaderBarProps> = {}): string {
  const props: HeaderBarProps = {
    connectionStatus: 'connected',
    agentStatus: 'idle',
    onRefresh: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(HeaderBar, props));
}

beforeEach(() => {
  vi.stubGlobal('React', React);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LimitsCard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders LIMITS header, accessible tablist with Gemini and Claude tabs, and linked tabpanel', () => {
    const html = renderLimitsCard({ selectedProvider: 'gemini' });

    expect(html).toContain('id="section-limits"');
    expect(html).toContain('>LIMITS</h2>');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Quota provider"');

    expect(html).toMatch(
      /<button[^>]*role="tab"[^>]*id="limits-tab-gemini"[^>]*aria-selected="true"[^>]*aria-controls="limits-tabpanel"[^>]*tabindex="0"[^>]*>Gemini<\/button>/,
    );
    expect(html).toMatch(
      /<button[^>]*role="tab"[^>]*id="limits-tab-claude"[^>]*aria-selected="false"[^>]*aria-controls="limits-tabpanel"[^>]*tabindex="-1"[^>]*>Claude<\/button>/,
    );
    expect(html).toMatch(
      /<div[^>]*role="tabpanel"[^>]*id="limits-tabpanel"[^>]*aria-labelledby="limits-tab-gemini"/,
    );
  });

  it('renders Gemini Daily and Weekly meters with remaining percentages, absolute counts, and countdowns', () => {
    const html = renderLimitsCard({ selectedProvider: 'gemini' });

    expect(html).toContain('Daily Limit');
    expect(html).toContain('Weekly Limit');
    expect(html).toContain('142 / 200');
    expect(html).toContain('71%');
    expect(html).toContain('840 / 1,200');
    expect(html).toContain('70%');
    expect(html).toContain('Resets in 2h 15m');
    expect(html).toContain('Resets in 3d 4h');
    expect(html).toContain('aria-label="Gemini Daily Limit remaining"');
    expect(html).toContain('aria-valuenow="71"');
    expect(html).toContain('aria-label="Gemini Weekly Limit remaining"');
    expect(html).toContain('aria-valuenow="70"');
  });

  it('colors Daily Limit in Sky Cyan (primary-container) and Weekly Limit in Soft Indigo (secondary) when not in warning', () => {
    const html = renderLimitsCard({ selectedProvider: 'gemini' });

    expect(html).toContain(
      '<strong style="color:var(--color-primary-container)">71%</strong>',
    );
    expect(html).toMatch(
      /width:71%;height:100%;border-radius:var\(--radius-full\);background-color:var\(--color-primary-container\)/,
    );

    expect(html).toContain(
      '<strong style="color:var(--color-secondary)">70%</strong>',
    );
    expect(html).toMatch(
      /width:70%;height:100%;border-radius:var\(--radius-full\);background-color:var\(--color-secondary\)/,
    );
  });

  it('uses subtle divider and harmonized translucent provider tab accents', () => {
    const geminiHtml = renderLimitsCard({ selectedProvider: 'gemini' });
    expect(geminiHtml).toMatch(
      /role="separator"[^>]*style="[^"]*background-color:var\(--color-divider-subtle\)/,
    );
    expect(geminiHtml).toMatch(
      /role="tablist"[^>]*style="[^"]*border:1px solid var\(--color-border-subtle\)/,
    );
    expect(geminiHtml).toMatch(
      /id="limits-tab-gemini"[^>]*style="[^"]*background-color:var\(--color-pill-thinking-bg\);color:var\(--color-primary\);[^"]*border:1px solid var\(--color-pill-thinking-border\)/,
    );
    expect(geminiHtml).toMatch(
      /id="limits-tab-claude"[^>]*style="[^"]*background-color:transparent;color:var\(--color-on-surface-variant\);[^"]*border:1px solid transparent/,
    );

    const claudeHtml = renderLimitsCard({ selectedProvider: 'claude' });
    expect(claudeHtml).toMatch(
      /id="limits-tab-claude"[^>]*style="[^"]*background-color:var\(--color-pill-waiting-bg\);color:var\(--color-secondary\);[^"]*border:1px solid var\(--color-pill-waiting-border\)/,
    );
    expect(claudeHtml).toMatch(
      /id="limits-tab-gemini"[^>]*style="[^"]*background-color:transparent;color:var\(--color-on-surface-variant\);[^"]*border:1px solid transparent/,
    );
  });

  it('renders Claude limits and marks Claude tab selected when selectedProvider is claude', () => {
    const html = renderLimitsCard({ selectedProvider: 'claude' });

    expect(html).toMatch(
      /<button[^>]*role="tab"[^>]*id="limits-tab-gemini"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Gemini<\/button>/,
    );
    expect(html).toMatch(
      /<button[^>]*role="tab"[^>]*id="limits-tab-claude"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*>Claude<\/button>/,
    );
    expect(html).toMatch(
      /<div[^>]*role="tabpanel"[^>]*id="limits-tabpanel"[^>]*aria-labelledby="limits-tab-claude"/,
    );

    expect(html).toContain('Claude daily pool');
    expect(html).toContain('Claude weekly pool');
    expect(html).toContain('75 / 100');
    expect(html).toContain('75%');
    expect(html).toContain('350 / 500');
    expect(html).toContain('70%');
    expect(html).toContain('Resets in 45m');
    expect(html).toContain('Resets in 2d');
    expect(html).toContain('aria-label="Claude Daily Limit remaining"');
    expect(html).toContain('aria-label="Claude Weekly Limit remaining"');
  });

  it('omits absolute X / Y counts when hasAbsoluteCounts is false while keeping remaining percentage and progressbar', () => {
    const html = renderLimitsCard({
      selectedProvider: 'gemini',
      limits: makeLimits({
        gemini: {
          daily: makePool({
            label: 'Daily Limit',
            used: 40,
            limit: 200,
            remaining: 160,
            percentage: 20,
            hasAbsoluteCounts: false,
          }),
          weekly: makePool({
            label: 'Weekly Limit',
            used: 360,
            limit: 1200,
            remaining: 840,
            percentage: 30,
            hasAbsoluteCounts: true,
          }),
        },
      }),
    });

    expect(html).not.toContain('160 / 200');
    expect(html).toContain('80%');
    expect(html).toContain('aria-valuenow="80"');
    expect(html).toContain('840 / 1,200');
  });

  it('applies var(--color-error) to percentage text and progress bar fill when remaining drops at or below warning threshold', () => {
    const html = renderLimitsCard({
      selectedProvider: 'gemini',
      warningThresholdPct: 80,
      limits: makeLimits({
        gemini: {
          daily: makePool({
            label: 'Daily Limit',
            used: 170,
            limit: 200,
            remaining: 30,
            percentage: 85,
          }),
          weekly: makePool({
            label: 'Weekly Limit',
            used: 960,
            limit: 1200,
            remaining: 240,
            percentage: 80,
          }),
        },
      }),
    });

    expect(html).toContain(
      '<strong style="color:var(--color-error)">15%</strong>',
    );
    expect(html).toContain(
      '<strong style="color:var(--color-error)">20%</strong>',
    );
    expect(html).toMatch(
      /width:15%;height:100%;border-radius:var\(--radius-full\);background-color:var\(--color-error\)/,
    );
    expect(html).toMatch(
      /width:20%;height:100%;border-radius:var\(--radius-full\);background-color:var\(--color-error\)/,
    );
  });

  it('renders Unavailable without a progress bar when available is false or limit <= 0 with undefined available', () => {
    const html = renderLimitsCard({
      selectedProvider: 'gemini',
      limits: makeLimits({
        gemini: {
          daily: makePool({
            label: 'Daily Limit',
            subtitle: 'Daily quota disabled',
            available: false,
            limit: 200,
            remaining: 200,
            percentage: 0,
          }),
          weekly: makePool({
            label: 'Weekly Limit',
            subtitle: '',
            available: undefined,
            limit: 0,
            remaining: 0,
            percentage: 0,
          }),
        },
      }),
    });

    const unavailableMatches = html.match(/>Unavailable<\/span>/g) ?? [];
    expect(unavailableMatches).toHaveLength(2);
    expect(html).toContain('Daily quota disabled');
    expect(html).toContain('Rolling 7-day pool');
    expect(html).not.toContain('role="progressbar"');
  });

  it('renders Resets now for past resetsAtIso and Reset — for null resetsAtIso with em-dash fallback', () => {
    const html = renderLimitsCard({
      selectedProvider: 'gemini',
      limits: makeLimits({
        gemini: {
          daily: makePool({
            label: 'Daily Limit',
            resetsAtIso: new Date(FIXED_NOW_MS - 60_000).toISOString(),
            resetsInText: 'ignored',
          }),
          weekly: makePool({
            label: 'Weekly Limit',
            resetsAtIso: null,
            resetsInText: '—',
          }),
        },
      }),
    });

    expect(html).toContain('Resets now');
    expect(html).toContain('Reset —');
  });

  it('renders collapse toggle with aria-expanded="true" and omits collapsed summary when expanded', () => {
    const html = renderLimitsCard({ selectedProvider: 'gemini', collapsed: false });

    expect(html).toMatch(
      /<button[^>]*aria-expanded="true"[^>]*aria-controls="section-limits-body"[^>]*aria-label="Collapse LIMITS"/,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('id="limits-tabpanel"');
    expect(html).not.toContain('data-testid="limits-collapsed-summary"');
  });

  it('renders compact D/W summary and hides provider tabs and meters when collapsed', () => {
    const geminiHtml = renderLimitsCard({ selectedProvider: 'gemini', collapsed: true });

    expect(geminiHtml).toMatch(
      /<button[^>]*aria-expanded="false"[^>]*aria-controls="section-limits-body"[^>]*aria-label="Expand LIMITS"/,
    );
    expect(geminiHtml).not.toContain('role="tablist"');
    expect(geminiHtml).not.toContain('id="limits-tabpanel"');
    expect(geminiHtml).not.toContain('role="progressbar"');
    expect(geminiHtml).toContain('data-testid="limits-collapsed-summary"');
    expect(geminiHtml).toContain('class="type-mono-sm tabular-nums"');
    expect(geminiHtml).toContain(
      'D <strong style="color:var(--color-primary-container)">71%</strong>',
    );
    expect(geminiHtml).toContain('<span aria-hidden="true">-</span>');
    expect(geminiHtml).toContain(
      'W <strong style="color:var(--color-secondary)">70%</strong>',
    );

    const claudeHtml = renderLimitsCard({ selectedProvider: 'claude', collapsed: true });
    expect(claudeHtml).toContain(
      'D <strong style="color:var(--color-primary-container)">75%</strong>',
    );
    expect(claudeHtml).toContain(
      'W <strong style="color:var(--color-secondary)">70%</strong>',
    );
  });

  it('applies var(--color-error) in collapsed summary when remaining drops at or below warning threshold', () => {
    const html = renderLimitsCard({
      selectedProvider: 'gemini',
      warningThresholdPct: 80,
      collapsed: true,
      limits: makeLimits({
        gemini: {
          daily: makePool({ percentage: 85 }),
          weekly: makePool({ percentage: 80 }),
        },
      }),
    });

    expect(html).toContain('D <strong style="color:var(--color-error)">15%</strong>');
    expect(html).toContain('W <strong style="color:var(--color-error)">20%</strong>');
  });

  it('renders -- in collapsed summary when Daily or Weekly pool is unavailable', () => {
    const html = renderLimitsCard({
      selectedProvider: 'gemini',
      collapsed: true,
      limits: makeLimits({
        gemini: {
          daily: makePool({ available: false, limit: 200, percentage: 0 }),
          weekly: makePool({ available: undefined, limit: 0, percentage: 0 }),
        },
      }),
    });

    expect(html).toContain(
      'D <strong style="color:var(--color-on-surface-variant)">--</strong>',
    );
    expect(html).toContain(
      'W <strong style="color:var(--color-on-surface-variant)">--</strong>',
    );
  });
});

describe('ActiveChatCard', () => {
  it('renders ACTIVE CHAT header and empty-session message when activeChat is null', () => {
    const html = renderActiveChatCard(null);

    expect(html).toContain('id="section-active-chat"');
    expect(html).toContain('>ACTIVE CHAT</h2>');
    expect(html).toContain('No active chat session');
    expect(html).not.toContain('role="progressbar"');
  });

  it('renders Context, compact token count, 1-decimal percentage, and progressbar when activeChat is provided', () => {
    const html = renderActiveChatCard({
      usedTokens: 32_900,
      maxTokens: 512_000,
      percentage: 6.4,
      formattedUsage: '32.9k/512k',
    });

    expect(html).toContain('>ACTIVE CHAT</h2>');
    expect(html).toContain('>Context</span>');
    expect(html).toContain('<span>32.9k/512k</span>');
    expect(html).toContain('<strong style="color:var(--color-tertiary)">6.4%</strong>');
    expect(html).toMatch(
      /role="progressbar"[^>]*aria-label="Active chat context usage"[^>]*aria-valuemin="0"[^>]*aria-valuemax="100"[^>]*aria-valuenow="6"/,
    );
    expect(html).toContain('background-color:var(--color-tertiary)');
  });

  it('falls back to formattedUsage and percentage when maxTokens <= 0', () => {
    const html = renderActiveChatCard({
      usedTokens: 12_000,
      maxTokens: 0,
      percentage: 42.5,
      formattedUsage: '12k / unknown',
    });

    expect(html).toContain('<span>12k / unknown</span>');
    expect(html).toContain('<strong style="color:var(--color-tertiary)">42.5%</strong>');
    expect(html).toContain('aria-valuenow="43"');
  });

  it('clamps out-of-range token counts above maxTokens to 100% and aria-valuenow="100"', () => {
    const html = renderActiveChatCard({
      usedTokens: 600_000,
      maxTokens: 512_000,
      percentage: 117.2,
      formattedUsage: '600k/512k',
    });

    expect(html).toContain('<span>600k/512k</span>');
    expect(html).toContain('<strong style="color:var(--color-tertiary)">100.0%</strong>');
    expect(html).toContain('aria-valuenow="100"');
    expect(html).toContain('width:100%');
  });

  it('adds flex-shrink:0 on the outer wrapper in both expanded and collapsed states', () => {
    const emptyExpanded = renderActiveChatCard(null);
    const emptyCollapsed = renderActiveChatCard(null, { collapsed: true });
    const populatedCollapsed = renderActiveChatCard(
      {
        usedTokens: 194_840,
        maxTokens: 512_000,
        percentage: 38.1,
        formattedUsage: '194.8k/512k',
      },
      { collapsed: true },
    );

    expect(emptyExpanded).toMatch(/^<div style="min-width:0;flex-shrink:0">/);
    expect(emptyCollapsed).toMatch(/^<div style="min-width:0;flex-shrink:0">/);
    expect(populatedCollapsed).toMatch(/^<div style="min-width:0;flex-shrink:0">/);
  });

  it('uses History icon on Switch active chat button distinct from SectionCard collapse chevron', () => {
    const html = renderActiveChatCard(
      {
        cascadeId: 'chat-1',
        usedTokens: 100_000,
        maxTokens: 512_000,
        percentage: 19.5,
        formattedUsage: '100k/512k',
      },
      {
        recentChats: [
          {
            cascadeId: 'chat-1',
            title: 'Current chat',
            status: 'idle',
            updatedAt: FIXED_NOW_MS,
            matchesWorkspace: true,
          },
        ],
      },
    );

    const switchButtonMatch = html.match(
      /<button[^>]*aria-label="Switch active chat"[^>]*>[\s\S]*?<\/button>/,
    );
    expect(switchButtonMatch).not.toBeNull();
    expect(switchButtonMatch?.[0]).toContain('lucide-history');
    expect(switchButtonMatch?.[0]).not.toContain('lucide-chevron-down');
    expect(html).toMatch(
      /<button[^>]*aria-expanded="true"[^>]*aria-controls="section-active-chat-body"[^>]*aria-label="Collapse ACTIVE CHAT"[^>]*>(?:(?!<\/button>)[\s\S])*lucide-chevron-down(?:(?!<\/button>)[\s\S])*<\/button>/,
    );
  });

  it('renders context usage and stacked model label in header when collapsed', () => {
    const expandedHtml = renderActiveChatCard({
      usedTokens: 194_840,
      maxTokens: 512_000,
      percentage: 38.1,
      formattedUsage: '194.8k/512k',
      modelLabel: 'Gemini 3.1 Pro (High)',
    });
    expect(expandedHtml).not.toContain('data-testid="active-chat-collapsed-summary"');

    const collapsedHtml = renderActiveChatCard(
      {
        usedTokens: 194_840,
        maxTokens: 512_000,
        percentage: 38.1,
        formattedUsage: '194.8k/512k',
        modelLabel: 'Gemini 3.1 Pro (High)',
      },
      { collapsed: true },
    );

    expect(collapsedHtml).toMatch(
      /<button[^>]*aria-expanded="false"[^>]*aria-controls="section-active-chat-body"[^>]*aria-label="Expand ACTIVE CHAT"/,
    );
    expect(collapsedHtml).not.toContain('role="progressbar"');
    expect(collapsedHtml).not.toContain('>Context</span>');
    expect(collapsedHtml).toContain('data-testid="active-chat-collapsed-summary"');
    expect(collapsedHtml).toContain('class="type-mono-sm tabular-nums"');
    expect(collapsedHtml).toContain('<span>194.8k/512k</span>');
    expect(collapsedHtml).toContain(
      '<strong style="color:var(--color-tertiary)">38.1%</strong>',
    );
    expect(collapsedHtml).toMatch(
      /<span[^>]*data-testid="active-chat-collapsed-model"[^>]*class="type-label-md"[^>]*title="Gemini 3\.1 Pro \(High\)"[^>]*style="[^"]*color:var\(--color-on-surface-variant\)[^"]*overflow:hidden;text-overflow:ellipsis;white-space:nowrap[^"]*">Gemini 3\.1 Pro \(High\)<\/span>/,
    );
  });

  it('omits collapsed summary when activeChat is null and omits 0.0% when token metrics are unavailable', () => {
    const nullCollapsedHtml = renderActiveChatCard(null, { collapsed: true });
    expect(nullCollapsedHtml).toMatch(/aria-expanded="false"/);
    expect(nullCollapsedHtml).not.toContain('No active chat session');
    expect(nullCollapsedHtml).not.toContain('data-testid="active-chat-collapsed-summary"');
    expect(nullCollapsedHtml).not.toContain('data-testid="active-chat-collapsed-model"');

    const modelOnlyCollapsedHtml = renderActiveChatCard(
      {
        usedTokens: 0,
        maxTokens: 0,
        percentage: 0,
        formattedUsage: '—',
        modelLabel: 'Claude Sonnet 4.5',
      },
      { collapsed: true },
    );
    expect(modelOnlyCollapsedHtml).toContain('data-testid="active-chat-collapsed-summary"');
    expect(modelOnlyCollapsedHtml).not.toContain('0.0%');
    expect(modelOnlyCollapsedHtml).toContain('data-testid="active-chat-collapsed-model"');
    expect(modelOnlyCollapsedHtml).toContain('Claude Sonnet 4.5');

    const emptyMetricsCollapsedHtml = renderActiveChatCard(
      {
        usedTokens: 0,
        maxTokens: 0,
        percentage: 0,
        formattedUsage: '—',
      },
      { collapsed: true },
    );
    expect(emptyMetricsCollapsedHtml).not.toContain('0.0%');
    expect(emptyMetricsCollapsedHtml).not.toContain('data-testid="active-chat-collapsed-summary"');
  });
});

describe('HeaderBar', () => {
  it('renders seamless dark header surface, neutral charcoal ai badge, title, status pill, and action buttons', () => {
    const html = renderHeaderBar();

    expect(html).toMatch(
      /<header[^>]*style="[^"]*border-bottom:1px solid var\(--color-border-subtle\);background-color:var\(--color-surface\)/,
    );
    expect(html).toMatch(
      /<span[^>]*class="type-mono-sm"[^>]*style="[^"]*background-color:var\(--color-surface-container-high\);color:var\(--color-on-surface\);border:1px solid var\(--color-border-subtle\)[^"]*">ai<\/span>/,
    );
    expect(html).toContain('AIStatus');
    expect(html).toContain('Listening');
    expect(html).toContain('aria-label="Refresh telemetry"');
    expect(html).toContain('aria-label="Open settings"');
  });
});
