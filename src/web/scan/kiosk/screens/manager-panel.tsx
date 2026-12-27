import { QrTile } from '../../../ui/qr-tile.tsx';
import { CardOnlyForm, cardDisplay } from '../../card-only/card-only-form.tsx';
import { SheetButton } from '../../staff-sheet/sheet-frame.tsx';
import type { ManagerScreen } from '../manager-port.ts';
import type { Dispatch } from './kiosk-chrome.tsx';
import { PanelShell } from './panel-shell.tsx';
import { useManagerReader } from './use-manager-reader.ts';

export function ManagerPanel({
  screen,
  epoch,
  dispatch,
}: {
  screen: ManagerScreen;
  epoch: number;
  dispatch: Dispatch;
}) {
  const close = () => dispatch({ type: 'done' });
  const choice = (action: 'reset' | 'skip' | 'card') =>
    dispatch({ type: 'managerAction', epoch, action });
  const reading = screen.step === 'tap' || screen.step === 'cardTap';
  const reader = useManagerReader(reading, epoch, dispatch);
  const title = reading
    ? reader.available
      ? 'Tap the card'
      : 'Card reader unavailable'
    : screen.step === 'handoff'
      ? 'Customer confirmation'
      : screen.step === 'choices'
        ? 'Review check'
        : screen.step === 'display' || screen.step === 'form'
          ? 'Card only'
          : 'Checking…';
  return (
    <PanelShell title={title} focusKey={screen.step} testId="private-manager-review" onBack={close}>
      {screen.step === 'handoff' ? (
        <div className="grid justify-items-center gap-3">
          <div className="w-full max-w-48 p-3 bg-white rounded-xl">
            <QrTile
              value={`${location.origin}/account#desk=${screen.challenge.locator}`}
              label="Open sharing review"
            />
          </div>
          <SheetButton onClick={() => dispatch({ type: 'managerReady', epoch })}>
            Customer confirmed
          </SheetButton>
        </div>
      ) : null}
      {reading && reader.available ? (
        <SheetButton onClick={reader.start}>Start reader</SheetButton>
      ) : null}
      {screen.step === 'choices' ? (
        <div className="grid gap-3">
          {screen.current.choices.includes('reset') ? (
            <SheetButton onClick={() => choice('reset')}>Ask again</SheetButton>
          ) : null}
          {screen.current.choices.includes('skip') ? (
            <SheetButton onClick={() => choice('skip')}>Skip once</SheetButton>
          ) : null}
          {screen.current.choices.includes('card') ? (
            <SheetButton onClick={() => choice('card')}>Add to this card only</SheetButton>
          ) : null}
        </div>
      ) : null}
      {screen.step === 'form' ? (
        <CardOnlyForm
          notice={screen.notice}
          onCancel={close}
          onSave={async (values) => dispatch({ type: 'managerSave', epoch, values })}
        />
      ) : null}
      {screen.step === 'display' ? (
        <div className="grid gap-3">
          <dl>
            {Object.entries(screen.values).map(([key, value]) => (
              <div key={key}>
                <dt>{key === 'full_name' ? 'Name' : key === 'city' ? 'City' : 'Age band'}</dt>
                <dd>{cardDisplay(value)}</dd>
              </div>
            ))}
          </dl>
          <SheetButton
            onClick={() => dispatch({ type: 'managerOutcome', epoch, outcome: 'matched' })}
          >
            Matched
          </SheetButton>
          <SheetButton
            tone="quiet"
            onClick={() => dispatch({ type: 'managerOutcome', epoch, outcome: 'mismatch' })}
          >
            Mismatch
          </SheetButton>
        </div>
      ) : null}
    </PanelShell>
  );
}
