import { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('FitBee ErrorBoundary caught an error:', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'var(--fb-bg)',
            padding: 24,
            fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--fb-surface)',
              borderRadius: 24,
              padding: '32px 28px',
              maxWidth: 440,
              width: '100%',
              textAlign: 'center',
              boxShadow: 'var(--fb-shadow-modal)',
              border: '1px solid var(--fb-border)',
            }}
          >
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: '50%',
                backgroundColor: 'var(--fb-danger-soft)',
                color: 'var(--fb-danger-text)',
                fontSize: 26,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 16px',
              }}
            >
              ⚠️
            </div>

            <h2
              style={{
                fontSize: 18,
                fontWeight: 700,
                color: 'var(--fb-text)',
                margin: '0 0 8px',
              }}
            >
              Something went wrong
            </h2>

            <p
              style={{
                fontSize: 13,
                color: 'var(--fb-text-secondary)',
                margin: '0 0 24px',
                lineHeight: 1.5,
              }}
            >
              FitBee encountered a temporary display issue. You can try refreshing the page or retrying.
            </p>

            <div style={{ display: 'flex', gap: 12 }}>
              <button
                type="button"
                onClick={this.handleReset}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  borderRadius: 14,
                  border: '1px solid var(--fb-border-strong)',
                  backgroundColor: 'var(--fb-surface-2)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Try Again
              </button>

              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  borderRadius: 14,
                  border: 'none',
                  backgroundColor: 'var(--fb-accent)',
                  color: 'var(--fb-accent-on)',
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer',
                  boxShadow: 'var(--fb-shadow-accent)',
                }}
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
