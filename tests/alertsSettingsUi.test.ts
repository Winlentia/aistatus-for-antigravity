import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNEL_LABELS,
  SOUND_PRESETS,
  SOUND_PRESET_LABELS,
  createDefaultAlertSettings,
  type AlertSettings,
} from '../src/shared/types';

const settingsHookRuntime = vi.hoisted(() => {
  interface HookCell {
    state?: unknown;
    effectDeps?: readonly unknown[];
    cleanup?: (() => void) | void;
    id?: string;
  }

  let active = false;
  let instancePath = 'root';
  let hookIndex = 0;
  let idCounter = 0;
  const store = new Map<string, HookCell[]>();

  function nextCell(): HookCell {
    let cells = store.get(instancePath);
    if (!cells) {
      cells = [];
      store.set(instancePath, cells);
    }
    let cell = cells[hookIndex];
    if (!cell) {
      cell = {};
      cells[hookIndex] = cell;
    }
    hookIndex += 1;
    return cell;
  }

  return {
    isActive: () => active,
    beginSession() {
      active = true;
      store.clear();
      idCounter = 0;
    },
    endSession() {
      for (const cells of store.values()) {
        for (const cell of cells) {
          if (typeof cell.cleanup === 'function') {
            cell.cleanup();
          }
        }
      }
      store.clear();
      active = false;
    },
    enterInstance<T>(path: string, fn: () => T): T {
      const prevPath = instancePath;
      const prevIdx = hookIndex;
      instancePath = path;
      hookIndex = 0;
      try {
        return fn();
      } finally {
        instancePath = prevPath;
        hookIndex = prevIdx;
      }
    },
    useState<S>(initial: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
      const cell = nextCell();
      if (!('state' in cell)) {
        cell.state = typeof initial === 'function' ? (initial as () => S)() : initial;
      }
      const setState = (next: S | ((prev: S) => S)): void => {
        cell.state =
          typeof next === 'function' ? (next as (prev: S) => S)(cell.state as S) : next;
      };
      return [cell.state as S, setState];
    },
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
      const cell = nextCell();
      const prevDeps = cell.effectDeps;
      const changed =
        prevDeps === undefined ||
        deps === undefined ||
        deps.length !== prevDeps.length ||
        deps.some((dep, idx) => !Object.is(dep, prevDeps[idx]));
      if (changed) {
        if (typeof cell.cleanup === 'function') {
          cell.cleanup();
        }
        cell.effectDeps = deps;
        cell.cleanup = effect();
      }
    },
    useRef<T>(initialValue: T): { current: T } {
      const cell = nextCell();
      if (!('state' in cell)) {
        cell.state = { current: initialValue };
      }
      return cell.state as { current: T };
    },
    useId(): string {
      const cell = nextCell();
      if (!cell.id) {
        idCounter += 1;
        cell.id = `:settings-id-${idCounter}:`;
      }
      return cell.id;
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: ((initial: unknown) =>
      settingsHookRuntime.isActive()
        ? settingsHookRuntime.useState(initial)
        : actual.useState(initial)) as typeof actual.useState,
    useEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) =>
      settingsHookRuntime.isActive()
        ? settingsHookRuntime.useEffect(effect, deps)
        : actual.useEffect(effect, deps)) as typeof actual.useEffect,
    useRef: ((initialValue: unknown) =>
      settingsHookRuntime.isActive()
        ? settingsHookRuntime.useRef(initialValue)
        : actual.useRef(initialValue)) as typeof actual.useRef,
    useId: (() =>
      settingsHookRuntime.isActive()
        ? settingsHookRuntime.useId()
        : actual.useId()) as typeof actual.useId,
  };
});
import { isWebviewToHostMessage } from '../src/shared/protocol';

vi.mock('vscode', () => ({
  workspace: {
    getConfiguration: vi.fn(() => ({
      get: vi.fn(),
      inspect: vi.fn(),
      update: vi.fn(),
    })),
    onDidChangeConfiguration: vi.fn(() => ({ dispose: vi.fn() })),
  },
  ConfigurationTarget: {
    Global: 1,
    Workspace: 2,
    WorkspaceFolder: 3,
  },
}));

import { normalizeExtensionSettings } from '../src/extension/services/settingsService';
import {
  AlertsSoundCard,
  type AlertsSoundCardProps,
} from '../src/webview/components/AlertsSoundCard';
import {
  SettingsView,
  type SettingsViewProps,
} from '../src/webview/components/SettingsView';
import {
  ToggleSwitch,
  type ToggleSwitchProps,
} from '../src/webview/components/ui/ToggleSwitch';

function renderToggle(overrides: Partial<ToggleSwitchProps> = {}): string {
  const props: ToggleSwitchProps = {
    checked: false,
    onChange: () => {},
    ariaLabel: 'Sample toggle',
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(ToggleSwitch, props));
}

function renderAlertsSoundCard(
  settingsOverrides: Partial<AlertSettings> = {},
  propOverrides: Partial<Omit<AlertsSoundCardProps, 'settings'>> = {},
): string {
  const props: AlertsSoundCardProps = {
    settings: createDefaultAlertSettings(settingsOverrides),
    collapsed: false,
    onUpdateSettings: () => {},
    onTestSound: () => {},
    ...propOverrides,
  };
  return renderToStaticMarkup(React.createElement(AlertsSoundCard, props));
}

