import { Component, type ReactNode } from 'react';
import { Button, Callout } from '../../../ui/index.ts';

/** A piece that loads on demand fails inside its own place, with a way to try again. */
export class LoadBoundary extends Component<
  { label: string; onRetry: () => void; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <Callout
        tone="danger"
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              this.props.onRetry();
              this.setState({ error: null });
            }}
          >
            Try again
          </Button>
        }
      >
        {this.props.label} failed to load. Try again.
      </Callout>
    );
  }
}
