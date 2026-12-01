import type { z } from 'zod';
import type { ConnectorInfoSchema } from '@/shared/contracts/connections.ts';

type Connector = z.infer<typeof ConnectorInfoSchema>;

/** True when the connector declares no upstream write: every field is inbound. */
export const readOnly = (info: Connector | undefined): boolean =>
  !Object.values(info?.capabilities.write?.objects ?? {}).some((ops) => ops.length > 0);

/**
 * The Sync rules step. A read-only connector has one rule to show; the conflict summary and the
 * outbound toggle of a writing connector are the next package's, rendered here.
 */
export function SyncRulesStep({ info }: { info: Connector | undefined }) {
  if (!readOnly(info)) return null;
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <h3 className="text-sm font-medium text-fg-strong">Conflicts</h3>
      <p className="text-sm text-fg-muted">Not used. Every field is In.</p>
    </section>
  );
}
