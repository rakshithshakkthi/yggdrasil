import React, { useRef, useState } from 'react';
import { Search, X } from './Icons.js';

export interface ExpandableSearchProps {
  readonly value: string;
  readonly placeholder?: string;
  readonly ariaLabel?: string;
  readonly onChange: (next: string) => void;
}

export function ExpandableSearch({
  value,
  placeholder = 'Filter archive...',
  ariaLabel = 'Search records',
  onChange
}: ExpandableSearchProps): React.JSX.Element {
  const [expanded, setExpanded] = useState<boolean>(Boolean(value));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isOpen = expanded || value.length > 0;

  return (
    <div
      className={`relative flex items-center min-h-[40px] rounded-[var(--radius-sm)] bg-[var(--surface-charcoal)] border transition-[width,border-color] duration-200 ${
        isOpen
          ? 'w-full sm:w-[260px] border-[var(--border-alchemical)]'
          : 'w-full sm:w-[164px] border-[var(--border-hairline)] hover:border-[var(--border-elevated)]'
      }`}
    >
      <Search size={15} className="ml-3 shrink-0 text-[var(--ink-pewter)]" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onFocus={() => setExpanded(true)}
        onBlur={() => {
          if (value.length === 0) {
            setExpanded(false);
          }
        }}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 px-2.5 py-2 bg-transparent text-[14px] sm:text-[13.5px] text-[var(--ink-ivory)] placeholder:text-[var(--ink-pewter)] focus:outline-none"
      />
      {value.length > 0 && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          className="mr-2 p-1 text-[var(--ink-pewter)] hover:text-[var(--ink-ivory)] cursor-pointer"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
