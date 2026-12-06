import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanningDevice, ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_REPLACE_COPY as COPY } from '@/shared/copy/scan-replace.ts';
import { ADD_SCANNER_LABEL } from '@/shared/copy/scan-setup.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { runFresh } from '@/web/lib/step-up.ts';
import { Button, Callout, Dialog, DialogContent, Select, toast } from '@/web/ui/index.ts';
import type { Pairing } from '../pairing-face.tsx';
import { mintPairing, PAIRING_POLL_MS } from '../scanner-api.ts';
import { replacementName, withCleanup } from '../scanners/replace-api.ts';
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
  const row = useRef<Row | null>(null);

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
        const made =
          old && session
            ? await replacement(session, old)
            : await add.mutateAsync({ surface: 'phone' });
        if (closed.current || no !== pickNo.current) {
          await revoke.mutateAsync(made.id).catch(() => undefined);
          return;
        }
        live.current = made.id;
        row.current = { id: made.id, name: made.name };
        setCurrent({ id: made.id, name: made.name, pairing: made.pairing });
      } catch (cause) {
        setError(errorMessage(cause));
      }
    });
  }, [add, revoke, session, serial]);
  // A mint needs a recent sign-in: ask first, with the mint as the retry.
  const next = useCallback(
    () => runFresh(mint, { label: ADD_SCANNER_LABEL }).then(() => undefined),
    [mint],
  );

  const nextRef = useRef(next);
  nextRef.current = next;
  const revokeRef = useRef(revoke);
  revokeRef.current = revoke;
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
      live.current = null;
      if (id) void revokeRef.current.mutateAsync(id).catch(() => undefined);
    };
  }, []);

  const onPaired = useCallback(
    (id: string) => {
      if (live.current !== id) return;
      live.current = null;
      const done = row.current;
      row.current = null;
      const old = targetRef.current;
      if (old && session) {
        // The server removed the old device; the new one takes its name.
        void sessionOps(session, old)
          .rename(id, old.name)
          .then(refresh, (cause: unknown) => toast.error(cause, COPY.couldNotName));
        if (done) done.name = old.name;
        setTarget(undefined);
        targetRef.current = undefined;
      }
      if (done) setPaired((list) => [...list, done]);
      setCurrent(null);
      void next();
    },
    [next, session, refresh],
  );

  const pick = (id: string) => {
    const old = replaceable.find((d) => d.id === id);
    const gone = live.current;
    live.current = null;
    pickNo.current += 1;
    if (gone) void serial(() => revoke.mutateAsync(gone).catch(() => undefined));
    setCurrent(null);
    setTarget(old);
    targetRef.current = old;
    void next();
  };

  const close = () => {
    closed.current = true;
    const id = live.current;
    live.current = null;
    if (id) revoke.mutate(id, { onError: (cause) => toast.error(cause, 'Could not remove code') });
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
                { value: NEW, label: 'New device' },
                ...replaceable.map((d) => ({ value: d.id, label: `Replace ${d.name}` })),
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
    </Dialog>
  );
}
