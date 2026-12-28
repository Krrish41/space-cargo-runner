import { Component } from 'react';
import type { ReactNode } from 'react';

interface Props {
  message: string;
  children: ReactNode;
}

/** Shows a short message instead of a blank page when one part of the app fails. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="load-error" role="alert">
        <span>{this.props.message}</span>
        <button onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
