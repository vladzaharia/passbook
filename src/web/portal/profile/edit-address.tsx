import { type ReactNode, useState } from 'react';
import { type PostalAddress, PostalAddressSchema } from '@/shared/contracts/person-details.ts';
import { AddressFields, addressLines as lines } from '../../ui/address-fields.tsx';
import { FormDialog, useFormErrors } from '../../ui/index.ts';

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
        <AddressFields
          draft={draft}
          set={set}
          errors={{ ...errors, ...check.errors }}
          clear={clear}
        />
      )}
    </FormDialog>
  );
}
