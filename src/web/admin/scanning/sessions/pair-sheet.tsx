import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanningDevice, ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_REPLACE_COPY as COPY } from '@/shared/copy/scan-replace.ts';
import { ADD_SCANNER_LABEL } from '@/shared/copy/scan-setup.ts';
import { errorMessage, isApiError } from '@/web/lib/errors.ts';
import { runFresh } from '@/web/lib/step-up.ts';
import { Button, Callout, Dialog, DialogContent, Select, toast } from '@/web/ui/index.ts';
import type { Pairing } from '../pairing-face.tsx';
import { getPairingState, mintPairing, PAIRING_POLL_MS } from '../scanner-api.ts';
import { RestoreDialog } from '../scanners/replace-dialogs.tsx';
import { PairSlot } from '../setup/pair-roll.tsx';
import { useAddSessionDevice, useRefreshSessions, useRevokeDeviceById } from './api.ts';
import { canReplace, sessionOps } from './device-replace.tsx';
import { PairedRow, replacement } from './pair-sheet-rows.tsx';

const NEW = 'new';
type Detail = ScanningSession & { devices: ScanningDevice[] };
interface Row {
  id: string;
  name: string;
}
/** The unpaired row on screen, and the device it replaces. */
interface Live extends Row {
  old?: ScanningDevice;
  /** A row the session already had: closing the sheet leaves it, only its code goes. */
  spare?: boolean;
}
// Only a Scanner row: a phone scanned here must not become a planned Operator, Customer or Kiosk.
const isSpare = (d: ScanningDevice) =>
  !d.paired && !d.revoked && d.signIn === 'paired' && d.type === 'scanner';
/**
 * One live QR for a session. When a device pairs, the next row and a fresh code take its place.
 * At most one unpaired row exists. Closing the sheet revokes a row it created; a row the session
 * already had stays, and its code runs out on its own (no endpoint drops a code alone).
 */
