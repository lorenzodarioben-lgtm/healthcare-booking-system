import { Component, type ComponentChildren } from "preact";

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<{ children: ComponentChildren; workspace?: string }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch() {
    // Kept silent in production UI; users are offered a clean recovery action.
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <main style={{ maxWidth: "560px", margin: "4rem auto", padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
        <div role="alert">
          <h1 style={{ marginTop: 0 }}>Something went wrong</h1>
          <p>
            The {this.props.workspace || "Harbour Health"} view encountered an unexpected error. Your booked records on the server are safe.
          </p>
          <button type="button" class="btn btn-primary" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </div>
      </main>
    );
  }
}
