import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ScanApi } from '../api/scan-api.ts';
import { serverNow } from '../api/server-clock.ts';
import type { Hub } from '../operator/floor/use-hub.ts';
import { scanId } from '../platform/id.ts';
import type { RedeemResult } from './auto-redeem.ts';
import { createHelpStore, type HelpRing, type HelpStore } from './help-store.ts';

export interface UseHelpOptions {
  api: ScanApi;
  hub: Pick<Hub, 'connect' | 'up'>;
  /** A Staff device with a Desk or Manager binding: it is rung and it polls the open list. */
  responder: boolean;
  /** Off while the session is closed, the device is unpaired or it is offline. */
  enabled: boolean;
  /** A ring to sound: the chime and the haptic are the screens'. */
  onRing?(ring: HelpRing): void;
  /** An approved request was redeemed, lapsed or failed. */
  onRedeemed?(id: string, result: RedeemResult): void;
}

export interface UseHelp {
  store: HelpStore;
  snapshot: ReturnType<HelpStore['getSnapshot']>;
}

/**
 * The help requests of this device (SDA §12): the hub doorbell, a poll while the hub is away, and
 * auto-redeem of an approved request. Reuses the operator's one hub socket; opens no second one.
 */
export function useHelp(o: UseHelpOptions): UseHelp {
  const handlers = useRef(o);
  handlers.current = o;
  const storeRef = useRef<HelpStore | null>(null);
  storeRef.current ??= createHelpStore({
    api: o.api,
    now: serverNow,
    newKey: scanId,
    onRing: (ring) => handlers.current.onRing?.(ring),
    onRedeemed: (id, result) => handlers.current.onRedeemed?.(id, result),
  });
  const store = storeRef.current;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const { enabled, responder } = o;
  const hubUp = o.hub.up;
  const connect = o.hub.connect;
  useEffect(() => {
    store.setResponder(responder);
    store.setHubUp(hubUp);
  }, [store, responder, hubUp]);

  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    const read = () => {
      void store.refreshOpen(ac.signal);
      void store.refreshMine(ac.signal);
    };
    const socket = connect({
      url: '',
      onOpen: read,
      onNudge(nudge) {
        if (nudge.kind === 'helpRing' && handlers.current.responder)
          void store.doorbell(nudge.id, nudge.level, ac.signal);
        else if (nudge.kind === 'helpState') void store.stateChanged(nudge.id, ac.signal);
        else if (nudge.kind === 'helpNote') void store.stateChanged(nudge.id, ac.signal);
        else if (nudge.kind === 'approval') void store.refreshReceipts(ac.signal);
      },
    });
    window.addEventListener('online', read);
    return () => {
      ac.abort();
      socket.close();
      window.removeEventListener('online', read);
    };
  }, [enabled, connect, store]);

  // While the hub is away: the open list every 10 s for a responder, a waiting request every 5 s.
  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      timer = setTimeout(async () => {
        // The hub may have come back while the timer ran.
        if (store.pollDelay() !== null) await store.poll(ac.signal);
        if (!ac.signal.aborted) next();
      }, store.pollDelay() ?? 5000);
    };
    next();
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, [enabled, store]);

  useEffect(() => () => store.dispose(), [store]);

  return { store, snapshot };
}
