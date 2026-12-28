import { createContext, type ReactNode, useContext, useLayoutEffect, useState } from 'react';
import { ReceiptLocatorSchema } from '../../../shared/contracts/profile-receipt.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { Button } from '../../ui/button.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import type { MachineEvent } from '../machine/access-events.ts';
import type { MachineState } from '../machine/internal.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { hasVisitOffer, VISIT_LIMIT } from '../machine/visit-offer.ts';
import { OptionalDetails } from '../operator/record/optional-details.tsx';
import { ReceiptDialog } from './receipt-action.tsx';
import './success-offers.css';

interface Props {
  api: ScanApi;
  session: ScanSession;
  outcome: ScanOutcome;
  state: MachineState;
}

function scopeOf(state: MachineState, session: ScanSession) {
  const { loop, card } = state;
  if (loop.s !== 'verdict') return null;
  const { outcome } = loop;
  if (!outcome.scanId || !hasVisitOffer(outcome)) return null;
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
    loop.next ||
    !card ||
    card.phase === 'tucking' ||
    card.id !== outcome.scanId
  )
    return null;
  return {
    scanId: outcome.scanId,
    locator:
      outcome.receiptOffer === true &&
      ReceiptLocatorSchema.safeParse(outcome.receiptLocator).success
        ? outcome.receiptLocator
        : undefined,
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
    expiresAt: Math.min(loop.since, outcome.at ?? loop.since) + VISIT_LIMIT,
    staff: scanner.settings.staffSignIn && (staff?.role === 'manager' || staff?.role === 'desk'),
  };
}

type Scope = NonNullable<ReturnType<typeof scopeOf>>;
interface Visit {
  id: string;
  scope: Scope | null;
  receipt: 'ready' | 'open' | 'closed';
}

const Offers = createContext<{
  outcome: ScanOutcome;
  scope: Scope;
  hold: () => void;
  show: (() => void) | null;
} | null>(null);

// Keep the active visit above the phone sheet, tablet pane and operator workspace.
export function OfferHost({
  state,
  session,
  children,
  dispatch,
}: Pick<Props, 'state' | 'session'> & {
  children: ReactNode;
  dispatch: (event: MachineEvent) => void;
}) {
  const outcome = state.loop.s === 'verdict' ? state.loop.outcome : null;
  const id = outcome?.receiptOffer || outcome?.optionalView ? outcome.scanId : null;
  const scope = scopeOf(state, session);
  const [visit, setVisit] = useState<Visit | null>(null);
  const original = visit?.id === id ? visit.scope : null;
  const active =
    !!scope && !!original && scope.actor === original.actor && scope.locator === original.locator;
  const expiresAt = active ? Math.min(scope.expiresAt, original.expiresAt) : 0;
  useLayoutEffect(() => {
    if (!id) {
      if (visit) setVisit(null);
    } else if (id !== visit?.id) {
      setVisit({ id, scope, receipt: 'ready' });
    } else if (!active && original) {
      setVisit({ ...visit, scope: null, receipt: 'closed' });
    } else if (active && expiresAt < original.expiresAt) {
      setVisit({ ...visit, scope: { ...original, expiresAt } });
    }
  }, [id, scope, active, original, visit, expiresAt]);

  function change(receipt: Visit['receipt']) {
    setVisit((last) =>
      last && last.id === id && last.scope && last.receipt !== 'closed'
        ? { ...last, receipt }
        : last,
    );
  }
  const hold = () => {
    if (id) dispatch({ type: 'offer.open', scanId: id });
  };
  const end =
    state.loop.s === 'verdict' ? (state.loop.closeAt ?? state.loop.settleAt ?? Infinity) : 0;
  const deadline = Math.min(end, expiresAt);
  const available =
    active && outcome && visit
      ? {
          outcome,
          hold,
          scope: { ...scope, expiresAt: deadline },
          show:
            scope.locator && visit.receipt === 'ready'
              ? () => {
                  hold();
                  change('open');
                }
              : null,
        }
      : null;
  return (
    <Offers.Provider value={available}>
      {children}
      {available?.scope.locator && visit?.receipt !== 'closed' ? (
        <ReceiptDialog
          key={available.scope.scanId}
          locator={available.scope.locator}
          expiresAt={deadline}
          open={visit?.receipt === 'open'}
          close={() => change('closed')}
        />
      ) : null}
    </Offers.Provider>
  );
}

function SuccessOffers({ api, outcome }: Pick<Props, 'api' | 'outcome'>) {
  const available = useContext(Offers);
  if (!available || available.outcome !== outcome) return null;
  const { show, scope } = available;
  const details = outcome.optionalView && scope.staff;
  if (!show && !details) return null;
  return (
    <div className="scan-success-offers">
      {show ? (
        <Button variant="outline" onClick={show} aria-haspopup="dialog">
          Visit receipt
        </Button>
      ) : null}
      {details ? (
        <OptionalDetails
          hold={available.hold}
          api={api}
          scanId={scope.scanId}
          expiresAt={scope.expiresAt}
        />
      ) : null}
    </div>
  );
}

export function successOffers({ api, outcome }: Pick<Props, 'api' | 'outcome'>) {
  return outcome.scanId && (outcome.receiptOffer || outcome.optionalView) ? (
    <SuccessOffers key={outcome.scanId} api={api} outcome={outcome} />
  ) : null;
}
