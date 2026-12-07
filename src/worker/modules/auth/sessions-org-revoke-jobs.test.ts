import { beforeEach, describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { revokeOrgSsoSessions } from './sessions.ts';

let kit: ScanKit;
let userId: string;
let scannerId: string;
let scannerId2: string;

beforeEach(async () => {
  kit = await setupScanKit();
  userId = (await makeUser(kit.fx)).id;
  scannerId = (await kit.scanner()).id;
  scannerId2 = (await kit.scanner()).id;
  for (const id of [scannerId, scannerId2]) {
    await run(
      kit.env.DB,
      `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at)
       SELECT 'ss-' || id, org_id, mode, 'Door', 'active', settings, time_zone, 1, 1 FROM scanners WHERE id = ?`,
      [id],
    );
    await run(
      kit.env.DB,
      `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, staff_user_id)
       SELECT id, 'ss-' || id, org_id, mode, ? FROM scanners WHERE id = ?`,
      [userId, id],
    );
  }
});

const addJob = async (name: string, scanner = scannerId) => {
  const id = `${name}-${crypto.randomUUID()}`;
  await run(
    kit.env.DB,
    `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
       creator_epoch, binding, lock, target_count, created_at)
     SELECT ?, org_id, mode, 'spares', 'pending', id, 'user', 'u', '', '{}', NULL, 'none', 1, 0 FROM scanners WHERE id = ?`,
    [id, scanner],
  );
  return id;
};
const job = (id: string) =>
  first<{ state: string; error_code: string | null }>(
    kit.env.DB,
    'SELECT state, error_code FROM nfc_tag_jobs WHERE id = ?',
    [id],
  );

describe('revokeOrgSsoSessions and live tag jobs', () => {
  it('cancels every live job of the staff-link scanners in the batch, with audit rows', async () => {
    await makeSession(kit.fx, { userId, amr: 'org_sso', scopeOrg: kit.org.id });
    const ids = [await addJob('tj-a'), await addJob('tj-b', scannerId2)];
    await revokeOrgSsoSessions(createServiceContext(kit.env), userId, kit.org.id);
    for (const id of ids)
      expect(await job(id)).toEqual({ state: 'cancelled', error_code: 'DEVICE_REVOKED' });
    const audits = await all(
      kit.env.DB,
      `SELECT 1 FROM audit_log WHERE action = 'tag.job.cancelled' AND target_id IN (?, ?)`,
      ids,
    );
    expect(audits).toHaveLength(2);
    const sc = await first<{ revoked_at: number | null }>(
      kit.env.DB,
      'SELECT revoked_at FROM scanners WHERE id = ?',
      [scannerId],
    );
    expect(sc?.revoked_at).not.toBeNull();
  });

  it('leaves another org user jobs alone', async () => {
    const id = await addJob('tj-a');
    const other = (await makeUser(kit.fx)).id;
    await revokeOrgSsoSessions(createServiceContext(kit.env), other, kit.org.id);
    expect((await job(id))?.state).toBe('pending');
  });
});
