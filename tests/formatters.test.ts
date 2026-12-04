import { describe, expect, it } from 'vitest';
import {
  formatCompactTokenCount,
  formatCompactTokens,
  formatPercent,
  formatQuotaCount,
  formatResetCountdown,
  isQuotaWarning,
} from '../src/webview/utils/formatters';

describe('formatResetCountdown', () => {
  const baseNow = Date.parse('2026-01-15T12:00:00.000Z');

  it('formats minutes, hours, and days cleanly', () => {
    expect(formatResetCountdown('2026-01-15T12:45:00.000Z', baseNow)).toBe('45m');
    expect(formatResetCountdown('2026-01-15T16:12:00.000Z', baseNow)).toBe('4h 12m');
    expect(formatResetCountdown('2026-01-15T14:00:00.000Z', baseNow)).toBe('2h');
    expect(formatResetCountdown('2026-01-19T02:30:00.000Z', baseNow)).toBe('3d 14h');
    expect(formatResetCountdown('2026-01-17T12:00:00.000Z', baseNow)).toBe('2d');
  });

  it('handles sub-minute, exact now, and past timestamps', () => {
    expect(formatResetCountdown('2026-01-15T12:00:45.000Z', baseNow)).toBe('<1m');
    expect(formatResetCountdown('2026-01-15T12:00:00.001Z', baseNow)).toBe('<1m');
    expect(formatResetCountdown('2026-01-15T12:00:00.000Z', baseNow)).toBe('Now');
    expect(formatResetCountdown('2026-01-15T11:55:00.000Z', baseNow)).toBe('Now');
  });

  it('supports Date instances and defaults now to current time when omitted', () => {
    expect(
      formatResetCountdown('2026-01-15T12:15:00.000Z', new Date(baseNow)),
    ).toBe('15m');

    const futureIso = new Date(Date.now() + 10 * 60_000 + 5_000).toISOString();
    expect(formatResetCountdown(futureIso)).toBe('10m');
  });

  it('returns em-dash for null, undefined, blank, or invalid dates/now', () => {
    expect(formatResetCountdown(null, baseNow)).toBe('—');
    expect(formatResetCountdown(undefined, baseNow)).toBe('—');
    expect(formatResetCountdown('', baseNow)).toBe('—');
    expect(formatResetCountdown('   ', baseNow)).toBe('—');
    expect(formatResetCountdown('not-a-date', baseNow)).toBe('—');
    expect(formatResetCountdown('2026-01-15T12:45:00.000Z', Number.NaN)).toBe('—');
    expect(
      formatResetCountdown('2026-01-15T12:45:00.000Z', new Date('invalid')),
    ).toBe('—');
  });
});

describe('formatCompactTokenCount & formatCompactTokens', () => {
  it('formats single token counts across sub-1k, k, and M ranges', () => {
    expect(formatCompactTokenCount(0)).toBe('0');
    expect(formatCompactTokenCount(-50)).toBe('0');
    expect(formatCompactTokenCount(Number.NaN)).toBe('0');
    expect(formatCompactTokenCount(Number.POSITIVE_INFINITY)).toBe('0');

    expect(formatCompactTokenCount(512)).toBe('512');
    expect(formatCompactTokenCount(999)).toBe('999');

    expect(formatCompactTokenCount(1_000)).toBe('1k');
    expect(formatCompactTokenCount(1_500)).toBe('1.5k');
    expect(formatCompactTokenCount(32_900)).toBe('32.9k');
    expect(formatCompactTokenCount(512_000)).toBe('512k');

    expect(formatCompactTokenCount(999_999)).toBe('1M');
    expect(formatCompactTokenCount(1_000_000)).toBe('1M');
    expect(formatCompactTokenCount(1_250_000)).toBe('1.3M');
    expect(formatCompactTokenCount(1_500_000)).toBe('1.5M');
  });

  it('formats used/max token pairs and handles invalid inputs', () => {
    expect(formatCompactTokens(32_900, 512_000)).toBe('32.9k/512k');
    expect(formatCompactTokens(0, 128_000)).toBe('0/128k');
    expect(formatCompactTokens(-100, 1_500_000)).toBe('0/1.5M');
    expect(formatCompactTokens(400, 1_000)).toBe('400/1k');

    expect(formatCompactTokens(null, 512_000)).toBe('—');
    expect(formatCompactTokens(32_900, null)).toBe('—');
    expect(formatCompactTokens(undefined, 512_000)).toBe('—');
    expect(formatCompactTokens(32_900, undefined)).toBe('—');
    expect(formatCompactTokens(32_900, 0)).toBe('—');
    expect(formatCompactTokens(32_900, -10)).toBe('—');
    expect(formatCompactTokens(Number.NaN, 512_000)).toBe('—');
    expect(formatCompactTokens(32_900, Number.POSITIVE_INFINITY)).toBe('—');
  });
});

