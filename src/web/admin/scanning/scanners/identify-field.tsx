import { FormField, SegmentedControl } from '@/web/ui/index.ts';
import { IDENTIFY_LABEL, IDENTIFY_OPTIONS } from '../identify-copy.ts';
import type { ScannerDraft } from './scanner-draft.ts';

/** The scanner's Look up mode: off, allowed, or the screen it starts on. */
export function IdentifyField({
  value,
  onChange,
}: {
  value: ScannerDraft['identify'];
  onChange: (value: ScannerDraft['identify']) => void;
}) {
  return (
    <FormField label={IDENTIFY_LABEL}>
      {() => (
        <SegmentedControl
          label={IDENTIFY_LABEL}
          value={value}
          onValueChange={onChange}
          options={IDENTIFY_OPTIONS}
          block
        />
      )}
    </FormField>
  );
}
