import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  CircleDot,
  History,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  type ActiveChatContext,
  type AgentActivityState,
  MAX_RECENT_CHATS,
  type RecentChatSummary,
} from '../../shared/types';
import { formatCompactTokens, formatPercent } from '../utils/formatters';
import { ProgressBar, SectionCard } from './ui';

export interface ActiveChatCardProps {
  activeChat: ActiveChatContext | null;
  recentChats?: readonly RecentChatSummary[];
  pinnedCascadeId?: string | null;
  isRefreshing?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: (collapsed: boolean) => void;
  onOpenChat?: (cascadeId?: string) => void;
  onRefreshChat?: () => void;
  onSelectChat?: (cascadeId: string | null) => void;
}

function renderRecentChatStatusIcon(status: AgentActivityState) {
  switch (status) {
    case 'thinking':
      return (
        <Loader2
          size={11}
          className="ag-spin"
          aria-hidden="true"
          style={{ color: 'var(--color-primary)', flexShrink: 0 }}
        />
      );
    case 'waiting_for_input':
      return (
        <CircleDot
          size={11}
          aria-hidden="true"
          style={{ color: 'var(--color-secondary)', flexShrink: 0 }}
        />
      );
    case 'idle':
      return (
        <CheckCircle2
          size={11}
          aria-hidden="true"
          style={{ color: 'var(--color-tertiary)', flexShrink: 0 }}
        />
      );
    case 'disconnected':
    default:
      return (
        <CircleDot
          size={11}
          aria-hidden="true"
          style={{ color: 'var(--color-on-surface-variant)', flexShrink: 0 }}
        />
      );
  }
}

/**
 * Displays active chat identity (title, model), recent chat switcher/refresh
 * header controls, and context window consumption with an empty-session fallback.
 */
