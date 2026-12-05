import type { z } from 'zod';
import type { MappingEntrySchema } from '@/shared/contracts/connections.ts';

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
