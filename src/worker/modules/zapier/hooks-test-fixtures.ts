import { first, run } from '../../platform/db.ts';
import { type Api, setupApi } from '../webhooks/api-test-fixtures.ts';
import { type Net, stubNet } from '../webhooks/deliver-test-fixtures.ts';

export const HOOKS = '/api/v1/zapier/hooks';
export const hookUrl = (n: number) => `https://hooks.zapier.com/hooks/standard/4242/n${n}/`;

export interface World {
  api: Api;
  net: Net;
  orgId: string;
}

/** Northwind Climbing: the rig's org, with Zapier in its plan, and the stubbed network. */
export async function setupWorld(): Promise<World> {
  const api = await setupApi();
  const orgId = api.rig.orgId;
  await run(api.rig.db, "UPDATE orgs SET name = 'Northwind Climbing' WHERE id = ?", [orgId]);
  return { api, net: stubNet(), orgId };
}

let seq = 0;
/** A Zapier connection of the org, as the connection create makes it (the create is not under test here). */
export async function connection(api: Api, orgId: string, type = 'zapier'): Promise<string> {
  const id = `zap-conn-${++seq}`;
  const now = api.rig.kit.clock.now();
  await run(
    api.rig.db,
    `INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at)
     VALUES (?, ?, ?, 'Zaps', ?, ?)`,
    [id, orgId, type, now, now],
  );
  return id;
}

/** The key a connection's hooks are made with, minted by an org admin in the mode of `admin`. */
export async function mintKey(
  api: Api,
  connectionId: string,
  admin: Record<string, string>,
): Promise<{ id: string; headers: Record<string, string> }> {
  const res = await api.call(
    'POST',
    `/api/v1/connections/${connectionId}/zapier-key`,
    undefined,
    admin,
  );
  if (res.status !== 201) throw new Error(`mint failed ${res.status} ${res.text}`);
  return { id: res.json.id, headers: { authorization: `Bearer ${res.json.secret}` } };
}

export const subscribe = (
  api: Api,
  headers: Record<string, string>,
  n = 1,
  event = 'pass.issued',
) => api.call('POST', HOOKS, { hookUrl: hookUrl(n), event }, headers);

export const hookRow = (db: D1Database, id: string) =>
  first<{
    status: string;
    mode: string;
    org_id: string;
    disabled_reason: string | null;
    owner_connection_id: string | null;
  }>(
    db,
    'SELECT status, mode, org_id, disabled_reason, owner_connection_id FROM webhook_endpoints WHERE id = ?',
    [id],
  );
