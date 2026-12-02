import { beforeEach, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { handleKioskLookupBackfill } from './jobs.ts';

const count = async (db: D1Database, orgId: string) =>
  (
    await first<{ n: number }>(
      db,
      'SELECT COUNT(*) n FROM scan_kiosk_lookup_keys WHERE org_id = ?',
      [orgId],
    )
  )?.n ?? 0;

describe('which templates are indexed', () => {
  let scan: ScanKit;
  let plain: Kit;
  beforeEach(async () => {
    scan = await setupScanKit();
    plain = await setupKit();
  });

  it('indexes a pass of a template with email or last name and phone', async () => {
    const templateId = await scan.scanTemplate('Gym', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    await scan.scanPass(templateId, { firstName: 'Anna' }, { holderEmail: 'anna@example.com' });
    expect(await count(scan.env.DB, scan.org.id)).toBeGreaterThan(0);
  });

  it('gives a pass of a template without the roles no keys, on write and on backfill', async () => {
    const pass = await plain.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    expect(await count(plain.ctx.env.DB, pass.orgId)).toBe(0);
    await handleKioskLookupBackfill(
      { kind: 'kiosk.lookup_backfill', orgId: pass.orgId, after: '' },
      jobCtxOf(plain),
    );
    expect(await count(plain.ctx.env.DB, pass.orgId)).toBe(0);
  });
});
