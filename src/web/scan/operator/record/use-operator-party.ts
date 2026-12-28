import { useSyncExternalStore } from 'react';
import { shownDirection } from '../../machine/direction-view.ts';
import { canReviewParty } from '../../machine/party-input.ts';
import type { RecordContext } from './record.tsx';
import type { Source } from './record-model.ts';

const noPin = () => null;
const noSubscription = () => () => {};

export function useOperatorParty({ runtime, session, scanState }: RecordContext, source: Source) {
  const pin = useSyncExternalStore(
    runtime.pin?.subscribe ?? noSubscription,
    runtime.pin?.get ?? noPin,
    runtime.pin?.get ?? noPin,
  );
  const loop = scanState?.loop;
  const partyPending = source === 'scan' && loop?.s === 'member' && loop.partyReady === true;
  const party =
    partyPending &&
    scanState &&
    canReviewParty(loop) &&
    scanState.online &&
    session.scanner?.mode === 'test' &&
    session.event?.unitAdmission &&
    session.staff &&
    ['manager', 'desk'].includes(session.staff.role) &&
    shownDirection(session.scanner.settings.direction ?? 'in', pin, scanState.scope.direction) !==
      'out'
      ? loop
      : null;
  return { party, partyPending };
}
