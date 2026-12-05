import { first, run } from '../../platform/db.ts';

/** Whether the instance's last Google write carried a rotating barcode. */
export async function getRollingEmitted(
  db: D1Database,
  p: { orgId: string; instanceId: string },
): Promise<boolean> {
  const r = await first<{ n: number }>(
    db,
    'SELECT 1 AS n FROM wallet_provider_instances WHERE id = ? AND org_id = ? AND rolling_emitted = 1',
    [p.instanceId, p.orgId],
  );
  return r !== null;
}

export async function setRollingEmitted(
  db: D1Database,
  p: { orgId: string; instanceId: string; on: boolean },
): Promise<void> {
  await run(
    db,
    'UPDATE wallet_provider_instances SET rolling_emitted = ? WHERE id = ? AND org_id = ?',
    [p.on ? 1 : 0, p.instanceId, p.orgId],
  );
}

/** `r:<interval>:<seed time>` of the pass's rolling seed, or null when the pass does not roll. */
export async function rollingFingerprint(
  db: D1Database,
  p: { orgId: string; passId: string },
): Promise<string | null> {
  const r = await first<{ interval_s: number; at: number }>(
    db,
    'SELECT interval_s, COALESCE(rotated_at, created_at) AS at FROM pass_rolling WHERE pass_id = ? AND org_id = ?',
    [p.passId, p.orgId],
  );
  return r ? `r:${r.interval_s}:${r.at}` : null;
}
