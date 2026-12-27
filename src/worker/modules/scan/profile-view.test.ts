import { describe, expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first, run } from '../../platform/db.ts';
import { TEST_CIVIL } from '../people/claims.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

async function prepared(changes: Record<string, unknown> = {}, staffed = true) {
  const f = await fixture(true, staffed, changes);
  const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
  if (step.step !== 'review') throw new Error('Missing review');
  const attempt = step.request.attemptId;
  await f.decide('accept');
  const post = (operation: unknown, headers = f.scanner.headers, id = attempt) =>
    f.kit.post(headers, `/profile-checks/${id}/view`, operation);
  const display = async (op: unknown = { operation: 'open' }) => {
    const res = await post(op);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const data = StaffProfileViewSchema.parse(await res.json());
    if (data.step !== 'display') throw new Error(`View refused: ${data.step}`);
    return data;
  };
  const count = () =>
    first<{ n: number }>(
      f.db,
      'SELECT count(*) AS n FROM profile_access_events WHERE org_id=? AND pass_id=?',
      [f.pass.orgId, f.pass.id],
    );
  const edit = () =>
    run(
      f.db,
      `UPDATE test_people SET profile_revision=profile_revision+1 WHERE id=(
 SELECT l.test_person_id FROM subject_links l JOIN profile_relationships r ON r.subject_link_id=l.id WHERE r.id=?)`,
      [f.linked.relationshipId],
    );
  const confirm = (receiptId: string) =>
    f.kit.post(f.scanner.headers, `/profile-checks/${attempt}/outcome`, {
      receiptId,
      idempotencyKey: key(),
      outcome: 'matched',
    });
  return { ...f, attempt, post, display, count, edit, confirm };
}

describe('private staff view', () => {
  it('discloses just the selected result, once, over two devices and a lost response', async () => {
    const f = await prepared({
      outputs: ['city', 'age_threshold'],
      datePolicy: TEST_CIVIL,
      ageThreshold: 18,
    });
    const second = await f.device();
    const other = ProfilePreflightResultSchema.parse(
      await (await f.preflight(second.headers)).json(),
    );
    if (other.step !== 'wait') throw new Error('Expected a separate waiting device');
    const open = { operation: 'open' };
    expect(await (await f.post(open, second.headers)).json()).toEqual({ step: 'desk' });
    const data = await f.display();
    expect(data.outputs).toEqual([
      { output: 'city', value: 'Seattle' },
      { output: 'age_threshold', threshold: 18, value: true },
    ]);
    const text = JSON.stringify(data);
    for (const value of [
      '1996',
      'Example Street',
      f.pass.id,
      f.request.id,
      f.linked.relationshipId,
    ])
      expect(text).not.toContain(value);
    expect(await (await f.post(open)).json()).toEqual({ step: 'viewed' });
    const losing = await f.post(open, second.headers, other.attemptId);
    expect([403, 409]).toContain(losing.status);
    expect(await losing.text()).not.toContain('Seattle');
    expect(await f.count()).toEqual({ n: 1 });
  });
  it('returns an age band and a city without the date, exact age or address', async () => {
    const f = await prepared({ outputs: ['age_range', 'city'], datePolicy: TEST_CIVIL });
    const data = await f.display();
    expect(data.outputs).toEqual([
      { output: 'age_range', value: '25_34' },
      { output: 'city', value: 'Seattle' },
    ]);
    expect(JSON.stringify(data)).not.toMatch(/1996|Example Street|postalCode|birth_date|"age"/);
  });
  it('issues one display in a race and never includes values in a replay', async () => {
    const f = await prepared();
    const replies = await Promise.all([
      f.post({ operation: 'open' }),
      f.post({ operation: 'open' }),
    ]);
    const values = await Promise.all(
      replies.map((response) => response.json() as Promise<{ step: string }>),
    );
    expect(values.filter((v) => v.step === 'display')).toHaveLength(1);
    expect(JSON.stringify(values.filter((v) => v.step !== 'display'))).not.toContain('Alex');
    expect(await f.count()).toEqual({ n: 1 });
  });
  it('requires named staff, the configured audience and a current approval', async () => {
    const noStaff = await prepared({}, false);
    expect((await noStaff.post({ operation: 'open' })).status).toBe(403);
    const other = await prepared({ audienceId: 'session/elsewhere' });
    expect(await (await other.post({ operation: 'open' })).json()).toEqual({ step: 'desk' });
    const f = await prepared();
    await f.decide('withdraw');
    expect(await (await f.post({ operation: 'open' })).json()).toEqual({ step: 'desk' });
    for (const target of [f, other, noStaff]) expect(await target.count()).toEqual({ n: 0 });
  });
  it('requires the latest observation when continuing permission follows an edit and does not renew the deadline', async () => {
    const f = await prepared({ use: 'ongoing', updates: 'follow_updates' });
    const initial = await f.display();
    const refresh = { operation: 'refresh', receiptId: initial.receiptId };
    expect(await (await f.post(refresh)).json()).toEqual({ step: 'unchanged' });
    await f.edit();
    expect((await f.confirm(initial.receiptId)).status).toBe(409);
    const fresh = await f.display(refresh);
    expect(fresh.outputs).toEqual([{ output: 'full_name', value: 'Alex Sample' }]);
    expect(fresh.receiptId).not.toBe(initial.receiptId);
    expect(fresh.expiresAt).toBe(initial.expiresAt);
    expect((await f.confirm(initial.receiptId)).status).toBe(409);
    expect((await f.confirm(fresh.receiptId)).status).toBe(200);
    expect(await f.count()).toEqual({ n: 2 });
  });
  it('withholds changed fields without follow permission and clears an expired viewer', async () => {
    const f = await prepared({ use: 'ongoing' });
    const view = await f.display();
    await f.edit();
    expect(
      await (await f.post({ operation: 'refresh', receiptId: view.receiptId })).text(),
    ).not.toContain('Sample');
    expect(await f.count()).toEqual({ n: 1 });
    f.kit.clock.advance(15001);
    expect(
      await (await f.post({ operation: 'refresh', receiptId: view.receiptId })).json(),
    ).toEqual({ step: 'desk' });
  });
});
