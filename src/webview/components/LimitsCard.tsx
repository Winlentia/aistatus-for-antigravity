import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Clock } from 'lucide-react';
import {
  PROVIDER_IDS,
  type ProviderId,
  type ProviderLimits,
  type QuotaPool,
} from '../../shared/types';
import {
  formatPercent,
  formatQuotaCount,
  formatResetCountdown,
  isQuotaWarning,
} from '../utils/formatters';
import { ProgressBar, SectionCard } from './ui';

export interface LimitsCardProps {
  selectedProvider: ProviderId;
  limits: Record<ProviderId, ProviderLimits>;
  warningThresholdPct: number;
  collapsed?: boolean;
  onToggleCollapse?: (collapsed: boolean) => void;
  onSelectProvider: (provider: ProviderId) => void;
}

const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Gemini',
  claude: 'Claude',
};

const COUNTDOWN_TICK_MS = 60_000;

interface QuotaPoolRowProps {
  pool: QuotaPool;
  providerLabel: string;
  accentVariant: 'secondary' | 'primary';
  defaultSubtitle: string;
  warningThresholdPct: number;
  nowMs: number;
}

function formatResetText(pool: QuotaPool, nowMs: number): string {
  const countdown = pool.resetsAtIso
    ? formatResetCountdown(pool.resetsAtIso, nowMs)
    : pool.resetsInText || '—';

  if (countdown === 'Now') {
    return 'Resets now';
  }
  if (countdown === '—') {
    return 'Reset —';
  }
  return `Resets in ${countdown}`;
}

interface QuotaPoolDisplay {
  isUnavailable: boolean;
  remainingPct: number;
  isWarning: boolean;
  text: string;
  color: string;
}

function getQuotaPoolDisplay(
  pool: QuotaPool,
  accentVariant: 'secondary' | 'primary',
  warningThresholdPct: number,
): QuotaPoolDisplay {
  const isUnavailable =
    pool.available === false ||
    (pool.available === undefined && pool.limit <= 0);

  if (isUnavailable) {
    return {
      isUnavailable: true,
      remainingPct: 0,
      isWarning: false,
      text: '--',
      color: 'var(--color-on-surface-variant)',
    };
  }

  const remainingPct = Number.isFinite(pool.percentage)
    ? Math.min(100, Math.max(0, 100 - pool.percentage))
    : 0;
  const isWarning = isQuotaWarning(remainingPct, warningThresholdPct);
  const color = isWarning
    ? 'var(--color-error)'
    : accentVariant === 'primary'
      ? 'var(--color-primary-container)'
      : 'var(--color-secondary)';

  return {
    isUnavailable: false,
    remainingPct,
    isWarning,
    text: formatPercent(remainingPct / 100),
    color,
  };
}

function QuotaPoolRow({
  pool,
  providerLabel,
  accentVariant,
  defaultSubtitle,
  warningThresholdPct,
  nowMs,
}: QuotaPoolRowProps) {
  const subtitle = pool.subtitle || defaultSubtitle;
  const display = getQuotaPoolDisplay(pool, accentVariant, warningThresholdPct);

  if (display.isUnavailable) {
    return (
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
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: 'var(--space-sm)',
            minWidth: 0,
          }}
        >
          <span
            className="type-body-md"
            style={{
              fontWeight: 600,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {pool.label}
          </span>
          <span
            className="type-body-sm"
            style={{
              color: 'var(--color-on-surface-variant)',
              flexShrink: 0,
            }}
          >
            Unavailable
          </span>
        </div>
        <span
          className="type-body-sm"
          style={{
            color: 'var(--color-on-surface-variant)',
            minWidth: 0,
          }}
        >
          {subtitle}
        </span>
      </div>
    );
  }

  const resetText = formatResetText(pool, nowMs);

  return (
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
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 'var(--space-sm)',
          minWidth: 0,
        }}
      >
        <span
          className="type-body-md"
          style={{
            fontWeight: 600,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {pool.label}
        </span>

        <span
          className="type-mono-sm tabular-nums"
          style={{
            display: 'inline-flex',
            alignItems: 'baseline',
            gap: 'var(--space-xs)',
            color: 'var(--color-on-surface-variant)',
            flexShrink: 0,
            whiteSpace: 'nowrap',
          }}
        >
          {pool.hasAbsoluteCounts && pool.limit > 0 ? (
            <span>{formatQuotaCount(pool.remaining, pool.limit)}</span>
          ) : null}
          <strong
            style={{
              color: display.color,
            }}
          >
            {display.text}
          </strong>
        </span>
      </div>

      <ProgressBar
        value={display.remainingPct}
        variant={display.isWarning ? 'error' : accentVariant}
        ariaLabel={`${providerLabel} ${pool.label} remaining`}
      />

      <div
        className="type-body-sm"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--space-sm)',
          color: 'var(--color-on-surface-variant)',
          minWidth: 0,
        }}
      >
        <span
          style={{
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {subtitle}
        </span>
        <span
          className="type-mono-sm tabular-nums"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 'var(--space-xs)',
            flexShrink: 0,
            whiteSpace: 'nowrap',
          }}
        >
          <Clock size={11} aria-hidden="true" />
          <span>{resetText}</span>
        </span>
      </div>
    </div>
  );
}

/**
 * Displays Daily and Weekly remaining quota meters for the selected provider
 * with accessible Gemini | Claude tab switching and live reset countdowns.
 */