function renderSettingsView(
  settingsOverrides: Partial<AlertSettings> = {},
  propOverrides: Partial<Omit<SettingsViewProps, 'settings'>> = {},
): string {
  const props: SettingsViewProps = {
    settings: createDefaultAlertSettings(settingsOverrides),
    onUpdateSettings: () => {},
    onClose: () => {},
    onOpenVscodeSettings: () => {},
    ...propOverrides,
  };
  return renderToStaticMarkup(React.createElement(SettingsView, props));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function expandNode(node: React.ReactNode, path = '0'): React.ReactNode {
  if (
    node === null ||
    node === undefined ||
    typeof node === 'boolean' ||
    typeof node === 'string' ||
    typeof node === 'number'
  ) {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((child, idx) => expandNode(child, `${path}.${idx}`));
  }
  if (React.isValidElement(node)) {
    const element = node as React.ReactElement<{ children?: React.ReactNode }>;
    if (typeof element.type === 'function') {
      const rendered = settingsHookRuntime.enterInstance(path, () =>
        (element.type as (props: unknown) => React.ReactNode)(element.props),
      );
      return expandNode(rendered, `${path}.c`);
    }
    const nextChildren = expandNode(element.props.children, `${path}.k`);
    return React.cloneElement(element, undefined, nextChildren);
  }
  return node;
}

function findElement(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findElement(child, predicate);
      if (match) {
        return match;
      }
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) {
      return el;
    }
    return findElement(el.props.children as React.ReactNode, predicate);
  }
  return null;
}

function findSwitch(
  node: React.ReactNode,
  ariaLabel: string,
): React.ReactElement<Record<string, unknown>> | null {
  return findElement(
    node,
    (el) =>
      el.type === 'button' &&
      el.props.role === 'switch' &&
      el.props['aria-label'] === ariaLabel,
  );
}

function findButton(
  node: React.ReactNode,
  ariaLabel: string,
): React.ReactElement<Record<string, unknown>> | null {
  return findElement(
    node,
    (el) => el.type === 'button' && el.props['aria-label'] === ariaLabel,
  );
}

function extractText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join('');
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<{ children?: React.ReactNode }>;
    return extractText(el.props.children);
  }
  return '';
}

beforeEach(() => {
  vi.stubGlobal('React', React);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ToggleSwitch', () => {
  it('renders role="switch", aria-checked, aria-label, and id for checked and unchecked states', () => {
    const checkedHtml = renderToggle({
      id: 'toggle-checked',
      checked: true,
      ariaLabel: 'Enable notifications',
    });

    expect(checkedHtml).toContain('role="switch"');
    expect(checkedHtml).toContain('aria-checked="true"');
    expect(checkedHtml).toContain('aria-label="Enable notifications"');
    expect(checkedHtml).toContain('id="toggle-checked"');
    expect(checkedHtml).not.toContain(' disabled');

    const uncheckedHtml = renderToggle({
      id: 'toggle-unchecked',
      checked: false,
      ariaLabel: 'Disable notifications',
    });

    expect(uncheckedHtml).toContain('role="switch"');
    expect(uncheckedHtml).toContain('aria-checked="false"');
    expect(uncheckedHtml).toContain('aria-label="Disable notifications"');
    expect(uncheckedHtml).toContain('id="toggle-unchecked"');
  });

  it('renders disabled attribute when disabled is true', () => {
    const disabledHtml = renderToggle({
      id: 'toggle-disabled',
      checked: true,
      disabled: true,
      ariaLabel: 'Disabled toggle',
    });

    expect(disabledHtml).toContain('role="switch"');
    expect(disabledHtml).toContain('aria-checked="true"');
    expect(disabledHtml).toContain('disabled=""');
    expect(disabledHtml).toContain('cursor:not-allowed');
  });
});

