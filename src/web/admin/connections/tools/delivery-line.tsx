import type { ToolDelivery } from '@/shared/contracts/workbench-connection-tools.ts';
import { formatDateTimeIn } from '../../../lib/format.ts';
import { Badge } from '../../../ui/badge.tsx';

/** One delivery: event, ref, the verifier's answer and when it arrived. */
export function DeliveryLine({ d, timeZone }: { d: ToolDelivery; timeZone: string }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-3">
      <span>{d.event}</span>
      <span className="font-mono text-fg-muted">{d.ref}</span>
      <Badge tone={d.accepted ? 'success' : 'danger'}>
        {d.accepted ? 'Accepted' : (d.code ?? 'Rejected')}
      </Badge>
      <span className="font-mono text-fg-muted">{d.status}</span>
      {d.message ? <span className="text-fg-muted">{d.message}</span> : null}
      <span className="text-fg-muted">{formatDateTimeIn(d.receivedAt, timeZone)}</span>
    </div>
  );
}
