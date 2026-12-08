import { beforeEach, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from '../scan/badge-flow-test-fixtures.ts';
import { approveHelpers } from './approve-test-fixtures.ts';
import { atCommit } from './staff-menu-test-fixtures.ts';

let f: FlowKit;
beforeEach(async () => {
  f = await flowKit();
  await setLimit(f.db, f.kit.org.id, 'scanning.selfCheckIn', 1);
});
const { kiosk, view, scan, refused } = approveHelpers(() => f);

const asAtCommit = () => ({ kit: f.kit }) as Parameters<typeof atCommit>[0];
const spent = async (grant: string | undefined) =>
  (
    await first<{ consumed_at: number | null }>(
      f.db,
      'SELECT consumed_at FROM scan_badge_challenges WHERE id = ?',
      [grant ?? ''],
    )
  )?.consumed_at;
const okScans = () => all(f.db, "SELECT id FROM scans WHERE outcome = 'ok' AND mode = 'live'");

async function sheet(k: Awaited<ReturnType<typeof kiosk>>) {
  const { read } = await f.person('482913');
  const r = await refused(k);
  const asked = await view(await scan(k, read.code, r.scanId));
  const s = await view(
    await f.post(k, '/kiosk/approve/pin', { grant: asked.approval?.grant, pin: '482913' }),
  );
  return s.approval?.grant;
}

describe('the approved admit commits only with its grant', () => {
  it('a grant that dies before the commit leaves the pass, gate and presence alone and records no ok', async () => {
    await f.policy('low');
    const k = await kiosk();
    const grant = await sheet(k);
    const pass = () => all(f.db, 'SELECT id, personalization FROM passes ORDER BY id');
    const gates = () => all(f.db, 'SELECT pass_id, last_scan_id, count FROM scan_gates ORDER BY 1');
    const presence = () => all(f.db, 'SELECT pass_id, state FROM scan_presence ORDER BY 1');
    const before = [await pass(), await gates(), await presence(), await okScans()];
    await atCommit(
      asAtCommit(),
      'UPDATE scan_badge_challenges SET consumed_at',
      async (db) => {
        await run(db, 'UPDATE scan_badge_challenges SET staff_auth_epoch = 999 WHERE id = ?', [
          grant ?? '',
        ]);
      },
      () => f.post(k, '/kiosk/approve', { grant }),
    );
    expect([await pass(), await gates(), await presence(), await okScans()]).toEqual(before);
  });

  it('a gate lost at the commit leaves the grant unspent', async () => {
    await f.policy('low');
    const k = await kiosk();
    const grant = await sheet(k);
    const tap = await atCommit(
      asAtCommit(),
      'UPDATE scan_badge_challenges SET consumed_at',
      async (db) => {
        await run(db, "UPDATE scan_presence SET last_scan_id = 'rival'");
      },
      () => f.post(k, '/kiosk/approve', { grant }),
    );
    expect((await view(tap)).screen).toBe('see_desk');
    expect(await spent(grant)).toBeNull();
  });
});
