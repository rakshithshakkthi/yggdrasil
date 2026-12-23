import React from 'react';
import type { PhilosophicalQuotation } from '@yggdrasil/domain';
import { AstrolabeMark } from './Icons.js';
import { QuotationEpigraph } from './QuotationEpigraph.js';

export interface EmptyStateProps {
  readonly eyebrow?: string;
  readonly title: string;
  readonly description: string;
  readonly quotation?: PhilosophicalQuotation | null;
  readonly action?: React.ReactNode;
  readonly className?: string;
}

export function EmptyState({
  eyebrow,
  title,
  description,
  quotation = null,
  action,
  className = ''
}: EmptyStateProps): React.JSX.Element {
  return (
    <div
      className={`rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[rgba(13,13,16,0.72)] px-5 py-8 sm:px-8 sm:py-10 flex flex-col items-start ${className}`}
    >
      <div className="flex items-center gap-3 mb-3 text-[var(--gold-antique)]">
        <AstrolabeMark size={22} />
        {eyebrow && (
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-pewter)]">
            {eyebrow}
          </span>
        )}
      </div>
      <h3 className="font-display text-[23px] sm:text-[25px] font-semibold text-[var(--ink-ivory)] leading-snug">
        {title}
      </h3>
      <p className="mt-2 max-w-[60ch] text-[14px] text-[var(--ink-parchment)] leading-relaxed">
        {description}
      </p>
      {quotation && (
        <div className="mt-5 max-w-[56ch]">
          <QuotationEpigraph quotation={quotation} compact />
        </div>
      )}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
