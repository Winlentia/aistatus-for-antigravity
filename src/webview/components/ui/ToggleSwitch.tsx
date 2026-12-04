import { useState } from 'react';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  id?: string;
  disabled?: boolean;
}

/**
 * Accessible pill-shaped toggle switch following the AIStatus Dark
 * token palette and 150ms state transition timing.
 */
export function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  id,
  disabled = false,
}: ToggleSwitchProps) {
  const [isHovered, setIsHovered] = useState<boolean>(false);

  const trackBackground = checked
    ? 'var(--color-primary-container)'
    : isHovered && !disabled
      ? 'var(--color-surface-container-high)'
      : 'var(--color-surface-container-highest)';

  const trackBorder = checked
    ? '1px solid var(--color-primary-container)'
    : '1px solid var(--color-border-subtle)';

  const thumbColor = checked
    ? 'var(--color-toggle-thumb-active)'
    : 'var(--color-on-surface-variant)';

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) {
          onChange(!checked);
        }
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{
        width: '36px',
        height: '20px',
        padding: '1px',
        borderRadius: 'var(--radius-full)',
        border: trackBorder,
        backgroundColor: trackBackground,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        flexShrink: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition:
          'background-color var(--motion-state), border-color var(--motion-state), opacity var(--motion-state)',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: '16px',
          height: '16px',
          borderRadius: 'var(--radius-full)',
          backgroundColor: thumbColor,
          transform: checked ? 'translateX(16px)' : 'translateX(0px)',
          transition:
            'transform var(--motion-state), background-color var(--motion-state)',
          boxShadow: '0 1px 2px rgba(0, 0, 0, 0.2)',
        }}
      />
    </button>
  );
}
