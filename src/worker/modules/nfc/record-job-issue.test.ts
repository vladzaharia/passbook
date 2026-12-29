import { expect, it, vi } from 'vitest';
import { makeScanner, makeSession } from '../../../../test/helpers/index.ts';
import { issuer } from '../../../../workers/record-issuer/src/issuer.ts';
import { first, run } from '../../platform/db.ts';
import { toBase64Url } from '../../platform/ids.ts';
import { resolveSession } from '../auth/sessions.ts';
import { changeOrgMemberRoles } from '../orgs/membership-replace.ts';
import { keysetFixture } from './keysets-test-fixtures.ts';
import { approvedSnapshot } from './record-catalog.ts';
import { catalogFixture } from './record-catalog-test-fixtures.ts';
import { readyIssue } from './record-issue-test-fixtures.ts';
import { compactWrite, prepareCompactJob } from './record-write-test-fixtures.ts';
import { currentTagJob, shownTagJob } from './tag-job-device.ts';
import { ringTagJob } from './tag-job-ring.ts';
import { startJobTag } from './tag-job-start.ts';

vi.mock('./tag-job-ring.ts', () => ({ ringTagJob: vi.fn(async () => 1) }));

async function setup(daily = true) {
  const f = await keysetFixture();
  const { issuer, signed, renew } = catalogFixture(f);
  const i = await issuer();
  const data = await readyIssue(f, i, signed, daily);
  const actor = await prepareCompactJob(f, data);
  const sign = vi.fn(data.custody.sign);
  const post = (request: object = data.req, headers = i.admin.headers) =>
    i.post('/issue', request, headers);
  return { ...data, f, i, actor, sign, post, renew };
}

it('rejects a once-only pass before creating a compact job and rechecks before signing', async () => {
  const t = await setup(false);
  const { env } = t.f.kit;
  env.RECORD_ISSUER = { ready: async () => true, sign: t.sign };
  const create = await t.f.call(
    t.i.admin.headers,
    'POST',
    '/tag-jobs',
    {
      kind: 'write',
      deviceId: t.ctx.ids.id(),
      binding: 'pass',
      passId: t.pass.id,
      compact: true,
    },
    'test',
  );
  expect(create.status).toBe(422);
  expect(await create.json()).toMatchObject({
    code: 'VALIDATION',
    detail: expect.stringContaining('daily check-in'),
  });
  // The fixture also holds an existing job. It must fail independently of the create check.
  const sign = await t.post();
  expect(sign.status).toBe(422);
  expect(t.sign).not.toHaveBeenCalled();
  expect(ringTagJob).not.toHaveBeenCalled();
  expect(
    await first(env.DB, 'SELECT id FROM tag_record_issues WHERE job_id=?', [t.req.jobId]),
  ).toBeNull();
});

it('uses private signing only for the same administrator’s current Test job, returning a reference once', async () => {
  const t = await setup();
  const { env } = t.f.kit;
  expect((await t.post()).status).toBe(403);
  env.RECORD_ISSUER = { ready: async () => true, sign: t.sign };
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
  expect(await currentTagJob(t.ctx, t.actor)).toEqual({ job: null });
  await expect(shownTagJob(t.ctx, t.actor, t.req.jobId)).rejects.toThrow();
  const early = await first<{ created_at: number }>(
    env.DB,
    'SELECT created_at FROM nfc_tag_jobs WHERE id=?',
    [t.req.jobId],
  );
  if (!early) throw new Error('Missing pending job.');
  const read = {
    uid: t.req.uid,
    tech: 'a',
    type: 'type2',
    source: 'native',
    chip: 'NTAG 213',
  } as const;
  for (const compact of [undefined, true] as const)
    await expect(
      startJobTag(t.ctx, t.actor, t.req.jobId, {
        idem: 'unsigned',
        read,
        ...(compact ? { compact } : {}),
      }),
    ).rejects.toThrow();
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
    { id: t.req.jobId, expiresAt: early.created_at + 90_000 },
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
  env.RECORD_ISSUER = { ready: async () => true, sign: t.sign };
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
  expect(await currentTagJob(t.ctx, t.actor)).toEqual({ job: null });
  await expect(shownTagJob(t.ctx, t.actor, t.req.jobId)).rejects.toThrow();
  expect(t.sign).not.toHaveBeenCalled();
  expect(
    await first(env.DB, 'SELECT id FROM tag_record_issues WHERE job_id=?', [t.req.jobId]),
  ).toBeNull();
});

