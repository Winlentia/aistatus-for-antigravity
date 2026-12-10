import { Loader2 } from 'lucide-react';

export type StatusPillVariant =
  | 'listening'
  | 'thinking'
  | 'waiting'
  | 'waiting_subagent'
  | 'idle'
  | 'disconnected'
  | 'connecting'
  | 'error';

export interface StatusPillProps {
  variant: StatusPillVariant;
  label?: string;
  showIndicator?: boolean;
  className?: string;
}

interface VariantStyle {
  defaultLabel: string;
  backgroundColor: string;
  borderColor: string;
  color: string;
  indicatorType: 'dot' | 'spinner';
}

const VARIANT_CONFIG: Record<StatusPillVariant, VariantStyle> = {
  listening: {
    defaultLabel: 'Listening',
    backgroundColor: 'var(--color-pill-listening-bg)',
    borderColor: 'var(--color-pill-listening-border)',
    color: 'var(--color-pill-listening-fg)',
    indicatorType: 'dot',
  },
  thinking: {
    defaultLabel: 'Thinking...',
    backgroundColor: 'var(--color-pill-thinking-bg)',
    borderColor: 'var(--color-pill-thinking-border)',
    color: 'var(--color-pill-thinking-fg)',
    indicatorType: 'spinner',
  },
  waiting: {
    defaultLabel: 'Needs Input',
    backgroundColor: 'var(--color-pill-waiting-bg)',
    borderColor: 'var(--color-pill-waiting-border)',
    color: 'var(--color-pill-waiting-fg)',
    indicatorType: 'dot',
  },
  waiting_subagent: {
    defaultLabel: 'Waiting Subagent',
    backgroundColor: 'var(--color-pill-waiting-bg)',
    borderColor: 'var(--color-pill-waiting-border)',
    color: 'var(--color-pill-waiting-fg)',
    indicatorType: 'spinner',
  },
  idle: {
    defaultLabel: 'Idle',
    backgroundColor: 'var(--color-surface-container-high)',
    borderColor: 'var(--color-border-subtle)',
    color: 'var(--color-on-surface-variant)',
    indicatorType: 'dot',
  },
  connecting: {
    defaultLabel: 'Connecting...',
    backgroundColor: 'var(--color-pill-thinking-bg)',
    borderColor: 'var(--color-pill-thinking-border)',
    color: 'var(--color-pill-thinking-fg)',
    indicatorType: 'spinner',
  },
  disconnected: {
    defaultLabel: 'Disconnected',
    backgroundColor: 'var(--color-pill-error-bg)',
    borderColor: 'var(--color-pill-error-border)',
    color: 'var(--color-pill-error-fg)',
    indicatorType: 'dot',
  },
  error: {
    defaultLabel: 'Error',
    backgroundColor: 'var(--color-pill-error-bg)',
    borderColor: 'var(--color-pill-error-border)',
    color: 'var(--color-pill-error-fg)',
    indicatorType: 'dot',
  },
};

/**
 * Compact pill badge indicating connection or agent activity state.
 */
export function StatusPill({
  variant,
  label,
  showIndicator = true,
  className,
}: StatusPillProps) {
  const config = VARIANT_CONFIG[variant];
  const resolvedLabel = label ?? config.defaultLabel;
  const pillClassName = className ? `type-label-md ${className}` : 'type-label-md';

  return (
    <span
      className={pillClassName}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '3px 10px',
        borderRadius: 'var(--radius-full)',
        backgroundColor: config.backgroundColor,
        border: `1px solid ${config.borderColor}`,
        color: config.color,
        whiteSpace: 'nowrap',
        flexShrink: 0,
        transition:
          'background-color var(--motion-state), border-color var(--motion-state), color var(--motion-state)',
      }}
    >
      {showIndicator &&
        (config.indicatorType === 'spinner' ? (
          <Loader2 size={11} className="ag-spin" aria-hidden="true" />
        ) : (
          <span
            aria-hidden="true"
            style={{
              width: '6px',
              height: '6px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: 'currentColor',
              flexShrink: 0,
            }}
          />
        ))}
      <span>{resolvedLabel}</span>
    </span>
  );
}
