import type { z } from 'zod';
import type { OutboundSchema } from '@/shared/contracts/connections-ops.ts';
import { Callout, SwitchRow, toast } from '../../ui/index.ts';
import { useSetOutbound } from './sync-api.ts';

/** On/off for sending pass changes upstream, and whether a voided pass deletes the record. */
export function OutboundRules({
  connectionId,
  rules,
  canManage,
  canDelete,
  paused,
}: {
  connectionId: string;
  rules: z.infer<typeof OutboundSchema>;
  canManage: boolean;
  canDelete: boolean;
  paused: boolean;
}) {
  const set = useSetOutbound(connectionId);
  const save = (body: { enabled: boolean; deleteOnVoid?: boolean }) =>
    set.mutateAsync(body).catch((e: unknown) => toast.error(e, 'Could not save'));
  return (
    <div className="flex flex-col gap-3">
      {paused && rules.enabled ? (
        <Callout tone="warning" title="Updates are held">
          Queued updates are sent when the connection resumes.
        </Callout>
      ) : null}
      <div className="flex flex-col gap-3 rounded-lg border border-border-subtle p-4">
        <SwitchRow
          label="Outbound"
          checked={rules.enabled}
          disabled={!canManage || set.isPending}
          onCheckedChange={(enabled) => save({ enabled })}
        />
        {canDelete ? (
          <SwitchRow
            label="Delete when voided"
            checked={rules.deleteOnVoid}
            disabled={!canManage || set.isPending}
            onCheckedChange={(deleteOnVoid) => save({ enabled: rules.enabled, deleteOnVoid })}
          />
        ) : null}
      </div>
    </div>
  );
}