describe('formatQuotaCount', () => {
  it('formats count pairs with US thousands separators', () => {
    expect(formatQuotaCount(142, 200)).toBe('142 / 200');
    expect(formatQuotaCount(840, 1200)).toBe('840 / 1,200');
    expect(formatQuotaCount(12500, 50000)).toBe('12,500 / 50,000');
    expect(formatQuotaCount(0, 100)).toBe('0 / 100');
    expect(formatQuotaCount(14.6, 199.4)).toBe('15 / 199');
  });

  it('clamps negative values to 0 and returns em-dash for invalid inputs', () => {
    expect(formatQuotaCount(-25, 200)).toBe('0 / 200');
    expect(formatQuotaCount(null, 200)).toBe('—');
    expect(formatQuotaCount(10, null)).toBe('—');
    expect(formatQuotaCount(undefined, 200)).toBe('—');
    expect(formatQuotaCount(10, undefined)).toBe('—');
    expect(formatQuotaCount(10, 0)).toBe('—');
    expect(formatQuotaCount(10, -5)).toBe('—');
    expect(formatQuotaCount(Number.NaN, 200)).toBe('—');
    expect(formatQuotaCount(10, Number.POSITIVE_INFINITY)).toBe('—');
  });
});

describe('formatPercent', () => {
  it('formats fractions with optional decimal places', () => {
    expect(formatPercent(0.71)).toBe('71%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(1)).toBe('100%');
    expect(formatPercent(0.064, 1)).toBe('6.4%');
    expect(formatPercent(0.12345, 2)).toBe('12.35%');
  });

  it('clamps fractions and decimals safely including non-finite values', () => {
    expect(formatPercent(1.5)).toBe('100%');
    expect(formatPercent(-0.2)).toBe('0%');
    expect(formatPercent(Number.NaN)).toBe('0%');
    expect(formatPercent(Number.NEGATIVE_INFINITY)).toBe('0%');
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe('100%');

    expect(formatPercent(0.5, -2)).toBe('50%');
    expect(formatPercent(0.5, 10)).toBe('50.0000%');
    expect(formatPercent(0.5, Number.NaN)).toBe('50%');
    expect(formatPercent(0.5, Number.POSITIVE_INFINITY)).toBe('50%');
  });
});

describe('isQuotaWarning', () => {
  it('evaluates warning threshold at default 80% usage (<=20% remaining)', () => {
    expect(isQuotaWarning(20)).toBe(true);
    expect(isQuotaWarning(19.9)).toBe(true);
    expect(isQuotaWarning(0)).toBe(true);
    expect(isQuotaWarning(21)).toBe(false);
    expect(isQuotaWarning(100)).toBe(false);
  });

  it('respects custom thresholds and handles clamping / non-finite inputs', () => {
    expect(isQuotaWarning(10, 90)).toBe(true);
    expect(isQuotaWarning(11, 90)).toBe(false);

    expect(isQuotaWarning(-10)).toBe(true);
    expect(isQuotaWarning(150)).toBe(false);
    expect(isQuotaWarning(Number.NaN)).toBe(true);
    expect(isQuotaWarning(Number.NEGATIVE_INFINITY)).toBe(true);
    expect(isQuotaWarning(Number.POSITIVE_INFINITY)).toBe(false);

    expect(isQuotaWarning(20, Number.NaN)).toBe(true);
    expect(isQuotaWarning(21, Number.NaN)).toBe(false);
    expect(isQuotaWarning(100, -10)).toBe(true);
    expect(isQuotaWarning(1, 150)).toBe(false);
    expect(isQuotaWarning(0, 150)).toBe(true);
  });
});
