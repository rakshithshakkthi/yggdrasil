import React, { useEffect, useState } from 'react';
import desktopBackdropUrl from '../../../../assets/backgrounds/obsidian-celestial-desktop.jpg';
import mobileBackdropUrl from '../../../../assets/backgrounds/obsidian-celestial-mobile.jpg';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

export interface CelestialBackdropProps {
  readonly active?: boolean;
}

/**
 * Renders the locally bundled Obsidian & Alchemy celestial observatory artwork
 * across the application with responsive 16:9 desktop and 9:16 mobile crops,
 * balanced legibility scrims that preserve the antique-gold orbital geometry,
 * and smooth GPU-composited scroll parallax (disabled under reduced motion).
 */
export function CelestialBackdrop({
  active = true
}: CelestialBackdropProps): React.JSX.Element | null {
  const { preferences, effectiveReducedMotion } = useShellPreferences();
  const [parallaxOffset, setParallaxOffset] = useState<number>(0);

  useEffect(() => {
    if (!active || !preferences.atmosphericBackdropsEnabled || effectiveReducedMotion) {
      setParallaxOffset(0);
      return undefined;
    }

    let rafId: number | null = null;
    const handleScroll = (): void => {
      if (rafId !== null) {
        return;
      }
      rafId = window.requestAnimationFrame(() => {
        const y = Math.min(89, Math.max(0, window.scrollY * 0.14));
        setParallaxOffset(y);
        rafId = null;
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [active, preferences.atmosphericBackdropsEnabled, effectiveReducedMotion]);

  if (!active || !preferences.atmosphericBackdropsEnabled) {
    return null;
  }

  const transformStyle =
    !effectiveReducedMotion && parallaxOffset !== 0
      ? { transform: `translate3d(0, ${(-parallaxOffset).toFixed(1)}px, 0) scale(1.04)` }
      : { transform: 'scale(1.04)' };

  return (
    <div
      aria-hidden="true"
      data-testid="celestial-backdrop"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      <picture>
        <source media="(min-width: 768px)" srcSet={desktopBackdropUrl} />
        <img
          src={mobileBackdropUrl}
          alt=""
          decoding="async"
          style={transformStyle}
          className="w-full h-[112%] object-cover object-center opacity-95 transition-transform duration-75 ease-out"
        />
      </picture>
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 42%, rgba(5, 5, 6, 0.08) 0%, rgba(5, 5, 6, 0.38) 85%)'
        }}
      />
    </div>
  );
}
