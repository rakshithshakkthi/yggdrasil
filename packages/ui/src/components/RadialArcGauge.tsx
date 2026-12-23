import React from 'react';

export interface RadialArcGaugeProps {
  /** Progress percentage between 0 and 100 */
  readonly percent: number;
  /** Large centered focal metric (e.g., total XP, score, or percentage) */
  readonly value: string | number;
  /** Restrained subtitle immediately under the focal number */
  readonly subtitle: string;
  /** Diameter in pixels */
  readonly size?: number;
  /** Accessible label */
  readonly ariaLabel?: string;
}

/**
 * Sweeping 270-degree open horseshoe arc progress gauge rendered in
 * antique-to-champagne gold over smoked obsidian.
 */
export function RadialArcGauge({
  percent,
  value,
  subtitle,
  size = 186,
  ariaLabel
}: RadialArcGaugeProps): React.JSX.Element {
  const clamped = Math.max(0, Math.min(100, percent));
  const strokeWidth = 14;
  const center = size / 2;
  const radius = center - strokeWidth;
  const circumference = 2 * Math.PI * radius;
  // 270 degrees (0.75 of full circle), opening cleanly at the bottom
  const arcLength = circumference * 0.75;
  // Show a subtle minimum bead at 0% so the gauge reads clearly as an instrument
  const activeLength = clamped === 0 ? 4 : (clamped / 100) * arcLength;
  const dashOffset = arcLength - activeLength;
  const gradientId = React.useId();

  return (
    <div
      className="relative inline-flex items-center justify-center select-none"
      style={{ width: `${size}px`, height: `${size}px` }}
      role="meter"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel ?? `${value} ${subtitle} (${Math.round(clamped)}%)`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#8C7142" />
            <stop offset="52%" stopColor="#C2A268" />
            <stop offset="100%" stopColor="#E9D6A9" />
          </linearGradient>
        </defs>

        {/* Background Obsidian Track (270° open at bottom) */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(244, 242, 238, 0.085)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${arcLength} ${circumference}`}
          transform={`rotate(135 ${center} ${center})`}
        />

        {/* Active Luminous Antique-Gold Sweep */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={`url(#${gradientId})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${arcLength} ${circumference}`}
          strokeDashoffset={dashOffset}
          transform={`rotate(135 ${center} ${center})`}
          style={{
            filter: 'drop-shadow(0 0 10px rgba(194, 162, 104, 0.34))',
            transition: 'stroke-dashoffset 850ms cubic-bezier(0.22, 1, 0.36, 1)'
          }}
        />
      </svg>

      {/* Centered Tabular Metric & Tier Label */}
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-[21px]">
        <span className="font-mono-telemetry text-[36px] font-semibold leading-none tracking-[-0.03em] text-[var(--ink-ivory)]">
          {value}
        </span>
        <span className="mt-[6px] text-[12px] font-medium tracking-[0.04em] text-[var(--gold-champagne)]">
          {subtitle}
        </span>
      </div>
    </div>
  );
}
