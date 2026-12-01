import { useState } from 'react';
import type { z } from 'zod';
import type { ConnectorInfoSchema } from '@/shared/contracts/connections.ts';
import { Card, CardBody, CardHeader, ConfirmDialog, SwitchRow } from '../../ui/index.ts';

type Connector = z.infer<typeof ConnectorInfoSchema>;

/** True when the connector declares no upstream write: every field is inbound. */
export const readOnly = (info: Connector | undefined): boolean =>
  !Object.values(info?.capabilities.write?.objects ?? {}).some((ops) => ops.length > 0);

/**
 * The Sync rules step. Conflicts have one rule, set per field on Mapping: the master wins, the other
 * value goes to Conflicts, a manual lock beats inbound. Outbound is off until turned on here and is
 * saved with PUT /connections/{id}/outbound once the connection exists.
 */
export function SyncRulesStep({
  info,
  outbound,
  onOutbound,
}: {
  info: Connector | undefined;
  outbound: boolean;
  onOutbound: (on: boolean) => void;
}) {
  const [asking, setAsking] = useState(false);
  const name = info?.displayName ?? 'the source';
  if (readOnly(info)) {
    return (
      <Card>
        <CardHeader title="Conflicts" />
        <CardBody>
          <p className="text-sm text-fg-muted">Not used. Every field is In.</p>
        </CardBody>
      </Card>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <CardHeader title="Outbound" />
        <CardBody>
          <SwitchRow
            label={`Send changes to ${name}`}
            help={`Off by default. Pass changes become ${name} updates.`}
            checked={outbound}
            onCheckedChange={(on) => (on ? setAsking(true) : onOutbound(false))}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Conflicts" />
        <CardBody>
          <p className="text-sm text-fg-muted">
            The master wins each two-way field. The other value goes to Conflicts. A manual lock
            beats inbound.
          </p>
        </CardBody>
      </Card>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Send changes to ${name}?`}
        description={`Edits to Out and Both fields become ${name} updates. Failed updates retry 9 times over about a day, then stop and show in Outbound. You can turn this off at any time. Queued updates are kept.`}
        confirmLabel="Turn on"
        onConfirm={() => onOutbound(true)}
      />
    </div>
  );
}
