import React from 'react';
import type { PhilosophicalQuotation } from '@yggdrasil/domain';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

export interface QuotationEpigraphProps {
  readonly quotation: PhilosophicalQuotation | null;
  readonly compact?: boolean;
  readonly className?: string;
}

export function QuotationEpigraph({
  quotation,
  compact = false,
  className = ''
}: QuotationEpigraphProps): React.JSX.Element | null {
  const { preferences, effectiveReducedMotion } = useShellPreferences();

  if (!preferences.quotationsEnabled || !quotation) {
    return null;
  }

  const words = quotation.text.split(' ');

  return (
    <figure
      data-testid="philosophical-quotation"
      className={`relative pl-[21px] sm:pl-[34px] border-l-[2px] border-[var(--gold-antique)] ${className}`}
    >
      <blockquote
        className={`font-quote text-[var(--ink-ivory)] leading-[1.16] ${
          compact
            ? 'text-[28px] sm:text-[36px] lg:text-[44px]'
            : 'text-[36px] sm:text-[48px] lg:text-[60px]'
        }`}
      >
        {effectiveReducedMotion ? (
          <>&ldquo;{quotation.text}&rdquo;</>
        ) : (
          words.map((word, index) => (
            <React.Fragment key={`${quotation.id}-${index}`}>
              <span
                className="kinetic-word"
                style={{ animationDelay: `${Math.min(index * 34, 480)}ms` }}
              >
                {index === 0 ? `“${word}` : index === words.length - 1 ? `${word}”` : word}
              </span>
              {index < words.length - 1 ? ' ' : ''}
            </React.Fragment>
          ))
        )}
      </blockquote>
    </figure>
  );
}
