import React from 'react';
import { systemLogger, type AppError } from '@yggdrasil/shared';
import { AlertTriangle, RefreshCw } from './Icons.js';
import { Button } from './Button.js';

export interface ErrorBannerProps {
  readonly error: AppError;
  readonly onRetry?: () => void;
  readonly onDismiss?: () => void;
}

export function ErrorBanner({
  error,
  onRetry,
  onDismiss
}: ErrorBannerProps): React.JSX.Element {
  return (
    <div
      role="alert"
      className="rounded-[var(--radius-md)] border border-[#6E322E] bg-[rgba(184,90,82,0.12)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-start gap-3 min-w-0">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#E3928B]" />
        <div className="min-w-0">
          <p className="text-[13.5px] font-medium text-[var(--ink-ivory)]">
            {error.userMessage}
          </p>
          <p className="mt-0.5 font-mono-telemetry text-[11px] text-[#E3928B] opacity-85">
            Diagnostic code: {error.diagnosticCode}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {error.recoverable && onRetry && (
          <Button
            size="sm"
            variant="cinnabar"
            leftIcon={<RefreshCw size={13} />}
            onClick={onRetry}
          >
            Retry
          </Button>
        )}
        {onDismiss && (
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
    </div>
  );
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
  readonly diagnosticCode: string;
}

export interface ErrorBoundaryProps {
  readonly children: React.ReactNode;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      diagnosticCode: 'UI_RENDER_FAULT'
    };
  }

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return {
      hasError: true,
      diagnosticCode: 'UI_RENDER_FAULT'
    };
  }

  public override componentDidCatch(error: Error): void {
    systemLogger.error('ui', 'unhandled_component_exception', {
      errorType: error.name
    });
  }

  private readonly handleRecover = (): void => {
    this.setState({ hasError: false });
  };

  public override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] flex items-center justify-center p-6 bg-[var(--surface-obsidian)]">
          <div className="max-w-[460px] w-full rounded-[var(--radius-md)] border border-[#6E322E] bg-[var(--surface-graphite)] p-6">
            <div className="flex items-center gap-2.5 text-[#E3928B] mb-2">
              <AlertTriangle size={18} />
              <span className="text-[11px] font-semibold uppercase tracking-[0.10em]">
                Interface Recovery
              </span>
            </div>
            <h1 className="font-display text-[24px] font-semibold text-[var(--ink-ivory)]">
              A screen component encountered an unexpected fault
            </h1>
            <p className="mt-2 text-[13.5px] text-[var(--ink-parchment)] leading-relaxed">
              Your local records were not modified. You can reset the active view safely.
            </p>
            <p className="mt-2 font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
              Code: {this.state.diagnosticCode}
            </p>
            <div className="mt-5">
              <Button variant="primary" onClick={this.handleRecover}>
                Restore Interface
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
