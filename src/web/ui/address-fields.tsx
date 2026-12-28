import type { PostalAddress } from '@/shared/contracts/person-details.ts';
import { FormField } from './field.tsx';
import { Input } from './input.tsx';

export const addressLines = [
  ['line1', 'Street address', 120],
  ['line2', 'Unit', 120],
  ['city', 'City', 100],
  ['region', 'State or region', 100],
  ['postalCode', 'Postal code', 24],
  ['country', 'Country code', 2],
] as const;

export function AddressFields({
  draft,
  set,
  errors = {},
  clear,
}: {
  draft: Partial<PostalAddress>;
  set: (value: Partial<PostalAddress>) => void;
  errors?: Partial<Record<keyof PostalAddress, string | undefined>>;
  clear?: (key: keyof PostalAddress) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {addressLines.map(([key, label, maxLength]) => (
        <div
          key={key}
          className={key === 'line1' || key === 'line2' ? 'min-w-0 sm:col-span-2' : 'min-w-0'}
        >
          <FormField label={label} error={errors[key]}>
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
                  clear?.(key);
                }}
              />
            )}
          </FormField>
        </div>
      ))}
    </div>
  );
}
