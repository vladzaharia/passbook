import { GUEST_CODE_LENGTH } from '../../../../shared/contracts/guest-codes.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { CodeField } from '../../../ui/code-field.tsx';
import type { KioskScreen } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';
import { PanelNote, PanelShell } from './panel-shell.tsx';

type Code = Extract<KioskScreen, { s: 'code' }>;

/** "I have a code": six characters of the guest code alphabet, then the same chooser or confirm as Find me. */
export function CodePanel({ screen, dispatch }: { screen: Code; dispatch: Dispatch }) {
  const { value, busy, failed } = screen;
  const ready = value.length === GUEST_CODE_LENGTH && !busy;
  const go = () => {
    if (ready) dispatch({ type: 'codeGo' });
  };
  return (
    <PanelShell
      testId="kiosk-code"
      title={KIOSK_COPY.code.title}
      onBack={() => dispatch({ type: 'done' })}
    >
      <form
        className="kpanel-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <div className="kpanel-code" data-failed={failed ? '' : undefined}>
          <CodeField
            id="kiosk-code-input"
            value={value}
            length={GUEST_CODE_LENGTH}
            alphabet="crockford"
            autoComplete="off"
            disabled={busy}
            invalid={failed}
            onChange={(next) => dispatch({ type: 'edit', value: next })}
          />
        </div>
        {failed ? <PanelNote>{KIOSK_COPY.code.bad}</PanelNote> : null}
        <KioskButton
          full
          testId="kiosk-code-go"
          disabled={!failed && !ready}
          onClick={failed ? () => dispatch({ type: 'edit', value: '' }) : go}
        >
          {failed ? KIOSK_COPY.findMe.tryAgain : KIOSK_COPY.code.checkIn}
        </KioskButton>
      </form>
    </PanelShell>
  );
}