export function ActiveChatCard({
  activeChat,
  recentChats = [],
  pinnedCascadeId = null,
  isRefreshing = false,
  collapsed,
  onToggleCollapse,
  onOpenChat,
  onRefreshChat,
  onSelectChat,
}: ActiveChatCardProps) {
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [switcherHovered, setSwitcherHovered] = useState(false);
  const [refreshHovered, setRefreshHovered] = useState(false);
  const [hoveredMenuItemKey, setHoveredMenuItemKey] = useState<string | null>(
    null,
  );
  const cardRef = useRef<HTMLDivElement | null>(null);

  const isControlled = collapsed !== undefined;
  const isCollapsed = isControlled ? collapsed : uncontrolledCollapsed;

  const handleToggleCollapse = (nextCollapsed: boolean): void => {
    if (!isControlled) {
      setUncontrolledCollapsed(nextCollapsed);
    }
    if (nextCollapsed) {
      setMenuOpen(false);
    }
    onToggleCollapse?.(nextCollapsed);
  };

  useEffect(() => {
    if (isCollapsed) {
      setMenuOpen(false);
    }
  }, [isCollapsed]);

  const visibleRecentChats = recentChats.slice(0, MAX_RECENT_CHATS);
  const showSwitcher =
    visibleRecentChats.length > 0 || pinnedCascadeId !== null;
  const hasRefreshAction = typeof onRefreshChat === 'function';
  const hasHeaderActions =
    pinnedCascadeId !== null || showSwitcher || hasRefreshAction;

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handleMouseDown = (event: MouseEvent): void => {
      if (
        cardRef.current &&
        event.target instanceof Node &&
        !cardRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const headerActions = hasHeaderActions ? (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--space-xs)',
      }}
    >
      {pinnedCascadeId !== null && (
        <span
          className="type-label-md"
          style={{
            color: 'var(--color-primary)',
            backgroundColor: 'var(--color-pill-thinking-bg)',
            border: '1px solid var(--color-pill-thinking-border)',
            borderRadius: 'var(--radius-full)',
            padding: '1px 6px',
            fontSize: '10px',
            lineHeight: '14px',
            whiteSpace: 'nowrap',
          }}
        >
          Pinned
        </span>
      )}

      {showSwitcher && (
        <button
          type="button"
          aria-label="Switch active chat"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={
            pinnedCascadeId !== null
              ? 'Switch active chat (Pinned)'
              : 'Switch active chat'
          }
          onClick={() => {
            if (isCollapsed) {
              handleToggleCollapse(false);
              setMenuOpen(true);
              return;
            }
            setMenuOpen((prev) => !prev);
          }}
          onMouseEnter={() => setSwitcherHovered(true)}
          onMouseLeave={() => setSwitcherHovered(false)}
          style={{
            width: '24px',
            height: '24px',
            padding: 0,
            borderRadius: 'var(--radius-sm)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            border: menuOpen
              ? '1px solid var(--color-pill-thinking-border)'
              : '1px solid transparent',
            backgroundColor: menuOpen
              ? 'var(--color-pill-thinking-bg)'
              : switcherHovered
                ? 'var(--color-surface-container-high)'
                : 'transparent',
            color:
              pinnedCascadeId !== null || menuOpen
                ? 'var(--color-primary)'
                : switcherHovered
                  ? 'var(--color-on-surface)'
                  : 'var(--color-on-surface-variant)',
            cursor: 'pointer',
            transition:
              'background-color var(--motion-state), color var(--motion-state), border-color var(--motion-state)',
          }}
        >
          <History size={13} aria-hidden="true" />
        </button>
      )}

      {hasRefreshAction && (
        <button
          type="button"
          aria-label="Refresh active chat"
          title="Refresh active chat"
          onClick={() => {
            setMenuOpen(false);
            onRefreshChat();
          }}
          onMouseEnter={() => setRefreshHovered(true)}
          onMouseLeave={() => setRefreshHovered(false)}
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
            backgroundColor: refreshHovered
              ? 'var(--color-surface-container-high)'
              : 'transparent',
            color: refreshHovered
              ? 'var(--color-on-surface)'
              : 'var(--color-on-surface-variant)',
            cursor: 'pointer',
            transition:
              'background-color var(--motion-state), color var(--motion-state)',
          }}
        >
          <span
            aria-hidden="true"
            className={isRefreshing ? 'ag-spin' : undefined}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <RefreshCw size={13} aria-hidden="true" />
          </span>
        </button>
      )}
    </div>
  ) : undefined;

  const isAutoSelected = pinnedCascadeId === null;

  const dropdownPanel =
    menuOpen && showSwitcher ? (
      <div
        role="menu"
        aria-label="Recent chats"
        style={{
          backgroundColor: 'var(--color-surface-container-lowest)',
          border: '1px solid var(--color-border-subtle)',
          borderRadius: 'var(--radius-sm)',
          padding: 'var(--space-xs)',
          marginBottom: 'var(--space-sm)',
          display: 'flex',
          flexDirection: 'column',
          gap: '2px',
          minWidth: 0,
        }}
      >
        <button
          type="button"
          role="menuitemradio"
          aria-checked={isAutoSelected}
          onClick={() => {
            onSelectChat?.(null);
            setMenuOpen(false);
          }}
          onMouseEnter={() => setHoveredMenuItemKey('__auto__')}
          onMouseLeave={() => setHoveredMenuItemKey(null)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-xs)',
            width: '100%',
            padding: '5px var(--space-xs)',
            border: 'none',
            borderRadius: 'var(--radius-sm)',
            cursor: 'pointer',
            minWidth: 0,
            textAlign: 'left',
            backgroundColor: isAutoSelected
              ? 'var(--color-row-active-bg)'
              : hoveredMenuItemKey === '__auto__'
                ? 'var(--color-surface-container-high)'
                : 'transparent',
            color: isAutoSelected
              ? 'var(--color-on-surface)'
              : 'var(--color-on-surface-variant)',
            transition: 'background-color var(--motion-state)',
          }}
        >
          <span
            className="type-body-sm"
            style={{
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontWeight: isAutoSelected ? 600 : 500,
            }}
          >
            Auto (Latest)
          </span>
          {isAutoSelected && (
            <Check
              size={12}
              aria-hidden="true"
              style={{ color: 'var(--color-primary)', flexShrink: 0 }}
            />
          )}
        </button>

        {visibleRecentChats.length > 0 && (
          <div
            role="separator"
            style={{
              height: '1px',
              backgroundColor: 'var(--color-divider-subtle)',
              margin: '2px 0',
            }}
          />
        )}

        {visibleRecentChats.map((chat) => {
          const isSelected =
            pinnedCascadeId !== null
              ? chat.cascadeId === pinnedCascadeId
              : chat.cascadeId === activeChat?.cascadeId;
          const chatTitle = chat.title.trim() || chat.cascadeId;

          return (
            <button
              key={chat.cascadeId}
              type="button"
              role="menuitemradio"
              aria-checked={isSelected}
              title={chatTitle}
              onClick={() => {
                onSelectChat?.(chat.cascadeId);
                setMenuOpen(false);
              }}
              onMouseEnter={() => setHoveredMenuItemKey(chat.cascadeId)}
              onMouseLeave={() => setHoveredMenuItemKey(null)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-xs)',
                width: '100%',
                padding: '5px var(--space-xs)',
                border: 'none',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
                minWidth: 0,
                textAlign: 'left',
                backgroundColor: isSelected
                  ? 'var(--color-row-active-bg)'
                  : hoveredMenuItemKey === chat.cascadeId
                    ? 'var(--color-surface-container-high)'
                    : 'transparent',
                color: isSelected
                  ? 'var(--color-on-surface)'
                  : 'var(--color-on-surface-variant)',
                transition: 'background-color var(--motion-state)',
              }}
            >
              {renderRecentChatStatusIcon(chat.status)}
              <span
                className="type-body-sm"
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontWeight: isSelected ? 600 : 500,
                }}
              >
                {chatTitle}
              </span>
              {isSelected && (
                <Check
                  size={12}
                  aria-hidden="true"
                  style={{ color: 'var(--color-primary)', flexShrink: 0 }}
                />
              )}
            </button>
          );
        })}
      </div>
    ) : null;

  if (activeChat === null) {
    return (
      <div ref={cardRef} style={{ minWidth: 0, flexShrink: 0 }}>
        <SectionCard
          id="section-active-chat"
          title="ACTIVE CHAT"
          headerMiddleSlot={undefined}
          rightSlot={headerActions}
          collapsible
          collapsed={isCollapsed}
          onToggleCollapse={handleToggleCollapse}
        >
          {dropdownPanel}
          <p
            className="type-body-sm"
            style={{
              margin: 0,
              color: 'var(--color-on-surface-variant)',
            }}
          >
            No active chat session
          </p>
        </SectionCard>
      </div>
    );
  }

  const titleText = activeChat.title?.trim() || '';
  const modelText = activeChat.modelLabel?.trim() || '';
  const hasIdentity = titleText.length > 0 || modelText.length > 0;
  const isClickable =
    activeChat.matchesWorkspace === true && typeof onOpenChat === 'function';

  const identityContent = (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        flex: 1,
        minWidth: 0,
      }}
    >
      {titleText.length > 0 && (
        <span
          className="type-body-sm"
          title={titleText}
          style={{
            color: 'var(--color-on-surface)',
            fontWeight: 600,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {titleText}
        </span>
      )}
      {modelText.length > 0 && (
        <span
          className="type-label-md"
          title={modelText}
          style={{
            color: 'var(--color-on-surface-variant)',
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {modelText}
        </span>
      )}
    </div>
  );

  const hasTokenMetrics = activeChat.maxTokens > 0;
  const trimmedFormattedUsage = activeChat.formattedUsage.trim();
  const hasCustomFallbackUsage =
    !hasTokenMetrics &&
    trimmedFormattedUsage.length > 0 &&
    trimmedFormattedUsage !== '—';
  const showContextPercentage = hasTokenMetrics || hasCustomFallbackUsage;

  const tokenUsage = hasTokenMetrics
    ? formatCompactTokens(activeChat.usedTokens, activeChat.maxTokens)
    : hasCustomFallbackUsage
      ? activeChat.formattedUsage
      : '—';

  const fraction = hasTokenMetrics
    ? activeChat.usedTokens / activeChat.maxTokens
    : hasCustomFallbackUsage
      ? activeChat.percentage / 100
      : 0;

  const clampedPct = showContextPercentage
    ? Math.min(
        100,
        Math.max(0, Number.isFinite(fraction) ? fraction * 100 : 0),
      )
    : 0;

  const formattedPercentage = showContextPercentage
    ? formatPercent(hasTokenMetrics ? fraction : clampedPct / 100, 1)
    : null;

  const collapsedSummary =
    isCollapsed &&
    (showContextPercentage || hasCustomFallbackUsage || modelText.length > 0) ? (
      <div
        data-testid="active-chat-collapsed-summary"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '1px',
          minWidth: 0,
        }}
      >
        {showContextPercentage && (
          <span
            className="type-mono-sm tabular-nums"
            style={{
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: 'var(--space-xs)',
              color: 'var(--color-on-surface-variant)',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            <span>{tokenUsage}</span>
            {formattedPercentage !== null && (
              <strong style={{ color: 'var(--color-tertiary)' }}>
                {formattedPercentage}
              </strong>
            )}
          </span>
        )}
        {modelText.length > 0 && (
          <span
            data-testid="active-chat-collapsed-model"
            className="type-label-md"
            title={modelText}
            style={{
              color: 'var(--color-on-surface-variant)',
              fontWeight: 400,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {modelText}
          </span>
        )}
      </div>
    ) : undefined;

  return (
    <div ref={cardRef} style={{ minWidth: 0, flexShrink: 0 }}>
      <SectionCard
        id="section-active-chat"
        title="ACTIVE CHAT"
        headerMiddleSlot={collapsedSummary}
        rightSlot={headerActions}
        collapsible
        collapsed={isCollapsed}
        onToggleCollapse={handleToggleCollapse}
      >
        {dropdownPanel}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-xs)',
            minWidth: 0,
          }}
        >
          {hasIdentity && (
            <div
              style={{
                borderBottom: '1px solid var(--color-divider-subtle)',
                paddingBottom: 'var(--space-xs)',
                minWidth: 0,
              }}
            >
              {isClickable ? (
                <button
                  type="button"
                  aria-label={`Open chat ${titleText || modelText}`}
                  onClick={() => onOpenChat(activeChat.cascadeId)}
                  onMouseEnter={() => setHovered(true)}
                  onMouseLeave={() => setHovered(false)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--space-xs)',
                    width: 'calc(100% + var(--space-sm))',
                    margin: '0 calc(var(--space-xs) * -1)',
                    padding: 'var(--space-xs)',
                    border: 'none',
                    borderRadius: 'var(--radius-sm)',
                    textAlign: 'left',
                    cursor: 'pointer',
                    minWidth: 0,
                    backgroundColor: hovered
                      ? 'var(--color-row-active-bg)'
                      : 'transparent',
                    transition: 'background-color var(--motion-state)',
                  }}
                >
                  {identityContent}
                  <ArrowUpRight
                    size={12}
                    aria-hidden="true"
                    style={{
                      color: 'var(--color-primary)',
                      flexShrink: 0,
                    }}
                  />
                </button>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    minWidth: 0,
                  }}
                >
                  {identityContent}
                </div>
              )}
            </div>
          )}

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
                color: 'var(--color-on-surface)',
                fontWeight: 600,
                minWidth: 0,
              }}
            >
              Context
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
              <span>{tokenUsage}</span>
              {formattedPercentage !== null && (
                <strong style={{ color: 'var(--color-tertiary)' }}>
                  {formattedPercentage}
                </strong>
              )}
            </span>
          </div>

          <ProgressBar
            value={showContextPercentage ? clampedPct : 0}
            variant="tertiary"
            ariaLabel="Active chat context usage"
          />
        </div>
      </SectionCard>
    </div>
  );
}
