import { Component, type ReactNode, Suspense, useEffect, useState } from 'react';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { AppStill } from './app-still.tsx';

/**
 * Plain markup and no kit imports: it must render when the chunk that holds the kit did not load,
 * with no network. A lazy chunk that fails online is the stale-app card (a deploy replaced it);
 * offline it is the offline card, and coming back online reloads once.
 */
export function ChunkFallback() {
  const [online] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    if (online) return;
    const again = () => window.location.reload();
    window.addEventListener('online', again, { once: true });
    return () => window.removeEventListener('online', again);
  }, [online]);
  const kind = online ? 'stale-app' : 'offline';
  return (
    <div
      role="alert"
      data-error-card={kind}
      className="mx-auto grid min-h-[50dvh] max-w-sm place-content-center justify-items-center gap-4 p-6 text-center text-fg"
    >
      <AppStill kind={kind} />
      <p className="font-medium">{online ? STATE_COPY.staleApp : STATE_COPY.offline}</p>
      <p className="text-sm text-fg-muted">
        {online ? STATE_COPY.staleAppLine : STATE_COPY.offlineLine}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="h-9 rounded-md bg-accent px-4 text-sm font-medium text-accent-on pointer-coarse:h-11"
      >
        {online ? STATE_COPY.reload : STATE_COPY.retry}
      </button>
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <ChunkFallback /> : this.props.children;
  }
}

/** A lazy chunk of the shell or the error pages: a skeleton while it loads, the fallback if it never does. */
export function ChunkBoundary({
  fallback = null,
  children,
}: {
  fallback?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Boundary>
      <Suspense fallback={fallback}>{children}</Suspense>
    </Boundary>
  );
}
