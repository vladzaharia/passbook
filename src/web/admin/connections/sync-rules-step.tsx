import { useState } from 'react';
import type { z } from 'zod';
import type { ConnectorInfoSchema } from '@/shared/contracts/connections.ts';
import { Badge, Card, CardBody, CardHeader, ConfirmDialog, SwitchRow } from '../../ui/index.ts';

type Connector = z.infer<typeof ConnectorInfoSchema>;

/** True when the connector declares no upstream write: every field is inbound. */
export const readOnly = (info: Connector | undefined): boolean =>
  !Object.values(info?.capabilities.write?.objects ?? {}).some((ops) => ops.length > 0);

/**
 * The Sync rules step. Conflicts have one rule, set per field on Mapping: the master wins, the other
 * value goes to Conflicts, a manual lock beats inbound. Outbound is off until turned on here and is
 * part of the create body. No policy picker.
 */
export function SyncRulesStep({
  info,
  outbound,
  onOutbound,
  deleteOnVoid,
  onDeleteOnVoid,
}: {
  info: Connector | undefined;
  outbound: boolean;
  onOutbound: (on: boolean) => void;
  deleteOnVoid: boolean;
  onDeleteOnVoid: (on: boolean) => void;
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
          <div className="flex min-w-0 flex-col gap-4">
            <SwitchRow
              label={`Send changes to ${name}`}
              help={`Off by default. Pass changes become ${name} updates.`}
              checked={outbound}
              onCheckedChange={(on) => (on ? setAsking(true) : onOutbound(false))}
            />
            {outbound ? (
              <>
                <SwitchRow
                  label={`Voided or removed passes delete the ${name} record`}
                  help={`Off keeps the ${name} record.`}
                  checked={deleteOnVoid}
                  onCheckedChange={onDeleteOnVoid}
                />
                <div className="flex min-w-0 flex-wrap gap-2">
                  <Badge>Auth failures hold the queue</Badge>
                  <Badge>Retries 9 times over about a day</Badge>
                </div>
              </>
            ) : null}
          </div>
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
