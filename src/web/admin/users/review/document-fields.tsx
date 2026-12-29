import { ChevronDown, ChevronUp } from 'lucide-react';
import { useId, useState } from 'react';
import type { CorrectionField } from '@/shared/contracts/person-corrections.ts';
import { type PostalAddress, PostalAddressSchema } from '@/shared/contracts/person-details.ts';
import { AddressFields } from '@/web/ui/address-fields.tsx';
import { Button, FormField } from '@/web/ui/index.ts';
import { WrappingInput } from '@/web/ui/wrapping-input.tsx';
import type { DocumentRead } from './document-read.ts';
import type { Draft } from './document-values.ts';

function addressErrors(draft: Partial<PostalAddress>) {
  const errors: Partial<Record<keyof PostalAddress, string>> = {};
  for (const key of ['line1', 'line2', 'city', 'region', 'postalCode', 'country'] as const) {
    const value = draft[key]?.trim();
    if (!PostalAddressSchema.shape[key].safeParse(value || undefined).success) {
      errors[key] =
        key === 'country'
          ? 'Enter a two-letter country code.'
          : key === 'line1'
            ? 'Check the street address.'
            : key === 'city'
              ? 'Check the city.'
              : 'Check this field.';
    }
  }
  return errors;
}

export function DocumentFields({ read, clear }: { read: DocumentRead; clear: () => void }) {
  const [expanded, set] = useState(false);
  const id = useId();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-1">
        {read.fields.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls={id}
            iconEnd={expanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
            onClick={() => set(!expanded)}
          >
            Document fields ({read.fields.length})
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={clear}>
          Clear scan
        </Button>
      </div>
      <div id={id} hidden={!expanded}>
        {expanded && (
          <dl
            className="grid min-w-0 grid-cols-2 gap-3 py-2 text-sm"
            aria-label="On this device only"
          >
            {read.fields.map(({ code, label, value }) => (
              <div key={code} className="min-w-0 wrap-anywhere">
                <dt className="text-xs text-fg-muted">{label}</dt>
                <dd dir="auto" className="font-medium">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

export function ImportFields({
  fields,
  draft,
  update,
  truncated,
  scanned,
}: {
  fields: CorrectionField[];
  draft: Draft;
  update: (value: Partial<Draft>) => void;
  truncated: boolean;
  scanned: boolean;
}) {
  return (
    <>
      {fields.includes('full_name') && (
        <FormField
          label="Full name"
          error={truncated && !draft.fullName ? 'Check the full name on the original.' : undefined}
        >
          {(props) => (
            <WrappingInput
              {...props}
              autoComplete="off"
              dir="auto"
              value={draft.fullName}
              maxLength={160}
              onChange={(e) => update({ fullName: e.target.value })}
            />
          )}
        </FormField>
      )}
      {fields.includes('address') && (
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold">Address</legend>
          <AddressFields
            wrap
            draft={draft.address}
            set={(address) => update({ address })}
            errors={scanned ? addressErrors(draft.address) : {}}
          />
        </fieldset>
      )}
      {fields.includes('mailing_address') && (
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold">Mailing address</legend>
          <AddressFields
            wrap
            draft={draft.mailing}
            set={(mailing) => update({ mailing })}
            errors={scanned ? addressErrors(draft.mailing) : {}}
          />
        </fieldset>
      )}
    </>
  );
}
