import type { z } from 'zod';
import type { ConnectorInfoSchema } from '@/shared/contracts/connections.ts';

type Caps = z.infer<typeof ConnectorInfoSchema>['capabilities'];

/** Links and Conflicts exist where the connector reads upstream objects. */
export const readsObjects = (c: Caps): boolean =>
  c.poll || c.delta || c.import || c.snapshot || c.upload || Object.values(c.read).some(Boolean);

export const writesObjects = (c: Caps): boolean => Object.keys(c.write.objects).length > 0;

/** Which of the three sync tabs the connector declares. */
export function syncTabs(c: Caps | undefined) {
  if (!c) return { links: false, outbound: false, conflicts: false };
  return {
    links: readsObjects(c),
    outbound: writesObjects(c) || c.outbound.events.length > 0,
    conflicts: readsObjects(c) && writesObjects(c),
  };
}
