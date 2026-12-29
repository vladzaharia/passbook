import { FormField, Select } from '@/web/ui/index.ts';
import type { ScannerDraft } from './scanner-draft.ts';

type Tags = ScannerDraft['tags'];
type Choice = 'default' | 'staff' | 'manager' | 'none';

export function basicConfirmation(tags: Tags, choice: Choice): Tags {
  if (choice === 'default') {
    if (!tags) return undefined;
    const { confirmBasic: _confirmBasic, ...rest } = tags;
    return rest;
  }
  return { ...(tags ?? { assign: 'desk', assignAll: 'manager' }), confirmBasic: choice };
}

export function BasicConfirmation({
  tags,
  onChange,
}: {
  tags: Tags;
  onChange: (tags: Tags) => void;
}) {
  return (
    <FormField label="Basic confirmation">
      {(props) => (
        <Select
          {...props}
          value={tags?.confirmBasic ?? 'default'}
          onValueChange={(value) => onChange(basicConfirmation(tags, value as Choice))}
          options={[
            { value: 'default', label: 'Default' },
            { value: 'staff', label: 'Staff' },
            { value: 'manager', label: 'Manager' },
            { value: 'none', label: 'None' },
          ]}
        />
      )}
    </FormField>
  );
}
