import { useId, useState } from 'react';
import { Bell, ChevronDown, Play, Volume2 } from 'lucide-react';
import { isSoundPreset } from '../../shared/protocol';
import {
  SOUND_PRESETS,
  SOUND_PRESET_LABELS,
  type AlertSettings,
  type SoundPreset,
} from '../../shared/types';
import { SectionCard, ToggleSwitch } from './ui';

export interface AlertsSoundCardProps {
  settings: AlertSettings;
  audioBlocked?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: (collapsed: boolean) => void;
  onUpdateSettings: (patch: Partial<AlertSettings>) => void;
  onTestSound: (preset: SoundPreset) => void;
}

interface SoundPresetRowProps {
  label: string;
  selectAriaLabel: string;
  testButtonAriaLabel: string;
  value: SoundPreset;
  onSelectPreset: (preset: SoundPreset) => void;
  onTestSound: (preset: SoundPreset) => void;
}

/**
 * Compact labeled sound preset selector paired with a Test playback button.
 */
function SoundPresetRow({
  label,
  selectAriaLabel,
  testButtonAriaLabel,
  value,
  onSelectPreset,
  onTestSound,
}: SoundPresetRowProps) {
  const [isTestHovered, setIsTestHovered] = useState<boolean>(false);
  const selectId = useId();

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
      }}
    >
      <label
        htmlFor={selectId}
        className="type-label-md"
        style={{
          color: 'var(--color-on-surface-variant)',
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </label>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-sm)',
          minWidth: 0,
        }}
      >
        <div
          style={{
            position: 'relative',
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <select
            id={selectId}
            aria-label={selectAriaLabel}
            value={value}
            onChange={(event) => {
              const candidate = event.target.value;
              if (isSoundPreset(candidate)) {
                onSelectPreset(candidate);
              }
            }}
            className="type-body-sm"
            style={{
              width: '100%',
              minWidth: 0,
              height: '30px',
              padding: '0 26px 0 var(--space-sm)',
              backgroundColor: 'var(--color-surface-container-lowest)',
              color: 'var(--color-on-surface)',
              border: '1px solid var(--color-border-subtle)',
              borderRadius: 'var(--radius-sm)',
              appearance: 'none',
              WebkitAppearance: 'none',
              cursor: 'pointer',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {SOUND_PRESETS.map((preset) => (
              <option
                key={preset}
                value={preset}
                style={{ backgroundColor: '#1F1F22', color: '#E4E1E6' }}
              >
                {SOUND_PRESET_LABELS[preset]}
              </option>
            ))}
          </select>
          <ChevronDown
            size={14}
            aria-hidden="true"
            style={{
              position: 'absolute',
              right: '8px',
              pointerEvents: 'none',
              color: 'var(--color-on-surface-variant)',
            }}
          />
        </div>

        <button
          type="button"
          aria-label={testButtonAriaLabel}
          onClick={() => onTestSound(value)}
          onMouseEnter={() => setIsTestHovered(true)}
          onMouseLeave={() => setIsTestHovered(false)}
          className="type-body-sm"
          style={{
            height: '30px',
            padding: '0 10px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--color-border-subtle)',
            backgroundColor: isTestHovered
              ? 'var(--color-surface-container-highest)'
              : 'var(--color-surface-container-high)',
            color: 'var(--color-on-surface)',
            fontWeight: 600,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            flexShrink: 0,
            whiteSpace: 'nowrap',
            cursor: 'pointer',
            transition:
              'background-color var(--motion-state), border-color var(--motion-state)',
          }}
        >
          <Play
            size={12}
            aria-hidden="true"
            fill="currentColor"
            style={{ color: 'var(--color-primary-container)' }}
          />
          <span>Test</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Collapsible ALERTS & SOUND section card matching the playful tonal design,
 * exposing desktop notification and sound alert toggles, master volume slider
 * with optional 300% boost, dual sound preset pickers (Finished and Needs Input),
 * and instant Web Audio test buttons.
 */
export function AlertsSoundCard({
  settings,
  audioBlocked = false,
  collapsed,
  onToggleCollapse,
  onUpdateSettings,
  onTestSound,
}: AlertsSoundCardProps) {
  const desktopToggleId = useId();
  const soundToggleId = useId();
  const volumeSliderId = useId();
  const boostToggleId = useId();

  const maxVolumePct = settings.soundVolumeBoost ? 300 : 100;
  const rawVolumePct = Number.isFinite(settings.soundVolumePct)
    ? settings.soundVolumePct
    : 100;
  const effectiveVolumePct = Math.min(
    maxVolumePct,
    Math.max(0, Math.round(rawVolumePct)),
  );
  const isBoosted = effectiveVolumePct > 100;
  const isMuted = effectiveVolumePct === 0;

  return (
    <SectionCard
      id="section-alerts"
      title="ALERTS & SOUND"
      collapsible
      defaultCollapsed={true}
      collapsed={collapsed}
      onToggleCollapse={onToggleCollapse}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
          minWidth: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-sm)',
            minWidth: 0,
          }}
        >
          <label
            htmlFor={desktopToggleId}
            className="type-body-md"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--space-sm)',
              minWidth: 0,
              flex: 1,
              color: 'var(--color-on-surface)',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            <Bell
              size={15}
              aria-hidden="true"
              style={{ color: 'var(--color-on-surface-variant)', flexShrink: 0 }}
            />
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              Desktop Notifications
            </span>
          </label>
          <ToggleSwitch
            id={desktopToggleId}
            checked={settings.desktopNotifications}
            ariaLabel="Desktop Notifications"
            onChange={(checked) =>
              onUpdateSettings({ desktopNotifications: checked })
            }
          />
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-sm)',
            minWidth: 0,
          }}
        >
          <label
            htmlFor={soundToggleId}
            className="type-body-md"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--space-sm)',
              minWidth: 0,
              flex: 1,
              color: 'var(--color-on-surface)',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            <Volume2
              size={15}
              aria-hidden="true"
              style={{ color: 'var(--color-on-surface-variant)', flexShrink: 0 }}
            />
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              Sound Alerts
            </span>
          </label>
          <ToggleSwitch
            id={soundToggleId}
            checked={settings.soundAlerts}
            ariaLabel="Sound Alerts"
            onChange={(checked) => onUpdateSettings({ soundAlerts: checked })}
          />
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-xs)',
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={volumeSliderId}
              className="type-label-md"
              style={{ color: 'var(--color-on-surface-variant)' }}
            >
              Volume
            </label>
            <span
              className="type-mono-sm"
              data-testid="sound-volume-readout"
              style={{
                fontVariantNumeric: 'tabular-nums',
                color: isBoosted
                  ? 'var(--color-warning)'
                  : isMuted
                    ? 'var(--color-on-surface-variant)'
                    : 'var(--color-on-surface)',
              }}
            >
              {effectiveVolumePct}%
            </span>
          </div>

          <input
            id={volumeSliderId}
            type="range"
            min={0}
            max={maxVolumePct}
            step={5}
            value={effectiveVolumePct}
            aria-label="Sound alert volume"
            aria-valuetext={`${effectiveVolumePct}%`}
            onChange={(event) => {
              const next = Math.min(
                maxVolumePct,
                Math.max(0, Math.round(Number(event.target.value))),
              );
              if (Number.isFinite(next)) {
                onUpdateSettings({ soundVolumePct: next });
              }
            }}
            style={{
              width: '100%',
              minWidth: 0,
              accentColor: isBoosted
                ? 'var(--color-warning)'
                : 'var(--color-primary-container)',
              cursor: 'pointer',
              margin: 0,
            }}
          />

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-sm)',
              minWidth: 0,
            }}
          >
            <label
              htmlFor={boostToggleId}
              className="type-label-md"
              style={{
                color: 'var(--color-on-surface-variant)',
                cursor: 'pointer',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              Boost (300%)
            </label>
            <ToggleSwitch
              id={boostToggleId}
              checked={Boolean(settings.soundVolumeBoost)}
              ariaLabel="Boost sound volume up to 300%"
              onChange={(checked) => {
                if (!checked && settings.soundVolumePct > 100) {
                  onUpdateSettings({
                    soundVolumeBoost: false,
                    soundVolumePct: 100,
                  });
                } else {
                  onUpdateSettings({ soundVolumeBoost: checked });
                }
              }}
            />
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-xs)',
            marginTop: 'var(--space-xs)',
            minWidth: 0,
          }}
        >
          <SoundPresetRow
            label="Finished"
            selectAriaLabel="Task finished sound preset"
            testButtonAriaLabel="Test task finished sound"
            value={settings.soundPreset}
            onSelectPreset={(preset) => onUpdateSettings({ soundPreset: preset })}
            onTestSound={onTestSound}
          />
          <SoundPresetRow
            label="Needs Input"
            selectAriaLabel="Question or approval sound preset"
            testButtonAriaLabel="Test question or approval sound"
            value={settings.soundPresetInput}
            onSelectPreset={(preset) =>
              onUpdateSettings({ soundPresetInput: preset })
            }
            onTestSound={onTestSound}
          />
        </div>

        {audioBlocked ? (
          <p
            role="status"
            className="type-label-md"
            style={{
              margin: 0,
              color: 'var(--color-on-surface-variant)',
            }}
          >
            Click anywhere in the panel to enable audio playback
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}
