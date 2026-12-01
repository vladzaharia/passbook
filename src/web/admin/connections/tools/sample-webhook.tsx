import { errorMessage } from '../../../lib/errors.ts';
import { Button } from '../../../ui/button.tsx';
import { useConnectionToolsApi, useToolWrite } from './api.ts';

/** Sends the connection's signed sample and shows what the server answered. */
export function SampleWebhook({ id }: { id: string }) {
  const api = useConnectionToolsApi();
  const send = useToolWrite('sample', () => api.sample(id));
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button disabled={send.isPending} onClick={() => send.mutate(undefined)}>
          Send sample
        </Button>
      </div>
      {send.isError ? <p role="alert">{errorMessage(send.error)}</p> : null}
      {send.data ? (
        <p role="status">
          {send.data.ok ? 'Accepted' : (send.data.errorCode ?? 'Rejected')} in{' '}
          {send.data.durationMs} ms
        </p>
      ) : null}
    </div>
  );
}
