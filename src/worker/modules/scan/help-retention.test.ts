import { beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { DAY } from '../retention/policy.ts';
import { kit, makeHelpSession, setupActionFixture } from './help-raise-test-fixtures.ts';
import { dailyScans } from './jobs.ts';
import { insertHelp } from './repo-help.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);

async function help(
  s: Awaited<ReturnType<typeof makeHelpSession>>,
  mode: 'live' | 'test',
  state: string,
  ageDays: number,
) {
  const id = kit.fx.ids.id();
  const at = kit.clock.now() - ageDays * DAY;
  await insertHelp(kit.env.DB, {
    id,
    orgId: kit.org.id,
    mode,
    sessionId: s.sessionId,
    zoneId: null,
    requesterScannerId: s.first.id,
    requesterStaffId: null,
    requesterRole: null,
    kind: 'help',
    topic: 'scanner_help',
    needs: 'desk',
    requestHash: null,
    passId: null,
    templateId: null,
    scanId: null,
    reasonCode: null,
    actionId: null,
    actionKind: null,
    amount: null,
    max: null,
    raisedAt: at,
    expiresAt: at + 60_000,
    idempotencyKey: key(),
  });
  await run(kit.env.DB, 'UPDATE scan_help_requests SET state = ? WHERE id = ?', [state, id]);
  return id;
}
const present = async (id: string) =>
  (await all(kit.env.DB, 'SELECT 1 FROM scan_help_requests WHERE id = ?', [id])).length === 1;

describe('help request retention', () => {
  it('the daily job purges answered requests past the window, live and test, never an open one', async () => {
    const live = await makeHelpSession();
    const test = await makeHelpSession({ mode: 'test' });
    const oldLive = await help(live, 'live', 'expired', 4000);
    const freshLive = await help(live, 'live', 'expired', 1);
    const openLive = await help(live, 'live', 'open', 4000);
    const oldTest = await help(test, 'test', 'approved', 4000);
    const openTest = await help(test, 'test', 'claimed', 4000);
    await dailyScans(kit.ctx);
    expect(await present(oldLive)).toBe(false);
    expect(await present(oldTest)).toBe(false);
    expect(await present(freshLive)).toBe(true);
    expect(await present(openLive)).toBe(true);
    expect(await present(openTest)).toBe(true);
  });
});
