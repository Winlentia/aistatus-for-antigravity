import {
  clampPercentage,
  resolveProgressVariant,
  type ProgressVariant,
} from './progressUtils';

export interface ProgressBarProps {
  value: number;
  variant?: ProgressVariant;
  warningThresholdPct?: number;
  ariaLabel: string;
  height?: number;
  className?: string;
}

const FILL_COLORS: Record<ProgressVariant, string> = {
  primary: 'var(--color-primary-container)',
  secondary: 'var(--color-secondary)',
  tertiary: 'var(--color-tertiary)',
  error: 'var(--color-error)',
};

/**
 * Accessible rounded progress meter with smooth width and threshold transitions.
 */
export function ProgressBar({
  value,
  variant = 'primary',
  warningThresholdPct,
  ariaLabel,
  height = 6,
  className,
}: ProgressBarProps) {
  const clamped = clampPercentage(value);
  const resolvedVariant = resolveProgressVariant(clamped, warningThresholdPct, variant);
  const resolvedHeight = Number.isFinite(height) && height > 0 ? height : 6;

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className={className}
      style={{
        width: '100%',
        height: `${resolvedHeight}px`,
        borderRadius: 'var(--radius-full)',
        backgroundColor: 'var(--color-surface-container-lowest)',
        border: 'none',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          width: `${clamped}%`,
          height: '100%',
          borderRadius: 'var(--radius-full)',
          backgroundColor: FILL_COLORS[resolvedVariant],
          transition: 'width var(--motion-meter), background-color var(--motion-state)',
        }}
      />
    </div>
  );
}