describe('AlertsSoundCard', () => {
  it('defaults to collapsed when collapsed prop is omitted', () => {
    const html = renderAlertsSoundCard({}, { collapsed: undefined });

    expect(html).toContain('id="section-alerts"');
    expect(html).toContain('>ALERTS &amp; SOUND</h2>');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Expand ALERTS &amp; SOUND"');
    expect(html).not.toContain('id="section-alerts-body"');
    expect(html).not.toContain('>Desktop Notifications</span>');
    expect(html).not.toContain('>Sound Alerts</span>');
  });

  it('renders collapsible ALERTS & SOUND section and switch states for Desktop Notifications and Sound Alerts', () => {
    const html = renderAlertsSoundCard({
      desktopNotifications: true,
      soundAlerts: false,
    });

    expect(html).toContain('id="section-alerts"');
    expect(html).toContain('>ALERTS &amp; SOUND</h2>');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-controls="section-alerts-body"');
    expect(html).toContain('aria-label="Collapse ALERTS &amp; SOUND"');

    expect(html).toContain('>Desktop Notifications</span>');
    expect(html).toContain('>Sound Alerts</span>');

    expect(html).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Desktop Notifications"/,
    );
    expect(html).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Sound Alerts"/,
    );

    const flippedHtml = renderAlertsSoundCard({
      desktopNotifications: false,
      soundAlerts: true,
    });

    expect(flippedHtml).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Desktop Notifications"/,
    );
    expect(flippedHtml).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Sound Alerts"/,
    );
  });

  it('renders Finished and Needs Input sound preset selects with all 4 presets and independent selected states', () => {
    for (const activePreset of SOUND_PRESETS) {
      const html = renderAlertsSoundCard({
        soundPreset: activePreset,
        soundPresetInput: 'ping-crisp',
      });

      expect(html).toContain('>Finished</label>');
      expect(html).toContain('>Needs Input</label>');
      expect(html).toContain('aria-label="Task finished sound preset"');
      expect(html).toContain('aria-label="Question or approval sound preset"');
      expect(html).toContain('border:1px solid var(--color-border-subtle)');
      expect(html).toContain('border-radius:var(--radius-sm)');
      expect(html).toContain('background-color:#1F1F22;color:#E4E1E6');

      const selectMatches = html.match(/<select[\s\S]*?<\/select>/g) ?? [];
      expect(selectMatches).toHaveLength(2);
      const [finishedSelectHtml, inputSelectHtml] = selectMatches;

      for (const preset of SOUND_PRESETS) {
        const label = SOUND_PRESET_LABELS[preset];
        expect(finishedSelectHtml).toContain(`value="${preset}"`);
        expect(finishedSelectHtml).toContain(`>${label}</option>`);
        expect(inputSelectHtml).toContain(`value="${preset}"`);
        expect(inputSelectHtml).toContain(`>${label}</option>`);

        const selectedPattern = new RegExp(
          `<option[^>]*selected=""[^>]*value="${escapeRegExp(preset)}"|<option[^>]*value="${escapeRegExp(preset)}"[^>]*selected=""`,
        );
        if (preset === activePreset) {
          expect(finishedSelectHtml).toMatch(selectedPattern);
        } else {
          expect(finishedSelectHtml).not.toMatch(selectedPattern);
        }
        if (preset === 'ping-crisp') {
          expect(inputSelectHtml).toMatch(selectedPattern);
        } else {
          expect(inputSelectHtml).not.toMatch(selectedPattern);
        }
      }
    }

    const inputCustomHtml = renderAlertsSoundCard({
      soundPreset: 'chime-subtle',
      soundPresetInput: 'pop-playful',
    });
    const customSelects = inputCustomHtml.match(/<select[\s\S]*?<\/select>/g) ?? [];
    expect(customSelects).toHaveLength(2);
    expect(customSelects[0]).toMatch(
      /<option[^>]*selected=""[^>]*value="chime-subtle"|<option[^>]*value="chime-subtle"[^>]*selected=""/,
    );
    expect(customSelects[1]).toMatch(
      /<option[^>]*selected=""[^>]*value="pop-playful"|<option[^>]*value="pop-playful"[^>]*selected=""/,
    );
  });

  it('renders both Test buttons with Sky Cyan Play icons and refined dark borders', () => {
    const html = renderAlertsSoundCard();

    expect(html).toContain('aria-label="Test task finished sound"');
    expect(html).toContain('aria-label="Test question or approval sound"');

    const testButtons =
      html.match(/<button[^>]*type="button"[^>]*>.*?<\/button>/g) ?? [];
    const presetTestButtons = testButtons.filter((buttonHtml) =>
      buttonHtml.includes('>Test</span></button>'),
    );
    expect(presetTestButtons).toHaveLength(2);

    for (const buttonHtml of presetTestButtons) {
      expect(buttonHtml).toMatch(
        /<button[^>]*type="button"[^>]*border:1px solid var\(--color-border-subtle\)[^>]*>.*<svg[^>]*style="color:var\(--color-primary-container\)"[^>]*>.*>Test<\/span><\/button>/,
      );
    }

    expect(html).not.toContain('color:var(--color-secondary)');
    expect(html).not.toContain('border:1px solid var(--color-outline-variant)');
    expect(html).not.toContain('Disable finish alert on subagents');
  });

  it('omits audio-blocked hint by default or when audioBlocked is false, and renders unlock hint when audioBlocked is true', () => {
    const omittedHtml = renderAlertsSoundCard();
    expect(omittedHtml).not.toContain('role="status"');
    expect(omittedHtml).not.toContain(
      'Click anywhere in the panel to enable audio playback',
    );

    const falseHtml = renderAlertsSoundCard({}, { audioBlocked: false });
    expect(falseHtml).not.toContain('role="status"');
    expect(falseHtml).not.toContain(
      'Click anywhere in the panel to enable audio playback',
    );

    const blockedHtml = renderAlertsSoundCard({}, { audioBlocked: true });
    expect(blockedHtml).toContain('role="status"');
    expect(blockedHtml).toContain(
      'Click anywhere in the panel to enable audio playback',
    );
  });

  it('renders default 100% volume slider, tabular mono readout, and Boost (300%) toggle off', () => {
    const html = renderAlertsSoundCard();

    expect(html).toContain('>Volume</label>');
    expect(html).toContain('>Boost (300%)</label>');
    expect(html).toMatch(
      /<span[^>]*class="type-mono-sm"[^>]*data-testid="sound-volume-readout"[^>]*font-variant-numeric:tabular-nums;color:var\(--color-on-surface\)[^>]*>100%<\/span>/,
    );
    const sliderMatch = html.match(
      /<input[^>]*aria-label="Sound alert volume"[^>]*>/,
    );
    expect(sliderMatch).not.toBeNull();
    const sliderHtml = sliderMatch![0];
    expect(sliderHtml).toContain('type="range"');
    expect(sliderHtml).toContain('min="0"');
    expect(sliderHtml).toContain('max="100"');
    expect(sliderHtml).toContain('step="5"');
    expect(sliderHtml).toContain('value="100"');
    expect(sliderHtml).toContain('aria-valuetext="100%"');
    expect(sliderHtml).toContain('accent-color:var(--color-primary-container)');
    expect(html).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Boost sound volume up to 300%"/,
    );
  });

  it('renders muted 0% volume readout with subtle variant color', () => {
    const html = renderAlertsSoundCard({
      soundVolumePct: 0,
      soundVolumeBoost: false,
    });

    expect(html).toMatch(
      /<span[^>]*class="type-mono-sm"[^>]*data-testid="sound-volume-readout"[^>]*font-variant-numeric:tabular-nums;color:var\(--color-on-surface-variant\)[^>]*>0%<\/span>/,
    );
    const sliderMatch = html.match(
      /<input[^>]*aria-label="Sound alert volume"[^>]*>/,
    );
    expect(sliderMatch).not.toBeNull();
    const sliderHtml = sliderMatch![0];
    expect(sliderHtml).toContain('type="range"');
    expect(sliderHtml).toContain('min="0"');
    expect(sliderHtml).toContain('max="100"');
    expect(sliderHtml).toContain('step="5"');
    expect(sliderHtml).toContain('value="0"');
    expect(sliderHtml).toContain('aria-valuetext="0%"');
  });

  it('renders boosted 250% volume slider (max 300), warning accent readout, and Boost (300%) toggle on', () => {
    const html = renderAlertsSoundCard({
      soundVolumePct: 250,
      soundVolumeBoost: true,
    });

    expect(html).toMatch(
      /<span[^>]*class="type-mono-sm"[^>]*data-testid="sound-volume-readout"[^>]*font-variant-numeric:tabular-nums;color:var\(--color-warning\)[^>]*>250%<\/span>/,
    );
    const sliderMatch = html.match(
      /<input[^>]*aria-label="Sound alert volume"[^>]*>/,
    );
    expect(sliderMatch).not.toBeNull();
    const sliderHtml = sliderMatch![0];
    expect(sliderHtml).toContain('type="range"');
    expect(sliderHtml).toContain('min="0"');
    expect(sliderHtml).toContain('max="300"');
    expect(sliderHtml).toContain('step="5"');
    expect(sliderHtml).toContain('value="250"');
    expect(sliderHtml).toContain('aria-valuetext="250%"');
    expect(sliderHtml).toContain('accent-color:var(--color-warning)');
    expect(html).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Boost sound volume up to 300%"/,
    );
  });

  it('clamps rendered volume slider and readout to 100% when soundVolumeBoost is false even if soundVolumePct > 100', () => {
    const html = renderAlertsSoundCard({
      soundVolumePct: 250,
      soundVolumeBoost: false,
    });

    expect(html).toMatch(
      /<span[^>]*data-testid="sound-volume-readout"[^>]*>100%<\/span>/,
    );
    expect(html).toMatch(
      /<input[^>]*type="range"[^>]*min="0"[^>]*max="100"[^>]*value="100"/,
    );
  });

  it('updates volume and clamps back to 100% when turning Boost OFF while soundVolumePct > 100', () => {
    const onUpdateSettings = vi.fn();
    settingsHookRuntime.beginSession();
    try {
      const boostedTree = expandNode(
        React.createElement(AlertsSoundCard, {
          settings: createDefaultAlertSettings({
            soundVolumePct: 250,
            soundVolumeBoost: true,
          }),
          collapsed: false,
          onUpdateSettings,
          onTestSound: () => {},
        }),
      );

      const boostSwitch = findSwitch(
        boostedTree,
        'Boost sound volume up to 300%',
      );
      expect(boostSwitch).not.toBeNull();
      expect(boostSwitch!.props['aria-checked']).toBe(true);
      (boostSwitch!.props.onClick as () => void)();
      expect(onUpdateSettings).toHaveBeenCalledWith({
        soundVolumeBoost: false,
        soundVolumePct: 100,
      });

      onUpdateSettings.mockClear();
      const volumeSlider = findElement(
        boostedTree,
        (el) =>
          el.type === 'input' &&
          el.props['aria-label'] === 'Sound alert volume',
      );
      expect(volumeSlider).not.toBeNull();
      (volumeSlider!.props.onChange as (event: { target: { value: string } }) => void)({
        target: { value: '220' },
      });
      expect(onUpdateSettings).toHaveBeenCalledWith({ soundVolumePct: 220 });

      onUpdateSettings.mockClear();
      const normalTree = expandNode(
        React.createElement(AlertsSoundCard, {
          settings: createDefaultAlertSettings({
            soundVolumePct: 80,
            soundVolumeBoost: false,
          }),
          collapsed: false,
          onUpdateSettings,
          onTestSound: () => {},
        }),
      );
      const normalBoostSwitch = findSwitch(
        normalTree,
        'Boost sound volume up to 300%',
      );
      expect(normalBoostSwitch).not.toBeNull();
      (normalBoostSwitch!.props.onClick as () => void)();
      expect(onUpdateSettings).toHaveBeenCalledWith({
        soundVolumeBoost: true,
      });

      onUpdateSettings.mockClear();
      const boostedLowTree = expandNode(
        React.createElement(AlertsSoundCard, {
          settings: createDefaultAlertSettings({
            soundVolumePct: 80,
            soundVolumeBoost: true,
          }),
          collapsed: false,
          onUpdateSettings,
          onTestSound: () => {},
        }),
      );
      const boostedLowSwitch = findSwitch(
        boostedLowTree,
        'Boost sound volume up to 300%',
      );
      expect(boostedLowSwitch).not.toBeNull();
      (boostedLowSwitch!.props.onClick as () => void)();
      expect(onUpdateSettings).toHaveBeenCalledWith({
        soundVolumeBoost: false,
      });
    } finally {
      settingsHookRuntime.endSession();
    }
  });

  it('handles interactive Volume slider onChange clamping for boost OFF/ON and ignores non-numeric input', () => {
    const onUpdateSettings = vi.fn();
    settingsHookRuntime.beginSession();
    try {
      const boostOffTree = expandNode(
        React.createElement(AlertsSoundCard, {
          settings: createDefaultAlertSettings({
            soundVolumePct: 50,
            soundVolumeBoost: false,
          }),
          collapsed: false,
          onUpdateSettings,
          onTestSound: () => {},
        }),
      );

      const boostOffSlider = findElement(
        boostOffTree,
        (el) =>
          el.type === 'input' &&
          el.props.type === 'range' &&
          el.props['aria-label'] === 'Sound alert volume',
      );
      expect(boostOffSlider).not.toBeNull();
      expect(boostOffSlider!.props.max).toBe(100);

      const fireOffChange = boostOffSlider!.props.onChange as (event: {
        target: { value: string };
      }) => void;

      fireOffChange({ target: { value: '65' } });
      expect(onUpdateSettings).toHaveBeenLastCalledWith({ soundVolumePct: 65 });

      fireOffChange({ target: { value: '180' } });
      expect(onUpdateSettings).toHaveBeenLastCalledWith({ soundVolumePct: 100 });

      fireOffChange({ target: { value: '-5' } });
      expect(onUpdateSettings).toHaveBeenLastCalledWith({ soundVolumePct: 0 });

      onUpdateSettings.mockClear();
      fireOffChange({ target: { value: 'not-a-number' } });
      expect(onUpdateSettings).not.toHaveBeenCalled();

      const boostOnTree = expandNode(
        React.createElement(AlertsSoundCard, {
          settings: createDefaultAlertSettings({
            soundVolumePct: 150,
            soundVolumeBoost: true,
          }),
          collapsed: false,
          onUpdateSettings,
          onTestSound: () => {},
        }),
      );

      const boostOnSlider = findElement(
        boostOnTree,
        (el) =>
          el.type === 'input' &&
          el.props.type === 'range' &&
          el.props['aria-label'] === 'Sound alert volume',
      );
      expect(boostOnSlider).not.toBeNull();
      expect(boostOnSlider!.props.max).toBe(300);

      const fireOnChange = boostOnSlider!.props.onChange as (event: {
        target: { value: string };
      }) => void;

      fireOnChange({ target: { value: '240' } });
      expect(onUpdateSettings).toHaveBeenLastCalledWith({ soundVolumePct: 240 });

      fireOnChange({ target: { value: '350' } });
      expect(onUpdateSettings).toHaveBeenLastCalledWith({ soundVolumePct: 300 });

      onUpdateSettings.mockClear();
      fireOnChange({ target: { value: 'not-a-number' } });
      expect(onUpdateSettings).not.toHaveBeenCalled();
    } finally {
      settingsHookRuntime.endSession();
    }
  });
});

