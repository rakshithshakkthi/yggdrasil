import React, { useCallback } from 'react';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

export type SurfaceVariant = 'graphite' | 'charcoal' | 'alchemical' | 'inset' | 'open';

export interface SurfaceCardProps {
  readonly variant?: SurfaceVariant;
  readonly romanIndex?: string;
  readonly eyebrow?: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly headerAction?: React.ReactNode;
  readonly className?: string;
  readonly children: React.ReactNode;
}

const SURFACE_CLASSES: Record<SurfaceVariant, string> = {
  graphite: 'glass-obsidian glass-spotlight',
  charcoal: 'glass-obsidian glass-spotlight',
  alchemical: 'glass-alchemical glass-spotlight',
  inset: 'bg-[rgba(7,7,9,0.44)] backdrop-blur-md border border-[var(--border-hairline)]',
  open: 'bg-transparent border-0 p-0 shadow-none'
};

export function SurfaceCard({
  variant = 'graphite',
  eyebrow,
  title,
  subtitle,
  headerAction,
  className = '',
  children
}: SurfaceCardProps): React.JSX.Element {
  const { effectiveReducedMotion } = useShellPreferences();
  const hasHeader = Boolean(eyebrow || title || subtitle || headerAction);
  const paddingClass =
    variant === 'open' ? '' : 'rounded-[var(--radius-md)] p-[21px] sm:p-[34px]';

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (effectiveReducedMotion || variant === 'open' || variant === 'inset') return;
      const rect = e.currentTarget.getBoundingClientRect();
      e.currentTarget.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
      e.currentTarget.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
    },
    [effectiveReducedMotion, variant]
  );

  return (
    <section
      onPointerMove={handlePointerMove}
      className={`${paddingClass} ${SURFACE_CLASSES[variant]} ${className}`}
    >
      {hasHeader && (
        <header className="relative z-10 flex flex-wrap items-baseline justify-between gap-[13px] mb-[21px]">
          <div className="min-w-0 flex-1">
            {eyebrow && (
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--gold-muted)] mb-[5px]">
                {eyebrow}
              </p>
            )}
            {title && (
              <h2 className="font-display text-[21px] font-medium leading-[1.25] text-[var(--ink-ivory)]">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-[8px] text-[13.5px] text-[var(--ink-pewter)] leading-[1.618] max-w-[58ch]">
                {subtitle}
              </p>
            )}
          </div>
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </header>
      )}
      <div className="relative z-10">{children}</div>
    </section>
  );
}
