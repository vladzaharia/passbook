import { describe, expect, it } from 'vitest';
import { ScanSessionSchema } from '../../../shared/contracts/scan-session.ts';
import { run } from '../../platform/db.ts';
import { activityFixture, attach } from './repo-session-activity-authority-test-fixtures.ts';

async function sessionOf(f: Awaited<ReturnType<typeof activityFixture>>) {
  const res = await f.request('/scan/session', f.scanner.headers);
  expect(res.status).toBe(200);
  return ScanSessionSchema.parse(await res.json());
}

const asOperator = (f: Awaited<ReturnType<typeof activityFixture>>) =>
  run(f.kit.env.DB, "UPDATE scanning_devices SET effective_surface='operator' WHERE scanner_id=?", [
    f.scanner.id,
  ]);

describe('session linked Scanners', () => {
  it('lists the Scanner screens of an Operator session', async () => {
    const f = await activityFixture({ role: 'desk' });
    const mate = await f.kit.scanner();
    await attach(f.kit, mate, f.sessionId);
    await asOperator(f);
    expect((await sessionOf(f)).linked).toEqual([
      { id: mate.id, name: expect.any(String), role: 'scanner' },
    ]);
  });

  it('is absent without a link', async () => {
    const f = await activityFixture({ role: 'desk' });
    await asOperator(f);
    expect((await sessionOf(f)).linked).toBeUndefined();
  });

  it('is absent on a Scanner, even with a mate in the session', async () => {
    const f = await activityFixture({ role: 'desk' });
    const mate = await f.kit.scanner();
    await attach(f.kit, mate, f.sessionId);
    expect((await sessionOf(f)).linked).toBeUndefined();
  });
});
