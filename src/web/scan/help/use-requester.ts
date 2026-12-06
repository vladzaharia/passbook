import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanHelpRaise } from '../../../shared/contracts/scan-help.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { Hub } from '../operator/floor/use-hub.ts';
import { scanId } from '../platform/id.ts';
import { createRingCadence, type RingMode } from '../sound/chime.ts';
import { sound } from '../sound/player.ts';
import type { RedeemResult } from './auto-redeem.ts';
import { useHelpDeepLink } from './deep-link.ts';
import { isExpectedHelpError, logHelpError } from './help-log.ts';
import { type RequesterHelp, stageOf } from './requester.ts';
import { type UseHelp, useHelp } from './use-help.ts';

/** The approved line stays this long before the held verdict goes. */
export const APPROVED_SHOWN_MS = 1500;

/** A 404 or a dropped connection is expected (the next read decides); anything else is logged. */
const failed = (code: string) => (error: unknown) => {
  if (!isExpectedHelpError(error)) logHelpError(code, error);
};

export interface UseRequesterOptions {
  api: ScanApi;
  hub: Pick<Hub, 'connect' | 'up'>;
  /** Off while the session is closed or the device is offline. */
  enabled: boolean;
  /** The hold on screen, or null. A different key is a new scan: the ask ends with the old one. */
  holdKey: string | null;
  /** The request for the hold on screen; null when it cannot be asked for. */
  raise: () => Omit<ScanHelpRaise, 'idempotencyKey'> | null;
  /** The device's `alerts` setting for rings. */
  alerts: RingMode;
  /** The approved line has been shown: the hold can go. */
  onDone: () => void;
}

/**
 * One device's Ask a manager (SDA §6, §12): raises for the hold on screen, follows its request,
 * and lets go of it when the hold changes (a new scan, an idle reset). Also owns the device's ring
 * for requests it answers, so one hub socket and one help store serve both.
 */
export function useRequesterHelp(o: UseRequesterOptions): RequesterHelp & { help: UseHelp } {
  const [askId, setAskId] = useState<string | null>(null);
  const [redeem, setRedeem] = useState<RedeemResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [rang, setRang] = useState<number | null>(null);
  const alerts = useRef(o.alerts);
  alerts.current = o.alerts;
  const ring = useRef<ReturnType<typeof createRingCadence> | null>(null);
  ring.current ??= createRingCadence(
    {
      chime: () => sound.chime(),
      vibrate: (p) => navigator.vibrate?.([...p]),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
    () => alerts.current,
  );
  // A request opened from a notification is another device's: viewed, never cancelled by us.
  const viewed = useRef(false);
  const help = useHelp({
    api: o.api,
    hub: o.hub,
    responder: false,
    enabled: o.enabled,
    onRing: (r) => ring.current?.start(r.id),
    onRedeemed: (_id, result) => setRedeem(result),
  });
  const { store, snapshot } = help;
  useEffect(() => () => ring.current?.stopAll(), []);
  useHelpDeepLink((id) => {
    viewed.current = !store.getSnapshot().mine.some((r) => r.id === id);
    setAskId(id);
    void store.refreshOne(id);
  });
  const request =
    snapshot.mine.find((r) => r.id === askId) ?? snapshot.open.find((r) => r.id === askId) ?? null;
  const stage = stageOf(request, redeem, rang);

  // A new scan or an idle reset ends the ask; nothing of it carries over.
  const live = useRef<{ id: string | null; open: boolean }>({ id: null, open: false });
  live.current = {
    id: askId,
    open: !viewed.current && (stage.s === 'waiting' || stage.s === 'claimed'),
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: holdKey is the trigger, not a read
  useEffect(() => {
    return () => {
      const { id, open } = live.current;
      if (id && open) void store.cancel(id).catch(failed('scan.help.cancel_failed'));
      setAskId(null);
      viewed.current = false;
      setRedeem(null);
      setRang(null);
    };
  }, [o.holdKey, store]);

  const done = useRef(o.onDone);
  done.current = o.onDone;
  useEffect(() => {
    if (stage.s !== 'approved') return;
    const t = setTimeout(() => done.current(), APPROVED_SHOWN_MS);
    return () => clearTimeout(t);
  }, [stage.s]);

  const { raise } = o;
  const ask = useCallback(() => {
    const body = raise();
    if (!body) return;
    setBusy(true);
    setRedeem(null);
    store
      .raise({ ...body, idempotencyKey: scanId() })
      .then((r) => {
        viewed.current = false;
        setAskId(r.id);
        setRang(store.getSnapshot().lastResponders);
      })
      .catch(failed('scan.help.raise_failed'))
      .finally(() => setBusy(false));
  }, [raise, store]);
  const cancel = useCallback(() => {
    if (askId) void store.cancel(askId).catch(failed('scan.help.cancel_failed'));
  }, [askId, store]);

  return { stage, busy, ask, cancel, help };
}
