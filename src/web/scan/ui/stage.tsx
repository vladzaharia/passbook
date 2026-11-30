import { lazy, type ReactNode, Suspense } from 'react';
import './scan-boot.css';

const StageView = lazy(() => import('./stage-view.tsx'));

/**
 * What a device that cannot scan says. Closed, paused and ended are slate; offline is the system
 * state with `Try again`; blocked is the lock; plain is any other stop (not set up, removed).
 */
export type StageKind = 'closed' | 'paused' | 'ended' | 'offline' | 'blocked' | 'plain';

export interface StageProps {
  kind: StageKind;
  testId?: string;
  title: string;
  line?: ReactNode;
  action?: ReactNode;
  secondary?: ReactNode;
  /** Offline: the `Try again` button. */
  onRetry?: () => unknown;
  children?: ReactNode;
}

/** The `Checking…` band: the state a boot screen shows while it loads. */
export function StageChecking() {
  return (
    <div className="scan-stage" data-testid="scan-checking">
      <p role="status" className="scan-stage-checking">
        Checking…
      </p>
    </div>
  );
}

/** A StateView on the card layer. The art loads on demand, so the scan entry carries none of it. */
export function Stage({ testId, ...props }: StageProps) {
  return (
    <section className="scan-stage" data-testid={testId}>
      <Suspense fallback={<StageChecking />}>
        <StageView {...props} />
      </Suspense>
    </section>
  );
}
