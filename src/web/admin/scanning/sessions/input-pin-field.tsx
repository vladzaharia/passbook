import type { ScanInputPin } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { FormField, Select } from '@/web/ui/index.ts';

export function InputPinField({
  value,
  onChange,
}: {
  value: ScanInputPin;
  onChange: (next: ScanInputPin) => void;
}) {
  return (
    <FormField label={SCAN_HELP_COPY.input.label}>
      {(p) => (
        <Select
          {...p}
          value={value}
          onValueChange={(v) => onChange(v as ScanInputPin)}
          options={(['auto', 'touch', 'keys'] as const).map((v) => ({
            value: v,
            label: SCAN_HELP_COPY.input[v],
          }))}
        />
      )}
    </FormField>
  );
}
