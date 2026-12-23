import React, { useEffect, useState } from 'react';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

/**
 * Whisper-thin antique-gold scroll progress filament fixed along the top viewport edge.
 */
export function ScrollProgressBar(): React.JSX.Element | null {
  const { effectiveReducedMotion } = useShellPreferences();
  const [progress, setProgress] = useState<number>(0);

  useEffect(() => {
    let rafId: number | null = null;
    const update = (): void => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        const doc = document.documentElement;
        const scrollable = doc.scrollHeight - doc.clientHeight;
        const pct = scrollable > 24 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
        setProgress(pct);
        rafId = null;
      });
    };

    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  if (effectiveReducedMotion || progress <= 0.005) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 right-0 z-40 h-[1.5px] bg-transparent"
    >
      <div
        className="h-full bg-gradient-to-r from-[var(--gold-muted)] via-[var(--gold-antique)] to-[var(--gold-champagne)] origin-left transition-transform duration-75 ease-out"
        style={{ transform: `scaleX(${progress.toFixed(4)})` }}
      />
    </div>
  );
}
