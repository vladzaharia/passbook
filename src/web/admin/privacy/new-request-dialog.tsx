import { useState } from 'react';
import {
  type DataRequestKind,
  type VerifiedBy,
  VerifiedBySchema,
} from '@/shared/contracts/data-requests.ts';
import { DATA_REQUEST_COPY } from '@/shared/copy/data-requests.ts';
import { VERIFIED_BY_TEXT } from '@/shared/copy/privacy.ts';
import {
  FormDialog,
  FormField,
  Input,
  SegmentedControl,
  Select,
  Textarea,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { useCreateRequest } from './queries.ts';

const KINDS = (['export', 'erasure'] as const).map((value) => ({
  value,
  label: DATA_REQUEST_COPY.kind[value],
}));
const VERIFIED = VerifiedBySchema.options.map((value) => ({
  value,
  label: VERIFIED_BY_TEXT[value],
}));

/** Files a request for a person who asked the organization directly. */
export function NewRequestDialog({
  orgId,
  open,
  onOpenChange,
  onCreated,
}: {
  orgId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const create = useCreateRequest(orgId);
  const [kind, setKind] = useState<DataRequestKind>('export');
  const [email, setEmail] = useState('');
  const [verifiedBy, setVerifiedBy] = useState<VerifiedBy | ''>('');
  const [note, setNote] = useState('');
  const check = useFormErrors({
    ...(email.trim() ? {} : { contactEmail: 'Enter their email.' }),
    ...(verifiedBy ? {} : { verifiedBy: 'Choose how you checked.' }),
  });
  const reset = () => {
    setKind('export');
    setEmail('');
    setVerifiedBy('');
    setNote('');
  };

  async function submit() {
    if (!verifiedBy) return;
    const made = await create.mutateAsync({
      kind,
      contactEmail: email.trim(),
      verifiedBy,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    toast.success('Request filed');
    onOpenChange(false);
    onCreated(made.id);
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={DATA_REQUEST_COPY.new}
      dirty={email !== '' || note !== ''}
      check={check}
      onSubmit={submit}
      submitLabel="File request"
      onClose={reset}
    >
      {({ errors: server }) => (
        <>
          <SegmentedControl
            label="Kind"
            block
            options={KINDS}
            value={kind}
            onValueChange={setKind}
          />
          <FormField
            label="Email"
            required
            error={check.errors.contactEmail ?? server.contactEmail}
          >
            {(p) => (
              <Input
                {...p}
                data-autofocus
                type="email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            )}
          </FormField>
          <FormField label="Checked" required error={check.errors.verifiedBy ?? server.verifiedBy}>
            {(p) => (
              <Select
                id={p.id}
                aria-describedby={p['aria-describedby']}
                aria-invalid={p['aria-invalid']}
                placeholder="Choose"
                options={VERIFIED}
                value={verifiedBy}
                onValueChange={(v) => setVerifiedBy(v as VerifiedBy)}
              />
            )}
          </FormField>
          <FormField label="Note" error={server.note}>
            {(p) => (
              <Textarea
                {...p}
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </FormField>
        </>
      )}
    </FormDialog>
  );
}
