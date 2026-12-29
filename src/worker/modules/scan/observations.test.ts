import { describe, expect, it } from 'vitest';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { expireHistory, HISTORY_MS } from '../people/repo-retention.ts';
import { updateProfileSample } from '../people/sample.ts';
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
async function setup(
  history: string = terms.history,
  durationSeconds = sharingPolicyFixture.durationSeconds,
) {
  const f = await fixture(true, true, { ...terms, history, durationSeconds }, undefined, {
    repeatCheckIn: true,
  });
  const location = async (key: string) => {
    const zone = f.ctx.ids.id();
    await run(
      f.db,
      'INSERT INTO scan_zones (id,org_id,key,name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
      [zone, f.pass.orgId, key, key, f.kit.clock.now(), f.kit.clock.now()],
    );
    return zone;
  };
  const north = await location('north');
  const south = await location('south');
  const assign = (session: string, zone: string) =>
    run(
      f.db,
      `UPDATE scanning_sessions SET settings=json_set(settings,'$.profileHistoryZoneId',?) WHERE id=? AND org_id=?`,
      [zone, session, f.pass.orgId],
    );
  await assign(f.sessionId, north);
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
  async function open(sessionId?: string, zone?: string) {
    const other = await f.device(sessionId);
    if (sessionId && zone) await assign(sessionId, zone);
    const operation = { ...f.body, idempotencyKey: key() };
    const step = ProfilePreflightResultSchema.parse(
      await (await f.preflight(other.headers, operation)).json(),
    );
    if (step.step !== 'wait') throw new Error(`preflight: ${step.step}`);
    const request = (operation: unknown) =>
      f.kit.post(other.headers, `/profile-checks/${step.attemptId}/view`, operation);
    const view = StaffProfileViewSchema.parse(await (await request({ operation: 'open' })).json());
    if (view.step !== 'display') throw new Error(`display: ${view.step}`);
    return {
      view,
      admit: async () => {
        const match = await f.kit.post(other.headers, `/profile-checks/${step.attemptId}/outcome`, {
          idempotencyKey: key(),
          receiptId: view.receiptId,
          outcome: 'matched',
        });
        expect(match.status).toBe(200);
        return f.kit.post(other.headers, '/actions', {
          ...operation,
          continuation: step.attemptId,
          clientTs: f.kit.clock.now(),
        });
      },
      history: () => request({ operation: 'history', receiptId: view.receiptId }),
      refresh: () => request({ operation: 'refresh', receiptId: view.receiptId }),
      path: `/profile-checks/${step.attemptId}/view`,
    };
  }
  return { ...visit, edit, count, open, assign, north, south };
}

