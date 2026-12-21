import { Component, type ReactNode } from 'react';

/** Full screen shown when the app fails to draw. Uses no router, store, or database. */
export function CrashScreen() {
  return (
    <main className="crash" role="alert">
      <p>Something went wrong and the page could not be drawn.</p>
      <button type="button" className="button" onClick={() => window.location.reload()}>
        Reload
      </button>
    </main>
  );
}

interface ErrorBoundaryState {
  failed: boolean;
}

/** Top-level boundary: any error while drawing shows `CrashScreen` instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? <CrashScreen /> : this.props.children;
  }
}
