import { useState, type ReactNode } from 'react';

export interface IconButtonProps {
  icon: ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  spinning?: boolean;
  active?: boolean;
  ariaPressed?: boolean;
  className?: string;
}

/**
 * Compact 28x28px accessible icon button with optional active and spinning states.
 */
export function IconButton({
  icon,
  label,
  onClick,
  disabled = false,
  spinning = false,
  active = false,
  ariaPressed,
  className,
}: IconButtonProps) {
  const [isHovered, setIsHovered] = useState<boolean>(false);

  const isHighlighted = !active && isHovered && !disabled;

  const backgroundColor = active
    ? 'var(--color-pill-thinking-bg)'
    : isHighlighted
      ? 'var(--color-surface-container-high)'
      : 'transparent';

  const color = active
    ? 'var(--color-primary)'
    : isHighlighted
      ? 'var(--color-on-surface)'
      : 'var(--color-on-surface-variant)';

  const border = active
    ? '1px solid var(--color-pill-thinking-border)'
    : '1px solid transparent';

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={ariaPressed}
      title={label}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={className}
      style={{
        width: '28px',
        height: '28px',
        padding: 0,
        borderRadius: 'var(--radius-sm)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        color,
        backgroundColor,
        border,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition:
          'background-color var(--motion-state), color var(--motion-state), border-color var(--motion-state)',
      }}
    >
      <span
        aria-hidden="true"
        className={spinning ? 'ag-spin' : undefined}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {icon}
      </span>
    </button>
  );
}
