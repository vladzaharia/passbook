import { type ReactNode, useState } from 'react';
import { type PostalAddress, PostalAddressSchema } from '@/shared/contracts/person-details.ts';
import { FormDialog, FormField, Input, useFormErrors } from '../../ui/index.ts';

const lines = [
  ['line1', 'Street address', 120],
  ['line2', 'Unit', 120],
  ['city', 'City', 100],
  ['region', 'State or region', 100],
  ['postalCode', 'Postal code', 24],
  ['country', 'Country code', 2],
] as const;

export function EditAddress({
  title,
  address,
  save,
  close,
  remove,
}: {
  title: string;
  address: PostalAddress | null;
  save: (address: PostalAddress) => Promise<void>;
  close: () => void;
  remove: ReactNode;
}) {
  const [draft, set] = useState<Partial<PostalAddress>>(address ?? {});
  const clean = Object.fromEntries(Object.entries(draft).filter(([, value]) => value.trim()));
  const parsed = PostalAddressSchema.safeParse(clean);
  const errors: Partial<Record<keyof PostalAddress, string>> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const line = lines.find(([key]) => key === issue.path[0]);
      if (line)
        errors[line[0]] =
          line[0] === 'country'
            ? 'Enter a two-letter code.'
            : `Enter a valid ${line[1].toLowerCase()}.`;
    }
  }
  const check = useFormErrors(errors);
  return (
    <FormDialog
      open
      title={title}
      submitLabel="Save address"
      extra={remove}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      dirty={lines.some(([key]) => (draft[key] ?? '') !== (address?.[key] ?? ''))}
      check={check}
      onSubmit={async () => {
        if (!parsed.success) return;
        await save(parsed.data);
        close();
      }}
    >
      {({ errors, clear }) => (
        <div className="grid gap-3 sm:grid-cols-2">
          {lines.map(([key, label, maxLength]) => (
            <div
              key={key}
              className={key === 'line1' || key === 'line2' ? 'min-w-0 sm:col-span-2' : 'min-w-0'}
            >
              <FormField label={label} error={check.errors[key] ?? errors[key]}>
                {(props) => (
                  <Input
                    {...props}
                    autoComplete="off"
                    maxLength={maxLength}
                    placeholder={key === 'country' ? 'US' : undefined}
                    value={draft[key] ?? ''}
                    onChange={(e) => {
                      set({
                        ...draft,
                        [key]: key === 'country' ? e.target.value.toUpperCase() : e.target.value,
                      });
                      clear(key);
                    }}
                  />
                )}
              </FormField>
            </div>
          ))}
        </div>
      )}
    </FormDialog>
  );
}
