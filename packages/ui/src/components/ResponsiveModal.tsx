import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { X } from './Icons.js';

export interface ResponsiveModalProps {
  readonly isOpen: boolean;
  readonly title: string;
  readonly eyebrow?: string;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
  readonly footer?: React.ReactNode;
}

/**
 * Renders an architectural centered dialog on Desktop (>= 768px) and a
 * thumb-friendly bottom-sheet drawer with safe-area support on Android (< 768px).
 */
export function ResponsiveModal({
  isOpen,
  title,
  eyebrow,
  onClose,
  children,
  footer
}: ResponsiveModalProps): React.JSX.Element | null {
  const titleId = useId();

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const modalNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-[rgba(8,8,10,0.78)] backdrop-blur-[2px] p-0 md:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full md:max-w-[580px] max-h-[90dvh] flex flex-col rounded-t-[var(--radius-lg)] md:rounded-[var(--radius-lg)] glass-modal pb-[env(safe-area-inset-bottom)]">
        <div
          aria-hidden="true"
          className="md:hidden mx-auto mt-[10px] w-10 h-1 rounded-full bg-[rgba(244,242,238,0.18)]"
        />
        <header className="flex items-start justify-between gap-[13px] px-[21px] pt-[21px] pb-[13px] border-b border-[var(--border-hairline)]">
          <div className="min-w-0">
            {eyebrow && (
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--gold-antique)] mb-[5px]">
                {eyebrow}
              </p>
            )}
            <h2
              id={titleId}
              className="font-display text-[21px] font-medium text-[var(--ink-ivory)] leading-snug"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="w-[34px] h-[34px] inline-flex items-center justify-center rounded-[var(--radius-xs)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] hover:bg-[rgba(244,242,238,0.06)] cursor-pointer"
          >
            <X size={17} />
          </button>
        </header>
        <div className="overflow-y-auto px-[21px] py-[21px] flex-1">{children}</div>
        {footer && (
          <footer className="px-[21px] py-[13px] border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-end gap-[13px]">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
