import { useId, useState } from 'react';
import type { KioskAgreementText } from '../../../../shared/contracts/scan-agreements.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { Checkbox } from '../../../ui/checkbox.tsx';
import { FormField } from '../../../ui/field.tsx';
import { ScanTextField } from '../../input/wedge-field.tsx';
import type { WalkInDraft } from '../types.ts';
import { KeysPortal, showField } from './keys-portal.tsx';
import type { Dispatch } from './kiosk-chrome.tsx';
import { applyKey, KioskKeyboard } from './kiosk-keyboard.tsx';
import { PRIVATE_INPUT } from './panel-shell.tsx';
import { SignaturePad } from './signature-pad.tsx';

type Typing = 'name' | 'minor' | null;

/** A kiosk-sized row: the whole label toggles the kit checkbox. */
export function WalkinCheck({
  checked,
  onChange,
  testId,
  disabled,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  testId: string;
  disabled?: boolean;
  children: string;
}) {
  const id = useId();
  return (
    <label className="kwalk-check" htmlFor={id}>
      <Checkbox
        id={id}
        size="large"
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <span>{children}</span>
    </label>
  );
}

/**
 * One agreement: its words, then "I agree" (an agreement) or the typed full name and a drawn signature
 * (a waiver). A guardian text also offers "signing for a minor". Nothing here is stored.
 */
export function WalkinAgreement({
  text,
  draft,
  keys: slot,
  dispatch,
}: {
  text: KioskAgreementText;
  draft: WalkInDraft;
  keys: HTMLElement | null;
  dispatch: Dispatch;
}) {
  const sign = draft.sign[text.versionId];
  const [typing, setTyping] = useState<Typing>(null);
  const waiver = text.kind === 'waiver';
  const guardian = text.minors === 'guardian';
  const typed = sign?.typedName ?? '';
  const patch = (p: { agreed?: boolean; typedName?: string; signature?: string | undefined }) =>
    dispatch({ type: 'walkInSign', versionId: text.versionId, patch: p });
  const setName = (v: string) => patch({ typedName: v });
  const setMinor = (v: string) => dispatch({ type: 'walkInMinor', patch: { name: v } });
  const value = typing === 'minor' ? draft.minor.name : typed;
  const write = (v: string) => (typing === 'minor' ? setMinor(v) : setName(v));
  return (
    <>
      <section
        className="kwalk-text"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a long text must scroll from the keyboard
        tabIndex={0}
        aria-label={text.title}
        data-testid="kiosk-walkin-text"
      >
        {text.body.split(/\n+/).map((p) => (
          <p key={p}>{p}</p>
        ))}
      </section>
      {guardian ? (
        <WalkinCheck
          checked={draft.minor.on}
          testId="kiosk-walkin-minor"
          onChange={(on) => dispatch({ type: 'walkInMinor', patch: { on } })}
        >
          {KIOSK_COPY.walkIn.forMinor}
        </WalkinCheck>
      ) : null}
      {(guardian && draft.minor.on) || waiver ? (
        <div className="kwalk-pair">
          {guardian && draft.minor.on ? (
            <FormField label={KIOSK_COPY.walkIn.minorName} required>
              {(c) => (
                <ScanTextField
                  {...c}
                  {...PRIVATE_INPUT}
                  className="kpanel-input"
                  inputMode="none"
                  type="text"
                  maxLength={80}
                  data-testid="kiosk-walkin-minor-name"
                  value={draft.minor.name}
                  onFocus={(e) => {
                    setTyping('minor');
                    showField(e.currentTarget);
                  }}
                  onBlur={() => setTyping(null)}
                  onChange={(e) => setMinor(e.target.value)}
                  onValueRestore={setMinor}
                />
              )}
            </FormField>
          ) : null}
          {waiver ? (
            <FormField label={KIOSK_COPY.walkIn.typedName} required>
              {(c) => (
                <ScanTextField
                  {...c}
                  {...PRIVATE_INPUT}
                  className="kpanel-input"
                  inputMode="none"
                  type="text"
                  maxLength={80}
                  data-testid="kiosk-walkin-typed"
                  value={typed}
                  onFocus={(e) => {
                    setTyping('name');
                    showField(e.currentTarget);
                  }}
                  onBlur={() => setTyping(null)}
                  onChange={(e) => setName(e.target.value)}
                  onValueRestore={setName}
                />
              )}
            </FormField>
          ) : null}
        </div>
      ) : null}
      {waiver ? (
        <SignaturePad
          key={text.versionId}
          value={sign?.signature}
          label={KIOSK_COPY.walkIn.signHere}
          onChange={(signature) => patch({ signature })}
        />
      ) : (
        <WalkinCheck
          checked={sign?.agreed === true}
          testId="kiosk-walkin-agree"
          onChange={(agreed) => patch({ agreed })}
        >
          {KIOSK_COPY.walkIn.agree}
        </WalkinCheck>
      )}
      {typing ? (
        <KeysPortal slot={slot}>
          <KioskKeyboard
            layout="letters"
            action={KIOSK_COPY.walkIn.next}
            actionLabel={KIOSK_COPY.walkIn.next}
            onAction={() => setTyping(null)}
            onKey={(k) => write(applyKey(value, k, 'letters', 80))}
            onBack={() => write(applyKey(value, 'back', 'letters'))}
          />
        </KeysPortal>
      ) : null}
    </>
  );
}
