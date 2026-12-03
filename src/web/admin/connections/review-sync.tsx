import { Pencil } from 'lucide-react';
import type { z } from 'zod';
import type { ConnectorInfoSchema, MappingEntrySchema } from '@/shared/contracts/connections.ts';
import { Button, Card, CardBody, CardHeader, KeyValue } from '../../ui/index.ts';
import { STEP } from './create-wizard-steps.ts';
import { readOnly } from './sync-rules-step.tsx';

type Entry = z.infer<typeof MappingEntrySchema>;

const DIRECTION = { in: 'In', out: 'Out', both: 'Both' } as const;

/** "6 fields: 3 In, 1 Out, 2 Both": a field without a direction is In. */
export function directionSummary(mapping: Record<string, unknown>): string {
  const count = { in: 0, out: 0, both: 0 };
  for (const entry of Object.values(mapping)) count[(entry as Entry).direction ?? 'in'] += 1;
  const total = Object.keys(mapping).length;
  if (total === 0) return 'None';
  const parts = (Object.keys(DIRECTION) as (keyof typeof DIRECTION)[])
    .filter((d) => count[d] > 0)
    .map((d) => `${count[d]} ${DIRECTION[d]}`);
  return `${total} ${total === 1 ? 'field' : 'fields'}: ${parts.join(', ')}`;
}

/** Review's Sync rules card: the choices of the Mapping and Sync rules steps. */
export function SyncRulesCard({
  info,
  mapping,
  outbound,
  onEdit,
}: {
  info: z.infer<typeof ConnectorInfoSchema> | undefined;
  mapping: Record<string, unknown>;
  outbound: boolean;
  onEdit: (step: number) => void;
}) {
  const inbound = readOnly(info);
  return (
    <Card>
      <CardHeader
        title="Sync rules"
        actions={
          <Button
            variant="ghost"
            size="sm"
            iconStart={<Pencil aria-hidden />}
            aria-label="Edit sync rules"
            onClick={() => onEdit(STEP.rules)}
          >
            Edit
          </Button>
        }
      />
      <CardBody>
        <KeyValue
          items={[
            { label: 'Fields', value: directionSummary(mapping) },
            { label: 'Conflicts', value: inbound ? 'Not used' : 'Master per field wins' },
            { label: 'Outbound', value: inbound ? 'Off' : outbound ? 'On' : 'Off' },
          ]}
        />
      </CardBody>
    </Card>
  );
}
