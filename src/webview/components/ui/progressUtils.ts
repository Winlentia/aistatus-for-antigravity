export type ProgressVariant = 'primary' | 'secondary' | 'tertiary' | 'error';

/**
 * Clamps a numeric percentage to the [0, 100] range.
 * Non-finite inputs map safely: NaN and -Infinity -> 0, +Infinity -> 100.
 */
export function clampPercentage(value: number): number {
  if (!Number.isFinite(value)) {
    return value === Infinity ? 100 : 0;
  }
  return Math.min(100, Math.max(0, value));
}

/**
 * Formats a percentage value with bounded decimal precision after clamping to [0, 100].
 */
export function formatPercentage(value: number, decimals = 0): string {
  const clamped = clampPercentage(value);
  const safeDecimals = Number.isFinite(decimals)
    ? Math.min(4, Math.max(0, Math.trunc(decimals)))
    : 0;
  return `${clamped.toFixed(safeDecimals)}%`;
}

/**
 * Resolves the visual progress bar variant, escalating to 'error' when the
 * clamped percentage meets or exceeds a finite warning threshold.
 */
export function resolveProgressVariant(
  percentage: number,
  warningThresholdPct?: number,
  defaultVariant: ProgressVariant = 'primary',
): ProgressVariant {
  if (
    warningThresholdPct !== undefined &&
    Number.isFinite(warningThresholdPct) &&
    clampPercentage(percentage) >= warningThresholdPct
  ) {
    return 'error';
  }
  return defaultVariant;
}
