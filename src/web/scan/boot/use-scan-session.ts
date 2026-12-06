/**
 * The scan session: pairing link first, then `GET /scan/session`. It refetches on visible, on
 * online and every 5 minutes, and between scans when the counts carry a new `configRev`.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanDeviceType } from '../../../shared/contracts/scan-device-type.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isApiError } from '../../lib/errors.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { toFail } from '../api/to-fail.ts';
import type { ScanState } from '../machine/types.ts';
import { keepSession, keptSession } from '../offline/shell.ts';
import { syncBeforeOnline } from '../offline/sync-gate.ts';
import { requestDeviceModeHint } from '../platform/device-mode-hint.ts';
import { takePairCode, watchPairLink } from './pair-link.ts';
import { joinStaff } from './staff-join.ts';

/** A sync holds session polls this long at most. */
const SYNC_HOLD_MS = 30_000;
const REFETCH_MS = 10_000;
const KEY = ['scan', 'session'] as const;

/** The CSRF secret lives here, in memory only: never in storage, never in a URL. */
export function createCsrfHolder() {
  let token: string | undefined;
  return {
    get: () => token,
    set: (next: string | null | undefined) => {
      token = next ?? undefined;
    },
  };
}
export type CsrfHolder = ReturnType<typeof createCsrfHolder>;

export type SessionPhase =
  | 'loading'
  | 'unpaired'
  | 'ready'
  | 'blocked'
  | 'error'
  | 'scope_required';

export interface ScanSessionHook {
  phase: SessionPhase;
  session: ScanSession | null;
  /** From `#pair=`, already removed from the address bar. Only the Pair tap posts it. */
  pairCode: string | null;
  /** A kiosk refuses `GET /scan/session`: its boot reads `GET /scan/device/type` instead, and this is who it is. */
  kiosk: { id: string; type: 'kiosk'; brand: ScanDeviceType['brand'] } | null;
  /** The block panel behind a `blocked` phase. */
  block: 'revoked' | 'suspended' | 'signed_out' | 'wrong_network' | null;
  /** The session read keeps answering "configuration changed": the scanning session ended. */
  ended: boolean;
  pair(code: string): Promise<void>;
  /** Join a session as the signed-in staff person; the server swaps the scanner cookie. */
  joinStaff(sessionId: string): Promise<void>;
  refetch(): Promise<void>;
}

/** A new `configRev` is applied between scans: never under an open card, a drawer or a request. */
export function needsSessionRefetch(session: ScanSession, state: ScanState): boolean {
  if (!state.counts || state.counts.configRev === session.counts.configRev) return false;
  return state.loop.s === 'ready' && state.overlay === null && state.card === null && !state.block;
}

/** What the shell's device-mode read depends on: which device, and the type the server stores. */
function identityOf(session: ScanSession): string | null {
  return session.scanner ? `${session.scanner.id}:${session.scanner.type ?? ''}` : null;
}

