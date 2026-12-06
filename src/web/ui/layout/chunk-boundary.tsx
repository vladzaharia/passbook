import { Component, type ReactNode, Suspense, useEffect, useState } from 'react';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { hasReloadedForChunk } from '../../lib/chunk-reload.ts';
import { AppStill } from './app-still.tsx';

/**
 * Plain markup and no kit imports: it must render when the chunk that holds the kit did not load,
 * with no network. A lazy chunk that fails online right after chunk-reload's reload is the stale-app
 * card (a deploy replaced it); online with no reload yet it is a plain failure; offline it is the
 * offline card, and coming back online reloads once.
 */
export function ChunkFallback() {
  const [online] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    if (online) return;
    const again = () => window.location.reload();
    window.addEventListener('online', again, { once: true });
    return () => window.removeEventListener('online', again);
  }, [online]);
  const [reloaded] = useState(hasReloadedForChunk);
  const kind = !online ? 'offline' : reloaded ? 'stale-app' : 'failed';
  const title =
    kind === 'offline'
      ? STATE_COPY.offline
      : kind === 'stale-app'
        ? STATE_COPY.staleApp
        : STATE_COPY.errorTitle;
  const line =
    kind === 'offline'
      ? STATE_COPY.offlineLine
      : kind === 'stale-app'
        ? STATE_COPY.staleAppLine
        : null;
  return (
    <div
      role="alert"
      data-error-card={kind}
      className="mx-auto grid min-h-[50dvh] max-w-sm place-content-center justify-items-center gap-4 p-6 text-center text-fg"
    >
      {kind === 'failed' ? null : <AppStill kind={kind} />}
      <h1 className="font-medium">{title}</h1>
      {line ? <p className="text-sm text-fg-muted">{line}</p> : null}
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="h-9 rounded-md bg-accent px-4 text-sm font-medium text-accent-on pointer-coarse:h-11"
      >
        {kind === 'offline' ? STATE_COPY.retry : STATE_COPY.reload}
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
