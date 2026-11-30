import { type Ref, useState } from 'react';
import { Button } from '../../ui/button.tsx';
import { ScanTextField } from '../input/wedge-field.tsx';

export interface FindMeProps {
  /** K10 hands the value to its own lookup; the field is native, never the Keypad. */
  onFindMe: (value: string) => void;
  busy?: boolean;
  fieldRef?: Ref<HTMLInputElement>;
}

/** Find me on a shared screen: one native field, so the phone's keyboard and autofill work. */
export function LookupFindMe({ onFindMe, busy = false, fieldRef }: FindMeProps) {
  const [value, setValue] = useState('');
  const phoneLike = /^[+\d(][\d\s().+-]*$/.test(value.trim());
  return (
    <form
      className="scan-lookup-content flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onFindMe(value.trim());
      }}
    >
      <ScanTextField
        {...(fieldRef ? { ref: fieldRef } : {})}
        aria-label="Email or phone"
        placeholder="Email or phone"
        type={phoneLike ? 'tel' : 'email'}
        inputMode={phoneLike ? 'tel' : 'email'}
        autoComplete={phoneLike ? 'tel' : 'email'}
        autoCapitalize="none"
        spellCheck={false}
        maxLength={254}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onValueRestore={setValue}
        disabled={busy}
      />
      <Button type="submit" loading={busy} disabled={!value.trim() || busy}>
        Find me
      </Button>
    </form>
  );
}
