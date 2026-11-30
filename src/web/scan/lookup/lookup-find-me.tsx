import { type Ref, useState } from 'react';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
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
  const L = SCAN_COPY.lookup;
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
        aria-label={L.emailOrPhone}
        placeholder={L.emailOrPhone}
        type="text"
        inputMode="email"
        autoComplete="email"
        autoFocus
        autoCapitalize="none"
        spellCheck={false}
        maxLength={254}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onValueRestore={setValue}
        disabled={busy}
      />
      <Button type="submit" loading={busy} disabled={!value.trim() || busy}>
        {L.findMe}
      </Button>
    </form>
  );
}
