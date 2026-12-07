const BASE_TIMESTAMP_MS = Date.UTC(2026, 11, 8, 10, 42, 15);
const BASE_ISO = new Date(BASE_TIMESTAMP_MS).toISOString();

function atOffsetSeconds(offsetSeconds) {
  return BASE_TIMESTAMP_MS + offsetSeconds * 1000;
}

function createLimits() {
  return {
    gemini: {
      provider: 'gemini',
      daily: {
        label: 'Daily Limit',
        subtitle: 'Remaining requests',
        used: 32,
        limit: 100,
        remaining: 68,
        percentage: 32,
        resetsAtIso: null,
        resetsInText: '4h 12m',
        available: true,
        hasAbsoluteCounts: false,
      },
      weekly: {
        label: 'Weekly Limit',
        subtitle: 'Rolling 7-day pool',
        used: 23,
        limit: 100,
        remaining: 77,
        percentage: 23,
        resetsAtIso: null,
        resetsInText: '3d 14h',
        available: true,
        hasAbsoluteCounts: false,
      },
    },
    claude: {
      provider: 'claude',
      daily: {
        label: 'Daily Limit',
        subtitle: 'Remaining requests',
        used: 16,
        limit: 100,
        remaining: 84,
        percentage: 16,
        resetsAtIso: null,
        resetsInText: '5h 20m',
        available: true,
        hasAbsoluteCounts: false,
      },
      weekly: {
        label: 'Weekly Limit',
        subtitle: 'Rolling 7-day pool',
        used: 9,
        limit: 100,
        remaining: 91,
        percentage: 9,
        resetsAtIso: null,
        resetsInText: '5d 6h',
        available: true,
        hasAbsoluteCounts: false,
      },
    },
  };
}

function createSettings(overrides = {}) {
  return {
    desktopNotifications: true,
    soundAlerts: true,
    soundPreset: 'chime-subtle',
    soundPresetInput: 'ping-crisp',
    soundVolumePct: 100,
    soundVolumeBoost: false,
    notificationChannel: 'both',
    nativeNotificationsOnlyWhenUnfocused: true,
    notifyOnTaskComplete: true,
    disableFinishAlertOnSubagents: false,
    activityCurrentWorkspaceOnly: true,
    notifyOnLowQuota: true,
    quotaWarningThreshold: 20,
    quotaCriticalThreshold: 10,
    pollingIntervalSec: 30,
    quotaWarningThresholdPct: 80,
    themeMode: 'dark',
    statusBarShowConnection: true,
    statusBarShowActivity: true,
    statusBarShowContext: true,
    statusBarShowQuota: true,
    statusBarShowWorkspace: true,
    ...overrides,
  };
}

function createRecentChats() {
  return [
    {
      cascadeId: 'cascade-root-01',
      title: 'Implement floating window & screenshot pipeline',
      status: 'idle',
      updatedAt: atOffsetSeconds(-30),
      matchesWorkspace: true,
    },
    {
      cascadeId: 'cascade-root-02',
      title: 'Add collapsible summary headers for Limits & Chat',
      status: 'idle',
      updatedAt: atOffsetSeconds(-1840),
      matchesWorkspace: true,
    },
    {
      cascadeId: 'cascade-root-03',
      title: 'Verify status bar toggles and alert threshold sync',
      status: 'idle',
      updatedAt: atOffsetSeconds(-5420),
      matchesWorkspace: true,
    },
  ];
}

function createCollapsedMdPreview() {
  return {
    status: 'ready',
    fileName: 'README.md',
    relativePath: 'README.md',
    mode: 'markdown',
    content: '# AIStatus for Antigravity\n\nLive telemetry companion for Antigravity.\n',
    resolvedImageMap: {},
    collapsed: true,
    scrollTop: 0,
    lastUpdatedIso: BASE_ISO,
  };
}