export function LimitsCard({
  selectedProvider,
  limits,
  warningThresholdPct,
  collapsed,
  onToggleCollapse,
  onSelectProvider,
}: LimitsCardProps) {
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const tabRefs = useRef<Record<ProviderId, HTMLButtonElement | null>>({
    gemini: null,
    claude: null,
  });

  const isControlled = collapsed !== undefined;
  const isCollapsed = isControlled ? collapsed : uncontrolledCollapsed;

  const handleToggleCollapse = (nextCollapsed: boolean): void => {
    if (!isControlled) {
      setUncontrolledCollapsed(nextCollapsed);
    }
    onToggleCollapse?.(nextCollapsed);
  };

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, COUNTDOWN_TICK_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentProvider: ProviderId,
  ): void => {
    const currentIndex = PROVIDER_IDS.indexOf(currentProvider);
    let nextProvider: ProviderId | null = null;

    switch (event.key) {
      case 'ArrowRight':
        nextProvider = PROVIDER_IDS[(currentIndex + 1) % PROVIDER_IDS.length];
        break;
      case 'ArrowLeft':
        nextProvider =
          PROVIDER_IDS[
            (currentIndex - 1 + PROVIDER_IDS.length) % PROVIDER_IDS.length
          ];
        break;
      case 'Home':
        nextProvider = PROVIDER_IDS[0];
        break;
      case 'End':
        nextProvider = PROVIDER_IDS[PROVIDER_IDS.length - 1];
        break;
      default:
        return;
    }

    event.preventDefault();
    if (nextProvider !== selectedProvider) {
      onSelectProvider(nextProvider);
    }
    tabRefs.current[nextProvider]?.focus();
  };

  const activeLimits = limits[selectedProvider];
  const providerLabel = PROVIDER_LABELS[selectedProvider];
  const dailySummary = getQuotaPoolDisplay(
    activeLimits.daily,
    'primary',
    warningThresholdPct,
  );
  const weeklySummary = getQuotaPoolDisplay(
    activeLimits.weekly,
    'secondary',
    warningThresholdPct,
  );

  const collapsedSummary = (
    <span
      data-testid="limits-collapsed-summary"
      className="type-mono-sm tabular-nums"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        color: 'var(--color-on-surface-variant)',
        whiteSpace: 'nowrap',
        flexShrink: 0,
      }}
    >
      <span>
        D <strong style={{ color: dailySummary.color }}>{dailySummary.text}</strong>
      </span>
      <span aria-hidden="true">-</span>
      <span>
        W <strong style={{ color: weeklySummary.color }}>{weeklySummary.text}</strong>
      </span>
    </span>
  );

  const providerSwitcher = (
    <div
      role="tablist"
      aria-label="Quota provider"
      style={{
        backgroundColor: 'var(--color-surface-container-lowest)',
        border: '1px solid var(--color-border-subtle)',
        borderRadius: 'var(--radius-full)',
        padding: '2px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
      }}
    >
      {PROVIDER_IDS.map((provider) => {
        const isSelected = provider === selectedProvider;
        const activeBg =
          provider === 'gemini'
            ? 'var(--color-pill-thinking-bg)'
            : 'var(--color-pill-waiting-bg)';
        const activeColor =
          provider === 'gemini'
            ? 'var(--color-primary)'
            : 'var(--color-secondary)';
        const activeBorder =
          provider === 'gemini'
            ? '1px solid var(--color-pill-thinking-border)'
            : '1px solid var(--color-pill-waiting-border)';

        return (
          <button
            key={provider}
            ref={(element) => {
              tabRefs.current[provider] = element;
            }}
            type="button"
            role="tab"
            id={`limits-tab-${provider}`}
            aria-selected={isSelected}
            aria-controls="limits-tabpanel"
            tabIndex={isSelected ? 0 : -1}
            className="type-label-md"
            onClick={() => {
              if (provider !== selectedProvider) {
                onSelectProvider(provider);
              }
            }}
            onKeyDown={(event) => handleTabKeyDown(event, provider)}
            style={{
              backgroundColor: isSelected ? activeBg : 'transparent',
              color: isSelected
                ? activeColor
                : 'var(--color-on-surface-variant)',
              borderRadius: 'var(--radius-full)',
              padding: '2px 8px',
              border: isSelected ? activeBorder : '1px solid transparent',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              transition:
                'background-color var(--motion-state), color var(--motion-state)',
            }}
          >
            {PROVIDER_LABELS[provider]}
          </button>
        );
      })}
    </div>
  );

  return (
    <SectionCard
      id="section-limits"
      title="LIMITS"
      rightSlot={isCollapsed ? collapsedSummary : providerSwitcher}
      collapsible
      collapsed={isCollapsed}
      onToggleCollapse={handleToggleCollapse}
    >
      <div
        role="tabpanel"
        id="limits-tabpanel"
        aria-labelledby={`limits-tab-${selectedProvider}`}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-md)',
          minWidth: 0,
        }}
      >
        <QuotaPoolRow
          pool={activeLimits.daily}
          providerLabel={providerLabel}
          accentVariant="primary"
          defaultSubtitle="Remaining requests"
          warningThresholdPct={warningThresholdPct}
          nowMs={nowMs}
        />

        <div
          role="separator"
          style={{
            height: '1px',
            backgroundColor: 'var(--color-divider-subtle)',
            width: '100%',
          }}
        />

        <QuotaPoolRow
          pool={activeLimits.weekly}
          providerLabel={providerLabel}
          accentVariant="secondary"
          defaultSubtitle="Rolling 7-day pool"
          warningThresholdPct={warningThresholdPct}
          nowMs={nowMs}
        />
      </div>
    </SectionCard>
  );
}
