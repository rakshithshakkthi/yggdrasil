import React, { useId } from 'react';

export interface FormFieldProps {
  readonly label: string;
  readonly htmlFor?: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly error?: string;
  readonly className?: string;
  readonly children: (controlProps: {
    readonly id: string;
    readonly 'aria-invalid': boolean | undefined;
    readonly 'aria-describedby': string | undefined;
  }) => React.ReactNode;
}

export function FormField({
  label,
  htmlFor,
  required = false,
  hint,
  error,
  className = '',
  children
}: FormFieldProps): React.JSX.Element {
  const autoId = useId();
  const controlId = htmlFor ?? `field-${autoId}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label
        htmlFor={controlId}
        className="text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-parchment)]"
      >
        {label}
        {required && (
          <span className="ml-1 text-[var(--gold-antique)]" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children({
        id: controlId,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy
      })}
      {error ? (
        <p id={errorId} role="alert" className="text-[12.5px] text-[#E3928B] leading-snug">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-[12px] text-[var(--ink-pewter)] leading-snug">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const INPUT_BASE_CLASSES =
  'w-full min-h-[42px] px-[13px] py-[8px] rounded-[var(--radius-sm)] bg-[rgba(10,10,12,0.52)] backdrop-blur-md text-[14px] text-[var(--ink-ivory)] placeholder:text-[var(--ink-pewter)] border border-[var(--border-elevated)] transition-colors duration-150 focus:outline-none focus:border-[var(--gold-antique)] aria-[invalid=true]:border-[#8F423C] disabled:opacity-50';

export type TextInputProps = React.InputHTMLAttributes<HTMLInputElement>;

export function TextInput({ className = '', ...rest }: TextInputProps): React.JSX.Element {
  return <input className={`${INPUT_BASE_CLASSES} ${className}`} {...rest} />;
}

export type TextAreaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

export function TextArea({
  rows = 3,
  className = '',
  ...rest
}: TextAreaProps): React.JSX.Element {
  return (
    <textarea
      rows={rows}
      className={`${INPUT_BASE_CLASSES} min-h-[96px] resize-y leading-relaxed ${className}`}
      {...rest}
    />
  );
}

export type SelectInputProps = React.SelectHTMLAttributes<HTMLSelectElement>;

export function SelectInput({
  className = '',
  children,
  ...rest
}: SelectInputProps): React.JSX.Element {
  return (
    <select className={`${INPUT_BASE_CLASSES} cursor-pointer ${className}`} {...rest}>
      {children}
    </select>
  );
}

export interface ToggleSwitchProps {
  readonly id?: string;
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}

export function ToggleSwitch({
  id,
  label,
  description,
  checked,
  disabled = false,
  onChange
}: ToggleSwitchProps): React.JSX.Element {
  const autoId = useId();
  const switchId = id ?? `switch-${autoId}`;

  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0 flex-1">
        <label
          htmlFor={switchId}
          className="block text-[14px] font-medium text-[var(--ink-ivory)] cursor-pointer"
        >
          {label}
        </label>
        {description && (
          <p className="mt-0.5 text-[12.5px] text-[var(--ink-parchment)] leading-relaxed">
            {description}
          </p>
        )}
      </div>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 inline-flex items-center w-[46px] h-[26px] mt-0.5 rounded-full border transition-colors duration-150 cursor-pointer disabled:opacity-45 ${
          checked
            ? 'bg-[rgba(184,149,88,0.28)] border-[var(--gold-antique)]'
            : 'bg-[var(--surface-void)] border-[var(--border-elevated)]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block w-[18px] h-[18px] rounded-full transition-transform duration-150 ${
            checked
              ? 'translate-x-[23px] bg-[var(--gold-champagne)]'
              : 'translate-x-[3px] bg-[var(--ink-pewter)]'
          }`}
        />
      </button>
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export interface SegmentedControlProps<T extends string> {
  readonly ariaLabel: string;
  readonly value: T;
  readonly options: readonly SegmentedOption<T>[];
  readonly onChange: (next: T) => void;
  readonly className?: string;
}

export function SegmentedControl<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  className = ''
}: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center p-1 gap-1 rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] ${className}`}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`min-h-[36px] px-3 py-1.5 text-[12.5px] font-medium rounded-[4px] transition-colors duration-150 cursor-pointer ${
              active
                ? 'bg-[var(--surface-ash)] text-[var(--gold-champagne)] border border-[var(--border-alchemical)]'
                : 'text-[var(--ink-parchment)] border border-transparent hover:text-[var(--ink-ivory)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
