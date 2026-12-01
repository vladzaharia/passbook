import { useState } from 'react';
import type { ToolDelivery } from '@/shared/contracts/workbench-connection-tools.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { Button } from '../../../ui/button.tsx';
import { FormField } from '../../../ui/field.tsx';
import { Input, Textarea } from '../../../ui/input.tsx';
import { SwitchRow } from '../../../ui/switch-row.tsx';
import type { ConnectionToolsApi } from './api.ts';
import { useMutation } from './api.ts';
import { DeliveryLine } from './delivery-line.tsx';

export const SAMPLE_PAYLOAD = JSON.stringify(
  { id: 1041, total: '48.00', currency: 'USD', email: 'guest@example.test' },
  null,
  2,
);

/** Sends a sample through the connection's real signature check and shows the answer. */
export function SampleWebhook({
  api,
  connection,
  timeZone,
  onDelivery,
}: {
  api: ConnectionToolsApi;
  connection: string;
  timeZone: string;
  onDelivery: (d: ToolDelivery) => void;
}) {
  const [event, setEvent] = useState('orders/paid');
  const [payload, setPayload] = useState(SAMPLE_PAYLOAD);
  const [sign, setSign] = useState(true);
  const send = useMutation({
    mutationFn: () => api.sample(connection, event, payload, sign),
    onSuccess: onDelivery,
  });
  return (
    <form
      className="flex max-w-2xl flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <FormField label="Event">
        {(c) => <Input {...c} value={event} onChange={(e) => setEvent(e.target.value)} />}
      </FormField>
      <FormField label="Payload">
        {(c) => (
          <Textarea
            {...c}
            rows={8}
            className="font-mono"
            value={payload}
            onChange={(e) => setPayload(e.target.value)}
          />
        )}
      </FormField>
      <SwitchRow
        label="Sign with the connection secret"
        help="Off sends a bad signature to test rejection."
        checked={sign}
        onCheckedChange={setSign}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={send.isPending || !event.trim()}>
          Send
        </Button>
        <Button type="button" variant="outline" onClick={() => setPayload(SAMPLE_PAYLOAD)}>
          Reset payload
        </Button>
      </div>
      {send.isError ? <p role="alert">{errorMessage(send.error)}</p> : null}
      {send.data ? (
        <DeliveryLine d={send.data} timeZone={timeZone} />
      ) : (
        <p className="text-fg-muted">Nothing sent yet</p>
      )}
    </form>
  );
}
