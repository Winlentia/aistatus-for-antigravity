import { ArrowUpRight, Pin, PinOff, RefreshCw, RotateCcw, Settings } from 'lucide-react';
import type {
  AgentActivityStatus,
  ConnectionStatus,
  WindowMode,
} from '../../shared/types';
import { IconButton, StatusPill, type StatusPillVariant } from './ui';

export interface HeaderBarProps {
  workspaceName?: string | null;
  connectionStatus: ConnectionStatus;
  agentStatus: AgentActivityStatus;
  isRefreshing?: boolean;
  isHardResetting?: boolean;
  windowMode?: WindowMode;
  alwaysOnTop?: boolean;
  onHardReset?: () => void;
  onRefresh: () => void;
  onPopOut?: () => void;
  onToggleAlwaysOnTop?: () => void;
  onOpenSettings: () => void;
}

export function mapHeaderStatusPillVariant(
  connectionStatus: ConnectionStatus,
  agentStatus: AgentActivityStatus,
): StatusPillVariant {
  switch (connectionStatus) {
    case 'connected':
      if (agentStatus === 'thinking' || agentStatus === 'working') {
        return 'thinking';
      }
      if (agentStatus === 'waiting_for_input') {
        return 'waiting';
      }
      if (agentStatus === 'disconnected') {
        return 'disconnected';
      }
      return 'listening';
    case 'connecting':
      return 'connecting';
    case 'error':
      return 'error';
    case 'disconnected':
      return 'disconnected';
  }
}

export function HeaderBar({
  workspaceName,
  connectionStatus,
  agentStatus,
  isRefreshing = false,
  isHardResetting = false,
  windowMode = 'sidebar',
  alwaysOnTop = false,
  onHardReset,
  onRefresh,
  onPopOut,
  onToggleAlwaysOnTop,
  onOpenSettings,
}: HeaderBarProps) {
  const pillVariant = mapHeaderStatusPillVariant(connectionStatus, agentStatus);
  const normalizedWorkspaceName = workspaceName?.trim() || null;

  return (
    <header
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        rowGap: 'var(--space-xs)',
        columnGap: 'var(--space-sm)',
        width: '100%',
        minWidth: 0,
        padding: 'var(--space-sm) var(--space-md)',
        borderBottom: '1px solid var(--color-border-subtle)',
        backgroundColor: 'var(--color-surface)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-sm)',
          minWidth: 0,
          maxWidth: '100%',
          flex: '0 1 auto',
        }}
      >
        <span
          aria-hidden="true"
          className="type-mono-sm"
          style={{
            width: 24,
            height: 24,
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--color-surface-container-high)',
            color: 'var(--color-on-surface)',
            border: '1px solid var(--color-border-subtle)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 700,
            flexShrink: 0,
            userSelect: 'none',
          }}
        >
          ai
        </span>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            rowGap: '2px',
            columnGap: 'var(--space-xs)',
            minWidth: 0,
          }}
        >
          <span
            style={{
              color: 'var(--color-on-surface)',
              fontWeight: 700,
              fontSize: '13px',
              lineHeight: '18px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            AIStatus
          </span>
          {normalizedWorkspaceName && (
            <>
              <span
                aria-hidden="true"
                style={{
                  color: 'var(--color-on-surface-variant)',
                  fontWeight: 500,
                  fontSize: '12px',
                  lineHeight: '18px',
                  flexShrink: 0,
                  userSelect: 'none',
                }}
              >
                -
              </span>
              <span
                data-testid="header-workspace-name"
                title={normalizedWorkspaceName}
                style={{
                  color: 'var(--color-on-surface-variant)',
                  fontWeight: 500,
                  fontSize: '12px',
                  lineHeight: '18px',
                  whiteSpace: 'normal',
                  overflowWrap: 'anywhere',
                  minWidth: 0,
                }}
              >
                {normalizedWorkspaceName}
              </span>
            </>
          )}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-xs)',
          flexShrink: 0,
          marginLeft: 'auto',
        }}
      >
        <StatusPill variant={pillVariant} />
        {onHardReset ? (
          <IconButton
            icon={<RotateCcw size={14} />}
            label="Hard reset AIStatus"
            onClick={onHardReset}
            disabled={isHardResetting}
            spinning={isHardResetting}
          />
        ) : null}
        <IconButton
          icon={<RefreshCw size={14} />}
          label="Refresh telemetry"
          onClick={onRefresh}
          spinning={isRefreshing}
        />
        {windowMode === 'floating' && onToggleAlwaysOnTop ? (
          <IconButton
            icon={alwaysOnTop ? <Pin size={14} /> : <PinOff size={14} />}
            label={alwaysOnTop ? 'Disable always on top' : 'Enable always on top'}
            active={alwaysOnTop}
            ariaPressed={alwaysOnTop}
            onClick={onToggleAlwaysOnTop}
          />
        ) : windowMode === 'sidebar' && onPopOut ? (
          <IconButton
            icon={<ArrowUpRight size={14} />}
            label="Pop out to floating window"
            onClick={onPopOut}
          />
        ) : null}
        <IconButton
          icon={<Settings size={14} />}
          label="Open settings"
          onClick={onOpenSettings}
        />
      </div>
    </header>
  );
}
