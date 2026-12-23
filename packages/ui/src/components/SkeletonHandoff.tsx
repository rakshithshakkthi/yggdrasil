import React, { useEffect, useState } from 'react';

export interface SkeletonHandoffProps {
  readonly isLoading: boolean;
  /** Doherty threshold delay in ms to prevent sub-frame loading flashes on fast local queries */
  readonly delayMs?: number;
  readonly rows?: number;
  readonly children: React.ReactNode;
}

export function SkeletonHandoff({
  isLoading,
  delayMs = 120,
  rows = 3,
  children
}: SkeletonHandoffProps): React.JSX.Element {
  const [showSkeleton, setShowSkeleton] = useState<boolean>(false);

  useEffect(() => {
    if (!isLoading) {
      setShowSkeleton(false);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setShowSkeleton(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isLoading, delayMs]);

  if (isLoading && !showSkeleton) {
    return <div aria-busy="true" className="min-h-[40px]" />;
  }

  if (isLoading && showSkeleton) {
    return (
      <div role="status" aria-label="Loading local records" className="space-y-3 py-1">
        {Array.from({ length: rows }).map((_, idx) => (
          <div
            key={idx}
            className="h-12 rounded-[var(--radius-sm)] bg-[rgba(237,231,219,0.04)] border border-[var(--border-hairline)] animate-pulse"
          />
        ))}
      </div>
    );
  }

  return <>{children}</>;
}
