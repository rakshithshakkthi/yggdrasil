import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface HoldToConfirmButtonProps {
  readonly label: string;
  readonly holdingLabel?: string;
  readonly holdDurationMs?: number;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onConfirm: () => void;
}

/**
 * High-consequence destructive/security action trigger requiring a deliberate
 * continuous hold (pointer or keyboard Space/Enter) before firing `onConfirm`.
 * Locks button width during hold so changing label length never shifts layout
 * or causes accidental pointerleave cancellation.
 */
export function HoldToConfirmButton({
  label,
  holdingLabel = 'Hold to confirm...',
  holdDurationMs = 1100,
  disabled = false,
  className = '',
  onConfirm
}: HoldToConfirmButtonProps): React.JSX.Element {
  const [progress, setProgress] = useState<number>(0);
  const [isHolding, setIsHolding] = useState<boolean>(false);
  const frameRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeHoldRef = useRef<boolean>(false);
  const startTimeRef = useRef<number>(0);
  const onConfirmRef = useRef<() => void>(onConfirm);
  onConfirmRef.current = onConfirm;

  const clearTimers = useCallback(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cancelHold = useCallback(() => {
    if (!activeHoldRef.current) {
      return;
    }
    activeHoldRef.current = false;
    clearTimers();
    setIsHolding(false);
    setProgress(0);
  }, [clearTimers]);

  const startHold = useCallback(() => {
    if (disabled || activeHoldRef.current) {
      return;
    }
    activeHoldRef.current = true;
    startTimeRef.current = Date.now();
    setIsHolding(true);
    setProgress(0.02);

    const tick = (): void => {
      if (!activeHoldRef.current) {
        return;
      }
      const elapsed = Date.now() - startTimeRef.current;
      const ratio = Math.min(1, Math.max(0, elapsed / holdDurationMs));
      setProgress(ratio);
      if (ratio < 1) {
        frameRef.current = window.requestAnimationFrame(tick);
      }
    };

    frameRef.current = window.requestAnimationFrame(tick);
    timerRef.current = window.setTimeout(() => {
      if (!activeHoldRef.current) {
        return;
      }
      activeHoldRef.current = false;
      clearTimers();
      setIsHolding(false);
      setProgress(0);
      onConfirmRef.current();
    }, holdDurationMs);
  }, [clearTimers, disabled, holdDurationMs]);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          cancelHold();
        }
      }}
      onBlur={cancelHold}
      className={`relative overflow-hidden inline-flex items-center justify-center min-h-[44px] px-4 py-2 text-[13.5px] font-medium rounded-[var(--radius-sm)] bg-[rgba(184,90,82,0.14)] text-[#E3928B] border border-[#6E322E] select-none cursor-pointer disabled:opacity-45 disabled:pointer-events-none ${className}`}
    >
      <span
        aria-hidden="true"
        style={{ transform: `scaleX(${progress.toFixed(3)})` }}
        className="absolute inset-0 origin-left bg-[rgba(184,90,82,0.38)] pointer-events-none"
      />
      <span className={`relative z-10 ${isHolding ? 'opacity-0' : ''}`}>{label}</span>
      {isHolding && (
        <span className="absolute inset-0 z-10 flex items-center justify-center px-3 truncate">
          {holdingLabel}
        </span>
      )}
    </button>
  );
}
