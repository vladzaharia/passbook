import { useParams } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { notFoundTitle, STATE_COPY } from '@/shared/copy/states.ts';
import { errorMessage, isApiError } from '../lib/errors.ts';
import { useOnline } from '../lib/online.ts';
import { StateArt } from './art/state-art.tsx';
import { ErrorState } from './error-state.tsx';
import { gatedFeature, isOffline } from './query-failure.ts';
import { StateView, type StateViewProps } from './state-view.tsx';

export interface QueryFailedProps {
  error: unknown;
  /** What did not load, as it reads mid-sentence: "passes". */
  subject: string;
  /** Returns the refetch promise, so Try again shows busy and ignores a second click. */
  onRetry?: () => Promise<unknown>;
  /** A section of a page: the small art, no buddy. */
  compact?: boolean;
  /** The org for a plan-gated page; read from the route when absent. */
  orgId?: string;
}

const cap = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** The plan view and the entitlement tables behind it load only for a plan-gated refusal. */
const IncludedGate = lazy(() =>
  import('./included-gate.tsx').then((m) => ({ default: m.IncludedGate })),
);

/** Reads the route's org only when the caller gave none, so a caller without a router passes it. */
function RoutedGate({ feature }: { feature: NonNullable<ReturnType<typeof gatedFeature>> }) {
  const orgId = useParams({ strict: false }).orgId;
  return <IncludedGate feature={feature} orgId={orgId} />;
}

/** The StateView props for one failure; the plan-gated page is IncludedFromView (QueryFailed). */
export function stateForError(error: unknown, subject: string): StateViewProps {
  const status = isApiError(error) ? error.status : 0;
  const gated = gatedFeature(error);
  if (gated) return { state: 'no-access', art: 'lock', title: STATE_COPY.forbidden, alert: true };
  if (status === 403) {
    return { state: 'no-access', art: 'lock', title: STATE_COPY.forbidden, alert: true };
  }
  if (status === 404)
    return { state: 'not-found', art: 'torn', title: notFoundTitle(cap(subject)) };
  if (isOffline(error)) {
    return {
      state: 'failed',
      alert: true,
      title: STATE_COPY.offline,
      line: STATE_COPY.offlineLine,
    };
  }
  if (status === 429 || status === 503) {
    return {
      state: 'failed',
      alert: true,
      picture: <StateArt name="throttled" size="sm" />,
      title: status === 429 ? STATE_COPY.rateLimited : STATE_COPY.unavailable,
      line: errorMessage(error) === STATE_COPY.error ? undefined : errorMessage(error),
    };
  }
  return {
    state: 'failed',
    alert: true,
    title: STATE_COPY.errorTitle,
    line: `${cap(subject)} did not load.`,
  };
}

/** Seconds a throttled failure asks to wait, 0 once elapsed. */
function useWait(error: unknown): boolean {
  const seconds =
    isApiError(error) && (error.status === 429 || error.status === 503)
      ? (error.retryAfter ?? 0)
      : 0;
  const [waiting, setWaiting] = useState(seconds > 0);
  useEffect(() => {
    setWaiting(seconds > 0);
    if (seconds <= 0) return;
    const t = setTimeout(() => setWaiting(false), seconds * 1000);
    return () => clearTimeout(t);
  }, [seconds]);
  return waiting;
}

/**
 * The failed state of a query, decided from the error (no call site picks its own copy): plan-gated
 * is Included from, 403 no access, 404 not found, offline waits for the network, 429 and 503 wait
 * out Retry-After, anything else is `Something went wrong` with Try again and the request id.
 */
export function QueryFailed({ error, subject, onRetry, compact, orgId }: QueryFailedProps) {
  const online = useOnline();
  const waiting = useWait(error);
  const inflight = useRef<Promise<unknown> | null>(null);
  const wasOffline = useRef(false);
  const offline = isOffline(error);
  const retry = onRetry
    ? () => {
        inflight.current ??= onRetry().finally(() => {
          inflight.current = null;
        });
        return inflight.current;
      }
    : undefined;
  useEffect(() => {
    if (offline && !online) wasOffline.current = true;
    else if (online && wasOffline.current) {
      wasOffline.current = false;
      void retry?.();
    }
  }, [offline, online, retry]);

  const gated = gatedFeature(error);
  if (gated) {
    return (
      <Suspense fallback={null}>
        {orgId ? <IncludedGate feature={gated} orgId={orgId} /> : <RoutedGate feature={gated} />}
      </Suspense>
    );
  }
  const props = stateForError(error, subject);
  const status = isApiError(error) ? error.status : 0;
  const canRetry = status !== 403 && status !== 404 && !offline && !waiting;
  if (props.state === 'failed' && !props.picture && !offline && status !== 429 && status !== 503) {
    return (
      <ErrorState
        error={error}
        subject={subject}
        {...(canRetry && retry ? { onRetry: retry } : {})}
        {...(compact ? { inline: true } : {})}
      />
    );
  }
  return (
    <StateView
      size={compact ? 'inline' : 'panel'}
      heading={false}
      {...props}
      reference={isApiError(error) ? error.requestId : undefined}
      onRetry={canRetry ? retry : undefined}
    />
  );
}
