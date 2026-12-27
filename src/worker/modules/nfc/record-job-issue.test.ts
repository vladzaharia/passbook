import { expect, it, vi } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { keysetFixture } from './keysets-test-fixtures.ts';
import { catalogFixture } from './record-catalog-test-fixtures.ts';
import { readyIssue } from './record-issue-test-fixtures.ts';
import { prepareCompactJob } from './record-write-test-fixtures.ts';
import { currentTagJob, shownTagJob } from './tag-job-device.ts';
import { ringTagJob } from './tag-job-ring.ts';

vi.mock('./tag-job-ring.ts', () => ({ ringTagJob: vi.fn(async () => 1) }));

async function setup() {
  const f = await keysetFixture();
  const { issuer, signed } = catalogFixture(f);
  const i = await issuer();
  const data = await readyIssue(f, i, signed);
  const actor = await prepareCompactJob(f, data);
  const sign = vi.fn(data.custody.sign);
  const post = (request: object = data.req, headers = i.admin.headers) =>
    i.post('/issue', request, headers);
  return { ...data, f, i, actor, sign, post };
}

it('uses private signing only for the same administrator’s current Test job, returning a reference once', async () => {
  const t = await setup();
  const { env } = t.f.kit;
  expect((await t.post()).status).toBe(403);
  env.RECORD_ISSUER = { sign: t.sign };
  const denied = await t.post(t.req, t.i.second.headers);
  expect(denied.status).toBe(409);
  expect((await t.post(t.req, {})).status).toBe(401);
  const scanner = await makeScanner(t.f.kit.fx, { orgId: t.admin.orgId, mode: 'test' });
  expect((await t.post(t.req, scanner.headers)).status).toBe(401);
  const operator = await t.f.member(t.admin.orgId, ['pass_operator'], t.ctx.clock.now());
  expect((await t.post(t.req, operator.headers)).status).toBe(403);
  expect(
    (await t.f.call(t.i.admin.headers, 'POST', '/record-catalogs/issue', t.req, 'live')).status,
  ).toBe(403);
  expect(t.sign).not.toHaveBeenCalled();
  const { job: early } = await currentTagJob(t.ctx, t.actor);
  expect(early).toMatchObject({ id: t.req.jobId, state: 'pending', kind: 'write' });
  expect(early?.compact).toBeUndefined();
  expect(ringTagJob).not.toHaveBeenCalled();
  const response = await t.post();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const result = await response.json<{ recordId: string }>();
  expect(result).toEqual({ recordId: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect(t.sign).toHaveBeenCalledOnce();
  expect(ringTagJob).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    { orgId: t.admin.orgId, mode: 'test', scannerId: t.actor.actor.id },
    { id: t.req.jobId, expiresAt: early?.expiresAt },
  );
  expect((await currentTagJob(t.ctx, t.actor)).job).toMatchObject({
    compact: true,
    state: 'pending',
  });
  const job = await shownTagJob(t.ctx, t.actor, t.req.jobId);
  expect(job.compact).toBe(true);
  expect(await (await t.post()).json()).toEqual(result);
  expect(t.sign).toHaveBeenCalledOnce();
  expect(
    (
      await t.post({
        ...t.req,
        layout: { chip: 'ntag215', linkBytes: 45, preservedBytes: 0, availableBytes: 496 },
      })
    ).status,
  ).toBe(409);
  expect(t.sign).toHaveBeenCalledOnce();
});

it('does not reserve or sign a malformed, mismatched, stale or unauthorized image', async () => {
  const t = await setup();
  const { env } = t.f.kit;
  env.RECORD_ISSUER = { sign: t.sign };
  for (const input of [
    { ...t.req, step: 2 },
    { ...t.req, signerRef: 'external' },
    { ...t.req, layout: { ...t.req.layout, availableBytes: 145 } },
    { ...t.req, scope: { ...t.req.scope, profile: 'sun' } },
    { ...t.req, scope: { ...t.req.scope, mode: 'live' } },
    { ...t.req, subjects: [] },
    { ...t.req, subjects: [...t.req.subjects, ...t.req.subjects] },
    { ...t.req, uid: '08aabbccddeeff' },
  ])
    expect((await t.post(input)).status).toBe(422);
  const changedUid = await t.post({ ...t.req, uid: '04aabbccdddddd' });
  expect(changedUid.status).toBe(409);
  expect(await changedUid.text()).not.toContain('04aabbccdddddd');
  expect((await t.post({ ...t.req, jobId: t.ctx.ids.id() })).status).toBe(409);
  t.f.kit.clock.advance(90_000);
  expect((await t.post()).status).toBe(409);
  expect(t.sign).not.toHaveBeenCalled();
  expect(
    await first(env.DB, 'SELECT id FROM tag_record_issues WHERE job_id=?', [t.req.jobId]),
  ).toBeNull();
});

it('quarantines a signing result if the job ends during custody, without repeating the request', async () => {
  const t = await setup();
  const { env } = t.f.kit;
  env.RECORD_ISSUER = {
    sign: async (input) => {
      const sig = await t.sign(input);
      await run(env.DB, 'UPDATE nfc_tag_jobs SET state=?,ended_at=? WHERE id=?', [
        'cancelled',
        t.ctx.clock.now(),
        t.req.jobId,
      ]);
      return sig;
    },
  };
  const result = await t.post();
  expect(result.status).toBe(409);
  expect(await result.text()).not.toContain(t.req.uid);
  expect((await t.post()).status).toBe(409);
  expect(t.sign).toHaveBeenCalledOnce();
  expect(
    await first(env.DB, 'SELECT state,signature FROM tag_record_issues WHERE job_id=?', [
      t.req.jobId,
    ]),
  ).toEqual({ state: 'revoked', signature: null });
});