const RICH_MD_PREVIEW_CONTENT = `# AIStatus for Antigravity

Compact dark-mode telemetry sidebar for Antigravity sessions, quotas, and live activity.

## Release Checklist

- [x] Floating Always-on-Top window with \`Pin\` toggle
- [x] Collapsible \`LIMITS\` & \`ACTIVE CHAT\` summaries
- [x] Automated \`@2x\` screenshot pipeline
- [ ] Publish \`v0.1.18\` to Open VSX

## Command Reference

| Surface | Entry Point |
| --- | --- |
| Floating Window | \`aiStatus.openFloatingWindow\` |
| MD Previewer | \`aiStatus.pinPreviewFile\` |
| Settings | \`aiStatus.openSettings\` |

Edit \`README.md\` directly and preview updates with scroll preservation.
`;

function createRichMdPreview() {
  return {
    status: 'ready',
    fileName: 'README.md',
    relativePath: 'README.md',
    mode: 'markdown',
    content: RICH_MD_PREVIEW_CONTENT,
    resolvedImageMap: {},
    collapsed: false,
    scrollTop: 0,
    lastUpdatedIso: BASE_ISO,
  };
}

function createBaseState(overrides = {}) {
  const {
    settingsOverrides,
    activeChatOverrides,
    mdPreviewOverrides,
    ...restOverrides
  } = overrides;

  return {
    workspaceName: 'aistatus-for-antigravity',
    connectionStatus: 'connected',
    connectionMessage: 'Connected to Antigravity language server',
    agentStatus: 'idle',
    selectedProvider: 'gemini',
    limits: createLimits(),
    activeChat: {
      usedTokens: 194848,
      maxTokens: 512000,
      percentage: 38.1,
      formattedUsage: '194.8k/512k',
      title: 'Implement floating window & screenshot pipeline',
      modelLabel: 'Gemini 4 Pro (High)',
      updatedAt: atOffsetSeconds(-5),
      cascadeId: 'cascade-root-01',
      matchesWorkspace: true,
      ...activeChatOverrides,
    },
    recentChats: createRecentChats(),
    pinnedCascadeId: null,
    activities: [
      {
        id: 'act-01',
        kind: 'completed',
        message: 'Passed vitest suite (342 tests)',
        timestamp: atOffsetSeconds(-8),
        cascadeId: 'cascade-root-01',
        matchesWorkspace: true,
      },
      {
        id: 'act-02',
        kind: 'completed',
        message: 'Built extension & webview bundle',
        timestamp: atOffsetSeconds(-24),
        cascadeId: 'cascade-root-01',
        matchesWorkspace: true,
      },
      {
        id: 'act-03',
        kind: 'completed',
        message: 'Updated src/webview/App.tsx',
        timestamp: atOffsetSeconds(-51),
        cascadeId: 'cascade-root-01',
        matchesWorkspace: true,
      },
      {
        id: 'act-04',
        kind: 'info',
        message: 'Read src/shared/protocol.ts',
        timestamp: atOffsetSeconds(-78),
        cascadeId: 'cascade-root-01',
        matchesWorkspace: true,
      },
      {
        id: 'act-05',
        kind: 'connection',
        message: 'Connected to Antigravity language server',
        timestamp: atOffsetSeconds(-140),
        cascadeId: 'cascade-root-01',
        matchesWorkspace: true,
      },
    ],
    subagents: [],
    settings: createSettings(settingsOverrides),
    mdPreview: {
      ...createCollapsedMdPreview(),
      ...mdPreviewOverrides,
    },
    lastUpdatedIso: BASE_ISO,
    ...restOverrides,
  };
}