describe('private visit history', () => {
  it('renders the latest portrait independently on two authorized readers before projection while refusing a third', async () => {
    const f = await setup();
    const one = await f.open();
    const two = await f.open();
    const other = await f.device();
    const { headers } = other;
    await Promise.all(
      [one, two].map(async ({ view, path }) => {
        expect(view.outputs).toContainEqual({ output: 'portrait', version: 'sample-1' });
        const refused = await f.kit.post(headers, path, {
          operation: 'refresh',
          receiptId: view.receiptId,
        });
        expect(refused.status).toBe(200);
        expect(await refused.json()).toEqual({ step: 'desk' });
      }),
    );
    for (const sampleRevision of [1, 2]) {
      await updateProfileSample(f.ctx, f.owner.principal, f.request.id, {
        expectedUserId: f.owner.owner.id,
        expectedRevision: 2,
        sampleRevision,
      });
    }
    for (const { view, refresh } of [one, two]) {
      const response = await refresh();
      expect(response.status).toBe(200);
      const result = StaffProfileViewSchema.parse(await response.json());
      expect(result).toMatchObject({ step: 'display', expiresAt: view.expiresAt });
      if (result.step !== 'display') throw new Error('No active display');
      expect(result.outputs).toContainEqual({ output: 'portrait', version: 'sample-3' });
      expect(result.receiptId).not.toBe(view.receiptId);
      expect(result).not.toHaveProperty('earlierPortraits');
      expect(await (await refresh()).text()).not.toMatch(/sample-|Alex/);
    }
    expect(await f.count()).toEqual({ n: 0 });
  });
  it.each([29, 30, 31])(
    'limits staff comparisons at day %i independently of receipt retention',
    async (days) => {
      const f = await setup(terms.history, 60 * 86_400);
      expect((await f.outcome()).status).toBe(200);
      expect((await f.act()).status).toBe(200);
      await f.edit();
      f.kit.clock.advance(days * 86_400_000);
      const { view, history } = await f.open();
      expect(view.outputs).toContainEqual({ output: 'portrait', version: 'sample-2' });
      if (days < 30) {
        expect(view).toMatchObject({ nameChanged: true, earlierPortraits: ['sample-1'] });
        expect(await (await history()).json()).toMatchObject({ step: 'history' });
      } else {
        expect(view).not.toHaveProperty('nameChanged');
        expect(view).not.toHaveProperty('earlierPortraits');
        expect(await (await history()).json()).toEqual({ step: 'desk' });
      }
      expect(await f.count()).toEqual({ n: 1 });
    },
  );
  it('purges the retained visit receipt and its dependent history without touching the current approval', async () => {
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
  it('marks a restored sample name without disclosing edits between approved visits', async () => {
    const f = await setup('permitted_names');
    expect((await f.outcome()).status).toBe(200);
    expect((await f.act()).status).toBe(200);
    await f.edit();
    await f.edit();
    const { view, history } = await f.open();
    expect(view.outputs).toContainEqual({ output: 'full_name', value: 'Alex Sample' });
    expect(view.nameChanged).toBe(true);
    expect(view).not.toHaveProperty('earlierPortraits');
    expect(JSON.stringify(view)).not.toContain('Alex Example');
    expect(await (await history()).json()).toEqual({
      step: 'history',
      receiptId: view.receiptId,
      previousName: 'Alex Sample',
    });
  });

  it('clears the changed name after a successful visit and retains separately permitted photos', async () => {
    const f = await setup();
    expect((await f.outcome()).status).toBe(200);
    expect(await (await f.act()).json()).toMatchObject({ kind: 'ok' });
    await f.edit();
    const second = await f.open();
    expect(second.view.nameChanged).toBe(true);
    expect(await (await second.admit()).json()).toMatchObject({ kind: 'ok' });
    expect(await f.count()).toEqual({ n: 2 });
    const third = await f.open();
    expect(third.view).not.toHaveProperty('nameChanged');
    expect(third.view.earlierPortraits).toEqual(['sample-1']);
    expect(await (await third.history()).json()).toEqual({ step: 'desk' });
  });

  it('shares only the selected location across sessions without moving old visits when a reader moves', async () => {
    const f = await setup();
    expect((await f.outcome()).status).toBe(200);
    expect((await f.act()).status).toBe(200);
    await f.edit();
    await f.assign(f.sessionId, f.south);
    const moved = await f.open();
    expect(moved.view).not.toHaveProperty('nameChanged');
    expect(moved.view).not.toHaveProperty('earlierPortraits');
    expect(await (await moved.history()).json()).toEqual({ step: 'desk' });
    const entrance = f.ctx.ids.id();
    const other = await f.open(entrance, f.north);
    expect(other.view).toMatchObject({ nameChanged: true, earlierPortraits: ['sample-1'] });
    expect(await (await other.history()).json()).toMatchObject({
      step: 'history',
      previousName: 'Alex Sample',
    });
    await f.assign(entrance, f.south);
    expect(await (await other.history()).text()).not.toContain('Alex Sample');
  });

  it('stops comparisons when an approved location is archived, including a pending name click', async () => {
    const f = await setup();
    expect((await f.outcome()).status).toBe(200);
    expect((await f.act()).status).toBe(200);
    await f.edit();
    const open = await f.open();
    expect(open.view).toHaveProperty('nameChanged', true);
    await run(f.db, 'UPDATE scan_zones SET archived_at=? WHERE id=?', [f.kit.clock.now(), f.north]);
    expect(await (await open.history()).text()).not.toContain('Alex Sample');
    const later = await f.open();
    expect(later.view).not.toHaveProperty('earlierPortraits');
    expect(later.view).not.toHaveProperty('nameChanged');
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
