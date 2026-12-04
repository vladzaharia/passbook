import { useState } from 'react';
import { DATA_REQUEST_EXTENSION_DAYS } from '@/shared/contracts/data-requests.ts';
import { DATA_REQUEST_COPY } from '@/shared/copy/privacy.ts';
import { FormDialog, FormField, Input, Textarea, toast, useFormErrors } from '@/web/ui/index.ts';
import { useRequestAction } from './queries.ts';

/** One extension per request. */
export function ExtendDialog({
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
  const [days, setDays] = useState(String(DATA_REQUEST_EXTENSION_DAYS));
  const [message, setMessage] = useState('');
  const n = Number(days);
  const check = useFormErrors({
    ...(Number.isInteger(n) && n >= 1 && n <= DATA_REQUEST_EXTENSION_DAYS
      ? {}
      : { days: `Enter 1 to ${DATA_REQUEST_EXTENSION_DAYS}.` }),
    ...(message.trim() ? {} : { message: DATA_REQUEST_COPY.form.writeMessage }),
  });
  async function submit() {
    await action.mutateAsync({ kind: 'extend', id, body: { days: n, message: message.trim() } });
    toast.success(DATA_REQUEST_COPY.toast.extended);
    onOpenChange(false);
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${DATA_REQUEST_COPY.extend} deadline`}
      dirty={message !== ''}
      check={check}
      onSubmit={submit}
      submitLabel={DATA_REQUEST_COPY.extend}
      onClose={() => {
        setDays(String(DATA_REQUEST_EXTENSION_DAYS));
        setMessage('');
      }}
    >
      {({ errors: server }) => (
        <>
          <FormField label="Days" required error={check.errors.days ?? server.days}>
            {(p) => (
              <Input
                {...p}
                type="number"
                inputMode="numeric"
                min={1}
                max={DATA_REQUEST_EXTENSION_DAYS}
                value={days}
                onChange={(e) => setDays(e.target.value)}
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
