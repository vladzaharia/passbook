import { all, first } from '../../platform/db.ts';

/** What an org holds against each limit, counted the way the limit's own check counts it. */
export type OrgUsage = Record<
  | 'passes.live'
  | 'passes.test'
  | 'templates'
  | 'scanning.devices'
  | 'members'
  | 'api.keys'
  | 'webhooks.endpoints'
  | 'connections'
  | 'scanning.staff'
  | 'scanning.zones'
  | 'nfc.tags'
  | 'messages.rules'
  | 'members.developers'
  | 'identity.managed',
  number
>;

/** One read, a count per limit key. `now` ends the pending invitations and keys that have expired. */
export async function orgUsage(db: D1Database, orgId: string, now: number): Promise<OrgUsage> {
  const pass = (mode: string) =>
    `(SELECT COUNT(*) FROM passes p WHERE p.org_id = o.id AND p.mode = '${mode}'
      AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.test_data_quarantined = 0)`;
  const row = await first<Record<string, number>>(
    db,
    `SELECT
       ${pass('live')} AS live,
       ${pass('test')} AS test,
       (SELECT COUNT(*) FROM templates t WHERE t.org_id = o.id AND t.status <> 'deleted') AS templates,
       (SELECT COUNT(*) FROM scanners sc WHERE sc.org_id = o.id AND sc.revoked_at IS NULL) AS scanners,
       (SELECT COUNT(*) FROM org_memberships m WHERE m.org_id = o.id AND m.revoked_at IS NULL)
         + (SELECT COUNT(*) FROM org_invitations i WHERE i.org_id = o.id AND i.revoked_at IS NULL
             AND i.accepted_at IS NULL AND i.expires_at > ?) AS members,
       (SELECT COUNT(*) FROM api_keys k WHERE k.org_id = o.id AND k.revoked_at IS NULL
         AND (k.expires_at IS NULL OR k.expires_at > ?)
         AND NOT EXISTS (SELECT 1 FROM api_key_connections b WHERE b.key_id = k.id)) AS keys,
       (SELECT COUNT(*) FROM webhook_endpoints we WHERE we.org_id = o.id
         AND we.owner_connection_id IS NULL) AS endpoints,
       (SELECT COUNT(*) FROM connections cn WHERE cn.org_id = o.id) AS connections,
       (SELECT COUNT(*) FROM scan_staff st WHERE st.org_id = o.id AND st.disabled_at IS NULL AND st.practice = 0) AS staff,
       (SELECT COUNT(*) FROM scan_zones z WHERE z.org_id = o.id AND z.archived_at IS NULL) AS zones,
       (SELECT COUNT(*) FROM nfc_tags nt WHERE nt.org_id = o.id AND nt.status = 'active') AS tags,
       (SELECT COUNT(*) FROM message_rules r WHERE r.org_id = o.id AND r.mode = 'live' AND r.state = 'on') AS rules,
       (SELECT COUNT(*) FROM developer_sponsors ds WHERE ds.org_id = o.id AND ds.ended_at IS NULL)
         + (SELECT COUNT(*) FROM developer_invitations di WHERE di.org_id = o.id AND di.revoked_at IS NULL
             AND di.accepted_at IS NULL AND di.expires_at > ?) AS developers,
       (SELECT COUNT(*) FROM signing_identities si WHERE si.org_id = o.id AND si.provenance = 'managed') AS managed
     FROM orgs o WHERE o.id = ?`,
    [now, now, now, orgId],
  );
  const n = (key: string) => row?.[key] ?? 0;
  return {
    'passes.live': n('live'),
    'passes.test': n('test'),
    templates: n('templates'),
    'scanning.devices': n('scanners'),
    members: n('members'),
    'api.keys': n('keys'),
    'webhooks.endpoints': n('endpoints'),
    connections: n('connections'),
    'scanning.staff': n('staff'),
    'scanning.zones': n('zones'),
    'nfc.tags': n('tags'),
    'messages.rules': n('rules'),
    'members.developers': n('developers'),
    'identity.managed': n('managed'),
  };
}

/** The plan (preset id and label) of each org; an org with no features row is absent. */
export async function plansOf(
  db: D1Database,
  orgIds: string[],
): Promise<Map<string, { preset: string; label: string }>> {
  if (orgIds.length === 0) return new Map();
  const rows = await all<{ org_id: string; preset: string; label: string }>(
    db,
    `SELECT e.org_id, e.preset, m.label FROM org_entitlements e
       JOIN entitlement_preset_meta m ON m.preset = e.preset
      WHERE e.org_id IN (${orgIds.map(() => '?').join(',')})`,
    orgIds,
  );
  return new Map(rows.map((r) => [r.org_id, { preset: r.preset, label: r.label }]));
}
