import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
} from 'react';
import '../styles/mdPreview.css';
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type UrlTransform,
} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChevronDown, ExternalLink, FileSearch, X } from 'lucide-react';
import type { MdPreviewState } from '../../shared/types';
import { IconButton, ResizeHandle } from './ui';
import {
  MD_PREVIEW_HEIGHT_DEFAULT,
  MD_PREVIEW_HEIGHT_MAX,
  MD_PREVIEW_HEIGHT_MIN,
  clampSectionHeight,
} from '../utils/layoutPersistence';

const SCROLL_DEBOUNCE_MS = 200;

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and sanitizes Markdown link targets for read-only webview preview.
 * Allows https://, http://, mailto:, and #fragment links; rejects all others.
 */
export function sanitizePreviewHref(
  href: string | undefined,
): string | undefined {
  if (typeof href !== 'string') {
    return undefined;
  }

  const trimmed = href.trim();
  if (trimmed.length === 0 || hasControlCharacters(trimmed)) {
    return undefined;
  }

  if (trimmed.startsWith('#')) {
    return trimmed;
  }

  const lower = trimmed.toLowerCase();
  if (
    !lower.startsWith('https://') &&
    !lower.startsWith('http://') &&
    !lower.startsWith('mailto:')
  ) {
    return undefined;
  }

  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return trimmed;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Resolves Markdown image sources against host-provided webview URI mappings
 * or safe remote/data-image URLs.
 */
export function resolvePreviewImageSrc(
  src: string | undefined,
  resolvedImageMap: Record<string, string>,
): string | undefined {
  if (typeof src !== 'string') {
    return undefined;
  }

  if (Object.prototype.hasOwnProperty.call(resolvedImageMap, src)) {
    const mapped = resolvedImageMap[src];
    return typeof mapped === 'string' && mapped.trim().length > 0
      ? mapped
      : undefined;
  }

  const trimmed = src.trim();
  if (trimmed.length === 0 || hasControlCharacters(trimmed)) {
    return undefined;
  }

  if (
    trimmed !== src &&
    Object.prototype.hasOwnProperty.call(resolvedImageMap, trimmed)
  ) {
    const mapped = resolvedImageMap[trimmed];
    return typeof mapped === 'string' && mapped.trim().length > 0
      ? mapped
      : undefined;
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/')) {
    const commaIndex = trimmed.indexOf(',');
    return commaIndex > 'data:image/'.length ? trimmed : undefined;
  }

  if (!lower.startsWith('https://') && !lower.startsWith('http://')) {
    return undefined;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Clamps a persisted scrollTop target to valid container bounds.
 */
export function clampScrollTop(
  targetScrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  if (!Number.isFinite(targetScrollTop) || targetScrollTop <= 0) {
    return 0;
  }

  const rounded = Math.round(targetScrollTop);
  if (scrollHeight > 0) {
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    return Math.min(rounded, maxScroll);
  }

  return rounded;
}

const previewUrlTransform: UrlTransform = (url, key, node) => {
  if (
    (node.tagName === 'a' && key === 'href') ||
    (node.tagName === 'img' && key === 'src')
  ) {
    return url;
  }
  return defaultUrlTransform(url);
};

export interface MdPreviewCardProps {
  preview: MdPreviewState;
  onSelectFile: () => void;
  onClearFile: () => void;
  onOpenInEditor: () => void;
  onToggleCollapse: (collapsed: boolean) => void;
  onScrollTopChange: (scrollTop: number) => void;
  viewportHeight?: number;
  onViewportHeightChange?: (height: number) => void;
  onViewportHeightCommit?: (height: number) => void;
}

/**
 * Expandable sidebar card for read-only GFM Markdown and plain-text file
 * previews with live reload scroll-position preservation.
 */
export function MdPreviewCard({
  preview,
  onSelectFile,
  onClearFile,
  onOpenInEditor,
  onToggleCollapse,
  onScrollTopChange,
  viewportHeight,
  onViewportHeightChange,
  onViewportHeightCommit,
}: MdPreviewCardProps) {
  const bodyId = useId();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const scrollTopRef = useRef<number>(preview.scrollTop);
  const lastFilePathRef = useRef<string | null>(preview.relativePath);
  const scrollDebounceRef = useRef<number | null>(null);
  const suppressNextScrollRef = useRef<number | null>(null);
  const [localHeight, setLocalHeight] = useState<number>(
    MD_PREVIEW_HEIGHT_DEFAULT,
  );

  const resolvedViewportHeight = clampSectionHeight(
    viewportHeight ?? localHeight,
    MD_PREVIEW_HEIGHT_MIN,
    MD_PREVIEW_HEIGHT_MAX,
    MD_PREVIEW_HEIGHT_DEFAULT,
  );

  const hasPinnedFile =
    preview.status === 'ready' ||
    preview.status === 'missing' ||
    preview.status === 'error';
  const isExpanded = hasPinnedFile && !preview.collapsed;
  const displayPath = preview.relativePath ?? preview.fileName ?? '';

  const clearScrollDebounce = useCallback((): void => {
    if (scrollDebounceRef.current !== null) {
      window.clearTimeout(scrollDebounceRef.current);
      scrollDebounceRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearScrollDebounce();
    };
  }, [clearScrollDebounce]);

  useLayoutEffect(() => {
    if (preview.relativePath !== lastFilePathRef.current) {
      lastFilePathRef.current = preview.relativePath;
      scrollTopRef.current = preview.scrollTop;
      suppressNextScrollRef.current = null;
      clearScrollDebounce();
    }

    if (isExpanded && preview.status === 'ready' && viewportRef.current) {
      const viewport = viewportRef.current;
      const nextScrollTop = clampScrollTop(
        scrollTopRef.current,
        viewport.scrollHeight,
        viewport.clientHeight,
      );
      if (viewport.scrollTop !== nextScrollTop) {
        suppressNextScrollRef.current = nextScrollTop;
        viewport.scrollTop = nextScrollTop;
      }
    }
  }, [
    clearScrollDebounce,
    isExpanded,
    preview.collapsed,
    preview.content,
    preview.relativePath,
    preview.scrollTop,
    preview.status,
    resolvedViewportHeight,
  ]);

  const handleHeaderTrigger = (): void => {
    if (!hasPinnedFile) {
      onSelectFile();
      return;
    }
    onToggleCollapse(!preview.collapsed);
  };

  const handleScroll = (event: UIEvent<HTMLDivElement>): void => {
    const nextScrollTop = Math.round(event.currentTarget.scrollTop);
    scrollTopRef.current = event.currentTarget.scrollTop;
    if (suppressNextScrollRef.current === nextScrollTop) {
      suppressNextScrollRef.current = null;
      return;
    }
    suppressNextScrollRef.current = null;
    clearScrollDebounce();
    scrollDebounceRef.current = window.setTimeout(() => {
      scrollDebounceRef.current = null;
      onScrollTopChange(nextScrollTop);
    }, SCROLL_DEBOUNCE_MS);
  };

  const handleViewportResize = (nextHeight: number): void => {
    setLocalHeight(nextHeight);
    onViewportHeightChange?.(nextHeight);
  };

  const handleViewportResizeEnd = (finalHeight: number): void => {
    setLocalHeight(finalHeight);
    onViewportHeightCommit?.(finalHeight);
  };

  const handleViewportReset = (): void => {
    setLocalHeight(MD_PREVIEW_HEIGHT_DEFAULT);
    onViewportHeightChange?.(MD_PREVIEW_HEIGHT_DEFAULT);
    onViewportHeightCommit?.(MD_PREVIEW_HEIGHT_DEFAULT);
  };

  const markdownComponents = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        const safeHref = sanitizePreviewHref(href);
        if (!safeHref) {
          return <span>{children}</span>;
        }
        return (
          <a href={safeHref} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      },
      img: ({ src, alt }) => {
        const resolvedSrc = resolvePreviewImageSrc(
          src,
          preview.resolvedImageMap,
        );
        if (!resolvedSrc) {
          return null;
        }
        return <img src={resolvedSrc} alt={alt ?? ''} loading="lazy" />;
      },
      input: ({ type, checked }) => {
        if (type === 'checkbox') {
          return (
            <input type="checkbox" checked={Boolean(checked)} disabled readOnly />
          );
        }
        return <input type={type} disabled readOnly />;
      },
      table: ({ children }) => (
        <div className="md-preview-table-wrap">
          <table>{children}</table>
        </div>
      ),
    }),
    [preview.resolvedImageMap],
  );

  const emptyHintLabel =
    preview.status === 'no-workspace' ? 'No folder' : 'Select file';
  const headerTriggerLabel = hasPinnedFile
    ? isExpanded
      ? 'Collapse MD PREVIEWER'
      : 'Expand MD PREVIEWER'
    : 'Select file for MD PREVIEWER';

  return (
    <section
      id="section-md-preview"
      className="md-preview-card"
      aria-label="MD PREVIEWER"
    >
      <div className="md-preview-header">
        <h2 className="md-preview-title-wrap">
          <button
            type="button"
            className="md-preview-header-trigger"
            onClick={handleHeaderTrigger}
            aria-label={headerTriggerLabel}
          >
            <span className="type-title-sm md-preview-title">MD PREVIEWER</span>
          </button>
        </h2>

        <div className="md-preview-header-actions">
          {!hasPinnedFile ? (
            <>
              <span className="type-label-md md-preview-hint-pill">
                {emptyHintLabel}
              </span>
              <button
                type="button"
                className="md-preview-chevron-btn"
                aria-label={headerTriggerLabel}
                aria-expanded={false}
                onClick={handleHeaderTrigger}
              >
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  style={{
                    transform: 'rotate(180deg)',
                    transition: 'transform var(--motion-state)',
                  }}
                />
              </button>
            </>
          ) : (
            <>
              <IconButton
                icon={<FileSearch size={14} />}
                label="Change file"
                onClick={onSelectFile}
              />
              <IconButton
                icon={<ExternalLink size={14} />}
                label="Open in Editor"
                onClick={onOpenInEditor}
              />
              <IconButton
                icon={<X size={14} />}
                label="Clear"
                onClick={onClearFile}
              />
              <button
                type="button"
                className="md-preview-chevron-btn"
                aria-expanded={isExpanded}
                aria-controls={bodyId}
                aria-label={headerTriggerLabel}
                onClick={handleHeaderTrigger}
              >
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  style={{
                    transform: isExpanded ? 'rotate(0deg)' : 'rotate(180deg)',
                    transition: 'transform var(--motion-state)',
                  }}
                />
              </button>
            </>
          )}
        </div>
      </div>

      {isExpanded && (
        <div id={bodyId} className="md-preview-body">
          {displayPath.length > 0 && (
            <div className="md-preview-file-row">
              <span
                className="type-mono-sm md-preview-file-path"
                title={displayPath}
              >
                {displayPath}
              </span>
            </div>
          )}

          {preview.status === 'missing' && (
            <div className="md-preview-notice" role="status">
              <p className="type-body-sm md-preview-notice-text">
                Pinned file was moved or deleted.
              </p>
              <button
                type="button"
                className="type-body-sm md-preview-notice-btn"
                onClick={onSelectFile}
              >
                Select another file
              </button>
            </div>
          )}

          {preview.status === 'error' && (
            <div className="md-preview-notice" role="alert">
              <p className="type-body-sm md-preview-notice-text">
                {preview.errorMessage ?? 'Unable to preview this file.'}
              </p>
              <button
                type="button"
                className="type-body-sm md-preview-notice-btn"
                onClick={onOpenInEditor}
              >
                Open in Editor
              </button>
            </div>
          )}

          {preview.status === 'ready' && (
            <>
              <div
                ref={viewportRef}
                className="md-preview-viewport"
                style={{ height: `${resolvedViewportHeight}px` }}
                onScroll={handleScroll}
              >
                {preview.mode === 'markdown' ? (
                  <div className="md-preview-prose">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      urlTransform={previewUrlTransform}
                      components={markdownComponents}
                    >
                      {preview.content}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <pre className="md-preview-plaintext">{preview.content}</pre>
                )}
              </div>
              <ResizeHandle
                ariaLabel="Resize MD Previewer section"
                currentHeight={resolvedViewportHeight}
                minHeight={MD_PREVIEW_HEIGHT_MIN}
                maxHeight={MD_PREVIEW_HEIGHT_MAX}
                defaultHeight={MD_PREVIEW_HEIGHT_DEFAULT}
                onResize={handleViewportResize}
                onResizeEnd={handleViewportResizeEnd}
                onReset={handleViewportReset}
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}
