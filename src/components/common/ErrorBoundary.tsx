import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';
import { THEME_CLASSES } from '../../theme/tokens';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
    };
  }

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error caught by ErrorBoundary:', error, errorInfo);
  }

  public handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  public handleReload = () => {
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 max-w-lg mx-auto my-8 modal-panel border border-destructive-border rounded-2xl text-fg space-y-4">
          <div className="flex items-center gap-3 text-destructive-fg">
            <div className="p-2 bg-destructive-subtle rounded-xl border border-destructive-border">
              <AlertTriangle size={24} />
            </div>
            <div>
              <h3 className="font-bold text-base text-fg-emphasized">
                {this.props.fallbackTitle || 'Application Notice'}
              </h3>
              <p className="text-xs text-destructive-fg">
                A component encountered a recoverable render error.
              </p>
            </div>
          </div>

          <div className="p-3 bg-muted rounded-xl border border-border text-[11px] font-mono text-fg-muted max-h-32 overflow-y-auto">
            {this.state.error?.message || 'Unknown error occurred'}
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={this.handleReset}
              className={`${THEME_CLASSES.buttonPrimary} flex-1 py-2`}
            >
              <RefreshCw size={13} /> Try Again
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className={`${THEME_CLASSES.buttonSecondary} flex-1 py-2`}
            >
              <Home size={13} /> Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
