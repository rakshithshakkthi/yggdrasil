import React, { useEffect, useRef } from 'react';
import { Button } from './Button.js';

export interface InfiniteScrollSentinelProps {
  readonly hasMore: boolean;
  readonly isLoading: boolean;
  readonly onLoadMore: () => void;
  readonly endLabel?: string;
  readonly loadMoreLabel?: string;
}

/**
 * Genuine IntersectionObserver-driven infinite scroll sentinel with an accessible
 * manual fallback button and serene obsidian-gold loading indicator.
 */
export function InfiniteScrollSentinel({
  hasMore,
  isLoading,
  onLoadMore,
  endLabel = 'End of archive.',
  loadMoreLabel = 'Load older records'
}: InfiniteScrollSentinelProps): React.JSX.Element {
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || isLoading || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          onLoadMore();
        }
      },
      { rootMargin: '200px 0px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, isLoading, onLoadMore]);

  return (
    <div
      ref={sentinelRef}
      data-testid="infinite-scroll-sentinel"
      className="pt-[21px] pb-[8px] flex flex-col items-center justify-center gap-[8px]"
    >
      {hasMore ? (
        isLoading ? (
          <div className="flex items-center gap-[8px] text-[12px] text-[var(--ink-pewter)]">
            <span
              aria-hidden="true"
              className="w-[8px] h-[8px] rounded-full bg-[var(--gold-antique)] animate-pulse"
            />
            <span>Loading more records...</span>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={onLoadMore}>
            {loadMoreLabel}
          </Button>
        )
      ) : (
        <p className="text-[12px] text-[var(--ink-pewter)] tracking-[0.04em]">{endLabel}</p>
      )}
    </div>
  );
}
