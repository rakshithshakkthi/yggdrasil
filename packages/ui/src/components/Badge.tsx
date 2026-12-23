import React from 'react';

export type BadgeTone = 'neutral' | 'gold' | 'verdigris' | 'amber' | 'cinnabar';

export interface BadgeProps {
  readonly tone?: BadgeTone;
  readonly mono?: boolean;
  readonly className?: string;
  readonly children: React.ReactNode;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral:
    'bg-[rgba(244,242,238,0.04)] text-[var(--ink-parchment)] border-[var(--border-hairline)]',
  gold:
    'bg-[rgba(194,162,104,0.10)] text-[var(--gold-champagne)] border-[var(--border-alchemical)]',
  verdigris:
    'bg-[rgba(244,242,238,0.05)] text-[var(--ink-ivory)] border-[var(--border-elevated)]',
  amber:
    'bg-[rgba(194,162,104,0.08)] text-[var(--gold-antique)] border-[var(--border-alchemical)]',
  cinnabar:
    'bg-[rgba(201,133,126,0.09)] text-[#C9857E] border-[rgba(201,133,126,0.25)]'
};

export function Badge({
  tone = 'neutral',
  mono = false,
  className = '',
  children
}: BadgeProps): React.JSX.Element {
  return (
    <span
      className={`inline-flex items-center h-[24px] px-[10px] text-[11px] leading-none rounded-full border backdrop-blur-sm ${
        mono
          ? 'font-mono-telemetry tracking-normal'
          : 'font-medium uppercase tracking-[0.07em]'
      } ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
