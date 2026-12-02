import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { FormField } from '../../../ui/field.tsx';
import { Input } from '../../../ui/input.tsx';
import type { KioskFindMeKind, KioskScreen } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';
import { PanelNote, PanelShell, PRIVATE_INPUT } from './panel-shell.tsx';

type Lookup = Extract<KioskScreen, { s: 'lookup' }>;

/** name_phone travels as one value, "last name, space, four digits"; the phone has no spaces, so the last space splits it. */
export const splitNamePhone = (value: string): { last: string; phone: string } => {
  const at = value.lastIndexOf(' ');
  return at < 0
    ? { last: value, phone: '' }
    : { last: value.slice(0, at), phone: value.slice(at + 1) };
};
const joinNamePhone = (last: string, phone: string) => `${last} ${phone}`;

/** The Find button needs a last name and four digits, an email or a number. */
export const lookupReady = (kind: KioskFindMeKind, value: string): boolean => {
  if (kind !== 'name_phone') return value.trim().length > 0;
  const { last, phone } = splitNamePhone(value);
  return last.trim().length > 0 && /^\d{4}$/.test(phone);
};

/** The other way in, when the settings allow two: phone and last name, or email. */
function otherKind(kinds: KioskFindMeKind[], kind: KioskFindMeKind) {
  if (kind === 'name_phone' && kinds.includes('email'))
    return { kind: 'email' as const, label: KIOSK_COPY.findMe.useEmail };
  if (kind === 'email' && kinds.includes('name_phone'))
    return { kind: 'name_phone' as const, label: KIOSK_COPY.findMe.usePhone };
  return null;
}

/** Find me and Leaving: the same form, the direction decides the title and the button. */
export function LookupPanel({
  screen,
  kinds,
  dispatch,
}: {
  screen: Lookup;
  kinds: KioskFindMeKind[];
  dispatch: Dispatch;
}) {
  const { kind, value, busy, missed, direction } = screen;
  const out = direction === 'out';
  const other = otherKind(kinds, kind);
  const ready = lookupReady(kind, value) && !busy;
  const edit = (next: string) => dispatch({ type: 'edit', value: next });
  const go = () => {
    if (ready) dispatch({ type: 'lookupGo' });
  };
  const { last, phone } = splitNamePhone(value);
  const aria = KIOSK_COPY.home.findMe;
  return (
    <PanelShell
      testId="kiosk-lookup"
      title={out ? KIOSK_COPY.home.leaving : KIOSK_COPY.home.findMe}
      onBack={() => dispatch({ type: 'done' })}
      aside={
        other ? (
          <button
            type="button"
            className="kpanel-link"
            data-testid="kiosk-lookup-kind"
            onClick={() =>
              dispatch({
                type: 'open',
                to: 'lookup',
                kind: other.kind,
                ...(out ? { direction: 'out' as const } : {}),
              })
            }
          >
            {other.label}
          </button>
        ) : null
      }
    >
      <form
        className="kpanel-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <div className="kpanel-fields" data-kind={kind}>
          {kind === 'name_phone' ? (
            <>
              <FormField label={KIOSK_COPY.findMe.lastName}>
                {(c) => (
                  <Input
                    {...c}
                    {...PRIVATE_INPUT}
                    className="kpanel-input"
                    value={last}
                    disabled={busy}
                    enterKeyHint="next"
                    onChange={(e) => edit(joinNamePhone(e.target.value, phone))}
                  />
                )}
              </FormField>
              <FormField label={KIOSK_COPY.findMe.phone4}>
                {(c) => (
                  <Input
                    {...c}
                    {...PRIVATE_INPUT}
                    className="kpanel-input kpanel-mono"
                    value={phone}
                    disabled={busy}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={4}
                    enterKeyHint="go"
                    onChange={(e) =>
                      edit(joinNamePhone(last, e.target.value.replace(/\D/g, '').slice(0, 4)))
                    }
                  />
                )}
              </FormField>
            </>
          ) : (
            <FormField label={kind === 'email' ? KIOSK_COPY.findMe.email : aria}>
              {(c) => (
                <Input
                  {...c}
                  {...PRIVATE_INPUT}
                  className="kpanel-input"
                  type={kind === 'email' ? 'email' : 'text'}
                  inputMode={kind === 'email' ? 'email' : 'text'}
                  value={value}
                  disabled={busy}
                  enterKeyHint="go"
                  onChange={(e) => edit(e.target.value)}
                />
              )}
            </FormField>
          )}
        </div>
        {missed ? <PanelNote>{KIOSK_COPY.findMe.notFound}</PanelNote> : null}
        <KioskButton
          full
          onClick={missed ? () => edit('') : go}
          testId="kiosk-lookup-go"
          disabled={!missed && !ready}
        >
          {missed
            ? KIOSK_COPY.findMe.tryAgain
            : out
              ? KIOSK_COPY.findMe.checkOut
              : KIOSK_COPY.findMe.find}
        </KioskButton>
      </form>
    </PanelShell>
  );
}
