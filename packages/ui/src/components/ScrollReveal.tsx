import React, { useEffect, useRef, useState } from 'react';

export interface ScrollRevealProps {
  readonly delayMs?: 0 | 55 | 89 | 144;
  readonly className?: string;
  readonly children: React.ReactNode;
}

/**
 * Natural scroll-linked section reveal using IntersectionObserver with Fibonacci
 * timing stagger (0ms, 55ms, 89ms, 144ms). Automatically bypasses animation under
 * `prefers-reduced-motion` and reveals immediately when already in viewport.
 */
export function ScrollReveal({
  delayMs = 0,
  className = '',
  children
}: ScrollRevealProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState<boolean>(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    const el = ref.current;
    if (!el || visible || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '0px 0px -21px 0px', threshold: 0.04 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div
      ref={ref}
      data-visible={visible ? 'true' : 'false'}
      style={delayMs > 0 ? { transitionDelay: `${delayMs}ms` } : undefined}
      className={`fib-reveal ${className}`}
    >
      {children}
    </div>
  );
}
