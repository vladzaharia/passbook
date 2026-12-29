import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  type GuestVisit,
  GuestVisitReceiptSchema,
  type IncludedGuest,
  IncludedGuestsSchema,
} from '../../../../shared/contracts/scan-guest-visit.ts';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { ConfirmDialog } from '../../../ui/alert-dialog.tsx';
import { Button } from '../../../ui/button.tsx';
import type { ScanApi } from '../../api/scan-api.ts';
import { scanId } from '../../platform/id.ts';
import { canNote } from './record-facts.ts';

type Selection = { number: number; move: GuestVisit };

function GuestPanel({ api, passId }: { api: ScanApi; passId: string }) {
  const [guests, setGuests] = useState<IncludedGuest[]>();
  const [selection, setSelection] = useState<Selection>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef<AbortController | null>(null);
  const close = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setGuests(undefined);
    setSelection(undefined);
    setLoading(false);
    setFailed(false);
  }, []);
  useLayoutEffect(() => {
    const visibility = () => {
      if (document.hidden) close();
    };
    window.addEventListener('offline', close);
    window.addEventListener('pagehide', close);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      active.current?.abort();
      window.removeEventListener('offline', close);
      window.removeEventListener('pagehide', close);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [close]);

  async function read() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setGuests(undefined);
    setFailed(false);
    try {
      const list = await api.request(
        'GET',
        `/parties/included?passId=${encodeURIComponent(passId)}`,
        IncludedGuestsSchema,
        undefined,
        { signal: controller.signal, sensitive: true },
      );
      if (!controller.signal.aborted) setGuests(list);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  async function confirm() {
    const controller = active.current;
    if (!controller || !selection) return;
    try {
      await api.request(
        'POST',
        '/parties/included/visit',
        GuestVisitReceiptSchema,
        selection.move,
        { signal: controller.signal, sensitive: true },
      );
    } catch {
      if (!controller.signal.aborted) {
        setGuests(undefined);
        setFailed(true);
      }
      return;
    }
    if (!controller.signal.aborted) await read();
  }

  if (!guests && !failed)
    return (
      <div className="px-4 py-2">
        <Button variant="outline" loading={loading} onClick={() => void read()}>
          Included guests
        </Button>
      </div>
    );
  return (
    <section aria-label="Included guests" className="grid gap-2 px-4 py-2">
      {failed ? (
        <div role="alert">Check guest visits again.</div>
      ) : guests?.length === 0 ? (
        <div role="status">No included guests</div>
      ) : (
        guests?.map((guest) => (
          <div key={guest.unitId} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Guest {guest.number} · {guest.inside ? 'In' : 'Out'}
            </span>
            <Button
              variant="outline"
              disabled={!guest.inside && !guest.canReturn}
              aria-label={
                guest.inside ? `Mark guest ${guest.number} out` : `Readmit guest ${guest.number}`
              }
              onClick={() =>
                setSelection({
                  number: guest.number,
                  move: {
                    unitId: guest.unitId,
                    visitId: guest.visitId,
                    direction: guest.inside ? 'out' : 'in',
                    confirmed: true,
                    idempotencyKey: scanId(),
                  },
                })
              }
            >
              {guest.inside ? 'Mark out' : 'Readmit'}
            </Button>
          </div>
        ))
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void read()}>
          Refresh
        </Button>
        <Button variant="outline" onClick={close}>
          Close
        </Button>
      </div>
      {selection ? (
        <ConfirmDialog
          open
          title={
            selection.move.direction === 'out'
              ? `Guest ${selection.number} has left?`
              : `Guest ${selection.number} is back with the member?`
          }
          confirmLabel={selection.move.direction === 'out' ? 'Mark out' : 'Readmit'}
          onOpenChange={(open) => {
            if (!open) setSelection(undefined);
          }}
          onConfirm={confirm}
        />
      ) : null}
    </section>
  );
}

export function GuestVisits({
  api,
  session,
  passId,
}: {
  api: ScanApi;
  session: ScanSession;
  passId: string;
}) {
  const { scanner, staff, event, workspace } = session;
  if (
    session.state !== 'ready' ||
    session.principal !== 'scanner' ||
    scanner?.mode !== 'test' ||
    !event?.unitAdmission ||
    !workspace ||
    !staff ||
    staff.pinResetRequired ||
    !canNote(session, staff.role)
  )
    return null;
  return (
    <GuestPanel
      key={JSON.stringify([
        scanner.id,
        workspace.session.id,
        event.id,
        staff.id,
        staff.role,
        staff.assurance,
        passId,
      ])}
      api={api}
      passId={passId}
    />
  );
}
