import { useLayoutEffect, useRef } from 'react';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { type CallManagerHandle, callLine } from '../help/use-call-manager.ts';
import { PanelShell } from '../kiosk/screens/panel-shell.tsx';
import { ProfileDeskReview } from '../operator/record/profile-desk-review.tsx';
import { ProfileReview } from '../operator/record/profile-review.tsx';
import { SheetButton } from '../staff-sheet/sheet-frame.tsx';
import { ProfileCustomer } from './profile-customer.tsx';
import type { VisitController, VisitScreen } from './visit-controller.ts';
import { VisitManager } from './visit-manager.tsx';

interface Props {
  api: ScanApi;
  visit: VisitController;
  screen: VisitScreen;
  canApprove?: boolean;
  manager?: CallManagerHandle | undefined;
}
const titles = {
  opening: 'Checking…',
  desk: 'Go to the desk',
  tap: 'Tap the same card',
  retap: 'Tap again',
  staff: 'Return to staff',
  wait: 'Check details',
  'shared-result': 'Check at the desk',
  'shared-tap': 'Tap Shared TrueTag',
  reset: 'Check details',
};

function DeskCall({ manager: m, secondary }: { manager: CallManagerHandle; secondary: boolean }) {
  const copy = SCAN_HELP_COPY.requester;
  if (m.status === 'idle')
    return (
      <SheetButton tone={secondary ? 'quiet' : 'primary'} disabled={m.busy} onClick={m.call}>
        {copy.callManager}
      </SheetButton>
    );
  return (
    <>
      <div role="status">{callLine(m.status, m.name)}</div>
      {m.status !== 'none' ? (
        <SheetButton
          tone={secondary ? 'quiet' : 'primary'}
          disabled={m.busy}
          onClick={() => void m.cancel()}
        >
          {copy.cancel}
        </SheetButton>
      ) : null}
    </>
  );
}
export function VisitPanel({ api, visit, screen, manager, canApprove }: Props) {
  const { respond } = visit;
  const allowed = useRef(canApprove);
  useLayoutEffect(() => {
    if (allowed.current && !canApprove && visit.approval()) visit.cancel();
    allowed.current = canApprove;
  }, [visit, canApprove]);
  if (screen.step === 'review')
    return (
      <ProfileCustomer
        parentCancels
        key={screen.request.attemptId}
        api={api}
        request={screen.request}
        onFinish={respond}
      />
    );
  const approval = screen.step === 'desk' && canApprove ? visit.approval() : null;
  const reviewButtons =
    screen.step === 'desk' ? (
      <>
        {visit.canOpenReset() ? (
          <SheetButton onClick={visit.openReset}>Check approved request</SheetButton>
        ) : null}
        {manager ? <DeskCall manager={manager} secondary={!!approval} /> : null}
        <SheetButton tone="quiet" onClick={visit.cancel}>
          Back to scanning
        </SheetButton>
      </>
    ) : null;
  return (
    <div className="profile-customer">
      <PanelShell
        title={
          screen.step === 'shared-result' && screen.accepted
            ? 'Checked in'
            : approval
              ? 'Desk review'
              : screen.step === 'desk' && screen.resetUnavailable
                ? 'Scan again'
                : screen.step === 'desk' && manager && manager.status !== 'idle'
                  ? 'Manager help'
                  : titles[screen.step]
        }
        testId="visit-step"
        onBack={visit.cancel}
        focusKey={screen.step}
      >
        {screen.step === 'shared-result' ? (
          <SheetButton tone="quiet" onClick={visit.cancel}>
            Back to scanning
          </SheetButton>
        ) : null}
        {screen.step === 'retap' ? (
          <SheetButton onClick={() => respond('retap')}>Start secure tap</SheetButton>
        ) : null}
        {screen.step === 'staff' ? (
          <SheetButton onClick={() => respond('staff')}>Check details</SheetButton>
        ) : null}
        {screen.step === 'reset' ? (
          <div className="scan-visit-reset">
            <ProfileDeskReview
              api={api}
              invitationId={screen.invitationId}
              onFinish={visit.finishReset}
            />
          </div>
        ) : null}
        {screen.step === 'wait' ? (
          <ProfileReview api={api} attemptId={screen.attemptId} onFinish={respond} />
        ) : null}
        {approval ? (
          <VisitManager key={approval.key} visit={approval} api={api}>
            {reviewButtons}
          </VisitManager>
        ) : (
          reviewButtons
        )}
      </PanelShell>
    </div>
  );
}
