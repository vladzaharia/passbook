import type { ToolDelivery } from '@/shared/contracts/workbench-connection-tools.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { formatDateTimeIn } from '../../../lib/format.ts';
import { Badge } from '../../../ui/badge.tsx';
import { Button } from '../../../ui/button.tsx';
import { StateView } from '../../../ui/index.ts';
import { type ConnectionToolsApi, useMutation } from './api.ts';

/** This session's deliveries, each replayable with a fixed good signature. */
export function Replay({
  api,
  deliveries,
  timeZone,
  onDelivery,
}: {
  api: ConnectionToolsApi;
  deliveries: ToolDelivery[];
  timeZone: string;
  onDelivery: (d: ToolDelivery) => void;
}) {
  const replay = useMutation({
    mutationFn: (d: ToolDelivery) => api.replay(d.connection, d.event, d.payload),
    onSuccess: onDelivery,
  });
  if (deliveries.length === 0) return <StateView title="Nothing sent yet" />;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-base font-semibold text-fg-strong">Recent deliveries</h2>
      {replay.isError ? <p role="alert">{errorMessage(replay.error)}</p> : null}
      <ul className="divide-y divide-border">
        {deliveries.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 py-2">
            <span>{d.event}</span>
            <span className="font-mono text-fg-muted">{d.ref}</span>
            <Badge tone={d.accepted ? 'success' : 'danger'}>
              {d.accepted ? 'Accepted' : (d.code ?? 'Rejected')}
            </Badge>
            <span className="text-fg-muted">{formatDateTimeIn(d.receivedAt, timeZone)}</span>
            <Button
              variant="outline"
              className="ml-auto"
              disabled={replay.isPending}
              onClick={() => replay.mutate(d)}
            >
              Replay with fixed signature
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
