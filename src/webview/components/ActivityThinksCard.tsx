import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Loader2,
  Radio,
  Zap,
} from 'lucide-react';
import {
  type ActivityItem,
  type ActivityItemKind,
  type AgentActivityState,
  type AgentActivityStatus,
  MAX_SUBAGENTS,
  type SubagentActivitySummary,
  formatActivityTimestamp,
} from '../../shared/types';
import {
  ResizeHandle,
  SectionCard,
  StatusPill,
  type StatusPillVariant,
  ToggleSwitch,
} from './ui';
import {
  ACTIVITY_HEIGHT_DEFAULT,
  ACTIVITY_HEIGHT_MAX,
  ACTIVITY_HEIGHT_MIN,
  clampSectionHeight,
} from '../utils/layoutPersistence';

export interface ActivityThinksCardProps {
  agentStatus: AgentActivityStatus;
  activities: readonly ActivityItem[];
  subagents?: readonly SubagentActivitySummary[];
  currentWorkspaceOnly?: boolean;
  onToggleCurrentWorkspaceOnly?: (enabled: boolean) => void;
  onOpenChat?: (cascadeId?: string) => void;
  feedHeight?: number;
  onFeedHeightChange?: (height: number) => void;
  onFeedHeightCommit?: (height: number) => void;
  idleDisturbActive?: boolean;
}

interface ActivityBadgeVisual {
  color: string;
  icon: ReactNode;
}

const ACTIVITY_KIND_VISUALS: Record<ActivityItemKind, ActivityBadgeVisual> = {
  thinking: {
    color: 'var(--color-primary-container)',
    icon: <Loader2 size={14} className="ag-spin" aria-hidden="true" />,
  },
  completed: {
    color: 'var(--color-tertiary)',
    icon: <CheckCircle2 size={14} aria-hidden="true" />,
  },
  warning: {
    color: 'var(--color-warning)',
    icon: <Zap size={14} aria-hidden="true" />,
  },
  connection: {
    color: 'var(--color-on-surface-variant)',
    icon: <Radio size={14} aria-hidden="true" />,
  },
  info: {
    color: 'var(--color-on-surface-variant)',
    icon: <Radio size={14} aria-hidden="true" />,
  },
  error: {
    color: 'var(--color-error)',
    icon: <AlertCircle size={14} aria-hidden="true" />,
  },
};

const SUBAGENT_STATUS_PRIORITY: Record<AgentActivityState, number> = {
  thinking: 0,
  waiting_for_input: 1,
  idle: 2,
  disconnected: 3,
};

/**
 * Filters subagents to active states (`thinking`, `waiting_for_input`), sorts
 * `thinking` above `waiting_for_input` with ties broken by most recent
 * `updatedAt`, and caps at `MAX_SUBAGENTS` (5).
 */
export function normalizeVisibleSubagents(
  subagents?: readonly SubagentActivitySummary[],
): SubagentActivitySummary[] {
  if (!subagents || subagents.length === 0) {
    return [];
  }

  return subagents
    .filter(
      (sub) => sub.status === 'thinking' || sub.status === 'waiting_for_input',
    )
    .sort((a, b) => {
      const priorityDiff =
        (SUBAGENT_STATUS_PRIORITY[a.status] ?? 99) -
        (SUBAGENT_STATUS_PRIORITY[b.status] ?? 99);
      if (priorityDiff !== 0) {
        return priorityDiff;
      }
      const aTime = Number.isFinite(a.updatedAt) ? a.updatedAt : -Infinity;
      const bTime = Number.isFinite(b.updatedAt) ? b.updatedAt : -Infinity;
      return bTime - aTime;
    })
    .slice(0, MAX_SUBAGENTS);
}

/**
 * Maps live agent activity status to the section header status pill variant.
 */
