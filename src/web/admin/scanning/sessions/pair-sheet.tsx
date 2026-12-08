import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanningDevice, ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_REPLACE_COPY as COPY } from '@/shared/copy/scan-replace.ts';
import { ADD_SCANNER_LABEL } from '@/shared/copy/scan-setup.ts';
import { errorMessage, isApiError } from '@/web/lib/errors.ts';
import { runFresh } from '@/web/lib/step-up.ts';
import { Button, Callout, Dialog, DialogContent, Select, toast } from '@/web/ui/index.ts';
import type { Pairing } from '../pairing-face.tsx';
import { getPairingState, mintPairing, PAIRING_POLL_MS } from '../scanner-api.ts';
import { replacementName, withCleanup } from '../scanners/replace-api.ts';
import { RestoreDialog } from '../scanners/replace-dialogs.tsx';
import { PairSlot } from '../setup/pair-roll.tsx';
import {
  useAddSessionDevice,
  useRefreshSessions,
  useRevokeDeviceById,
  useUpdateSessionDevice,
} from './api.ts';
import { canReplace, sessionOps } from './device-replace.tsx';

const NEW = 'new';
type Detail = ScanningSession & { devices: ScanningDevice[] };
type Direction = 'inherit' | 'in' | 'out' | 'both';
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
const isSpare = (d: ScanningDevice) => !d.paired && !d.revoked && d.signIn === 'paired';
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: 'inherit', label: 'Session default' },
  { value: 'in', label: 'Entry only' },
  { value: 'out', label: 'Exit only' },
  { value: 'both', label: 'Automatic in / out' },
];

/** A copy of the old device with a code that names it; the server removes the old one on pairing. */
async function replacement(session: Detail, old: ScanningDevice) {
  const row = await sessionOps(session, old).create(replacementName(old.name));
  const pairing = await withCleanup(row.id, () => mintPairing(row.id, { replaces: old.id }));
  return { id: row.id, name: row.name, pairing };
}

/** A paired device: its direction, changeable now. */
function PairedRow({ sessionId, device }: { sessionId: string; device: Row }) {
  const update = useUpdateSessionDevice(sessionId, device.id);
  const [direction, setDirection] = useState<Direction>('inherit');
  const save = (next: Direction) => {
    update.mutate(
      { overrides: next === 'inherit' ? {} : { direction: next } },
      { onError: (cause) => toast.error(cause, 'Could not save device') },
    );
  };
  return (
    <li className="flex flex-wrap items-center gap-2 border-t border-border py-2 first:border-t-0">
      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium text-fg-strong">
        <Check aria-hidden className="size-4 shrink-0 text-success" />
        <span className="truncate">{device.name}</span>
      </span>
      <Select
        aria-label={`Direction for ${device.name}`}
        value={direction}
        options={DIRECTIONS}
        onValueChange={(v) => {
          setDirection(v as Direction);
          save(v as Direction);
        }}
      />
    </li>
  );
}

/**
 * One live QR for a session. When a device pairs, the next row and a fresh code take its place.
 * At most one unpaired row exists; closing the sheet revokes it.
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
  const [current, setCurrent] = useState<(Row & { pairing: Pairing | null }) | null>(null);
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
  // Unpaired rows of the session already shown or paired here: each takes one code at a time.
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
        let made: { id: string; name: string; pairing: Pairing | null };
        try {
          made =
            old && session
              ? await replacement(session, old)
              : spare
                ? { id: spare.id, name: spare.name, pairing: await mintPairing(spare.id) }
                : await add.mutateAsync({ surface: 'phone' });
        } catch (cause) {
          if (spare) taken.current.delete(spare.id);
          throw cause;
        }
        if (closed.current || no !== pickNo.current) {
          if (spare) taken.current.delete(spare.id);
          else await revoke.mutateAsync(made.id).catch(() => undefined);
          return;
        }
        live.current = made.id;
        row.current = { id: made.id, name: made.name, old, ...(spare ? { spare: true } : {}) };
        setCurrent({ id: made.id, name: made.name, pairing: made.pairing });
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
      if (done?.spare) {
        taken.current.delete(id);
        return;
      }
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
                name: target?.name ?? 'Next device',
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