describe('SettingsView', () => {
  it('renders Back navigation button and Settings heading', () => {
    const html = renderSettingsView();

    expect(html).toContain('aria-label="Back to monitor"');
    expect(html).toContain('>Back</span>');
    expect(html).toMatch(/<h1[^>]*>Settings<\/h1>/);
  });

  it('renders POLLING & THRESHOLDS section with preset & custom polling interval and threshold bounds', () => {
    const defaultHtml = renderSettingsView({
      pollingIntervalSec: 30,
      quotaWarningThreshold: 25,
      quotaCriticalThreshold: 12,
    });

    expect(defaultHtml).toContain('id="settings-polling"');
    expect(defaultHtml).toContain('>POLLING &amp; THRESHOLDS</h2>');
    expect(defaultHtml).toContain('Polling Interval (sec)');

    for (const presetSec of [10, 15, 30, 60, 120, 300]) {
      expect(defaultHtml).toMatch(
        new RegExp(`<option[^>]*value="${presetSec}"[^>]*>${presetSec}s</option>`),
      );
    }
    expect(defaultHtml).toMatch(
      /<option[^>]*value="30"[^>]*selected=""[^>]*>30s<\/option>/,
    );
    expect(defaultHtml).toContain('background-color:#1F1F22;color:#E4E1E6');
    expect(defaultHtml).toContain('border:1px solid var(--color-border-subtle)');
    expect(defaultHtml).not.toContain(
      'border:1px solid var(--color-outline-variant)',
    );

    // Warning threshold input (5..50)
    expect(defaultHtml).toContain('Warning Threshold (rem. %)');
    expect(defaultHtml).toMatch(
      /<input[^>]*type="number"[^>]*min="5"[^>]*max="50"[^>]*value="25"/,
    );

    // Critical threshold input (1..min(30, warning))
    expect(defaultHtml).toContain('Critical Threshold (rem. %)');
    expect(defaultHtml).toMatch(
      /<input[^>]*type="number"[^>]*min="1"[^>]*max="25"[^>]*value="12"/,
    );

    // Custom non-preset polling interval is included and selected in sorted order,
    // and critical max caps at 30 when warning > 30
    const customHtml = renderSettingsView({
      pollingIntervalSec: 45,
      quotaWarningThreshold: 40,
      quotaCriticalThreshold: 15,
    });

    expect(customHtml).toMatch(
      /<option[^>]*value="45"[^>]*selected=""[^>]*>45s<\/option>/,
    );
    expect(customHtml).toMatch(
      /<option[^>]*value="30"[^>]*>30s<\/option><option[^>]*value="45"[^>]*selected=""[^>]*>45s<\/option><option[^>]*value="60"[^>]*>60s<\/option>/,
    );
    expect(customHtml).toMatch(
      /<input[^>]*type="number"[^>]*min="1"[^>]*max="30"[^>]*value="15"/,
    );
  });

  it('renders ALERT TRIGGERS section with Task Complete, Disable finish alert on subagents, and Low Quota switches reflecting settings', () => {
    const html = renderSettingsView({
      notifyOnTaskComplete: true,
      disableFinishAlertOnSubagents: false,
      notifyOnLowQuota: false,
    });

    expect(html).toContain('id="settings-triggers"');
    expect(html).toContain('>ALERT TRIGGERS</h2>');
    expect(html).toContain('>Task Complete</span>');
    expect(html).toContain('>Disable finish alert on subagents</span>');
    expect(html).toContain('>Low Quota</span>');

    expect(html).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Task Complete alerts"/,
    );
    expect(html).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Disable finish alert on subagents"/,
    );
    expect(html).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Low Quota alerts"/,
    );

    const flippedHtml = renderSettingsView({
      notifyOnTaskComplete: false,
      disableFinishAlertOnSubagents: true,
      notifyOnLowQuota: true,
    });

    expect(flippedHtml).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Task Complete alerts"/,
    );
    expect(flippedHtml).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Disable finish alert on subagents"/,
    );
    expect(flippedHtml).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Low Quota alerts"/,
    );
  });

  it('renders STATUS BAR section with all 5 toggles, descriptions, checked states, and disabled Save footer', () => {
    const defaultHtml = renderSettingsView();

    expect(defaultHtml).toContain('id="settings-status-bar"');
    expect(defaultHtml).toContain('>STATUS BAR</h2>');

    const expectedRows = [
      {
        title: 'Connection Status',
        description: 'Show ai: Listening / Offline in status bar',
      },
      {
        title: 'Activity Status',
        description: 'Show Thinking... / Waiting... while active',
      },
      {
        title: 'Active Chat Context',
        description: 'Show active chat token usage (Ctx)',
      },
      {
        title: 'Quota Limits',
        description: 'Show Daily &amp; Weekly % for active tab',
      },
      {
        title: 'Project &amp; Git Branch',
        description: 'Show workspace folder and Git branch',
      },
    ];

    for (const row of expectedRows) {
      expect(defaultHtml).toContain(`>${row.title}</span>`);
      expect(defaultHtml).toContain(`>${row.description}</span>`);
      const ariaLabel = row.title.replace(/&amp;/g, '&amp;');
      expect(defaultHtml).toMatch(
        new RegExp(
          `role="switch"[^>]*aria-checked="true"[^>]*aria-label="${escapeRegExp(ariaLabel)}"`,
        ),
      );
    }

    expect(defaultHtml).toContain('Click Save to update status bar');
    expect(defaultHtml).toContain('border-top:1px solid var(--color-divider-subtle)');
    const saveButtonMatch = defaultHtml.match(
      /<button[^>]*aria-label="Save status bar settings"[^>]*>Save<\/button>/,
    );
    expect(saveButtonMatch).not.toBeNull();
    const saveButtonHtml = saveButtonMatch![0];
    expect(saveButtonHtml).toContain('type="button"');
    expect(saveButtonHtml).toContain('disabled=""');
    expect(saveButtonHtml).toContain(
      'background-color:var(--color-surface-container-high)',
    );
    expect(saveButtonHtml).toContain('color:var(--color-on-surface-variant)');
    expect(saveButtonHtml).toContain('opacity:0.6');
    expect(saveButtonHtml).toContain('cursor:not-allowed');

    const customizedHtml = renderSettingsView({
      statusBarShowConnection: false,
      statusBarShowActivity: true,
      statusBarShowContext: false,
      statusBarShowQuota: true,
      statusBarShowWorkspace: false,
    });

    expect(customizedHtml).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Connection Status"/,
    );
    expect(customizedHtml).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Activity Status"/,
    );
    expect(customizedHtml).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Active Chat Context"/,
    );
    expect(customizedHtml).toMatch(
      /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Quota Limits"/,
    );
    expect(customizedHtml).toMatch(
      /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Project &amp; Git Branch"/,
    );
  });

  it('stages STATUS BAR toggles in local draft state without calling onUpdateSettings and dispatches a single batched update on Save', () => {
    vi.useFakeTimers();
    const onUpdateSettings = vi.fn();
    settingsHookRuntime.beginSession();
    try {
      const initialSettings = createDefaultAlertSettings({
        statusBarShowConnection: true,
        statusBarShowActivity: false,
        statusBarShowContext: true,
        statusBarShowQuota: false,
        statusBarShowWorkspace: true,
      });

      const renderTree = (settings: AlertSettings) =>
        expandNode(
          React.createElement(SettingsView, {
            settings,
            onUpdateSettings,
            onClose: () => {},
            onOpenVscodeSettings: () => {},
          }),
        );

      let tree = renderTree(initialSettings);
      let saveButton = findButton(tree, 'Save status bar settings');
      expect(saveButton).not.toBeNull();
      expect(saveButton!.props.disabled).toBe(true);
      expect(extractText(tree)).toContain('Click Save to update status bar');

      // Clicking disabled Save handler must be a no-op
      (saveButton!.props.onClick as () => void)();
      expect(onUpdateSettings).not.toHaveBeenCalled();

      // Toggle Connection Status (true -> false) and Activity Status (false -> true)
      const connectionSwitch = findSwitch(tree, 'Connection Status');
      expect(connectionSwitch).not.toBeNull();
      expect(connectionSwitch!.props['aria-checked']).toBe(true);
      (connectionSwitch!.props.onClick as () => void)();

      const activitySwitch = findSwitch(tree, 'Activity Status');
      expect(activitySwitch).not.toBeNull();
      expect(activitySwitch!.props['aria-checked']).toBe(false);
      (activitySwitch!.props.onClick as () => void)();

      expect(onUpdateSettings).not.toHaveBeenCalled();

      tree = renderTree(initialSettings);
      expect(findSwitch(tree, 'Connection Status')!.props['aria-checked']).toBe(
        false,
      );
      expect(findSwitch(tree, 'Activity Status')!.props['aria-checked']).toBe(
        true,
      );
      expect(extractText(tree)).toContain('Unsaved changes');

      saveButton = findButton(tree, 'Save status bar settings');
      expect(saveButton).not.toBeNull();
      expect(saveButton!.props.disabled).toBe(false);
      expect(saveButton!.props.style).toMatchObject({
        backgroundColor: 'var(--color-primary)',
        color: 'var(--color-on-primary)',
        fontWeight: 700,
        cursor: 'pointer',
      });

      // Toggle Project & Git Branch (true -> false) as well before saving
      (findSwitch(tree, 'Project & Git Branch')!.props.onClick as () => void)();
      expect(onUpdateSettings).not.toHaveBeenCalled();

      tree = renderTree(initialSettings);
      saveButton = findButton(tree, 'Save status bar settings');
      expect(saveButton!.props.disabled).toBe(false);
      (saveButton!.props.onClick as () => void)();

      const expectedSavedPatch = {
        statusBarShowConnection: false,
        statusBarShowActivity: true,
        statusBarShowContext: true,
        statusBarShowQuota: false,
        statusBarShowWorkspace: false,
      };
      expect(onUpdateSettings).toHaveBeenCalledTimes(1);
      expect(onUpdateSettings).toHaveBeenCalledWith(expectedSavedPatch);

      // Host persists the settings and passes updated settings back to SettingsView
      const persistedSettings = createDefaultAlertSettings(expectedSavedPatch);
      tree = renderTree(persistedSettings);
      expect(extractText(tree)).toContain('Saved');
      expect(extractText(tree)).not.toContain('Unsaved changes');
      expect(findButton(tree, 'Save status bar settings')!.props.disabled).toBe(
        true,
      );

      // Flash clears after 2000ms
      vi.advanceTimersByTime(2000);
      tree = renderTree(persistedSettings);
      expect(extractText(tree)).not.toContain('Saved');
      expect(extractText(tree)).toContain('Click Save to update status bar');
    } finally {
      settingsHookRuntime.endSession();
      vi.useRealTimers();
    }
  });

  it('clears dirty state when toggles are reverted and syncs draft when settings props update externally', () => {
    const onUpdateSettings = vi.fn();
    settingsHookRuntime.beginSession();
    try {
      const initialSettings = createDefaultAlertSettings({
        statusBarShowQuota: true,
      });

      const renderTree = (settings: AlertSettings) =>
        expandNode(
          React.createElement(SettingsView, {
            settings,
            onUpdateSettings,
            onClose: () => {},
            onOpenVscodeSettings: () => {},
          }),
        );

      let tree = renderTree(initialSettings);
      (findSwitch(tree, 'Quota Limits')!.props.onClick as () => void)();

      tree = renderTree(initialSettings);
      expect(findButton(tree, 'Save status bar settings')!.props.disabled).toBe(
        false,
      );
      expect(extractText(tree)).toContain('Unsaved changes');

      // Revert toggle back to persisted value
      (findSwitch(tree, 'Quota Limits')!.props.onClick as () => void)();
      tree = renderTree(initialSettings);
      expect(findButton(tree, 'Save status bar settings')!.props.disabled).toBe(
        true,
      );
      expect(extractText(tree)).toContain('Click Save to update status bar');

      // Stage a different change, then receive external settings update
      (findSwitch(tree, 'Connection Status')!.props.onClick as () => void)();
      tree = renderTree(initialSettings);
      expect(findButton(tree, 'Save status bar settings')!.props.disabled).toBe(
        false,
      );

      const externallyUpdated = createDefaultAlertSettings({
        statusBarShowConnection: true,
        statusBarShowQuota: false,
      });
      // First pass updates useEffect dep sync; subsequent render reflects synced draft
      renderTree(externallyUpdated);
      tree = renderTree(externallyUpdated);
      expect(findSwitch(tree, 'Connection Status')!.props['aria-checked']).toBe(
        true,
      );
      expect(findSwitch(tree, 'Quota Limits')!.props['aria-checked']).toBe(false);
      expect(findButton(tree, 'Save status bar settings')!.props.disabled).toBe(
        true,
      );
      expect(onUpdateSettings).not.toHaveBeenCalled();
    } finally {
      settingsHookRuntime.endSession();
    }
  });

  it('calls onUpdateSettings with disableFinishAlertOnSubagents when toggled in SettingsView', () => {
    const onUpdateSettings = vi.fn();
    settingsHookRuntime.beginSession();
    try {
      const offTree = expandNode(
        React.createElement(SettingsView, {
          settings: createDefaultAlertSettings({
            disableFinishAlertOnSubagents: false,
          }),
          onUpdateSettings,
          onClose: () => {},
          onOpenVscodeSettings: () => {},
        }),
      );
      const offSwitch = findSwitch(offTree, 'Disable finish alert on subagents');
      expect(offSwitch).not.toBeNull();
      expect(offSwitch!.props['aria-checked']).toBe(false);
      (offSwitch!.props.onClick as () => void)();
      expect(onUpdateSettings).toHaveBeenCalledWith({
        disableFinishAlertOnSubagents: true,
      });

      onUpdateSettings.mockClear();
      const onTree = expandNode(
        React.createElement(SettingsView, {
          settings: createDefaultAlertSettings({
            disableFinishAlertOnSubagents: true,
          }),
          onUpdateSettings,
          onClose: () => {},
          onOpenVscodeSettings: () => {},
        }),
      );
      const onSwitch = findSwitch(onTree, 'Disable finish alert on subagents');
      expect(onSwitch).not.toBeNull();
      expect(onSwitch!.props['aria-checked']).toBe(true);
      (onSwitch!.props.onClick as () => void)();
      expect(onUpdateSettings).toHaveBeenCalledWith({
        disableFinishAlertOnSubagents: false,
      });
    } finally {
      settingsHookRuntime.endSession();
    }
  });

  it('renders DESKTOP NOTIFICATIONS section with Notification Channel select and Native Only When Unfocused toggle', () => {
    for (const activeChannel of NOTIFICATION_CHANNELS) {
      const html = renderSettingsView({
        notificationChannel: activeChannel,
        nativeNotificationsOnlyWhenUnfocused: true,
      });

      expect(html).toContain('id="settings-notifications"');
      expect(html).toContain('>DESKTOP NOTIFICATIONS</h2>');
      expect(html).toContain('>Notification Channel</label>');
      expect(html).toContain('aria-label="Notification Channel"');
      expect(html).toContain('>Native Only When Unfocused</span>');
      expect(html).toContain(
        '>Only send macOS banners when IDE is unfocused</span>',
      );

      const channelSelectMatch = html.match(
        /<select[^>]*aria-label="Notification Channel"[\s\S]*?<\/select>/,
      );
      expect(channelSelectMatch).not.toBeNull();
      const channelSelectHtml = channelSelectMatch![0];

      for (const channel of NOTIFICATION_CHANNELS) {
        const label = NOTIFICATION_CHANNEL_LABELS[channel];
        expect(channelSelectHtml).toContain(`value="${channel}"`);
        expect(channelSelectHtml).toContain(`>${label}</option>`);

        const selectedPattern = new RegExp(
          `<option[^>]*selected=""[^>]*value="${escapeRegExp(channel)}"|<option[^>]*value="${escapeRegExp(channel)}"[^>]*selected=""`,
        );
        if (channel === activeChannel) {
          expect(channelSelectHtml).toMatch(selectedPattern);
        } else {
          expect(channelSelectHtml).not.toMatch(selectedPattern);
        }
      }

      const unfocusedSwitchMatch = html.match(
        /<button[^>]*role="switch"[^>]*aria-label="Native Only When Unfocused"[^>]*>/,
      );
      expect(unfocusedSwitchMatch).not.toBeNull();
      const unfocusedSwitchHtml = unfocusedSwitchMatch![0];
      expect(unfocusedSwitchHtml).toContain('aria-checked="true"');

      if (activeChannel === 'vscode') {
        expect(unfocusedSwitchHtml).toContain('disabled=""');
      } else {
        expect(unfocusedSwitchHtml).not.toContain('disabled=""');
      }
    }

    const uncheckedHtml = renderSettingsView({
      notificationChannel: 'native',
      nativeNotificationsOnlyWhenUnfocused: false,
    });
    const uncheckedSwitchMatch = uncheckedHtml.match(
      /<button[^>]*role="switch"[^>]*aria-label="Native Only When Unfocused"[^>]*>/,
    );
    expect(uncheckedSwitchMatch).not.toBeNull();
    expect(uncheckedSwitchMatch![0]).toContain('aria-checked="false"');
    expect(uncheckedSwitchMatch![0]).not.toContain('disabled=""');
  });

  it('does not render APPEARANCE section or Theme Mode selector (dark-only mode)', () => {
    for (const mode of ['auto', 'light', 'dark'] as const) {
      const html = renderSettingsView({ themeMode: mode });

      expect(html).not.toContain('id="settings-appearance"');
      expect(html).not.toContain('APPEARANCE');
      expect(html).not.toContain('Theme Mode');
      expect(html).not.toContain('role="radiogroup"');
    }
  });

  it('renders Open VS Code Settings button with Sky Cyan icon and dark subtle border', () => {
    const html = renderSettingsView();

    expect(html).toMatch(
      /<button[^>]*type="button"[^>]*border:1px solid var\(--color-border-subtle\)[^>]*>.*<svg[^>]*style="color:var\(--color-primary\)"[^>]*>.*>Open VS Code Settings<\/span><\/button>/,
    );
  });
});

