import { useState } from 'react';
import {
  type CorrectionReceipt,
  correctionFields,
  type ImportField,
  type RequestCorrection,
} from '@/shared/contracts/person-corrections.ts';
import { validBirthDate } from '@/shared/contracts/person-details.ts';
import { formatDateTime } from '../../lib/format.ts';
import {
  CheckboxField,
  CopyButton,
  FormDialog,
  FormField,
  Input,
  ListRow,
  ListRows,
  useFormErrors,
} from '../../ui/index.ts';

export const importLabels: Record<ImportField, string> = {
  full_name: 'Full name',
  address: 'Address',
  mailing_address: 'Mailing address',
};

export function DocumentRequest({
  close,
  save,
  correction,
}: {
  correction: CorrectionReceipt | null;
  close: () => void;
  save: (body: RequestCorrection) => Promise<void>;
}) {
  const [fields, setFields] = useState<ImportField[]>([]);
  const [date, setDate] = useState('');
  const check = useFormErrors({
    birthDate:
      date && !validBirthDate(date, Date.now()) ? 'Enter a valid date of birth.' : undefined,
    fields: !fields.length ? 'Choose a detail to update from ID.' : undefined,
  });
  return (
    <FormDialog
      open
      title="Update from ID"
      submitLabel="Request update"
      dirty={!!fields.length || !!date}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      check={check}
      onSubmit={async () => {
        if (check.form.invalid) return;
        await save({
          ...(fields.length ? { importFields: fields } : {}),
          ...(date ? { birthDate: date } : {}),
        });
      }}
    >
      {({ errors, clear }) => (
        <div className="grid gap-3">
          {correction ? (
            <ListRows label="Latest request">
              <ListRow
                title={
                  correction.state === 'approved'
                    ? 'Approved'
                    : correction.state === 'rejected'
                      ? 'Declined'
                      : correction.state === 'expired'
                        ? 'Expired'
                        : 'Withdrawn'
                }
                meta={formatDateTime(correction.createdAt)}
              />
              <ListRow
                title="Details"
                meta={correctionFields(correction)
                  .map((field) => (field === 'birth_date' ? 'Date of birth' : importLabels[field]))
                  .join(', ')}
              />
              <ListRow
                title="Case number"
                meta={<span className="break-all">{correction.caseId}</span>}
                trailing={<CopyButton value={correction.caseId} label="Copy case number" />}
              />
            </ListRows>
          ) : null}
          <fieldset className="grid gap-2">
            <legend>Details to update from ID</legend>
            {(Object.keys(importLabels) as ImportField[]).map((field) => (
              <CheckboxField
                key={field}
                label={importLabels[field]}
                checked={fields.includes(field)}
                onCheckedChange={(checked) => {
                  setFields((old) =>
                    checked === true ? [...old, field] : old.filter((v) => v !== field),
                  );
                  clear('fields');
                }}
              />
            ))}
            {check.errors.fields || errors.fields ? (
              <p role="alert">{check.errors.fields ?? errors.fields}</p>
            ) : null}
          </fieldset>
          <FormField
            label="Date of birth (optional)"
            error={check.errors.birthDate ?? errors.birthDate}
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                autoComplete="off"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  clear('birthDate');
                }}
              />
            )}
          </FormField>
        </div>
      )}
    </FormDialog>
  );
}
