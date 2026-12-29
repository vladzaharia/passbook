import { beforeAll, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { CorrectionReceiptSchema } from '../../../shared/contracts/person-corrections.ts';
import { PersonalProfileSchema } from '../../../shared/contracts/person-profile.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { profileAccess } from './access.ts';
import { projectDetail, TEST_CIVIL } from './claims.ts';
import { designateReviewer, reviewCorrection } from './corrections.ts';
import { profileHttp, profileOwner } from './profile-test-fixtures.ts';

let ctx: ServiceContext;
beforeAll(async () => {
  ctx = createServiceContext(await makeEnv(), { clock: new ManualClock(TEST_NOW) });
});
const observedDate = '1998-11-30';
const approvalTemplate = {
  decision: 'approve',
  observedDate,
  source: 'passport',
  originalReviewed: true,
  holderMatched: true,
  evidenceExpiresAt: TEST_NOW + 86_400_000,
} as const;
async function admin() {
  const a = await profileOwner(ctx, true);
  await run(
    ctx.env.DB,
    `INSERT INTO platform_role_grants(id,user_id,role,granted_by,created_at)
    VALUES(?,?,'platform_admin',?,?)`,
    [ctx.ids.id(), a.owner.id, a.owner.id, TEST_NOW],
  );
  return a;
}
async function request() {
  const f = await profileHttp(ctx);
  const read = async () => PersonalProfileSchema.parse(await (await f.get()).json());
  const first = await read();
  expect((await f.patch({ birthDate: '1999-11-30' }, first.etag, 'first')).status).toBe(200);
  const initial = await read();
  const start = async (date = observedDate, etag = initial.etag, key = 'correction') =>
    f.app.request(
      `${f.url}/corrections`,
      {
        method: 'POST',
        headers: {
          ...f.headers,
          'content-type': 'application/json',
          'idempotency-key': key,
          'if-match': etag,
        },
        body: JSON.stringify({ birthDate: date }),
      },
      ctx.env,
    );
  const res = await start();
  expect(res.status).toBe(200);
  const receipt = CorrectionReceiptSchema.parse(await res.json());
  const { caseId } = receipt;
  const post = async (path: string, headers: Record<string, string>, data: unknown) =>
    f.app.request(
      `https://wallet.test/api/v1/users/profile-corrections/${path}`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(data),
      },
      ctx.env,
    );
  const subject = { expectedUserId: f.owner.id, expectedRevision: 1 };
  const approval = { ...approvalTemplate, ...subject };
  return { f, caseId, read, initial, start, receipt, post, approval, subject };
}
describe('Attended correction', () => {
  it('binds the proposal and reviewer to one fresh case and updates only that account', async () => {
    const { f, caseId, receipt, start, post, read, approval, initial } = await request();
    const director = await admin();
    const reviewer = await admin();
    const path = `${caseId}/review`;
    expect(await (await start()).json()).toEqual(receipt);
    expect((await start('1991-12-01')).status).toBe(409);
    expect(JSON.stringify(receipt)).not.toContain(observedDate);
    expect([403, 404]).toContain((await post(path, f.headers, approval)).status);
    expect((await post(path, reviewer.headers, approval)).status).toBe(404);
    expect(
      (
        await post('reviewers', reviewer.headers, {
          userId: reviewer.owner.id,
          action: 'designate',
        })
      ).status,
    ).toBe(403);
    const designated = await post('reviewers', director.headers, {
      userId: reviewer.owner.id,
      action: 'designate',
    });
    expect(designated.status).toBe(200);
    const view = async (headers: Record<string, string>) =>
      f.app.request(
        `https://wallet.test/api/v1/users/profile-corrections/subject/${f.owner.id}`,
        { headers },
        ctx.env,
      );
    expect(await (await view(director.headers)).json()).toEqual({
      designation: 'unavailable',
      request: null,
    });
    const metadata = await view(reviewer.headers);
    expect(metadata.headers.get('cache-control')).toBe('private, no-store');
    expect(await metadata.json()).toMatchObject({
      request: { caseId, revision: 1, state: 'pending', reviewUntil: expect.any(Number) },
    });
    expect((await post(path, reviewer.headers, { ...approval, expectedRevision: 2 })).status).toBe(
      409,
    );
    expect(
      (await post(path, reviewer.headers, { ...approval, expectedUserId: director.owner.id }))
        .status,
    ).toBe(409);
    expect((await post(path, reviewer.headers, { ...approval, barcode: 'fixture' })).status).toBe(
      422,
    );
    expect(
      (await post(path, reviewer.headers, { ...approval, observedDate: '1997-10-01' })).status,
    ).toBe(409);
    expect(
      (await post(path, reviewer.headers, { ...approval, evidenceExpiresAt: TEST_NOW })).status,
    ).toBe(400);
    expect((await post(path, reviewer.headers, { ...approval, holderMatched: false })).status).toBe(
      422,
    );
    const result = await post(path, reviewer.headers, approval);
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toContain('no-store');
    expect(await result.json()).toMatchObject({ state: 'approved', caseId });
    expect((await post(path, reviewer.headers, approval)).status).toBe(200);
    const corrected = await read();
    expect(corrected.fields.birthDate).toBe(observedDate);
    expect(corrected.verification).toMatchObject({
      birthDateLocked: true,
      birthDateSource: 'verified',
      verifiedUntil: approval.evidenceExpiresAt,
    });
    expect((await f.patch({ birthDate: '2001-01-01' }, corrected.etag, 'retry')).status).toBe(409);
    const predicate = {
      output: 'age_threshold',
      ageThreshold: 27,
      datePolicy: TEST_CIVIL,
      mode: 'test',
      required: 'self',
      assurance: 'self',
      now: TEST_NOW,
    } as const;
    expect(projectDetail({ ...predicate, value: initial.fields.birthDate })).toBeNull();
    const verified = {
      ...predicate,
      value: corrected.fields.birthDate,
      required: 'verified',
      assurance: 'verified',
      verifiedUntil: corrected.verification.verifiedUntil,
    } as const;
    expect(projectDetail(verified)).toBe(true);
    expect(projectDetail({ ...verified, now: approval.evidenceExpiresAt })).toBeNull();
    const { id } = await profileAccess(ctx, f.principal);
    expect(
      (
        await first<{ n: number }>(
          ctx.env.DB,
          'SELECT count(*) AS n FROM profile_writes WHERE person_id=?',
          [id],
        )
      )?.n,
    ).toBe(2);
  });
  it('replays only the owner’s cancellation after losing the first response', async () => {
    const { f, caseId, receipt, start, read, initial } = await request();
    const other = await profileHttp(ctx);
    const cancel = (actor = f) =>
      actor.app.request(
        `${actor.url}/corrections/${caseId}/cancel`,
        { method: 'POST', headers: actor.headers },
        ctx.env,
      );
    const cancelled = { ...receipt, state: 'cancelled' };
    expect(await (await cancel()).json()).toEqual(cancelled);
    expect((await cancel(other)).status).toBe(409);
    const next = await start(observedDate, initial.etag, 'next-correction');
    const pending = CorrectionReceiptSchema.parse(await next.json());
    expect(pending.caseId).not.toBe(caseId);
    expect(pending.state).toBe('pending');
    const again = await cancel();
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(cancelled);
    expect(await (await start(observedDate, initial.etag, 'next-correction')).json()).toEqual(
      pending,
    );
    expect((await read()).fields.birthDate).toBe('1999-11-30');
  });
  it('keeps an outdated pending request expired when withdrawal arrives after an edit', async () => {
    const { f, caseId, initial } = await request();
    expect((await f.patch({ preferredName: 'Updated' }, initial.etag, 'older')).status).toBe(200);
    const response = await f.app.request(
      `${f.url}/corrections/${caseId}/cancel`,
      { method: 'POST', headers: f.headers },
      ctx.env,
    );
    expect(response.status).toBe(409);
    const current = await f.app.request(`${f.url}/corrections`, { headers: f.headers }, ctx.env);
    expect(await current.json()).toMatchObject({ request: { caseId, state: 'expired' } });
  });
  it('rejects a disputed case until an independent reviewer observes the proposed value', async () => {
    const { caseId, f, read, approval, subject, receipt, start } = await request();
    const d = await admin();
    const first = await admin();
    const second = await admin();
    for (const target of [first, second])
      await designateReviewer(ctx, d.principal, target.owner.id, true);
    expect(
      await reviewCorrection(ctx, first.principal, caseId, { ...subject, decision: 'dispute' }),
    ).toMatchObject({ state: 'disputed' });
    await expect(reviewCorrection(ctx, first.principal, caseId, approval)).rejects.toMatchObject({
      status: 404,
    });
    const cancel = () =>
      f.app.request(
        `${f.url}/corrections/${caseId}/cancel`,
        { method: 'POST', headers: f.headers },
        ctx.env,
      );
    expect((await cancel()).status).toBe(200);
    await expect(reviewCorrection(ctx, second.principal, caseId, approval)).rejects.toMatchObject({
      status: 404,
    });
    expect((await read()).fields.birthDate).toBe('1999-11-30');
    const next = CorrectionReceiptSchema.parse(
      await (await start(observedDate, undefined, 'replacement')).json(),
    );
    expect(next.state).toBe('disputed');
    expect(await (await cancel()).json()).toEqual({ ...receipt, state: 'cancelled' });
    await expect(
      reviewCorrection(ctx, first.principal, next.caseId, approval),
    ).rejects.toMatchObject({
      status: 404,
    });
    expect(await reviewCorrection(ctx, second.principal, next.caseId, approval)).toMatchObject({
      state: 'approved',
    });
    expect((await read()).fields.birthDate).toBe(observedDate);
  });
  it('carries an unresolved second review across an edit without reusing the original key', async () => {
    const { f, caseId, initial, start, read, subject } = await request();
    const director = await admin();
    const a = await admin();
    const b = await admin();
    for (const reviewer of [a, b])
      await designateReviewer(ctx, director.principal, reviewer.owner.id, true);
    await reviewCorrection(ctx, a.principal, caseId, { ...subject, decision: 'dispute' });
    expect((await f.patch({ preferredName: 'Updated' }, initial.etag, 'another-name')).status).toBe(
      200,
    );
    const updated = await read();
    expect((await start(observedDate, updated.etag)).status).toBe(409);
    const next = CorrectionReceiptSchema.parse(
      await (await start(observedDate, updated.etag, 'recheck')).json(),
    );
    expect(next.state).toBe('disputed');
    expect(next.caseId).not.toBe(caseId);
    const approval = {
      ...approvalTemplate,
      ...subject,
      expectedRevision: subject.expectedRevision + 1,
    };
    await expect(
      reviewCorrection(ctx, b.principal, next.caseId, { ...approvalTemplate, ...subject }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(reviewCorrection(ctx, a.principal, next.caseId, approval)).rejects.toMatchObject({
      status: 404,
    });
    expect(await reviewCorrection(ctx, b.principal, next.caseId, approval)).toMatchObject({
      state: 'approved',
    });
    expect((await read()).fields.preferredName).toBe('Updated');
  });
  it('refuses stale, revoked and cross-account correction authority', async () => {
    const { caseId, f, initial, read, approval } = await request();
    const d = await admin();
    const a = await admin();
    await designateReviewer(ctx, d.principal, a.owner.id, true);
    await designateReviewer(ctx, d.principal, a.owner.id, false);
    await expect(reviewCorrection(ctx, a.principal, caseId, approval)).rejects.toMatchObject({
      status: 404,
    });
    await designateReviewer(ctx, d.principal, a.owner.id, true);
    expect((await f.patch({ preferredName: 'Example' }, initial.etag, 'details')).status).toBe(200);
    await expect(reviewCorrection(ctx, a.principal, caseId, approval)).rejects.toMatchObject({
      status: 404,
    });
    expect((await read()).fields.birthDate).toBe('1999-11-30');
  });
});
