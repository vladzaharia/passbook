import { LogOut, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { FormField } from '../../../ui/field.tsx';
import { ScanTextField } from '../../input/wedge-field.tsx';
import type { KioskFindMeKind, KioskScreen } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';
import { applyKey, type KeyLayout, KioskKeyboard } from './kiosk-keyboard.tsx';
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
const DOT = '\u2022';

/** The field shows dots only; typed digits are appended to the real value, shorter text trims it. */
function nextDigits(prev: string, shown: string): string {
  if (shown.length < prev.length) return prev.slice(0, shown.length);
  return (prev + shown.replace(/\D/g, '')).slice(0, 4);
}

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
  // Which field the keys type into, and whether a member number is on letters; both stay local and die with the panel.
  const [active, setActive] = useState<'last' | 'phone'>('last');
  const [alpha, setAlpha] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  // Focus the first field on open, when a send ends and after Try again: a disabled input drops focus, and a hardware keyboard or switch needs it back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `missed` flips on Try again, which must refocus though `busy` stays false
  useEffect(() => {
    if (!busy) first.current?.focus();
  }, [busy, missed]);
  const layout: KeyLayout =
    kind === 'email'
      ? 'email'
      : kind === 'member'
        ? alpha
          ? 'alnum'
          : 'digits'
        : active === 'last'
          ? 'letters'
          : 'digits';
  const press = (key: string) => {
    if (kind === 'name_phone')
      edit(
        active === 'last'
          ? joinNamePhone(applyKey(last, key, 'letters', 40), phone)
          : joinNamePhone(last, applyKey(phone, key, 'digits', 4)),
      );
    else edit(applyKey(value, key, layout, 80));
  };
  const nextField = kind === 'name_phone' && active === 'last';
  const action = () => (nextField ? second.current?.focus() : go());
  const find = out ? KIOSK_COPY.findMe.checkOut : KIOSK_COPY.findMe.find;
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
          if (nextField) second.current?.focus();
          else go();
        }}
      >
        <div className="kpanel-fields" data-kind={kind}>
          {kind === 'name_phone' ? (
            <>
              <FormField label={KIOSK_COPY.findMe.lastName}>
                {(c) => (
                  <ScanTextField
                    {...c}
                    {...PRIVATE_INPUT}
                    ref={first}
                    className="kpanel-input"
                    value={last}
                    disabled={busy}
                    inputMode="none"
                    enterKeyHint="next"
                    data-active={active === 'last' ? '' : undefined}
                    onFocus={() => setActive('last')}
                    onChange={(e) => edit(joinNamePhone(e.target.value, phone))}
                    onValueRestore={(v) => edit(joinNamePhone(v, phone))}
                  />
                )}
              </FormField>
              <FormField label={KIOSK_COPY.findMe.phone4}>
                {(c) => (
                  <ScanTextField
                    {...c}
                    {...PRIVATE_INPUT}
                    ref={second}
                    className="kpanel-input kpanel-mono"
                    value={DOT.repeat(phone.length)}
                    disabled={busy}
                    inputMode="none"
                    pattern="[0-9]*"
                    maxLength={4}
                    enterKeyHint="go"
                    data-active={active === 'phone' ? '' : undefined}
                    onFocus={() => setActive('phone')}
                    onChange={(e) => edit(joinNamePhone(last, nextDigits(phone, e.target.value)))}
                    onValueRestore={(v) => edit(joinNamePhone(last, phone.slice(0, v.length)))}
                  />
                )}
              </FormField>
            </>
          ) : (
            <FormField label={kind === 'email' ? KIOSK_COPY.findMe.email : aria}>
              {(c) => (
                <ScanTextField
                  {...c}
                  {...PRIVATE_INPUT}
                  ref={first}
                  className="kpanel-input"
                  type={kind === 'email' ? 'email' : 'text'}
                  inputMode="none"
                  value={value}
                  disabled={busy}
                  enterKeyHint="go"
                  onChange={(e) => edit(e.target.value)}
                  onValueRestore={edit}
                />
              )}
            </FormField>
          )}
        </div>
        <div className="kpanel-keys" data-held={missed ? '' : undefined}>
          {missed ? <PanelNote>{KIOSK_COPY.findMe.notFound}</PanelNote> : null}
          <div className="kpanel-keys-pad" inert={missed}>
            <KioskKeyboard
              layout={layout}
              onKey={press}
              onBack={() => press('back')}
              onAction={action}
              action={nextField ? undefined : find}
              actionLabel={nextField ? KIOSK_COPY.walkIn.next : find}
              {...(kind === 'member' ? { onLetters: () => setAlpha(!alpha) } : {})}
            />
          </div>
        </div>
        <div
          className="kpanel-foot"
          data-solo={missed ? undefined : ''}
          data-pair={missed ? '' : undefined}
        >
          {missed ? (
            <KioskButton
              tone="quiet"
              full
              onClick={() => dispatch({ type: 'open', to: 'help' })}
              testId="kiosk-lookup-help"
            >
              {KIOSK_COPY.home.help}
            </KioskButton>
          ) : null}
          <KioskButton
            full
            onClick={missed ? () => edit('') : go}
            testId="kiosk-lookup-go"
            icon={missed ? undefined : out ? <LogOut aria-hidden /> : <Search aria-hidden />}
            disabled={!missed && !ready && !busy}
            busy={busy}
          >
            {missed ? KIOSK_COPY.findMe.tryAgain : find}
          </KioskButton>
        </div>
      </form>
    </PanelShell>
  );
}
