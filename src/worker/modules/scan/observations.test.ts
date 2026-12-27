import { describe, expect, it } from 'vitest';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { expireHistory, HISTORY_MS } from '../people/repo-retention.ts';
import { reviewed } from './profile-checks-fixture.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

const terms = {
  use: 'ongoing',
  updates: 'follow_updates',
  history: 'permitted_names_and_portraits',
  outputs: ['full_name', 'portrait'],
  retention: 'Through expiry',
};
async function setup(history: string = terms.history) {
  const f = await fixture(true, true, { ...terms, history });
  const edit = () =>
    run(
      f.db,
      `UPDATE test_people SET profile_revision=profile_revision+1
    WHERE id=(SELECT test_person_id FROM subject_links l JOIN profile_relationships r ON r.subject_link_id=l.id WHERE r.id=?)`,
      [f.linked.relationshipId],
    );
  const count = () =>
    first(f.db, 'SELECT count(*) n FROM profile_observations WHERE org_id=? AND pass_id=?', [
      f.pass.orgId,
      f.pass.id,
    ]);
  await edit();
  const visit = await reviewed(f);
  async function open(siteId?: string) {
    const other = await f.device(siteId);
    const step = ProfilePreflightResultSchema.parse(
      await (await f.preflight(other.headers, { ...f.body, idempotencyKey: key() })).json(),
    );
    if (step.step !== 'wait') throw new Error(`preflight: ${step.step}`);
    const request = (operation: unknown) =>
      f.kit.post(other.headers, `/profile-checks/${step.attemptId}/view`, operation);
    const view = StaffProfileViewSchema.parse(await (await request({ operation: 'open' })).json());
    if (view.step !== 'display') throw new Error(`display: ${view.step}`);
    return { view, history: () => request({ operation: 'history', receiptId: view.receiptId }) };
  }
  return { ...visit, edit, count, open };
}

describe('private visit history', () => {
  it('expires the visit baseline and its dependent history without touching the current approval', async () => {
    const f = await setup();
    expect((await f.outcome()).status).toBe(200);
    expect((await f.act()).status).toBe(200);
    expect(await f.count()).toEqual({ n: 1 });
    const now = f.ctx.clock.now();
    await expireHistory(
      createJobContext(f.ctx.env, 'cron', { clock: { now: () => now + HISTORY_MS - 1 } }),
    );
    expect(await f.count()).toEqual({ n: 1 });
    await expireHistory(
      createJobContext(f.ctx.env, 'cron', { clock: { now: () => now + HISTORY_MS } }),
    );
    expect(await f.count()).toEqual({ n: 0 });
    expect(
      await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
    ).toEqual({ state: 'approved' });
  });
  it('never admits a past date of birth or a past value outside an ongoing request', () => {
    for (const changes of [
      { outputs: ['birth_date'], history: 'permitted_names', necessity: 'Verify date' },
      { outputs: ['full_name'], history: 'permitted_portraits' },
      { outputs: ['portrait'], history: 'permitted_names' },
      { updates: 'reauthorize' },
      { use: 'once' },
    ])
      expect(
        ProfileSharingPolicySchema.safeParse({ ...sharingPolicyFixture, ...terms, ...changes })
          .success,
      ).toBe(false);
  });
  it('registers only one winner, shows authorized changes to another reader here and gates the previous name on click', async () => {
    const f = await setup();
    expect((await f.outcome()).status).toBe(200);
    expect(await f.count()).toEqual({ n: 0 });
    expect(await (await f.act()).json()).toMatchObject({ kind: 'ok' });
    expect(await (await f.act()).json()).toMatchObject({ kind: 'ok', replay: true });
    expect(await f.count()).toEqual({ n: 1 });
    await f.edit();
    const other = await f.open(f.ctx.ids.id());
    expect(other.view).not.toHaveProperty('nameChanged');
    expect(other.view).not.toHaveProperty('earlierPortraits');
    expect(await (await other.history()).json()).toEqual({ step: 'desk' });
    const { view, history } = await f.open();
    expect(view).toMatchObject({ nameChanged: true, earlierPortraits: ['sample-1'] });
    expect(JSON.stringify(view)).not.toContain('Alex Sample');
    expect(await (await history()).json()).toEqual({
      step: 'history',
      receiptId: view.receiptId,
      previousName: 'Alex Sample',
    });
    expect(
      await first(f.db, 'SELECT count(*) n FROM profile_history_views WHERE view_id=?', [
        view.receiptId,
      ]),
    ).toEqual({ n: 1 });
    await f.decide('withdraw');
    expect(await (await history()).text()).not.toContain('Alex Sample');
  });
  it('does not move the baseline after failed admission or a changed profile', async () => {
    const f = await setup();
    expect((await f.outcome()).status).toBe(200);
    await f.edit();
    expect((await f.act()).status).toBe(409);
    expect(await f.count()).toEqual({ n: 0 });
    const { view, history } = await f.open();
    expect(view).not.toHaveProperty('nameChanged');
    expect(view).not.toHaveProperty('earlierPortraits');
    expect(await (await history()).json()).toEqual({ step: 'desk' });
  });
  it('withholds name history on a portrait-only grant', async () => {
    const f = await setup('permitted_portraits');
    expect((await f.outcome()).status).toBe(200);
    expect(await (await f.act()).json()).toMatchObject({ kind: 'ok' });
    await f.edit();
    const { view, history } = await f.open();
    expect(view.earlierPortraits).toEqual(['sample-1']);
    expect(view).not.toHaveProperty('nameChanged');
    expect(await (await history()).json()).toEqual({ step: 'desk' });
  });
});