export function useScanSession(
  api: ScanApi,
  csrf: CsrfHolder,
  machine?: ScanState | null,
): ScanSessionHook {
  const client = useQueryClient();
  const pendingRef = useRef<number | undefined>(undefined);
  pendingRef.current = machine ? machine.queue.pending + machine.unsure.length : undefined;
  // Read before the first request: the fragment is gone from the address bar by then.
  const [pairCode, setPairCode] = useState(() => takePairCode());
  useEffect(() => watchPairLink(setPairCode), []);
  // The server dates a queued read no earlier than the last online contact, and every session poll is one.
  // While a sync is in flight (30 s at most) polls wait, and a reconnect refetch waits for the sync that
  // reconnecting starts; after that, or after a failed sync, polling goes on: a stuck queue must never
  // hide an unpaired device, an ended session or a flagged person.
  const queuedReads = (machine?.queue.pending ?? 0) > 0;
  const syncing = machine?.offline?.syncing === true;
  const [syncExpired, setSyncExpired] = useState(false);
  useEffect(() => {
    setSyncExpired(false);
    if (!syncing) return;
    const timer = setTimeout(() => setSyncExpired(true), SYNC_HOLD_MS);
    return () => clearTimeout(timer);
  }, [syncing]);
  const syncFailed = useRef(false);
  const wasSyncing = useRef(false);
  useEffect(() => {
    if (syncing) wasSyncing.current = true;
    else if (wasSyncing.current) {
      wasSyncing.current = false;
      syncFailed.current = queuedReads;
    }
    if (!queuedReads) syncFailed.current = false;
  }, [syncing, queuedReads]);
  const held = syncing && !syncExpired;
  const [kiosk, setKiosk] = useState<ScanSessionHook['kiosk']>(null);
  const query = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<ScanSession | null> => {
      // Reads queued offline go up first: this poll is an online contact that would date them later.
      if ((pendingRef.current ?? 0) > 0) await syncBeforeOnline();
      try {
        const session = await api.session(undefined, undefined, pendingRef.current);
        csrf.set(session.csrfToken);
        void keepSession(session);
        setKiosk(null);
        return session;
      } catch (error) {
        // A kiosk may not read the session (its allow-list): it learns its role from the type route, as a paired one does.
        if (isApiError(error) && error.code === 'KIOSK_NOT_ALLOWED') {
          // Loaded on demand: the schema pulls the entitlement presets, which the first paint does not need.
          const { ScanDeviceTypeSchema } = await import(
            '../../../shared/contracts/scan-device-type.ts'
          );
          const read = await api.request('GET', '/device/type', ScanDeviceTypeSchema);
          if (read.type === 'kiosk') {
            csrf.set(read.csrfToken);
            setKiosk({ id: read.deviceId, type: 'kiosk', brand: read.brand });
            return null;
          }
        }
        setKiosk(null);
        // Cold start with no connection: a door that uses an offline mode opens on its kept session.
        if (toFail(error).error === 'network') {
          const kept = await keptSession();
          if (kept) return kept;
        }
        throw error;
      }
    },
    refetchInterval:
      !held &&
      !kiosk &&
      (!machine || (machine.loop.s === 'ready' && !machine.card && !machine.overlay))
        ? REFETCH_MS
        : false,
    refetchOnWindowFocus:
      !held && (!machine || (machine.loop.s === 'ready' && !machine.card && !machine.overlay)),
    refetchOnReconnect: () =>
      !(queuedReads && !syncFailed.current) &&
      (!machine || (machine.loop.s === 'ready' && !machine.card && !machine.overlay)),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const presented = useRef<ScanSession | null>(null);
  if (!machine || (machine.loop.s === 'ready' && !machine.overlay && !machine.card))
    presented.current = query.data ?? null;
  const session = presented.current ?? query.data ?? null;
  const { refetch } = query;

  useEffect(() => {
    if (session && machine && needsSessionRefetch(session, machine)) void refetch();
  }, [session, machine, refetch]);

  // The shell re-reads its device type at once when the server changed this device's identity or type.
  const hinted = useRef<string | null>(null);
  const seen = useRef<string | null>(null);
  const identity = session ? identityOf(session) : null;
  useEffect(() => {
    if (identity === null || identity === seen.current) return;
    const first = seen.current === null;
    seen.current = identity;
    if (!first && identity !== hinted.current) requestDeviceModeHint();
  }, [identity]);

  const pair = useCallback(
    async (code: string) => {
      const next = await api.pair(code);
      csrf.set(next.csrfToken);
      client.setQueryData(KEY, next);
      setKiosk(null);
      hinted.current = identityOf(next);
      requestDeviceModeHint();
    },
    [api, csrf, client],
  );
  const join = useCallback(
    async (sessionId: string) => {
      const next = await joinStaff(sessionId);
      csrf.set(next.csrfToken);
      client.setQueryData(KEY, next);
      setKiosk(null);
      hinted.current = identityOf(next);
      requestDeviceModeHint();
    },
    [csrf, client],
  );
  const again = useCallback(async () => {
    await refetch();
  }, [refetch]);

  let phase: SessionPhase = 'loading';
  let block: ScanSessionHook['block'] = null;
  if (query.isError) {
    const fail = toFail(query.error);
    if (isApiError(query.error) && query.error.code === 'SCAN_SCOPE_REQUIRED')
      phase = 'scope_required';
    // A kiosk that left kiosk mode through the staff menu is simply unpaired: the pair screen, not an outage.
    else if (
      query.error instanceof ScanApiError &&
      query.error.code === 'SCANNER_REVOKED' &&
      query.error.reason === 'unpaired'
    )
      phase = 'unpaired';
    else if (
      isApiError(query.error) &&
      ['SCANNER_UNAUTHENTICATED', 'FORBIDDEN', 'IDP_SIGN_IN_REQUIRED'].includes(query.error.code)
    )
      phase = 'unpaired';
    else if (
      fail.error === 'revoked' ||
      fail.error === 'suspended' ||
      fail.error === 'signed_out' ||
      fail.error === 'wrong_network'
    ) {
      phase = 'blocked';
      block = fail.error;
    } else phase = session ? 'ready' : 'error';
  }
  if (!query.isError && (session || kiosk)) phase = 'ready';
  // React Query v5 resets a failed query with no data to `pending` for every refetch, so each poll
  // would read as 'loading' and swap the card (the pair card, with its input) for the checking card.
  // A device that was unpaired, blocked, out of scope or offline stays so until a poll answers.
  const ended =
    phase === 'error' && isApiError(query.error) && query.error.code === 'SCAN_CONFIG_CHANGED';
  const settled = useRef<{
    phase: SessionPhase;
    block: ScanSessionHook['block'];
    ended: boolean;
  } | null>(null);
  let isEnded = ended;
  if (query.isPending && !session && settled.current) {
    phase = settled.current.phase;
    block = settled.current.block;
    isEnded = settled.current.ended;
  } else if (!query.isPending) {
    settled.current = phase === 'ready' || phase === 'loading' ? null : { phase, block, ended };
  }
  return {
    phase,
    session: phase === 'ready' ? session : null,
    kiosk,
    pairCode,
    block,
    ended: isEnded,
    pair,
    joinStaff: join,
    refetch: again,
  };
}
