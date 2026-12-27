import { useLayoutEffect, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { MachineState } from '../machine/internal.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { OptionalDetails } from '../operator/record/optional-details.tsx';
import { ReceiptAction } from './receipt-action.tsx';
import './success-offers.css';

interface Props {
  api: ScanApi;
  session: ScanSession;
  outcome: ScanOutcome;
  state: MachineState;
}

function scopeOf({ state, session, outcome }: Props) {
  const { loop, card } = state;
  const { scanner, staff } = session;
  if (
    session.principal !== 'scanner' ||
    session.state !== 'ready' ||
    scanner?.mode !== 'test' ||
    !isStaffDeviceRole(scanner.deviceRole) ||
    staff?.pinResetRequired ||
    !state.online ||
    state.block ||
    state.overlay ||
    state.pipe ||
    state.undo ||
    loop.s !== 'verdict' ||
    loop.next ||
    loop.outcome !== outcome ||
    !card ||
    card.phase === 'tucking' ||
    card.id !== outcome.scanId ||
    outcome.kind !== 'ok' ||
    outcome.local ||
    outcome.replay ||
    outcome.at === null ||
    outcome.action?.kind !== 'check_in' ||
    outcome.checkIn?.direction === 'out' ||
    outcome.occupancy?.direction === 'out' ||
    outcome.group ||
    outcome.value
  )
    return null;
  return {
    actor: JSON.stringify([
      scanner.id,
      scanner.orgId,
      scanner.settings.staffSignIn,
      session.workspace?.session.id,
      session.event?.id,
      staff?.id,
      staff?.role,
      staff?.assurance,
      session.csrfToken,
      state.scope.key,
      state.scope.operator,
    ]),
    expiresAt: Math.min(loop.since + 15_000, outcome.at + 15_000, loop.closeAt ?? Infinity),
    staff: scanner.settings.staffSignIn && (staff?.role === 'manager' || staff?.role === 'desk'),
  };
}

function SuccessOffers(props: Props) {
  const { api, outcome } = props;
  const current = scopeOf(props);
  const [original] = useState(current);
  const [ended, setEnded] = useState(false);
  const active = !!original && !!current && original.actor === current.actor && !ended;
  useLayoutEffect(() => {
    // A dismissed or interrupted visit cannot reopen on another actor or after reconnecting.
    if (!active) setEnded(true);
  }, [active]);
  if (!active || !original || !current || !outcome.scanId) return null;
  const expiresAt = Math.min(original.expiresAt, current.expiresAt);
  return (
    <div className="scan-success-offers">
      {outcome.receiptOffer ? <ReceiptAction expiresAt={expiresAt} /> : null}
      {outcome.optionalView && current.staff ? (
        <OptionalDetails api={api} scanId={outcome.scanId} expiresAt={expiresAt} />
      ) : null}
    </div>
  );
}

export function successOffers(props: Props) {
  const { outcome } = props;
  return outcome.scanId && (outcome.receiptOffer || outcome.optionalView) ? (
    <SuccessOffers key={outcome.scanId} {...props} />
  ) : null;
}
