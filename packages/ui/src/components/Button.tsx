import React, { useCallback, useRef, useState } from 'react';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'cinnabar';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly isLoading?: boolean;
  readonly magnetic?: boolean;
  readonly leftIcon?: React.ReactNode;
  readonly rightIcon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--gold-antique)] text-[var(--surface-void)] border border-transparent hover:bg-[var(--gold-champagne)] font-medium',
  secondary:
    'bg-[rgba(244,242,238,0.06)] backdrop-blur-md text-[var(--ink-ivory)] border border-[var(--border-elevated)] hover:bg-[rgba(244,242,238,0.11)] font-medium',
  ghost:
    'bg-transparent text-[var(--ink-parchment)] border border-transparent hover:text-[var(--ink-ivory)] hover:bg-[rgba(244,242,238,0.06)] font-medium',
  cinnabar:
    'bg-[rgba(201,133,126,0.12)] backdrop-blur-md text-[#C9857E] border border-[rgba(201,133,126,0.26)] hover:bg-[rgba(201,133,126,0.20)] font-medium'
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-[34px] px-[13px] text-[12.5px] rounded-[var(--radius-sm)] gap-[6px]',
  md: 'h-[42px] px-[21px] text-[13.5px] rounded-[var(--radius-sm)] gap-[8px]',
  lg: 'h-[48px] px-[21px] text-[14px] rounded-[var(--radius-sm)] gap-[8px]'
};

export function Button({
  variant = 'secondary',
  size = 'md',
  isLoading = false,
  magnetic = false,
  leftIcon,
  rightIcon,
  disabled,
  className = '',
  children,
  onPointerMove,
  onPointerLeave,
  style,
  ...rest
}: ButtonProps): React.JSX.Element {
  const { effectiveReducedMotion } = useShellPreferences();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [offset, setOffset] = useState<{ readonly x: number; readonly y: number }>({
    x: 0,
    y: 0
  });

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      onPointerMove?.(event);
      if (
        !magnetic ||
        effectiveReducedMotion ||
        disabled ||
        isLoading ||
        event.pointerType !== 'mouse' ||
        !buttonRef.current
      ) {
        return;
      }
      const rect = buttonRef.current.getBoundingClientRect();
      const relX = event.clientX - (rect.left + rect.width / 2);
      const relY = event.clientY - (rect.top + rect.height / 2);
      setOffset({
        x: Math.max(-3, Math.min(3, relX * 0.08)),
        y: Math.max(-2, Math.min(2, relY * 0.08))
      });
    },
    [magnetic, effectiveReducedMotion, disabled, isLoading, onPointerMove]
  );

  const handlePointerLeave = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      onPointerLeave?.(event);
      if (offset.x !== 0 || offset.y !== 0) {
        setOffset({ x: 0, y: 0 });
      }
    },
    [offset.x, offset.y, onPointerLeave]
  );

  const isDisabled = Boolean(disabled || isLoading);
  const transformStyle =
    !effectiveReducedMotion && (offset.x !== 0 || offset.y !== 0)
      ? { ...style, transform: `translate3d(${offset.x.toFixed(1)}px, ${offset.y.toFixed(1)}px, 0)` }
      : style;

  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={isDisabled}
      aria-busy={isLoading || undefined}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={transformStyle}
      className={`inline-flex items-center justify-center select-none transition-[background-color,border-color,color,transform,opacity] duration-150 active:scale-[0.985] disabled:opacity-45 disabled:pointer-events-none cursor-pointer ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {isLoading ? (
        <span
          className="inline-block w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin"
          aria-hidden="true"
        />
      ) : (
        leftIcon
      )}
      <span>{children}</span>
      {!isLoading && rightIcon}
    </button>
  );
}
