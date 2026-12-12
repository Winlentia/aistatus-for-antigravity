import { useEffect, useState } from 'react';
import { RotateCcw, ShieldCheck } from 'lucide-react';

export interface HardResetDialogProps {
  open: boolean;
  isResetting?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Dark-themed accessible confirmation overlay before triggering an extension hard reset.
 */
export function HardResetDialog({
  open,
  isResetting = false,
  onConfirm,
  onCancel,
}: HardResetDialogProps) {
  const [isCancelHovered, setIsCancelHovered] = useState<boolean>(false);
  const [isConfirmHovered, setIsConfirmHovered] = useState<boolean>(false);

  useEffect(() => {
    if (!open || isResetting) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isResetting, onCancel]);

  if (!open) {
    return null;
  }

  return (
    <div
      onClick={() => {
        if (!isResetting) {
          onCancel();
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--space-md)',
        backgroundColor: 'rgba(0, 0, 0, 0.62)',
        backdropFilter: 'blur(2px)',
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="hard-reset-dialog-title"
        aria-describedby="hard-reset-dialog-desc"
        data-testid="hard-reset-dialog"
        onClick={(event) => event.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '308px',
          backgroundColor: 'var(--color-surface-container)',
          border: '1px solid var(--color-border-subtle)',
          borderRadius: 'var(--radius-md)',
          padding: 'var(--space-lg)',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-md)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-sm)',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: '28px',
              height: '28px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--color-pill-thinking-bg)',
              border: '1px solid var(--color-pill-thinking-border)',
              color: 'var(--color-primary)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <RotateCcw size={14} aria-hidden="true" />
          </span>
          <h2
            id="hard-reset-dialog-title"
            style={{
              fontSize: '13px',
              fontWeight: 700,
              lineHeight: '18px',
              color: 'var(--color-on-surface)',
              margin: 0,
            }}
          >
            Hard Reset AIStatus?
          </h2>
        </div>

        <div
          id="hard-reset-dialog-desc"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-sm)',
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: '12px',
              lineHeight: '18px',
              color: 'var(--color-on-surface-variant)',
            }}
          >
            AIStatus will refresh its local listener, reconnect to Antigravity,
            and reload this panel.
          </p>

          <div
            style={{
              backgroundColor: 'var(--color-surface-container-low)',
              border: '1px solid var(--color-divider-subtle)',
              borderRadius: 'var(--radius-sm)',
              padding: 'var(--space-sm)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 'var(--space-xs)',
            }}
          >
            <ShieldCheck
              size={14}
              aria-hidden="true"
              style={{
                color: 'var(--color-tertiary)',
                flexShrink: 0,
                marginTop: '1px',
              }}
            />
            <span
              style={{
                fontSize: '11px',
                lineHeight: '16px',
                color: 'var(--color-on-surface-variant)',
              }}
            >
              Your AIStatus settings and Antigravity chats will not be lost —
              only the AIStatus extension will refresh.
            </span>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 'var(--space-sm)',
          }}
        >
          <button
            type="button"
            disabled={isResetting}
            onClick={isResetting ? undefined : onCancel}
            onMouseEnter={() => setIsCancelHovered(true)}
            onMouseLeave={() => setIsCancelHovered(false)}
            style={{
              backgroundColor:
                !isResetting && isCancelHovered
                  ? 'var(--color-surface-container-highest)'
                  : 'var(--color-surface-container-high)',
              color: 'var(--color-on-surface)',
              border: '1px solid var(--color-border-subtle)',
              borderRadius: 'var(--radius-sm)',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 600,
              lineHeight: '16px',
              cursor: isResetting ? 'not-allowed' : 'pointer',
              opacity: isResetting ? 0.5 : 1,
              transition:
                'background-color var(--motion-state), opacity var(--motion-state)',
            }}
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={isResetting}
            onClick={isResetting ? undefined : onConfirm}
            onMouseEnter={() => setIsConfirmHovered(true)}
            onMouseLeave={() => setIsConfirmHovered(false)}
            style={{
              backgroundColor:
                !isResetting && isConfirmHovered
                  ? 'var(--color-primary-container)'
                  : 'var(--color-primary)',
              color: 'var(--color-on-primary)',
              border: '1px solid transparent',
              borderRadius: 'var(--radius-sm)',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 700,
              lineHeight: '16px',
              cursor: isResetting ? 'not-allowed' : 'pointer',
              opacity: isResetting ? 0.7 : 1,
              transition:
                'background-color var(--motion-state), opacity var(--motion-state)',
            }}
          >
            {isResetting ? 'Resetting...' : 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}
