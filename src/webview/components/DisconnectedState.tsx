import { AlertCircle, Loader2, WifiOff } from 'lucide-react';

export interface DisconnectedStateProps {
  status: 'disconnected' | 'connecting' | 'error';
  message: string;
  onRetry: () => void;
  onOpenSettings?: () => void;
}

function getStatusPresentation(status: DisconnectedStateProps['status']) {
  switch (status) {
    case 'connecting':
      return {
        heading: 'Connecting to Antigravity...',
        badgeBg: 'var(--color-pill-thinking-bg)',
        badgeBorder: '1px solid var(--color-pill-thinking-border)',
        badgeColor: 'var(--color-pill-thinking-fg)',
        icon: <Loader2 size={20} className="ag-spin" aria-hidden="true" />,
      };
    case 'error':
      return {
        heading: 'Connection Error',
        badgeBg: 'var(--color-pill-error-bg)',
        badgeBorder: '1px solid var(--color-pill-error-border)',
        badgeColor: 'var(--color-pill-error-fg)',
        icon: <AlertCircle size={20} aria-hidden="true" />,
      };
    case 'disconnected':
      return {
        heading: 'Antigravity Offline',
        badgeBg: 'var(--color-pill-waiting-bg)',
        badgeBorder: '1px solid var(--color-pill-waiting-border)',
        badgeColor: 'var(--color-pill-waiting-fg)',
        icon: <WifiOff size={20} aria-hidden="true" />,
      };
  }
}

export function DisconnectedState({
  status,
  message,
  onRetry,
  onOpenSettings,
}: DisconnectedStateProps) {
  const presentation = getStatusPresentation(status);
  const detailMessage =
    message.trim().length > 0
      ? message
      : 'Unable to reach the local Antigravity language server.';
  const isConnecting = status === 'connecting';

  return (
    <section
      aria-live="polite"
      className="ag-surface-enter"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 'var(--space-md)',
        width: '100%',
        minWidth: 0,
        backgroundColor: 'var(--color-surface-container)',
        border: '1px solid var(--color-border-subtle)',
        borderRadius: 'var(--radius-md)',
        padding: 'var(--space-lg) var(--space-md)',
      }}
    >
      <div
        style={{
          width: 40,
          height: 40,
          borderRadius: 'var(--radius-full)',
          backgroundColor: presentation.badgeBg,
          border: presentation.badgeBorder,
          color: presentation.badgeColor,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {presentation.icon}
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-xs)',
          width: '100%',
          minWidth: 0,
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: '15px',
            fontWeight: 700,
            lineHeight: '20px',
            color: 'var(--color-on-surface)',
          }}
        >
          {presentation.heading}
        </h2>
        <p
          className="type-body-md"
          style={{
            margin: 0,
            color: 'var(--color-on-surface-variant)',
            overflowWrap: 'anywhere',
          }}
        >
          {detailMessage}
        </p>
      </div>

      <button
        type="button"
        onClick={onRetry}
        disabled={isConnecting}
        style={{
          borderRadius: 'var(--radius-full)',
          backgroundColor: 'var(--color-primary-container)',
          color: 'var(--color-on-primary)',
          border: '1px solid var(--color-pill-thinking-border)',
          fontFamily: 'var(--font-sans)',
          fontSize: '13px',
          fontWeight: 700,
          lineHeight: '18px',
          padding: '8px 16px',
          cursor: isConnecting ? 'not-allowed' : 'pointer',
          opacity: isConnecting ? 0.7 : 1,
          transition:
            'background-color var(--motion-state), opacity var(--motion-state)',
        }}
      >
        {isConnecting ? 'Connecting...' : 'Retry Connection'}
      </button>

      <p
        className="type-body-sm"
        style={{
          margin: 0,
          color: 'var(--color-on-surface-variant)',
        }}
      >
        Ensure Antigravity is active in this VS Code window, then click Retry
        Connection.
      </p>

      {onOpenSettings ? (
        <button
          type="button"
          onClick={onOpenSettings}
          className="type-label-md"
          style={{
            backgroundColor: 'transparent',
            border: 'none',
            padding: 'var(--space-xs) var(--space-sm)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--color-primary)',
            cursor: 'pointer',
            textDecoration: 'underline',
            textUnderlineOffset: '2px',
          }}
        >
          Open Extension Settings
        </button>
      ) : null}
    </section>
  );
}