describe('sound volume settings normalization & protocol validation', () => {
  it('defaults soundVolumePct to 100 and soundVolumeBoost to false', () => {
    const normalized = normalizeExtensionSettings({});
    expect(normalized.soundVolumePct).toBe(100);
    expect(normalized.soundVolumeBoost).toBe(false);
  });

  it('clamps soundVolumePct to 0..100 when soundVolumeBoost is false', () => {
    expect(
      normalizeExtensionSettings({
        soundVolumeBoost: false,
        soundVolumePct: -20,
      }).soundVolumePct,
    ).toBe(0);
    expect(
      normalizeExtensionSettings({
        soundVolumeBoost: false,
        soundVolumePct: 180,
      }).soundVolumePct,
    ).toBe(100);
    expect(
      normalizeExtensionSettings({
        soundVolumeBoost: false,
        soundVolumePct: 75.6,
      }).soundVolumePct,
    ).toBe(76);
    expect(
      normalizeExtensionSettings({
        soundVolumeBoost: false,
        soundVolumePct: Number.NaN,
      }).soundVolumePct,
    ).toBe(100);
  });

  it('allows 0..300 when soundVolumeBoost is true and clamps 250 -> 100 when turning boost off', () => {
    const boosted = normalizeExtensionSettings({
      soundVolumeBoost: true,
      soundVolumePct: 250,
    });
    expect(boosted.soundVolumeBoost).toBe(true);
    expect(boosted.soundVolumePct).toBe(250);

    expect(
      normalizeExtensionSettings({
        soundVolumeBoost: true,
        soundVolumePct: 350,
      }).soundVolumePct,
    ).toBe(300);

    expect(
      normalizeExtensionSettings({
        soundVolumeBoost: true,
        soundVolumePct: -10,
      }).soundVolumePct,
    ).toBe(0);

    const boostDisabled = normalizeExtensionSettings(
      { soundVolumeBoost: false },
      boosted,
    );
    expect(boostDisabled.soundVolumeBoost).toBe(false);
    expect(boostDisabled.soundVolumePct).toBe(100);
  });

  it('preserves falsy soundVolumePct: 0 across boost states and subsequent partial updates', () => {
    const zeroStandard = normalizeExtensionSettings({
      soundVolumePct: 0,
      soundVolumeBoost: false,
    });
    expect(zeroStandard.soundVolumeBoost).toBe(false);
    expect(zeroStandard.soundVolumePct).toBe(0);

    const zeroBoosted = normalizeExtensionSettings({
      soundVolumePct: 0,
      soundVolumeBoost: true,
    });
    expect(zeroBoosted.soundVolumeBoost).toBe(true);
    expect(zeroBoosted.soundVolumePct).toBe(0);

    const afterPartialStandard = normalizeExtensionSettings(
      { soundAlerts: false },
      zeroStandard,
    );
    expect(afterPartialStandard.soundAlerts).toBe(false);
    expect(afterPartialStandard.soundVolumeBoost).toBe(false);
    expect(afterPartialStandard.soundVolumePct).toBe(0);

    const afterPartialBoosted = normalizeExtensionSettings(
      { soundAlerts: false },
      zeroBoosted,
    );
    expect(afterPartialBoosted.soundAlerts).toBe(false);
    expect(afterPartialBoosted.soundVolumeBoost).toBe(true);
    expect(afterPartialBoosted.soundVolumePct).toBe(0);
  });

  it('validates soundVolumePct and soundVolumeBoost in isWebviewToHostMessage', () => {
    for (const validPct of [0, 100, 300]) {
      expect(
        isWebviewToHostMessage({
          type: 'settings:update',
          payload: { soundVolumePct: validPct },
        }),
      ).toBe(true);
    }

    for (const validBoost of [true, false]) {
      expect(
        isWebviewToHostMessage({
          type: 'settings:update',
          payload: { soundVolumeBoost: validBoost },
        }),
      ).toBe(true);
    }

    expect(
      isWebviewToHostMessage({
        type: 'settings:update',
        payload: { soundVolumeBoost: true, soundVolumePct: 250 },
      }),
    ).toBe(true);

    for (const invalidPct of [-1, 301, Number.NaN, Infinity, '100']) {
      expect(
        isWebviewToHostMessage({
          type: 'settings:update',
          payload: { soundVolumePct: invalidPct },
        }),
      ).toBe(false);
    }

    for (const invalidBoost of ['true', 1, null]) {
      expect(
        isWebviewToHostMessage({
          type: 'settings:update',
          payload: { soundVolumeBoost: invalidBoost },
        }),
      ).toBe(false);
    }
  });
});
