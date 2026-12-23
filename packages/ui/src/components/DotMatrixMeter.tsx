import React from 'react';

export interface DotMatrixMeterProps {
  /** Number of columns in the precision dot matrix */
  readonly columns?: number;
  /** Number of rows in the precision dot matrix */
  readonly rows?: number;
  /** Fill ratio from 0 to 1 derived strictly from real database values */
  readonly ratio: number;
  /** Accessible description of what the matrix represents */
  readonly ariaLabel?: string;
}

/**
 * Precision dot-matrix visual intensity gauge rendered in obsidian and
 * tiered antique gold. Lit dots strictly correspond to real data ratios.
 */
export function DotMatrixMeter({
  columns = 5,
  rows = 3,
  ratio,
  ariaLabel
}: DotMatrixMeterProps): React.JSX.Element {
  const total = columns * rows;
  const clamped = Math.max(0, Math.min(1, ratio));
  const litCount = Math.round(clamped * total);

  return (
    <div
      className="inline-grid gap-[5px] shrink-0"
      style={{ gridTemplateColumns: `repeat(${columns}, 6px)` }}
      role="img"
      aria-label={ariaLabel ?? `${litCount} of ${total} active units`}
    >
      {Array.from({ length: total }, (_, idx) => {
        const lit = idx < litCount;
        const intense = lit && idx >= Math.floor(total * 0.55);
        return (
          <span
            key={idx}
            className="block w-[6px] h-[6px] rounded-full transition-colors duration-300"
            style={{
              backgroundColor: intense
                ? '#E5CF9F'
                : lit
                  ? '#C2A268'
                  : 'rgba(244, 242, 238, 0.11)',
              boxShadow: intense ? '0 0 6px rgba(229, 207, 159, 0.45)' : 'none'
            }}
          />
        );
      })}
    </div>
  );
}
