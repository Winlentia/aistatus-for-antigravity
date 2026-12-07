import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export interface SectionCardProps {
  title: string;
  headerMiddleSlot?: ReactNode;
  rightSlot?: ReactNode;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: (collapsed: boolean) => void;
  children: ReactNode;
  className?: string;
  id?: string;
}

/**
 * Tonal section card container with an uppercase tracked header,
 * optional middle metadata slot, optional right-side metadata/action slot,
 * and optional controlled or uncontrolled collapse behavior.
 */
export function SectionCard({
  title,
  headerMiddleSlot,
  rightSlot,
  collapsible = false,
  defaultCollapsed = false,
  collapsed,
  onToggleCollapse,
  children,
  className,
  id,
}: SectionCardProps) {
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState<boolean>(defaultCollapsed);
  const [isToggleHovered, setIsToggleHovered] = useState<boolean>(false);
  const generatedBodyId = useId();

  const isControlled = collapsed !== undefined;
  const isCollapsed = collapsible ? (isControlled ? collapsed : uncontrolledCollapsed) : false;
  const bodyId = id ? `${id}-body` : generatedBodyId;

  const handleToggle = () => {
    if (!collapsible) {
      return;
    }
    const nextCollapsed = !isCollapsed;
    if (!isControlled) {
      setUncontrolledCollapsed(nextCollapsed);
    }
    onToggleCollapse?.(nextCollapsed);
  };

  const hasHeaderMiddleSlot = headerMiddleSlot !== undefined;

  const titleHeading = (
    <h2
      className="type-title-sm"
      style={
        hasHeaderMiddleSlot
          ? {
              margin: 0,
              color: 'var(--color-on-surface-variant)',
              textTransform: 'uppercase',
              flexShrink: 0,
              whiteSpace: 'nowrap',
            }
          : {
              margin: 0,
              color: 'var(--color-on-surface-variant)',
              textTransform: 'uppercase',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }
      }
    >
      {title}
    </h2>
  );

  return (
    <section
      id={id}
      className={className}
      style={{
        backgroundColor: 'var(--color-surface-container)',
        border: '1px solid var(--color-border-subtle)',
        borderRadius: 'var(--radius-md)',
        padding: 'var(--space-md)',
        width: '100%',
        minWidth: 0,
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--space-sm)',
          minWidth: 0,
        }}
      >
        {hasHeaderMiddleSlot ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-sm)',
              minWidth: 0,
              flex: 1,
            }}
          >
            {titleHeading}
            <div style={{ minWidth: 0, flex: 1 }}>{headerMiddleSlot}</div>
          </div>
        ) : (
          titleHeading
        )}

        {(rightSlot !== undefined || collapsible) && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--space-xs)',
              flexShrink: 0,
            }}
          >
            {rightSlot}
            {collapsible && (
              <button
                type="button"
                aria-expanded={!isCollapsed}
                aria-controls={bodyId}
                aria-label={isCollapsed ? `Expand ${title}` : `Collapse ${title}`}
                onClick={handleToggle}
                onMouseEnter={() => setIsToggleHovered(true)}
                onMouseLeave={() => setIsToggleHovered(false)}
                style={{
                  width: '24px',
                  height: '24px',
                  padding: 0,
                  borderRadius: 'var(--radius-sm)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  border: '1px solid transparent',
                  backgroundColor: isToggleHovered
                    ? 'var(--color-surface-container-high)'
                    : 'transparent',
                  color: 'var(--color-on-surface-variant)',
                  cursor: 'pointer',
                  transition: 'background-color var(--motion-state), color var(--motion-state)',
                }}
              >
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  style={{
                    transform: isCollapsed ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform var(--motion-state)',
                  }}
                />
              </button>
            )}
          </div>
        )}
      </div>

      {!isCollapsed && (
        <div
          id={bodyId}
          style={{
            marginTop: 'var(--space-sm)',
            minWidth: 0,
          }}
        >
          {children}
        </div>
      )}
    </section>
  );
}