export function PairSheet({
  sessionId,
  session,
  onClose,
  pollMs,
}: {
  sessionId: string;
  /** With it, a paired device of the session can be picked to be replaced by the next one. */
  session?: Detail;
  onClose: () => void;
  pollMs?: number;
}) {
  const add = useAddSessionDevice(sessionId);
  const refresh = useRefreshSessions();
  const revoke = useRevokeDeviceById();
  const [current, setCurrent] = useState<
    (Row & { pairing: Pairing | null; spare?: boolean }) | null
  >(null);
  const [target, setTarget] = useState<ScanningDevice>();
  const targetRef = useRef(target);
  targetRef.current = target;
  const replaceable = session?.devices.filter(canReplace) ?? [];
  const [paired, setPaired] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const started = useRef(false);
  const closed = useRef(false);
  const live = useRef<string | null>(null);
  const row = useRef<Live | null>(null);
  // Every row this sheet showed, created or paired, or failed to mint on: never picked as a spare.
  const taken = useRef(new Set<string>());
  const [restore, setRestore] = useState<ScanningDevice>();

  // Mints and revokes run one at a time, so a copy's name is free before the next copy is made.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const serial = useCallback(<T,>(step: () => Promise<T>) => {
    const run = chain.current.then(step);
    chain.current = run.catch(() => undefined);
    return run;
  }, []);
  // Bumped by every pick: a mint that finishes under an older pick is revoked, not shown.
  const pickNo = useRef(0);

  const mint = useCallback(() => {
    setError('');
    const no = pickNo.current;
    return serial(async () => {
      if (closed.current || no !== pickNo.current) return;
      try {
        const old = targetRef.current;
        // An unpaired row the session already has is paired as it is; a new one only when none is left.
        const spare = old
          ? undefined
          : session?.devices.find((d) => isSpare(d) && !taken.current.has(d.id));
        if (spare) taken.current.add(spare.id);
        // A spare that fails to mint stays in `taken`: a retry moves on to the next row or creates.
        const made: { id: string; name: string; pairing: Pairing | null } =
          old && session
            ? await replacement(session, old)
            : spare
              ? { id: spare.id, name: spare.name, pairing: await mintPairing(spare.id) }
              : await add.mutateAsync({ surface: 'phone' });
        if (closed.current || no !== pickNo.current) {
          // Never shown: a spare may be offered again, a created row goes.
          if (spare) taken.current.delete(spare.id);
          else await revoke.mutateAsync(made.id).catch(() => undefined);
          return;
        }
        taken.current.add(made.id);
        live.current = made.id;
        row.current = { id: made.id, name: made.name, old, ...(spare ? { spare: true } : {}) };
        setCurrent({
          id: made.id,
          name: made.name,
          pairing: made.pairing,
          ...(spare ? { spare: true } : {}),
        });
      } catch (cause) {
        const old = targetRef.current;
        if (old && isApiError(cause) && cause.code === 'SCANNER_NOT_FOUND') {
          // The old device was removed meanwhile: offer Restore instead.
          setTarget(undefined);
          targetRef.current = undefined;
          setRestore(old);
          void refresh();
          return;
        }
        setError(errorMessage(cause));
      }
    });
  }, [add, revoke, refresh, session, serial]);
  // A mint needs a recent sign-in: ask first, with the mint as the retry.
  const next = useCallback(
    () => runFresh(mint, { label: ADD_SCANNER_LABEL }).then(() => undefined),
    [mint],
  );

  const nextRef = useRef(next);
  nextRef.current = next;
  useEffect(() => {
    closed.current = false;
    if (!started.current) {
      started.current = true;
      void nextRef.current();
    }
    // Unmount without Close (route change, sign-out) still drops the live code.
    return () => {
      closed.current = true;
      const id = live.current;
      const done = row.current;
      live.current = null;
      row.current = null;
      if (id) void dropRef.current(id, done, false, true);
    };
  }, []);

  // A paired code is a real device: keep it, and give it the old device's name.
  const settle = useCallback(
    (id: string, done: Live | null, again: boolean) => {
      const old = done?.old;
      if (old && session) {
        // The server removed the old device; the new one takes its name.
        void refresh();
        void sessionOps(session, old)
          .rename(id, old.name)
          .then(refresh, (cause: unknown) => toast.error(cause, COPY.couldNotName))
          .then(refresh);
        if (targetRef.current?.id === old.id) {
          setTarget(undefined);
          targetRef.current = undefined;
        }
      }
      if (done) setPaired((list) => [...list, { id, name: old?.name ?? done.name }]);
      setCurrent(null);
      if (again) void next();
    },
    [next, session, refresh],
  );
  const onPaired = useCallback(
    (id: string) => {
      if (live.current !== id) return;
      const done = row.current;
      live.current = null;
      row.current = null;
      settle(id, done, true);
    },
    [settle],
  );

  // Drop an unpaired code, unless it was redeemed just before: then it stays.
  const dropCode = useCallback(
    async (id: string, done: Live | null, again: boolean, quiet: boolean) => {
      const redeemed = await getPairingState(id).then(
        (s) => s.state === 'paired',
        () => false,
      );
      if (redeemed) {
        settle(id, done, again);
        return;
      }
      if (done?.spare) return;
      await revoke
        .mutateAsync(id)
        .catch((cause: unknown) =>
          quiet ? undefined : toast.error(cause, 'Could not remove code'),
        );
    },
    [revoke, settle],
  );
  const dropRef = useRef(dropCode);
  dropRef.current = dropCode;

  const takeLive = () => {
    const id = live.current;
    const done = row.current;
    live.current = null;
    row.current = null;
    return { id, done };
  };

  const pick = (id: string) => {
    const old = replaceable.find((d) => d.id === id);
    const gone = takeLive();
    pickNo.current += 1;
    const goneId = gone.id;
    if (goneId) void serial(() => dropRef.current(goneId, gone.done, false, true));
    setCurrent(null);
    setTarget(old);
    targetRef.current = old;
    void next();
  };

  const close = () => {
    closed.current = true;
    const gone = takeLive();
    if (gone.id) void dropRef.current(gone.id, gone.done, false, false);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        title="Pair devices"
        size="lg"
        footer={<Button onClick={close}>{paired.length ? 'Done' : 'Close'}</Button>}
      >
        <div className="wl-pair-sheet grid gap-4">
          {error ? (
            <Callout tone="danger">
              {error}{' '}
              <Button variant="outline" size="sm" onClick={() => void next()}>
                Try again
              </Button>
            </Callout>
          ) : null}
          {replaceable.length ? (
            <Select
              aria-label={COPY.action}
              className="max-sm:min-h-11"
              value={target?.id ?? NEW}
              options={[
                { value: NEW, label: COPY.newDevice },
                ...replaceable.map((d) => ({ value: d.id, label: COPY.replaceNamed(d.name) })),
              ]}
              onValueChange={pick}
            />
          ) : null}
          {current?.pairing ? (
            <PairSlot
              key={current.id}
              mint={target ? { replaces: target.id } : undefined}
              device={{
                id: current.id,
                name: target?.name ?? (current.spare ? current.name : 'Next device'),
                pairing: current.pairing,
              }}
              onPaired={onPaired}
              pollMs={pollMs ?? PAIRING_POLL_MS}
            />
          ) : null}
          <p role="status" className="text-sm font-semibold text-fg-strong tabular-nums">
            {paired.length} paired
          </p>
          {paired.length ? (
            <ul aria-label="Paired devices">
              {paired.map((d) => (
                <PairedRow key={d.id} sessionId={sessionId} device={d} />
              ))}
            </ul>
          ) : null}
        </div>
      </DialogContent>
      {restore ? (
        <RestoreDialog
          ask
          scanner={{ id: restore.id, name: restore.name, mode: session?.mode ?? 'live' }}
          onClose={() => setRestore(undefined)}
        />
      ) : null}
    </Dialog>
  );
}
