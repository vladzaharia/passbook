import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { type CallManagerHandle, callLine } from '../help/use-call-manager.ts';
import { PanelShell } from '../kiosk/screens/panel-shell.tsx';
import { ProfileReview } from '../operator/record/profile-review.tsx';
import { SheetButton } from '../staff-sheet/sheet-frame.tsx';
import { ProfileCustomer } from './profile-customer.tsx';
import type { VisitController, VisitScreen } from './visit-controller.ts';

interface Props {
  api: ScanApi;
  visit: VisitController;
  screen: VisitScreen;
  manager?: CallManagerHandle | undefined;
}
const titles = {
  opening: 'Checking…',
  desk: 'Go to the desk',
  tap: 'Tap the same card',
  retap: 'Tap again',
  staff: 'Return to staff',
  wait: 'Check details',
};

function DeskCall({ manager: m }: { manager: CallManagerHandle }) {
  const copy = SCAN_HELP_COPY.requester;
  if (m.status === 'idle')
    return (
      <SheetButton disabled={m.busy} onClick={m.call}>
        {copy.callManager}
      </SheetButton>
    );
  return (
    <>
      <div role="status">{callLine(m.status, m.name)}</div>
      {m.status !== 'none' ? (
        <SheetButton disabled={m.busy} onClick={() => void m.cancel()}>
          {copy.cancel}
        </SheetButton>
      ) : null}
    </>
  );
}
export function VisitPanel({ api, visit, screen, manager }: Props) {
  const { respond } = visit;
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
  return (
    <div className="profile-customer">
      <PanelShell
        title={titles[screen.step]}
        testId="visit-step"
        onBack={visit.cancel}
        focusKey={screen.step}
      >
        {screen.step === 'retap' ? (
          <SheetButton onClick={() => respond('retap')}>Start secure tap</SheetButton>
        ) : null}
        {screen.step === 'staff' ? (
          <SheetButton onClick={() => respond('staff')}>Check details</SheetButton>
        ) : null}
        {screen.step === 'wait' ? (
          <ProfileReview api={api} attemptId={screen.attemptId} onFinish={respond} />
        ) : null}
        {screen.step === 'desk' && manager ? <DeskCall manager={manager} /> : null}
        {screen.step === 'desk' ? (
          <SheetButton tone="quiet" onClick={visit.cancel}>
            Back to scanning
          </SheetButton>
        ) : null}
      </PanelShell>
    </div>
  );
}