export function mapActivityBadgeVariant(
  agentStatus: AgentActivityStatus,
  hasActiveSubagents = false,
): StatusPillVariant {
  if (agentStatus === 'thinking' || agentStatus === 'working') {
    return 'thinking';
  }
  if (agentStatus === 'waiting_for_input') {
    return 'waiting';
  }
  if (agentStatus === 'disconnected') {
    return 'disconnected';
  }
  if (agentStatus === 'idle' && hasActiveSubagents) {
    return 'waiting_subagent';
  }
  return 'idle';
}

function toIsoDateTime(timestampMs: number): string | undefined {
  if (!Number.isFinite(timestampMs)) {
    return undefined;
  }
  const date = new Date(timestampMs);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function renderSubagentStatusIcon(status: AgentActivityState): ReactNode {
  switch (status) {
    case 'thinking':
      return (
        <Loader2
          size={13}
          className="ag-spin"
          aria-hidden="true"
          style={{ color: 'var(--color-primary-container)', flexShrink: 0 }}
        />
      );
    case 'waiting_for_input':
      return (
        <HelpCircle
          size={13}
          aria-hidden="true"
          style={{ color: 'var(--color-secondary)', flexShrink: 0 }}
        />
      );
    case 'idle':
      return (
        <CheckCircle2
          size={13}
          aria-hidden="true"
          style={{ color: 'var(--color-tertiary)', flexShrink: 0 }}
        />
      );
    case 'disconnected':
    default:
      return (
        <AlertCircle
          size={13}
          aria-hidden="true"
          style={{ color: 'var(--color-on-surface-variant)', flexShrink: 0 }}
        />
      );
  }
}

/**
 * Displays the live agent thinking badge, an optional collapsible Subagents
 * selector when child agents exist, and the chronological activity feed.
 */
export function ActivityThinksCard({
  agentStatus,
  activities,
  subagents,
  currentWorkspaceOnly,
  onToggleCurrentWorkspaceOnly,
  onOpenChat,
  feedHeight,
  onFeedHeightChange,
  onFeedHeightCommit,
  idleDisturbActive = false,
}: ActivityThinksCardProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredSubagentId, setHoveredSubagentId] = useState<string | null>(
    null,
  );
  const [isHeaderHovered, setIsHeaderHovered] = useState<boolean>(false);
  const [localHeight, setLocalHeight] = useState<number>(
    ACTIVITY_HEIGHT_DEFAULT,
  );

  const resolvedFeedHeight = clampSectionHeight(
    feedHeight ?? localHeight,
    ACTIVITY_HEIGHT_MIN,
    ACTIVITY_HEIGHT_MAX,
    ACTIVITY_HEIGHT_DEFAULT,
  );

  const visibleSubagents = useMemo(
    () => normalizeVisibleSubagents(subagents),
    [subagents],
  );
  const hasSubagents = visibleSubagents.length > 0;

  const [subagentsExpanded, setSubagentsExpanded] =
    useState<boolean>(hasSubagents);
  const [selectedSubagentId, setSelectedSubagentId] = useState<string | null>(
    null,
  );
  const prevHasSubagentsRef = useRef<boolean>(hasSubagents);
  const userToggledRef = useRef<boolean>(false);
  const subagentsListId = useId();
  const workspaceScopeId = useId();
  const showWorkspaceScopeToggle =
    currentWorkspaceOnly !== undefined ||
    typeof onToggleCurrentWorkspaceOnly === 'function';

  const selectedSubagent = useMemo(
    () =>
      selectedSubagentId !== null
        ? (visibleSubagents.find((s) => s.id === selectedSubagentId) ?? null)
        : null,
    [selectedSubagentId, visibleSubagents],
  );

  // Auto-open when subagents appear unless the user manually toggled while active;
  // reset expansion and selection state once all subagents clear.
  useEffect(() => {
    if (visibleSubagents.length === 0) {
      userToggledRef.current = false;
      setSubagentsExpanded(false);
      setSelectedSubagentId(null);
      prevHasSubagentsRef.current = false;
      return;
    }

    if (!prevHasSubagentsRef.current) {
      if (!userToggledRef.current) {
        setSubagentsExpanded(true);
      }
      prevHasSubagentsRef.current = true;
    }
  }, [visibleSubagents.length]);

  useEffect(() => {
    if (selectedSubagentId !== null && selectedSubagent === null) {
      setSelectedSubagentId(null);
    }
  }, [selectedSubagentId, selectedSubagent]);

  const badgeVariant = mapActivityBadgeVariant(
    agentStatus,
    visibleSubagents.length > 0,
  );
  const effectiveStatus: AgentActivityStatus =
    selectedSubagent !== null ? selectedSubagent.status : agentStatus;
  const isWaitingForInput = effectiveStatus === 'waiting_for_input';
  const activeSubagentCount = visibleSubagents.filter(
    (sub) => sub.status === 'thinking' || sub.status === 'waiting_for_input',
  ).length;

  const waitingBanner = isWaitingForInput ? (
    <div
      role="status"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-xs)',
        padding: '6px 8px',
        marginBottom: 'var(--space-xs)',
        borderRadius: 'var(--radius-sm)',
        backgroundColor: 'var(--color-pill-waiting-bg)',
        border: '1px solid var(--color-pill-waiting-border)',
        color: 'var(--color-pill-waiting-fg)',
        minWidth: 0,
      }}
    >
      <HelpCircle size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
      <span
        className="type-label-md"
        title="Waiting for your input or approval"
        style={{
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        Waiting for your input or approval
      </span>
    </div>
  ) : null;

  const handleToggleSubagents = (): void => {
    userToggledRef.current = true;
    setSubagentsExpanded((prev) => !prev);
  };

  const handleFeedResize = (nextHeight: number): void => {
    setLocalHeight(nextHeight);
    onFeedHeightChange?.(nextHeight);
  };

  const handleFeedResizeEnd = (finalHeight: number): void => {
    setLocalHeight(finalHeight);
    onFeedHeightCommit?.(finalHeight);
  };

  const handleFeedReset = (): void => {
    setLocalHeight(ACTIVITY_HEIGHT_DEFAULT);
    onFeedHeightChange?.(ACTIVITY_HEIGHT_DEFAULT);
    onFeedHeightCommit?.(ACTIVITY_HEIGHT_DEFAULT);
  };

  const renderActivityFeed = (
    items: readonly ActivityItem[],
    emptyMessage: string,
    listAriaLabel: string,
  ): ReactNode => {
    if (items.length === 0) {
      return (
        <>
          {waitingBanner}
          <div
            style={{
              height: `${resolvedFeedHeight}px`,
              overflowY: 'auto',
              overflowX: 'hidden',
            }}
          >
            <p
              className="type-body-sm"
              style={{
                margin: 0,
                color: 'var(--color-on-surface-variant)',
              }}
            >
              {emptyMessage}
            </p>
          </div>
        </>
      );
    }

    return (
      <>
        {waitingBanner}
        <ul
          role="list"
          aria-label={listAriaLabel}
          style={{
            margin: 0,
            padding: 0,
            listStyle: 'none',
            height: `${resolvedFeedHeight}px`,
            overflowY: 'auto',
            overflowX: 'hidden',
          }}
        >
        {items.map((item, index) => {
          const isThinking = item.kind === 'thinking';
          const isLast = index === items.length - 1;
          const visual = ACTIVITY_KIND_VISUALS[item.kind];
          const isoDateTime = toIsoDateTime(item.timestamp);
          const isClickable =
            item.matchesWorkspace === true &&
            item.kind !== 'connection' &&
            typeof onOpenChat === 'function';
          const isHovered = isClickable && hoveredId === item.id;
          const rowDivider = isLast
            ? 'none'
            : '1px solid var(--color-divider-subtle)';

          const rowContent = (
            <>
              <span
                aria-hidden="true"
                style={{
                  width: '16px',
                  height: '16px',
                  color: visual.color,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {visual.icon}
              </span>

              <span
                className="type-body-sm"
                title={item.message}
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: isThinking
                    ? 'var(--color-on-surface)'
                    : 'var(--color-on-surface-variant)',
                  fontWeight: isThinking ? 600 : 500,
                }}
              >
                {item.message}
              </span>

              <time
                dateTime={isoDateTime}
                className="type-mono-sm tabular-nums"
                style={{
                  color: 'var(--color-on-surface-variant)',
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                }}
              >
                {formatActivityTimestamp(item.timestamp)}
              </time>
            </>
          );

          if (isClickable) {
            return (
              <li
                key={item.id}
                style={{
                  minWidth: 0,
                  borderBottom: rowDivider,
                }}
              >
                <button
                  type="button"
                  aria-label={`Open chat for ${item.message}`}
                  onClick={() => onOpenChat(item.cascadeId)}
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() =>
                    setHoveredId((prev) => (prev === item.id ? null : prev))
                  }
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-sm)',
                    padding: 'var(--space-sm) var(--space-xs)',
                    border: 'none',
                    textAlign: 'left',
                    cursor: 'pointer',
                    minWidth: 0,
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor:
                      isThinking || isHovered
                        ? 'var(--color-row-active-bg)'
                        : 'transparent',
                    transition: 'background-color var(--motion-state)',
                  }}
                >
                  {rowContent}
                </button>
              </li>
            );
          }

          return (
            <li
              key={item.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-sm)',
                padding: 'var(--space-sm) var(--space-xs)',
                minWidth: 0,
                backgroundColor: isThinking
                  ? 'var(--color-row-active-bg)'
                  : 'transparent',
                borderRadius: isThinking ? 'var(--radius-sm)' : 0,
                borderBottom: rowDivider,
                transition: 'background-color var(--motion-state)',
              }}
            >
              {rowContent}
            </li>
          );
        })}
        </ul>
      </>
    );
  };

  const isIdleDisturbed = idleDisturbActive && badgeVariant === 'idle';

  return (
    <SectionCard
      id="section-activity"
      title="ACTIVITY & THINKS"
      headerMiddleSlot={
        isIdleDisturbed ? (
          <StatusPill variant="idle" className="ag-idle-disturb" />
        ) : undefined
      }
      rightSlot={
        isIdleDisturbed ? undefined : <StatusPill variant={badgeVariant} />
      }
    >
      {showWorkspaceScopeToggle && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-sm)',
            paddingBottom: 'var(--space-sm)',
            marginBottom: 'var(--space-sm)',
            borderBottom: '1px solid var(--color-divider-subtle)',
            minWidth: 0,
          }}
        >
          <label
            htmlFor={workspaceScopeId}
            className="type-label-md"
            style={{
              color: 'var(--color-on-surface-variant)',
              cursor: 'pointer',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Only this project
          </label>
          <ToggleSwitch
            id={workspaceScopeId}
            checked={Boolean(currentWorkspaceOnly)}
            ariaLabel="Only show activity for this project"
            onChange={(checked) => onToggleCurrentWorkspaceOnly?.(checked)}
          />
        </div>
      )}

      {hasSubagents && (
        <div
          style={{
            marginBottom: 'var(--space-sm)',
            paddingBottom: 'var(--space-sm)',
            borderBottom: '1px solid var(--color-divider-subtle)',
            minWidth: 0,
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--color-surface-container-low)',
              border: '1px solid var(--color-border-subtle)',
              borderRadius: 'var(--radius-sm)',
              padding: 'var(--space-xs)',
              minWidth: 0,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-xs)',
                minWidth: 0,
              }}
            >
              <button
                type="button"
                aria-expanded={subagentsExpanded}
                aria-controls={subagentsListId}
                onClick={handleToggleSubagents}
                onMouseEnter={() => setIsHeaderHovered(true)}
                onMouseLeave={() => setIsHeaderHovered(false)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px var(--space-xs)',
                  border: 'none',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: isHeaderHovered
                    ? 'var(--color-surface-container-high)'
                    : 'transparent',
                  color: 'var(--color-on-surface)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'background-color var(--motion-state)',
                }}
              >
                {subagentsExpanded ? (
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    style={{
                      color: 'var(--color-on-surface-variant)',
                      flexShrink: 0,
                    }}
                  />
                ) : (
                  <ChevronRight
                    size={14}
                    aria-hidden="true"
                    style={{
                      color: 'var(--color-on-surface-variant)',
                      flexShrink: 0,
                    }}
                  />
                )}

                <span
                  className="type-label-md"
                  style={{
                    color: 'var(--color-on-surface-variant)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.4px',
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Subagents
                </span>

                <span
                  className="type-mono-sm tabular-nums"
                  style={
                    activeSubagentCount > 0
                      ? {
                          padding: '1px 6px',
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: 'var(--color-pill-thinking-bg)',
                          border: '1px solid var(--color-pill-thinking-border)',
                          color: 'var(--color-pill-thinking-fg)',
                          flexShrink: 0,
                          whiteSpace: 'nowrap',
                        }
                      : {
                          padding: '1px 6px',
                          borderRadius: 'var(--radius-full)',
                          backgroundColor: 'var(--color-surface-container-high)',
                          border: '1px solid var(--color-border-subtle)',
                          color: 'var(--color-on-surface-variant)',
                          flexShrink: 0,
                          whiteSpace: 'nowrap',
                        }
                  }
                >
                  {activeSubagentCount > 0
                    ? `${activeSubagentCount} active`
                    : String(visibleSubagents.length)}
                </span>
              </button>

              {selectedSubagent !== null && (
                <button
                  type="button"
                  aria-label="Return to root chat feed"
                  onClick={() => setSelectedSubagentId(null)}
                  className="type-label-md"
                  style={{
                    padding: '3px var(--space-sm)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border-subtle)',
                    backgroundColor: 'var(--color-surface-container)',
                    color: 'var(--color-primary)',
                    cursor: 'pointer',
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                    transition: 'background-color var(--motion-state)',
                  }}
                >
                  Root Chat
                </button>
              )}
            </div>

            {subagentsExpanded && (
              <ul
                id={subagentsListId}
                role="list"
                aria-label="Subagents"
                style={{
                  margin: 'var(--space-xs) 0 0 0',
                  padding: 0,
                  listStyle: 'none',
                  minWidth: 0,
                }}
              >
                {visibleSubagents.map((sub, index) => {
                  const isActive =
                    sub.status === 'thinking' ||
                    sub.status === 'waiting_for_input';
                  const isSelected = selectedSubagentId === sub.id;
                  const isHovered = hoveredSubagentId === sub.id;
                  const isLast = index === visibleSubagents.length - 1;
                  const isoDateTime = toIsoDateTime(sub.updatedAt);
                  const trimmedModelLabel = sub.modelLabel?.trim();
                  const trimmedTitle = sub.title?.trim();
                  const showTitle =
                    Boolean(trimmedTitle) &&
                    trimmedTitle!.toLowerCase() !==
                      sub.role.trim().toLowerCase();

                  return (
                    <li
                      key={sub.id}
                      style={{
                        minWidth: 0,
                        borderBottom: isLast
                          ? 'none'
                          : '1px solid var(--color-divider-subtle)',
                        paddingBottom: isLast ? 0 : '2px',
                        marginBottom: isLast ? 0 : '2px',
                      }}
                    >
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() =>
                          setSelectedSubagentId((prev) =>
                            prev === sub.id ? null : sub.id,
                          )
                        }
                        onMouseEnter={() => setHoveredSubagentId(sub.id)}
                        onMouseLeave={() =>
                          setHoveredSubagentId((prev) =>
                            prev === sub.id ? null : prev,
                          )
                        }
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 'var(--space-xs)',
                          padding: '5px var(--space-xs)',
                          borderRadius: 'var(--radius-sm)',
                          border: isSelected
                            ? '1px solid var(--color-pill-thinking-border)'
                            : '1px solid transparent',
                          backgroundColor: isSelected
                            ? 'var(--color-row-active-bg)'
                            : isHovered
                              ? 'var(--color-surface-container-high)'
                              : 'transparent',
                          textAlign: 'left',
                          cursor: 'pointer',
                          minWidth: 0,
                          transition:
                            'background-color var(--motion-state), border-color var(--motion-state)',
                        }}
                      >
                        {renderSubagentStatusIcon(sub.status)}

                        <div
                          style={{
                            flex: 1,
                            minWidth: 0,
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '1px',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 'var(--space-xs)',
                              minWidth: 0,
                            }}
                          >
                            <span
                              className="type-body-sm"
                              title={sub.role}
                              style={{
                                minWidth: 0,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                color:
                                  isActive || isSelected
                                    ? 'var(--color-on-surface)'
                                    : 'var(--color-on-surface-variant)',
                                fontWeight: isActive || isSelected ? 600 : 500,
                              }}
                            >
                              {sub.role}
                            </span>

                            {trimmedModelLabel && (
                              <span
                                className="type-mono-sm"
                                title={trimmedModelLabel}
                                style={{
                                  padding: '1px 5px',
                                  borderRadius: 'var(--radius-full)',
                                  backgroundColor:
                                    'var(--color-surface-container-high)',
                                  border: '1px solid var(--color-border-subtle)',
                                  color: 'var(--color-on-surface-variant)',
                                  flexShrink: 0,
                                  whiteSpace: 'nowrap',
                                  maxWidth: '120px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {trimmedModelLabel}
                              </span>
                            )}
                          </div>

                          {showTitle && (
                            <span
                              className="type-label-md"
                              title={trimmedTitle}
                              style={{
                                minWidth: 0,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                color: 'var(--color-on-surface-variant)',
                                fontWeight: 400,
                              }}
                            >
                              {trimmedTitle}
                            </span>
                          )}

                          {sub.currentStep &&
                            sub.currentStep.trim() !== trimmedTitle && (
                              <span
                                className="type-label-md"
                                title={sub.currentStep}
                                style={{
                                  minWidth: 0,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  color: 'var(--color-on-surface-variant)',
                                  fontWeight: 400,
                                }}
                              >
                                {sub.currentStep}
                              </span>
                            )}
                        </div>

                        <time
                          dateTime={isoDateTime}
                          className="type-mono-sm tabular-nums"
                          style={{
                            color: 'var(--color-on-surface-variant)',
                            flexShrink: 0,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {formatActivityTimestamp(sub.updatedAt)}
                        </time>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {selectedSubagent !== null ? (
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-xs)',
              marginBottom: 'var(--space-xs)',
              minWidth: 0,
            }}
          >
            <span
              className="type-label-md"
              title={selectedSubagent.role}
              style={{
                color: 'var(--color-primary)',
                minWidth: 0,
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              Viewing: {selectedSubagent.role}
            </span>
            <button
              type="button"
              onClick={() => setSelectedSubagentId(null)}
              className="type-label-md"
              style={{
                padding: '2px 8px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--color-border-subtle)',
                backgroundColor: 'var(--color-surface-container-low)',
                color: 'var(--color-on-surface)',
                cursor: 'pointer',
                flexShrink: 0,
                whiteSpace: 'nowrap',
                transition: 'background-color var(--motion-state)',
              }}
            >
              Back to Root
            </button>
          </div>
          {renderActivityFeed(
            selectedSubagent.activities,
            'No steps recorded yet',
            `Activity feed for ${selectedSubagent.role}`,
          )}
        </div>
      ) : (
        renderActivityFeed(
          activities,
          currentWorkspaceOnly === true
            ? 'No activity for this project yet...'
            : 'Listening for Antigravity activity...',
          'Activity and thinking feed',
        )
      )}

      <ResizeHandle
        ariaLabel="Resize Activity and Thinks section"
        currentHeight={resolvedFeedHeight}
        minHeight={ACTIVITY_HEIGHT_MIN}
        maxHeight={ACTIVITY_HEIGHT_MAX}
        defaultHeight={ACTIVITY_HEIGHT_DEFAULT}
        onResize={handleFeedResize}
        onResizeEnd={handleFeedResizeEnd}
        onReset={handleFeedReset}
      />
    </SectionCard>
  );
}