it('uses the configured Test issuer and activates the reserved record only after the exact readback', async () => {
  const t = await setup();
  const { env, clock } = t.f.kit;
  const record = t.i.proposal.keys.find((k) => k.purpose === 'record');
  const key = t.i.privateKeys.get(t.req.kid);
  if (!record || !key) throw new Error('Missing fixture key.');
  const bytes = await crypto.subtle.exportKey('pkcs8', key);
  if (!(bytes instanceof ArrayBuffer)) throw new Error('Expected PKCS8.');
  const privateKey = toBase64Url(new Uint8Array(bytes));
  const config = { ...record, scope: t.req.scope, privateKey };
  const service = (config: unknown) => issuer(JSON.stringify([config]), clock.now());
  for (const unavailable of [
    issuer(undefined, clock.now()),
    service({ ...config, signerRef: 'other' }),
  ]) {
    env.RECORD_ISSUER = unavailable;
    const reply = await t.post();
    expect(reply.status).toBe(503);
    expect(await reply.json()).toMatchObject({ code: 'RECORD_ISSUER_UNAVAILABLE' });
    expect(
      await first(env.DB, 'SELECT id FROM tag_record_issues WHERE job_id=?', [t.req.jobId]),
    ).toBeNull();
  }

  env.RECORD_ISSUER = service(config);
  const issued = await t.post();
  expect(issued.status, await issued.clone().text()).toBe(200);
  const { recordId } = await issued.json<{ recordId: string }>();
  const activated = () =>
    first(env.DB, 'SELECT issue_id FROM tag_record_activations WHERE issue_id=?', [recordId]);
  const getJob = async (headers = t.i.admin.headers) =>
    (await t.f.call(headers, 'GET', `/tag-jobs/${t.req.jobId}`, undefined, 'test')).json();
  expect(await activated()).toBeNull();
  expect(await getJob()).not.toHaveProperty('recordId');
  const job = await compactWrite(t, t.actor);
  expect(job.job.compact).toBe(true);
  const write = await job.start();
  expect(write.write.record?.id).toBe(recordId);
  await expect(write.finish({ ...write.readback, incomplete: true })).rejects.toThrow();
  expect(await activated()).toBeNull();
  expect((await write.finish()).state).toBe('completed');
  expect(await activated()).toEqual({ issue_id: recordId });
  expect(await getJob()).toMatchObject({ compact: true, state: 'done', recordId });
  const operator = await t.f.member(t.admin.orgId, ['pass_operator'], t.ctx.clock.now());
  expect(await getJob(operator.headers)).not.toHaveProperty('recordId');
  expect(await currentTagJob(t.ctx, t.actor)).toEqual({ job: null });
  const prior = await approvedSnapshot(t.ctx, t.req.scope);
  t.f.kit.clock.advance(1);
  await t.i.approve('', await t.renew(t.i, prior));
  expect(await getJob()).toMatchObject({ compact: true, state: 'done', recordId });
  t.f.kit.clock.advance(300_000);
  expect(await getJob()).not.toHaveProperty('recordId');
});

it('leaves a pending write pinned to its approved snapshot even if its product is retained', async () => {
  const t = await setup();
  t.f.kit.env.RECORD_ISSUER = { ready: async () => true, sign: t.sign };
  expect((await t.post()).status).toBe(200);
  const hold = await (await compactWrite(t, t.actor)).start();
  const prior = await approvedSnapshot(t.ctx, t.req.scope);
  t.f.kit.clock.advance(1);
  await t.i.approve('', await t.renew(t.i, prior));
  await expect(hold.finish()).rejects.toThrow();
  expect(await currentTagJob(t.ctx, t.actor)).toEqual({ job: null });
});

it.each(['pending', 'writing'])('ends an issuer job after role removal while %s', async (state) => {
  const t = await setup();
  const { env } = t.f.kit;
  env.RECORD_ISSUER = { ready: async () => true, sign: t.sign };
  const result = await t.post();
  expect(result.status).toBe(200);
  const { recordId } = await result.json<{ recordId: string }>();
  const hold = state === 'writing' ? await (await compactWrite(t, t.actor)).start() : null;
  const token = await makeSession(t.f.kit.fx, {
    userId: t.i.second.user.id,
    roles: ['user'],
    amr: 'oidc',
    authTime: t.ctx.clock.now(),
  });
  const auth = await resolveSession(env, t.ctx.clock, token.cookieValue);
  if (!auth) throw new Error('Missing second issuer.');
  const next = await changeOrgMemberRoles(t.ctx, auth, t.admin.orgId, t.admin.membershipId, [
    'pass_operator',
  ]);
  expect(next.id).not.toBe(t.admin.membershipId);
  if (hold) await expect(hold.finish()).rejects.toThrow();
  expect(await currentTagJob(t.ctx, t.actor)).toEqual({ job: null });
  await expect(shownTagJob(t.ctx, t.actor, t.req.jobId)).rejects.toThrow();
  expect(
    await first(env.DB, 'SELECT issue_id FROM tag_record_activations WHERE issue_id=?', [recordId]),
  ).toBeNull();
  expect(
    await first(env.DB, 'SELECT state,error_code FROM nfc_tag_jobs WHERE id=?', [t.req.jobId]),
  ).toEqual({ state: 'failed', error_code: 'TAG_JOB_REVOKED' });
});

it('quarantines a signing result if the job ends during custody, without repeating the request', async () => {
  const t = await setup();
  const { env } = t.f.kit;
  env.RECORD_ISSUER = {
    ready: async () => true,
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
