import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { connectorItem, requireConnectorEntitled } from './entitlement.ts';
import type { ConnectionRow } from './repo.ts';
import type { UpdateInput } from './service-shared.ts';
import type { requireConnector } from './validate.ts';

export const storedConfig = (def: ReturnType<typeof requireConnector>, conn: ConnectionRow) =>
  def.configSchema.parse(
    conn.connectorVersion !== def.version && def.migrate
      ? def.migrate(conn.connectorVersion, conn.config)
      : conn.config,
  );

export const originsOf = (urls: string[]) => new Set(urls.map((u) => new URL(u).origin));

/** A stored credential is bound to the origins it was entered for; a new origin needs a new credential. */
export function assertCredentialOrigin(
  def: ReturnType<typeof requireConnector>,
  conn: ConnectionRow,
  next: Record<string, unknown>,
  secrets: UpdateInput['secrets'],
): void {
  if (!conn.credentialId || !def.urls) return;
  if (secrets !== undefined && Object.keys(secrets).length > 0) return;
  const known = originsOf(def.urls(storedConfig(def, conn) as never));
  const moved = [...originsOf(def.urls(next as never))].some((o) => !known.has(o));
  if (moved) {
    throw new ValidationError('Enter the credential again to use a new host.', [
      { path: 'secrets', message: 'Required when the host changes.' },
    ]);
  }
}

/** A connection the plan no longer includes keeps running and stays editable, but may not move to a new origin. */
export async function assertOriginMoveEntitled(
  sctx: ServiceContext,
  def: ReturnType<typeof requireConnector>,
  conn: ConnectionRow,
  next: Record<string, unknown>,
): Promise<void> {
  if (!def.egress) return;
  const known = new Set(def.egress(storedConfig(def, conn) as never));
  if (def.egress(next as never).every((o) => known.has(o))) return;
  await requireConnectorEntitled(sctx, conn.orgId, connectorItem(def.type, next));
}
