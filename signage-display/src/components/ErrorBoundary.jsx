import React from 'react';

const RETRY_SECONDS = 6;

/**
 * 24/7 zero-blank-screen ErrorBoundary for MargBoard TV signage.
 * Catches unexpected runtime/render errors and automatically retries remounting
 * instead of leaving passengers looking at a blank screen.
 */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      retryIn: RETRY_SECONDS,
    };
    this.countdownTimer = null;
  }

  static getDerivedStateFromError() {
    return {
      hasError: true,
      retryIn: RETRY_SECONDS,
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[MargBoard ErrorBoundary] Caught runtime error:', error, errorInfo);
    this.startRecoveryCountdown();
  }

  componentWillUnmount() {
    this.clearTimers();
  }

  clearTimers() {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  startRecoveryCountdown() {
    this.clearTimers();
    this.setState({ retryIn: RETRY_SECONDS });
    this.countdownTimer = setInterval(() => {
      this.setState((prev) => {
        if (prev.retryIn <= 1) {
          this.clearTimers();
          return { hasError: false, retryIn: RETRY_SECONDS };
        }
        return { retryIn: prev.retryIn - 1 };
      });
    }, 1000);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mb-recovery-screen" role="alert" aria-live="polite">
          <div className="mb-recovery-card">
            <div className="mb-recovery-brand">
              <span className="mb-brand-dot" aria-hidden="true" />
              <span>MargBoard</span>
            </div>
            <h1 className="mb-recovery-title">Recovering display…</h1>
            <p className="mb-recovery-subtitle">
              A temporary display issue occurred. Automatic restart in{' '}
              <span className="mb-tabular mb-recovery-count">{this.state.retryIn}s</span>.
            </p>
            <div className="mb-recovery-bar" aria-hidden="true">
              <div
                className="mb-recovery-bar-fill"
                style={{ width: `${((RETRY_SECONDS - this.state.retryIn) / RETRY_SECONDS) * 100}%` }}
              />
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
