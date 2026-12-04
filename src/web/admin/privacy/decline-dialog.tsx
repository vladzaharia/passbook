import { useState } from 'react';
import { type DeclineReason, DeclineReasonSchema } from '@/shared/contracts/data-requests.ts';
import { DATA_REQUEST_COPY } from '@/shared/copy/privacy.ts';
import { FormDialog, FormField, Select, Textarea, toast, useFormErrors } from '@/web/ui/index.ts';
import { useRequestAction } from './queries.ts';

const REASONS = DeclineReasonSchema.options.map((value) => ({
  value,
  label: DATA_REQUEST_COPY.decline[value],
}));

/** The person is told the reason and the message. */
export function DeclineDialog({
  orgId,
  id,
  open,
  onOpenChange,
}: {
  orgId: string;
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const action = useRequestAction(orgId);
  const [reason, setReason] = useState<DeclineReason | ''>('');
  const [message, setMessage] = useState('');
  const check = useFormErrors({
    ...(reason ? {} : { reason: DATA_REQUEST_COPY.form.chooseReason }),
    ...(message.trim() ? {} : { message: DATA_REQUEST_COPY.form.writeMessage }),
  });
  async function submit() {
    if (!reason) return;
    await action.mutateAsync({ kind: 'decline', id, body: { reason, message: message.trim() } });
    toast.success(DATA_REQUEST_COPY.toast.declined);
    onOpenChange(false);
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${DATA_REQUEST_COPY.declineAction} request`}
      dirty={message !== ''}
      check={check}
      onSubmit={submit}
      submitLabel={DATA_REQUEST_COPY.declineAction}
      submitTone="danger"
      onClose={() => {
        setReason('');
        setMessage('');
      }}
    >
      {({ errors: server }) => (
        <>
          <FormField label="Reason" required error={check.errors.reason ?? server.reason}>
            {(p) => (
              <Select
                id={p.id}
                aria-describedby={p['aria-describedby']}
                aria-invalid={p['aria-invalid']}
                placeholder="Choose"
                options={REASONS}
                value={reason}
                onValueChange={(v) => setReason(v as DeclineReason)}
              />
            )}
          </FormField>
          <FormField label="Message" required error={check.errors.message ?? server.message}>
            {(p) => (
              <Textarea
                {...p}
                rows={3}
                maxLength={500}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            )}
          </FormField>
        </>
      )}
    </FormDialog>
  );
}
