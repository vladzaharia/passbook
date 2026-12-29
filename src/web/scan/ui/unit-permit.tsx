import { useEffect, useState } from 'react';
import { Button } from '../../ui/button.tsx';
import { ScanTextField } from '../input/wedge-field.tsx';
import type { UnitRuntime } from '../offline/unit-runtime.ts';
import { scanId } from '../platform/id.ts';

const status = {
  ready: 'Ticket reserved',
  pending: 'Reservation pending',
  used: 'Ticket used',
  frozen: 'Waiting to sync',
  blocked: 'Check the reader',
  empty: '',
};

export function UnitPermit({
  units,
  sync,
  syncing,
}: {
  units: Pick<UnitRuntime, 'state' | 'reserve' | 'retry' | 'freeze'>;
  sync: () => void;
  syncing: boolean;
}) {
  const [state, setState] = useState<keyof typeof status>('blocked');
  const [ticket, setTicket] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (busy || syncing) return;
    let mounted = true;
    void units.state().then(
      (value) => mounted && setState(value),
      () => mounted && setFailed(true),
    );
    return () => {
      mounted = false;
    };
  }, [units, syncing, busy]);

  async function act() {
    setBusy(true);
    setFailed(false);
    try {
      if (state === 'empty') {
        const saved = await units.reserve({
          ticketId: ticket.trim(),
          idempotencyKey: scanId(),
          expiresAt: Date.now() + 5 * 60_000,
        });
        setFailed(!saved);
        if (saved) setTicket('');
      } else if (state === 'pending') setFailed(!(await units.retry()));
      else {
        if (state !== 'frozen' && !(await units.freeze())) setFailed(true);
        sync();
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Offline ticket" className="flex min-w-0 flex-col gap-2">
      {state === 'empty' ? (
        <ScanTextField
          aria-label="Ticket ID"
          placeholder="Ticket ID"
          value={ticket}
          onValueRestore={setTicket}
          maxLength={64}
          autoComplete="off"
          disabled={busy}
          onChange={(event) => setTicket(event.target.value)}
        />
      ) : (
        <p role="status">{status[state]}</p>
      )}
      {failed ? <p role="alert">Check the ticket and connection.</p> : null}
      <Button
        variant="secondary"
        onClick={() => void act()}
        disabled={busy || syncing || (state === 'empty' && !ticket.trim())}
      >
        {state === 'empty'
          ? 'Reserve for 5 minutes'
          : state === 'pending'
            ? 'Retry reservation'
            : state === 'frozen'
              ? 'Sync ticket'
              : 'Close ticket'}
      </Button>
    </section>
  );
}
