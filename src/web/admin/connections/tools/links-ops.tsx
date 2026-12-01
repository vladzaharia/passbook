import { useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../../lib/errors.ts';
import { Badge } from '../../../ui/badge.tsx';
import { Button } from '../../../ui/button.tsx';
import { type ConnectionToolsApi, useMutation, useToolQuery } from './api.ts';

/** The connection's links and outbound ops, with a dead op to retry. */
export function LinksOps({
  api,
  connection,
  orgId,
}: {
  api: ConnectionToolsApi;
  connection: string;
  orgId: string;
}) {
  const qc = useQueryClient();
  const links = useToolQuery('links', connection, orgId, () => api.links(connection));
  const ops = useToolQuery('ops', connection, orgId, () => api.ops(connection));
  const retry = useMutation({
    mutationFn: (opId: string) => api.retryOp(connection, opId),
    onSuccess: (op) =>
      qc.setQueriesData<{ items: { id: string }[] }>(
        { queryKey: ['connection-tools', 'ops', orgId, connection] },
        (cur) => cur && { items: cur.items.map((o) => (o.id === op.id ? op : o)) },
      ),
  });
  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Links" className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-fg-strong">Links</h2>
        {links.isError ? <p role="alert">{errorMessage(links.error)}</p> : null}
        <ul className="divide-y divide-border">
          {(links.data?.items ?? []).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="font-mono">{l.externalId}</span>
              <Badge>{l.role === 'primary' ? 'Primary' : l.objectType}</Badge>
              {l.state === 'tombstoned' ? <Badge tone="warning">Tombstoned</Badge> : null}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Ops" className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-fg-strong">Ops</h2>
        {ops.isError ? <p role="alert">{errorMessage(ops.error)}</p> : null}
        {retry.isError ? <p role="alert">{errorMessage(retry.error)}</p> : null}
        <ul className="divide-y divide-border">
          {(ops.data?.items ?? []).map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 py-2">
              <span>{o.kind}</span>
              <span className="font-mono">{o.objectType}</span>
              <Badge tone={o.state === 'dead' ? 'danger' : 'neutral'}>{o.state}</Badge>
              {o.state === 'dead' ? (
                <Button
                  variant="outline"
                  className="ml-auto"
                  disabled={retry.isPending}
                  onClick={() => retry.mutate(o.id)}
                >
                  Retry
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
