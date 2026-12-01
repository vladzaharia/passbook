import { errorMessage } from '../../../lib/errors.ts';
import { Badge } from '../../../ui/badge.tsx';
import { Button } from '../../../ui/button.tsx';
import { StateView } from '../../../ui/index.ts';
import { toast } from '../../../ui/toaster.tsx';
import { useConnectionToolsApi, useToolQuery, useToolWrite } from './api.ts';

/** Retained deliveries of a connection, each with the replay the server runs in Test. */
export function Replay({ id }: { id: string }) {
  const api = useConnectionToolsApi();
  const list = useToolQuery('replay', id, api.retained);
  const replay = useToolWrite('replay', (retentionId: string) => api.replay(id, retentionId));
  if (list.isError) return <p role="alert">{errorMessage(list.error)}</p>;
  const items = list.data?.items ?? [];
  if (list.isSuccess && items.length === 0) return <StateView title="No deliveries" />;
  return (
    <ul className="divide-y divide-border">
      {items.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-3 py-2">
          <span className="font-mono">{d.eventRef}</span>
          <Badge tone={d.state === 'resolved' ? 'neutral' : 'warning'}>{d.state}</Badge>
          <Button
            variant="outline"
            className="ml-auto"
            disabled={replay.isPending}
            onClick={() =>
              replay.mutate(d.id, {
                onSuccess: () => toast.success('Replayed'),
                onError: (e) => toast.error(e, 'Could not replay'),
              })
            }
          >
            Replay
          </Button>
        </li>
      ))}
    </ul>
  );
}