export const SCREENSHOT_SCENARIOS = [
  {
    id: 'dashboard-overview',
    filename: 'dashboard-overview.png',
    viewport: { width: 340, height: 860 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      alertsCollapsed: true,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      activityFeedHeight: 180,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState(),
      },
    ],
    postActions: [],
  },
  {
    id: 'dashboard-live-activity',
    filename: 'dashboard-live-activity.png',
    viewport: { width: 340, height: 860 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      alertsCollapsed: true,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      activityFeedHeight: 180,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState({
          agentStatus: 'thinking',
          activeChatOverrides: {
            usedTokens: 218400,
            maxTokens: 512000,
            percentage: 42.7,
            formattedUsage: '218.4k/512k',
            updatedAt: atOffsetSeconds(-1),
          },
          recentChats: [
            {
              cascadeId: 'cascade-root-01',
              title: 'Implement floating window & screenshot pipeline',
              status: 'thinking',
              updatedAt: atOffsetSeconds(-1),
              matchesWorkspace: true,
            },
            ...createRecentChats().slice(1),
          ],
          activities: [
            {
              id: 'act-live-01',
              kind: 'thinking',
              message: 'Running npm run screenshots -- --only=dashboard-overview',
              timestamp: atOffsetSeconds(-1),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-live-02',
              kind: 'completed',
              message: 'Generated scripts/screenshot-fixtures.mjs',
              timestamp: atOffsetSeconds(-14),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-live-03',
              kind: 'completed',
              message: 'Read src/webview/components/LimitsCard.tsx',
              timestamp: atOffsetSeconds(-32),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-live-04',
              kind: 'info',
              message: 'Read src/webview/App.tsx',
              timestamp: atOffsetSeconds(-55),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-live-05',
              kind: 'connection',
              message: 'Connected to Antigravity language server',
              timestamp: atOffsetSeconds(-140),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
          ],
        }),
      },
    ],
    postActions: [],
  },
  {
    id: 'dashboard-subagents',
    filename: 'dashboard-subagents.png',
    viewport: { width: 340, height: 920 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      alertsCollapsed: true,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      activityFeedHeight: 120,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState({
          agentStatus: 'thinking',
          activeChatOverrides: {
            usedTokens: 241200,
            maxTokens: 512000,
            percentage: 47.1,
            formattedUsage: '241.2k/512k',
            title: 'Coordinate Phase 22 screenshot pipeline',
            updatedAt: atOffsetSeconds(-2),
          },
          recentChats: [
            {
              cascadeId: 'cascade-root-01',
              title: 'Coordinate Phase 22 screenshot pipeline',
              status: 'thinking',
              updatedAt: atOffsetSeconds(-2),
              matchesWorkspace: true,
            },
            ...createRecentChats().slice(1),
          ],
          activities: [
            {
              id: 'act-sub-root-01',
              kind: 'thinking',
              message: 'Coordinating 3 parallel subagent tasks',
              timestamp: atOffsetSeconds(-2),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-sub-root-02',
              kind: 'completed',
              message: 'Published shared scenario contract',
              timestamp: atOffsetSeconds(-35),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-sub-root-03',
              kind: 'info',
              message: 'Read src/shared/protocol.ts',
              timestamp: atOffsetSeconds(-64),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
          ],
          subagents: [
            {
              id: 'subagent-fixtures',
              cascadeId: 'cascade-sub-01',
              parentCascadeId: 'cascade-root-01',
              role: 'Fixture Author',
              title: 'Scenario payloads & layout state',
              modelLabel: 'Gemini 4 Pro',
              status: 'thinking',
              currentStep: 'Writing 9 deterministic scenario fixtures',
              updatedAt: atOffsetSeconds(-4),
              matchesWorkspace: true,
              activities: [
                {
                  id: 'sub1-act-1',
                  kind: 'thinking',
                  message: 'Writing 9 deterministic scenario fixtures',
                  timestamp: atOffsetSeconds(-4),
                  cascadeId: 'cascade-sub-01',
                  matchesWorkspace: true,
                },
                {
                  id: 'sub1-act-2',
                  kind: 'completed',
                  message: 'Read src/webview/components/LimitsCard.tsx',
                  timestamp: atOffsetSeconds(-28),
                  cascadeId: 'cascade-sub-01',
                  matchesWorkspace: true,
                },
              ],
            },
            {
              id: 'subagent-runner',
              cascadeId: 'cascade-sub-02',
              parentCascadeId: 'cascade-root-01',
              role: 'Runner Author',
              title: 'Playwright @2x capture script',
              modelLabel: 'Claude 4.5 Sonnet',
              status: 'thinking',
              currentStep: 'Configuring loopback HTTP server & DPR 2',
              updatedAt: atOffsetSeconds(-11),
              matchesWorkspace: true,
              activities: [
                {
                  id: 'sub2-act-1',
                  kind: 'thinking',
                  message: 'Configuring loopback HTTP server & DPR 2',
                  timestamp: atOffsetSeconds(-11),
                  cascadeId: 'cascade-sub-02',
                  matchesWorkspace: true,
                },
              ],
            },
            {
              id: 'subagent-tests',
              cascadeId: 'cascade-sub-03',
              parentCascadeId: 'cascade-root-01',
              role: 'Test Author',
              title: 'Protocol & README asset validation',
              modelLabel: 'Gemini 4 Flash',
              status: 'thinking',
              currentStep: 'Verifying HostToWebviewMessage guards',
              updatedAt: atOffsetSeconds(-19),
              matchesWorkspace: true,
              activities: [
                {
                  id: 'sub3-act-1',
                  kind: 'thinking',
                  message: 'Verifying HostToWebviewMessage guards',
                  timestamp: atOffsetSeconds(-19),
                  cascadeId: 'cascade-sub-03',
                  matchesWorkspace: true,
                },
              ],
            },
          ],
        }),
      },
    ],
    postActions: [],
  },
  {
    id: 'dashboard-needs-input',
    filename: 'dashboard-needs-input.png',
    viewport: { width: 340, height: 860 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      alertsCollapsed: true,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      activityFeedHeight: 160,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState({
          agentStatus: 'waiting_for_input',
          recentChats: [
            {
              cascadeId: 'cascade-root-01',
              title: 'Implement floating window & screenshot pipeline',
              status: 'waiting_for_input',
              updatedAt: atOffsetSeconds(-3),
              matchesWorkspace: true,
            },
            ...createRecentChats().slice(1),
          ],
          activities: [
            {
              id: 'act-wait-01',
              kind: 'warning',
              message: 'Approve running npm run screenshots',
              timestamp: atOffsetSeconds(-3),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-wait-02',
              kind: 'completed',
              message: 'Built dist/webview bundle cleanly',
              timestamp: atOffsetSeconds(-22),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-wait-03',
              kind: 'completed',
              message: 'Validated all 9 fixture payloads',
              timestamp: atOffsetSeconds(-45),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-wait-04',
              kind: 'info',
              message: 'Read package.json',
              timestamp: atOffsetSeconds(-80),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
          ],
        }),
      },
    ],
    postActions: [],
  },
  {
    id: 'dashboard-collapsed-cards',
    filename: 'dashboard-collapsed-cards.png',
    viewport: { width: 340, height: 730 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      limitsCollapsed: true,
      activeChatCollapsed: true,
      alertsCollapsed: true,
      activityFeedHeight: 240,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState({
          activities: [
            {
              id: 'act-col-01',
              kind: 'completed',
              message: 'Passed vitest suite (342 tests)',
              timestamp: atOffsetSeconds(-8),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-col-02',
              kind: 'completed',
              message: 'Persisted collapsed card layout state',
              timestamp: atOffsetSeconds(-26),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-col-03',
              kind: 'completed',
              message: 'Updated src/webview/components/LimitsCard.tsx',
              timestamp: atOffsetSeconds(-49),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-col-04',
              kind: 'completed',
              message: 'Updated src/webview/components/ActiveChatCard.tsx',
              timestamp: atOffsetSeconds(-72),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-col-05',
              kind: 'info',
              message: 'Read src/webview/utils/layoutPersistence.ts',
              timestamp: atOffsetSeconds(-98),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-col-06',
              kind: 'connection',
              message: 'Connected to Antigravity language server',
              timestamp: atOffsetSeconds(-140),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
          ],
        }),
      },
    ],
    postActions: [],
  },
  {
    id: 'floating-window',
    filename: 'floating-window.png',
    viewport: { width: 340, height: 860 },
    windowMode: 'floating',
    persistedState: {
      selectedProvider: 'gemini',
      alertsCollapsed: true,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      activityFeedHeight: 180,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'floating', alwaysOnTop: true },
      },
      {
        type: 'state:update',
        payload: createBaseState({
          activities: [
            {
              id: 'act-flt-01',
              kind: 'completed',
              message: 'Synced floating window always-on-top state',
              timestamp: atOffsetSeconds(-6),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-flt-02',
              kind: 'completed',
              message: 'Passed vitest suite (342 tests)',
              timestamp: atOffsetSeconds(-21),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-flt-03',
              kind: 'completed',
              message: 'Updated src/webview/components/HeaderBar.tsx',
              timestamp: atOffsetSeconds(-44),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-flt-04',
              kind: 'info',
              message: 'Read src/extension/floatingWindowManager.ts',
              timestamp: atOffsetSeconds(-73),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-flt-05',
              kind: 'connection',
              message: 'Connected to Antigravity language server',
              timestamp: atOffsetSeconds(-140),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
          ],
        }),
      },
    ],
    postActions: [],
  },
  {
    id: 'md-previewer',
    filename: 'md-previewer.png',
    viewport: { width: 340, height: 1000 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      limitsCollapsed: true,
      activeChatCollapsed: true,
      alertsCollapsed: true,
      activityFeedHeight: 100,
      mdPreviewHeight: 360,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState({
          mdPreview: createRichMdPreview(),
          activities: [
            {
              id: 'act-md-01',
              kind: 'completed',
              message: 'Pinned README.md in MD Previewer',
              timestamp: atOffsetSeconds(-9),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-md-02',
              kind: 'info',
              message: 'Watched README.md for live reload',
              timestamp: atOffsetSeconds(-30),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
          ],
        }),
      },
    ],
    postActions: [],
  },
  {
    id: 'alerts-sound',
    filename: 'alerts-sound.png',
    viewport: { width: 340, height: 830 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      alertsCollapsed: false,
      limitsCollapsed: true,
      activeChatCollapsed: true,
      activityFeedHeight: 130,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState({
          settingsOverrides: {
            desktopNotifications: true,
            soundAlerts: true,
            soundVolumeBoost: true,
            soundVolumePct: 180,
            soundPreset: 'chime-subtle',
            soundPresetInput: 'ping-crisp',
          },
          activities: [
            {
              id: 'act-alt-01',
              kind: 'completed',
              message: 'Tested Chime (Subtle) sound alert',
              timestamp: atOffsetSeconds(-7),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
            {
              id: 'act-alt-02',
              kind: 'info',
              message: 'Boosted sound alert volume to 180%',
              timestamp: atOffsetSeconds(-29),
              cascadeId: 'cascade-root-01',
              matchesWorkspace: true,
            },
          ],
        }),
      },
    ],
    postActions: [],
  },
  {
    id: 'settings-view',
    filename: 'settings-view.png',
    viewport: { width: 340, height: 1280 },
    windowMode: 'sidebar',
    persistedState: {
      selectedProvider: 'gemini',
      alertsCollapsed: true,
      limitsCollapsed: false,
      activeChatCollapsed: false,
      activityFeedHeight: 180,
    },
    messages: [
      {
        type: 'window:context',
        payload: { mode: 'sidebar', alwaysOnTop: false },
      },
      {
        type: 'state:update',
        payload: createBaseState(),
      },
      {
        type: 'ui:openSettings',
      },
    ],
    postActions: [],
  },
];

export const SCENARIO_IDS = SCREENSHOT_SCENARIOS.map((scenario) => scenario.id);
