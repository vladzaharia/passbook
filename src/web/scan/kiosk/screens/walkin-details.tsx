import { Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { FormField } from '../../../ui/field.tsx';
import { ScanTextField } from '../../input/wedge-field.tsx';
import { entriesOf } from '../reduce.ts';
import { offers, requires } from '../reduce-walkin.ts';
import type { KioskScreen, KioskState, WalkInDraft } from '../types.ts';
import { KeysPortal, showField } from './keys-portal.tsx';
import type { Dispatch } from './kiosk-chrome.tsx';
import { applyKey, type KeyLayout, KioskKeyboard } from './kiosk-keyboard.tsx';
import { PRIVATE_INPUT } from './panel-shell.tsx';
import type { WalkinSettings } from './walkin-panel.tsx';

type Key = 'firstName' | 'lastName' | 'email' | 'phone' | 'company';
const MAX: Record<Key, number> = {
  firstName: 24,
  lastName: 40,
  email: 120,
  phone: 24,
  company: 60,
};
const LABEL: Record<Key, string> = {
  firstName: KIOSK_COPY.walkIn.first,
  lastName: KIOSK_COPY.walkIn.last,
  email: KIOSK_COPY.walkIn.email,
  phone: KIOSK_COPY.walkIn.phone,
  company: KIOSK_COPY.walkIn.company,
};
const layoutOf = (k: Key): KeyLayout =>
  k === 'email' ? 'email' : k === 'phone' ? 'digits' : 'letters';

/** First and last name, email, then whatever else the kiosk offers; the keys type into the field in focus. */
export function WalkinDetails({
  state,
  screen,
  cfg,
  keys: slot,
  dispatch,
}: {
  state: KioskState;
  screen: Extract<KioskScreen, { s: 'walkin' }>;
  cfg: WalkinSettings;
  keys: HTMLElement | null;
  dispatch: Dispatch;
}) {
  const { details, hostName } = screen.draft;
  const keys: Key[] = (['firstName', 'lastName', 'email', 'phone', 'company'] as const).filter(
    (k) => k === 'firstName' || k === 'lastName' || k === 'email' || offers(cfg, k),
  );
  const [active, setActive] = useState<Key>('firstName');
  const refs = useRef<Partial<Record<Key, HTMLInputElement | null>>>({});
  const required = (k: Key) =>
    k === 'firstName' ||
    k === 'lastName' ||
    k === 'email' ||
    cfg.fields.some((f) => f.key === k && f.required);
  const set = (k: Key, v: string) =>
    dispatch({ type: 'walkInEdit', patch: { [k]: v } as Partial<WalkInDraft['details']> });
  const value = (k: Key) => details[k] ?? '';
  const at = keys.indexOf(active);
  const advance = () => {
    const next = keys[at + 1];
    if (next) refs.current[next]?.focus();
    else dispatch({ type: 'walkInNext' });
  };
  const host = entriesOf(state).hostPicker && offers(cfg, 'visiting');
  return (
    <>
      <div className="kpanel-fields kwalk-fields">
        {keys.map((k) => (
          <FormField
            key={k}
            label={LABEL[k]}
            required={required(k)}
            className={k === 'email' || k === 'company' ? 'kwalk-wide' : undefined}
          >
            {(c) => (
              <ScanTextField
                {...c}
                {...PRIVATE_INPUT}
                ref={(el: HTMLInputElement | null) => {
                  refs.current[k] = el;
                }}
                className="kpanel-input"
                inputMode="none"
                type="text"
                maxLength={MAX[k]}
                value={value(k)}
                onFocus={(e) => {
                  setActive(k);
                  showField(e.currentTarget);
                }}
                onChange={(e) => set(k, e.target.value)}
                onValueRestore={(v: string) => set(k, v)}
              />
            )}
          </FormField>
        ))}
        {host ? (
          <div data-field="" className="kwalk-wide kwalk-visit">
            <span id="kwalk-visit-label">
              {KIOSK_COPY.walkIn.visiting}
              {requires(cfg, 'visiting') ? (
                <span aria-hidden data-required-mark="">
                  *
                </span>
              ) : null}
            </span>
            <button
              type="button"
              className="kpanel-input kwalk-visit-btn"
              aria-labelledby="kwalk-visit-label kwalk-visit-value"
              data-testid="kiosk-walkin-host"
              onClick={() => dispatch({ type: 'walkInHost', op: { is: 'open' } })}
            >
              <span id="kwalk-visit-value">{hostName ?? KIOSK_COPY.walkIn.noHost}</span>
              <Search aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
      <KeysPortal slot={slot}>
        <KioskKeyboard
          layout={layoutOf(active)}
          action={at === keys.length - 1 ? KIOSK_COPY.walkIn.next : '→'}
          actionLabel={KIOSK_COPY.walkIn.next}
          onAction={advance}
          onKey={(key) => set(active, applyKey(value(active), key, layoutOf(active), MAX[active]))}
          onBack={() => set(active, applyKey(value(active), 'back', layoutOf(active)))}
        />
      </KeysPortal>
    </>
  );
}
