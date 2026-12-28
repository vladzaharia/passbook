import { useCallback, useState } from 'react';
import {
  type EditProfile,
  FullNameSchema,
  type PostalAddress,
} from '@/shared/contracts/person-details.ts';
import type { PersonalProfile } from '@/shared/contracts/person-profile.ts';
import { formatCalendarDate, formatDay } from '../../lib/format.ts';
import { runFresh } from '../../lib/step-up.ts';
import {
  Button,
  ConfirmDialog,
  FormDialog,
  FormField,
  Input,
  ListRow,
  ListRows,
  Select,
  useFormErrors,
} from '../../ui/index.ts';
import { DateCorrection, DateForm } from './date-correction.tsx';
import { EditAddress } from './edit-address.tsx';

const labels = {
  fullName: 'Full name',
  birthDate: 'Date of birth',
  email: 'Contact email',
  address: 'Address',
  mailingAddress: 'Mailing address',
};
type Detail = keyof typeof labels;
type Action = { key: Detail | 'document'; remove: boolean };
interface Props {
  editing: boolean;
  userId: string;
  view: PersonalProfile;
  save: (body: EditProfile) => Promise<void>;
  current: () => boolean;
  refresh: () => Promise<void>;
}

function addressLine(a: PostalAddress | null) {
  return a
    ? [a.line1, a.line2, a.city, a.region, a.postalCode, a.country].filter(Boolean).join(', ')
    : null;
}
function birthLine({ fields, verification }: PersonalProfile) {
  if (!fields.birthDate) return null;
  const date = formatCalendarDate(fields.birthDate);
  const until = verification.verifiedUntil;
  return until && verification.birthDateSource === 'verified'
    ? `${date} · Verified until ${formatDay(until)}`
    : date;
}

export function DetailFields({ editing, view, userId, save, refresh, current }: Props) {
  const [action, set] = useState<Action>();
  const close = useCallback(() => set(undefined), []);
  const { fields, verification } = view;
  const values = {
    fullName: fields.fullName,
    birthDate: birthLine(view),
    email: fields.email,
    address: addressLine(fields.address),
    mailingAddress: addressLine(fields.mailingAddress),
  };
  function label(key: Detail) {
    if (key === 'birthDate' && verification.birthDateLocked) return 'Review';
    if (!editing) return values[key] ? 'Remove' : null;
    return values[key] ? 'Edit' : 'Add';
  }
  const open = (key: Detail) => {
    void runFresh(
      () => {
        if (current()) set({ key, remove: label(key) === 'Remove' });
      },
      { label: editing ? 'Edit personal details' : 'Review personal details' },
    );
  };
  const dialog = () => {
    if (!action) return null;
    const { key } = action;
    if (key === 'document')
      return (
        <DateCorrection
          userId={userId}
          etag={view.etag}
          close={close}
          current={current}
          refresh={refresh}
          remove={null}
          document
          allowRequest={editing}
        />
      );
    const title = labels[key].toLowerCase();
    if (action.remove)
      return (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(on) => {
            if (!on) close();
          }}
          title={`Remove ${title}?`}
          description={
            key === 'birthDate' ? 'An administrator must verify a replacement date.' : undefined
          }
          confirmLabel={`Remove ${title}`}
          onConfirm={async () => {
            await save({ [key]: null });
            close();
          }}
        />
      );
    const remove = values[key] ? (
      <Button variant="ghost" onClick={() => set({ key, remove: true })}>
        Remove
      </Button>
    ) : null;
    if (key === 'birthDate')
      return verification.birthDateLocked ? (
        <DateCorrection
          userId={userId}
          etag={view.etag}
          close={close}
          current={current}
          refresh={refresh}
          remove={remove}
        />
      ) : (
        <DateForm close={close} save={(birthDate) => save({ birthDate })} remove={null} />
      );
    const editTitle = `${label(key)} ${title}`;
    if (key === 'address' || key === 'mailingAddress')
      return (
        <EditAddress
          title={editTitle}
          close={close}
          remove={remove}
          address={fields[key]}
          save={(address) => save({ [key]: address })}
        />
      );
    return (
      <EditText
        name={key}
        title={editTitle}
        value={fields[key]}
        choices={verification.emailChoices}
        save={(value) => save({ [key]: value })}
        close={close}
        remove={remove}
      />
    );
  };
  return (
    <>
      <ListRows label="Profile fields" className="mt-3 border-t border-border pt-3">
        {(Object.keys(labels) as Detail[]).map((key) => {
          const button = label(key);
          const disabled = key === 'email' && !verification.emailChoices.length && !values[key];
          return (
            <ListRow
              key={key}
              className="wrap-anywhere"
              title={labels[key]}
              meta={values[key] ?? (disabled ? 'No verified email' : 'Not set')}
              trailing={
                button ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    aria-label={`${button} ${labels[key].toLowerCase()}`}
                    onClick={() => open(key)}
                  >
                    {button}
                  </Button>
                ) : undefined
              }
            />
          );
        })}
      </ListRows>
      {
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void runFresh(
              () => {
                if (current()) set({ key: 'document', remove: false });
              },
              { label: 'Edit personal details' },
            );
          }}
        >
          {editing ? 'Update from ID' : 'Review ID request'}
        </Button>
      }
      {dialog()}
    </>
  );
}

function EditText({
  name,
  title,
  value,
  choices,
  save,
  close,
  remove,
}: {
  name: 'fullName' | 'email';
  title: string;
  value: string | null;
  choices: string[];
  save: (value: string) => Promise<void>;
  close: () => void;
  remove: React.ReactNode;
}) {
  const [draft, set] = useState(value ?? '');
  const isEmail = name === 'email';
  const parsed = FullNameSchema.safeParse(draft);
  const check = useFormErrors({
    value: isEmail
      ? choices.includes(draft)
        ? undefined
        : 'Select a verified email.'
      : parsed.success
        ? undefined
        : 'Enter your full name.',
  });
  return (
    <FormDialog
      open
      title={title}
      submitLabel={isEmail ? 'Save email' : 'Save name'}
      dirty={draft !== (value ?? '')}
      extra={remove}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      check={check}
      onSubmit={async () => {
        if (check.form.invalid) return;
        await save(isEmail ? draft : draft.trim());
        close();
      }}
    >
      {({ errors, clear }) => (
        <FormField label={labels[name]} error={check.errors.value ?? errors[name]}>
          {(props) =>
            isEmail ? (
              <Select
                {...props}
                options={choices.map((email) => ({ label: email, value: email }))}
                value={draft}
                onValueChange={(v) => {
                  set(v);
                  clear(name);
                }}
              />
            ) : (
              <Input
                {...props}
                autoComplete="off"
                value={draft}
                maxLength={160}
                onChange={(e) => {
                  set(e.target.value);
                  clear(name);
                }}
              />
            )
          }
        </FormField>
      )}
    </FormDialog>
  );
}
