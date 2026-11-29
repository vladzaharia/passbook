import { useParams } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ENTITLEMENT_PRESETS } from '@/shared/contracts/entitlements/presets.ts';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  entitledValue,
  entitlementDef,
} from '@/shared/contracts/entitlements/registry.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { notFoundTitle, STATE_COPY } from '@/shared/copy/states.ts';
import { errorMessage, isApiError } from '../lib/errors.ts';
import { useOnline } from '../lib/online.ts';
import { StateArt } from './art/state-art.tsx';
import { ErrorState } from './error-state.tsx';
import { IncludedFromView } from './included-from.tsx';
import { StateView, type StateViewProps } from './state-view.tsx';

export interface QueryFailedProps {
  error: unknown;
  /** What did not load, as it reads mid-sentence: "passes". */
  subject: string;
  /** Returns the refetch promise, so Try again shows busy and ignores a second click. */
  onRetry?: () => Promise<unknown>;
  /** A section of a page: the small art, no buddy. */
  compact?: boolean;
}

const cap = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const isKey = (k: string): k is EntitlementKey => (ENTITLEMENT_KEYS as string[]).includes(k);

/** The entitlement key a plan-gated refusal names. */
export function gatedFeature(error: unknown): EntitlementKey | undefined {
  if (!isApiError(error)) return undefined;
  const key = error.feature;
  if (error.code !== 'FEATURE_NOT_INCLUDED' && !key) return undefined;
  return key && isKey(key) ? key : undefined;
}

/** The first plan on the ladder that includes the feature. */
function firstPlan(key: EntitlementKey): { id: string; name: string } | undefined {
  const def = entitlementDef(key);
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer') continue;
    const value = def.presets[id];
    const on = def.kind === 'flag' || def.kind === 'limit' ? entitledValue(key, value) : !!value;
    if (on) return { id, name: PRESET_LABEL[id] };
  }
  return undefined;
}

/** True when the browser or the request says there is no network. */
function isOffline(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (isApiError(error)) return error.status === 0;
  return error instanceof TypeError && /fetch|network/i.test(error.message);
}

/** A failure with a state of its own (plan-gated, 403, 404, offline, 429, 503). */
export function isClassified(error: unknown): boolean {
  const status = isApiError(error) ? error.status : 0;
  return !!gatedFeature(error) || [403, 404, 429, 503].includes(status) || isOffline(error);
}

/** The StateView props for one failure; the plan-gated page is IncludedFromView (QueryFailed). */
export function stateForError(error: unknown, subject: string): StateViewProps {
  const status = isApiError(error) ? error.status : 0;
  const gated = gatedFeature(error);
  if (gated) {
    const plan = firstPlan(gated);
    return {
      state: 'empty',
      title: plan ? `Included from ${plan.name}` : STATE_COPY.forbidden,
      line: ENTITLEMENT_LABEL[gated],
      picture: <StateArt name="plan-ticket" plan={plan?.id ?? 'trial'} size="sm" />,
    };
  }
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
export function QueryFailed({ error, subject, onRetry, compact }: QueryFailedProps) {
  const online = useOnline();
  const waiting = useWait(error);
  const orgId = useParams({ strict: false }).orgId;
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
  const plan = gated ? firstPlan(gated) : undefined;
  if (gated && plan) {
    return (
      <IncludedFromView
        plan={plan}
        line={ENTITLEMENT_LABEL[gated]}
        canManage={false}
        planHref={orgId ? `/admin/o/${orgId}/plan` : '/admin'}
      />
    );
  }
  const props = stateForError(error, subject);
  const status = isApiError(error) ? error.status : 0;
  const canRetry = !gated && status !== 403 && status !== 404 && !offline && !waiting;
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
