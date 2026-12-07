import { Component, lazy, type ReactNode, Suspense } from 'react';
import type { ErrorSlug } from '@/shared/errors/slugs.ts';
import { quietly } from '../../lib/chunk-reload.ts';
import { UI_COPY } from './copy.ts';

export interface ScanErrorCardProps {
  slug: ErrorSlug;
  testId?: string;
  requestId?: string | undefined;
  /** A failure made on this device, with no request id. */
  clientRef?: string | undefined;
  onRetry?: (() => unknown) | undefined;
  /** Runs an action the card cannot (scan again, enter a code); true when handled. */
  onAction?: ((id: string) => boolean | undefined) | undefined;
  /** The scanner's name, shown on the stub. */
  device?: string | undefined;
}

const loadBody = () => import('./scan-error-card-body.tsx');
const Body = lazy(() => loadBody().then((m) => ({ default: m.ScanErrorCardImpl })));

/** Warms the card's chunk at idle after first paint, so it is on the device when the network is gone. */
export function prefetchScanErrorCard(): void {
  const run = () => void quietly(loadBody).catch(() => undefined);
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run);
  else setTimeout(run, 2000);
}

/** The card's chunk could not load (offline): one line and the retry, with no kit imports. */
function Fallback({ onRetry }: { onRetry?: (() => unknown) | undefined }) {
  return (
    <div role="alert" data-testid="scan-error-fallback">
      <p>{UI_COPY.errorFallback}</p>
      <button type="button" onClick={() => (onRetry ? onRetry() : location.reload())}>
        {UI_COPY.retry}
      </button>
    </div>
  );
}

class Boundary extends Component<
  { onRetry?: (() => unknown) | undefined; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <Fallback onRetry={this.props.onRetry} /> : this.props.children;
  }
}

/**
 * The staff error card for /scan and the Operator: the kit card's rows, structure and stub, with a
 * static mark where the page card has its scene. The body is a lazy chunk, kept out of the first load.
 */
export function ScanErrorCard(props: ScanErrorCardProps) {
  return (
    <Boundary onRetry={props.onRetry}>
      <Suspense fallback={null}>
        <Body {...props} />
      </Suspense>
    </Boundary>
  );
}
