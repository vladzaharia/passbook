import { Component, type ReactNode } from 'react';
import { Callout } from '../../../ui/index.ts';

/** A piece that loads on demand fails inside its own place: what failed and why. */
export class LoadBoundary extends Component<
  { label: string; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <Callout tone="danger">
        {this.props.label} failed to load: {error.message}. Reload the page.
      </Callout>
    );
  }
}
