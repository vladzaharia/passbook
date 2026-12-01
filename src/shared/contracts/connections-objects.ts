import { z } from 'zod';

/** One thing a connector can sync, as the wizard's Objects step lists it. */
export const ConnectorObjectSchema = z.object({
  /** Stable key; the value of `objects` on a connection. */
  key: z.string().min(1).max(64),
  label: z.string(),
  /** Always synced: a connection includes it whether or not it is asked for. */
  required: z.boolean(),
  /** The upstream permission the object needs (for example "Read orders"); null when it needs none. */
  scope: z.string().nullable(),
});
export type ConnectorObject = z.infer<typeof ConnectorObjectSchema>;

export const ConnectorObjectListSchema = z.object({ items: z.array(ConnectorObjectSchema) });

/** Object keys of a connection. On create, left out means the required objects and the sender's own. */
export const ConnectionObjectKeysSchema = z.array(z.string().min(1).max(64)).max(50);
