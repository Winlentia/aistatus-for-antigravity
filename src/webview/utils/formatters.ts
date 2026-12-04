const enUsNumberFormat = new Intl.NumberFormat('en-US');

function clampUnitInterval(value: number): number {
  if (Number.isNaN(value)) {
    return 0;
  }
  if (!Number.isFinite(value)) {
    return value > 0 ? 1 : 0;
  }
  return Math.min(1, Math.max(0, value));
}

function clampPercent(value: number, fallbackWhenNonFinite: number): number {
  if (Number.isNaN(value)) {
    return fallbackWhenNonFinite;
  }
  if (!Number.isFinite(value)) {
    return value > 0 ? 100 : 0;
  }
  return Math.min(100, Math.max(0, value));
}

/**
 * Formats an ISO reset timestamp into a compact human-readable countdown
 * (e.g. `Now`, `<1m`, `45m`, `4h 12m`, `3d 14h`, or `—` when invalid).
 */
export function formatResetCountdown(
  resetAtIso: string | null | undefined,
  now?: Date | number,
): string {
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now();
  if (typeof resetAtIso !== 'string' || !Number.isFinite(nowMs)) {
    return '—';
  }

  const trimmed = resetAtIso.trim();
  if (trimmed.length === 0) {
    return '—';
  }

  const targetMs = Date.parse(trimmed);
  if (Number.isNaN(targetMs)) {
    return '—';
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return 'Now';
  }
  if (diffMs < 60_000) {
    return '<1m';
  }

  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

/**
 * Formats a single token count into a compact label (`0`, `512`, `32.9k`, `1.3M`).
 */
export function formatCompactTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return '0';
  }
  if (tokens < 1_000) {
    return String(Math.round(tokens));
  }
  if (tokens < 1_000_000) {
    const kRounded = (tokens / 1_000).toFixed(1).replace(/\.0$/, '');
    if (kRounded === '1000') {
      return '1M';
    }
    return `${kRounded}k`;
  }
  const mRounded = (tokens / 1_000_000).toFixed(1).replace(/\.0$/, '');
  return `${mRounded}M`;
}

/**
 * Formats a used/max token pair as `<used>/<max>` (e.g. `32.9k/512k`), or `—` when invalid.
 */
export function formatCompactTokens(
  used: number | null | undefined,
  max: number | null | undefined,
): string {
  if (
    used == null ||
    max == null ||
    !Number.isFinite(used) ||
    !Number.isFinite(max) ||
    max <= 0
  ) {
    return '—';
  }
  return `${formatCompactTokenCount(Math.max(0, used))}/${formatCompactTokenCount(max)}`;
}

/**
 * Formats a quota count pair with US thousands separators (`840 / 1,200`), or `—` when invalid.
 */
export function formatQuotaCount(
  value: number | null | undefined,
  limit: number | null | undefined,
): string {
  if (
    value == null ||
    limit == null ||
    !Number.isFinite(value) ||
    !Number.isFinite(limit) ||
    limit <= 0
  ) {
    return '—';
  }
  const formattedValue = enUsNumberFormat.format(Math.round(Math.max(0, value)));
  const formattedLimit = enUsNumberFormat.format(Math.round(limit));
  return `${formattedValue} / ${formattedLimit}`;
}

/**
 * Formats a fraction in `[0, 1]` as a percentage string with `0`–`4` decimal places.
 */
export function formatPercent(fraction: number, decimals = 0): string {
  const clamped = clampUnitInterval(fraction);
  const safeDecimals = Number.isFinite(decimals)
    ? Math.min(4, Math.max(0, Math.trunc(decimals)))
    : 0;
  return `${(clamped * 100).toFixed(safeDecimals)}%`;
}

/**
 * Returns true when used percentage (`100 - remainingPercent`) meets or exceeds the warning threshold.
 */
export function isQuotaWarning(
  remainingPercent: number,
  warningUsageThresholdPct = 80,
): boolean {
  const clampedRemaining = clampPercent(remainingPercent, 0);
  const safeThreshold = Number.isFinite(warningUsageThresholdPct)
    ? Math.min(100, Math.max(0, warningUsageThresholdPct))
    : 80;
  const usedPercent = 100 - clampedRemaining;
  return usedPercent >= safeThreshold;
}
