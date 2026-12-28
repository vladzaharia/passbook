import { expect, it } from 'vitest';
import {
  CorrectionReceiptSchema,
  type CorrectionReview,
  type RequestCorrection,
} from '../../../shared/contracts/person-corrections.ts';
import { all, first, run } from '../../platform/db.ts';
import { beforeBatch } from '../scan/batch-interceptor-test-support.ts';
import { profileAccess } from './access.ts';
import { account, candidate, original, setup } from './correction-test-fixtures.ts';
import {
  currentCorrection,
  requestCorrection,
  reviewCorrection,
  reviewSubject,
  withdrawCorrection,
} from './corrections.ts';
import { readHeads } from './repo-fields.ts';

const name = 'Synthetic Example';
const address = { line1: '1 Sample Street', city: 'Toronto', country: 'CA' };
const mailing = { line1: 'PO Box 14', city: 'Ottawa', country: 'CA' };
const scope: RequestCorrection = {
  birthDate: candidate,
  importFields: ['mailing_address', 'full_name', 'address'],
};
const mixed = {
  source: 'government_id',
  observedFullName: name,
  observedAddress: address,
  observedMailingAddress: mailing,
} as const;

it('imports a name before the first date and enforces the private profile cohort on new writes', async () => {
  const { ctx, f, read, reviewer, clock } = await account();
  const initial = await read();
  const actor = await reviewer();
  const closed = { ...ctx, env: { ...ctx.env, PROFILE_TEST_USER_IDS: actor.owner.id } };
  const start = (context = ctx) =>
    requestCorrection(context, f.principal, { importFields: ['full_name'] }, initial.etag, 'name');
  await expect(start(closed)).rejects.toMatchObject({ status: 403 });
  await expect(
    requestCorrection(ctx, f.principal, { birthDate: candidate }, initial.etag, 'date'),
  ).rejects.toMatchObject({ status: 409 });
  const item = await start();
  expect(item.fields).toEqual(['full_name']);
  expect(await start(closed)).toEqual(item);
  expect(await reviewSubject(ctx, actor.principal, f.owner.id)).toMatchObject({
    request: { caseId: item.caseId, fields: ['full_name'], revision: 0 },
  });
  expect((await reviewSubject(closed, actor.principal, f.owner.id)).request).toBeNull();
  const approval = {
    decision: 'approve',
    source: 'passport',
    holderMatched: true,
    originalReviewed: true,
    evidenceExpiresAt: clock.now() + 86400000,
    expectedUserId: f.owner.id,
    expectedRevision: 0,
    observedFullName: name,
  } as const;
  const apply = (context = ctx) =>
    reviewCorrection(context, actor.principal, item.caseId, approval);
  await expect(apply(closed)).rejects.toMatchObject({ status: 403 });
  expect(await read()).toEqual(initial);
  const approved = await apply();
  expect(approved).toEqual({ ...item, state: 'approved' });
  expect(await apply(closed)).toEqual(approved);
  const profile = await read();
  expect(profile.fields).toMatchObject({ birthDate: null, fullName: name });
  expect(profile.verification).toMatchObject({ birthDateLocked: false, verifiedUntil: null });
  expect((await f.patch({ birthDate: original }, profile.etag, 'first-date')).status).toBe(200);
});

it('locks the first date at a combined approval only when the owner proposed the exact date', async () => {
  const { ctx, f, read, reviewer, clock } = await account();
  const initial = await read();
  const item = await requestCorrection(ctx, f.principal, scope, initial.etag, 'first');
  const actor = await reviewer();
  expect(await reviewSubject(ctx, actor.principal, f.owner.id)).toMatchObject({
    request: { caseId: item.caseId, fields: item.fields, revision: 0 },
  });
  const approve = (observedDate: string) =>
    reviewCorrection(ctx, actor.principal, item.caseId, {
      ...mixed,
      decision: 'approve',
      observedDate,
      expectedUserId: f.owner.id,
      expectedRevision: 0,
      originalReviewed: true,
      holderMatched: true,
      evidenceExpiresAt: clock.now() + 86400000,
    });
  await expect(approve(original)).rejects.toMatchObject({ status: 409 });
  expect(await read()).toEqual(initial);
  await approve(candidate);
  const profile = await read();
  expect(profile.fields).toMatchObject({ birthDate: candidate, fullName: name });
  expect(profile.verification).toMatchObject({
    birthDateLocked: true,
    birthDateSource: 'verified',
  });
  expect((await f.patch({ birthDate: original }, profile.etag, 'edit')).status).toBe(409);
});

it('requires the exact scope and date, then saves one encrypted revision with separate address slots', async () => {
  const { ctx, f, request, after, read, reviewer, approval } = await setup(scope);
  const actor = await reviewer();
  const input = { ...approval(), ...mixed };
  const approve = (body: CorrectionReview = input) =>
    reviewCorrection(ctx, actor.principal, request.caseId, body);
  expect(request.fields).toEqual(['birth_date', 'full_name', 'address', 'mailing_address']);
  await expect(
    requestCorrection(ctx, f.principal, { birthDate: candidate }, after.etag, 'correction'),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    reviewCorrection(ctx, actor.principal, request.caseId, approval()),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    reviewCorrection(ctx, actor.principal, request.caseId, { ...input, source: 'attended_review' }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(approve({ ...input, observedDate: original })).rejects.toMatchObject({
    status: 409,
  });
  expect(await read()).toEqual(after);
  const approved = await approve();
  expect(await approve()).toEqual(approved);
  await expect(approve({ ...input, observedFullName: 'Other Name' })).rejects.toMatchObject({
    status: 404,
  });
  const profile = await read();
  expect(profile.fields).toMatchObject({
    birthDate: candidate,
    fullName: name,
    address,
    mailingAddress: mailing,
  });
  expect(profile.verification).toMatchObject({
    birthDateLocked: true,
    birthDateSource: 'verified',
    verifiedUntil: input.evidenceExpiresAt,
  });
  const access = await profileAccess(ctx, f.principal);
  expect(access.revision).toBe(2);
  const heads = await readHeads(ctx.env.DB, f.principal, access, ctx.clock.now());
  expect(heads).toHaveLength(4);
  for (const head of heads ?? []) {
    expect(head.revision).toBe(2);
    const birth = head.field === 'birth_date';
    expect(head.assurance).toBe(birth ? 'verified' : 'self');
    expect(head.proofUntil).toBe(birth ? input.evidenceExpiresAt : null);
  }
  const metadata = JSON.stringify(
    await all(
      ctx.env.DB,
      `SELECT c.*,w.request_digest FROM person_corrections c JOIN profile_writes w ON w.id=c.applied_write
     WHERE c.id=?`,
      [request.caseId],
    ),
  );
  for (const value of [name, address.line1, mailing.line1, candidate])
    expect(metadata).not.toContain(value);
});

it('rejects unrequested fields and document numbers on the administrative API', async () => {
  const { ctx, f, request, reviewer, approval, read, after } = await setup({
    importFields: ['address'],
  });
  const actor = await reviewer();
  const send = (body: unknown) =>
    f.app.request(
      `https://wallet.test/api/v1/users/profile-corrections/${request.caseId}/review`,
      {
        method: 'POST',
        headers: { ...actor.headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      ctx.env,
    );
  const input = {
    ...approval(),
    observedDate: undefined,
    source: 'government_id',
    observedAddress: address,
  };
  expect((await send({ ...input, documentNumber: 'synthetic' })).status).toBe(422);
  expect((await send({ ...input, source: 'attended_review' })).status).toBe(422);
  expect((await send({ ...input, observedFullName: name })).status).toBe(409);
  expect((await send({ ...input, observedDate: candidate })).status).toBe(409);
  expect(await read()).toEqual(after);
  const result = await send(input);
  expect(result.status).toBe(200);
  expect(CorrectionReceiptSchema.parse(await result.json())).toEqual({
    ...request,
    state: 'approved',
  });
  expect((await read()).fields).toMatchObject({ address, birthDate: original });
});

it('preserves the scope on cancellation and expires an unreviewed import', async () => {
  const { ctx, f, clock, request, after, reviewer, approval } = await setup({
    importFields: ['full_name'],
  });
  const actor = await reviewer();
  const cancel = () => withdrawCorrection(ctx, f.principal, request.caseId);
  const cancelled = { ...request, state: 'cancelled' };
  expect(await cancel()).toEqual(cancelled);
  expect(await cancel()).toEqual(cancelled);
  clock.set(clock.now() + 1);
  const next = await requestCorrection(
    ctx,
    f.principal,
    { importFields: ['full_name'] },
    after.etag,
    'second',
  );
  clock.set(next.expiresAt);
  const fresh = await f.login();
  const result = await f.app.request(`${f.url}/corrections`, { headers: fresh }, ctx.env);
  expect(await result.json()).toMatchObject({ request: { ...next, state: 'expired' } });
  const freshActor = await reviewer();
  for (const [caseId, principal] of [
    [request.caseId, actor.principal],
    [next.caseId, freshActor.principal],
  ] as const) {
    await expect(
      reviewCorrection(ctx, principal, caseId, {
        ...approval(),
        observedDate: undefined,
        source: 'passport',
        observedFullName: name,
      }),
    ).rejects.toMatchObject({ status: 404 });
  }
});

it('rolls back every field and the case if the last slot collides at commit', async () => {
  const { ctx, f, request, after, read, reviewer, approval } = await setup(scope);
  const actor = await reviewer();
  const approve = () =>
    reviewCorrection(ctx, actor.principal, request.caseId, { ...approval(), ...mixed });
  const { fired, result } = await beforeBatch(
    ctx.env,
    'UPDATE people SET profile_revision=profile_revision+1',
    (db) =>
      run(
        db,
        `INSERT INTO person_fields(id,person_id,field,slot,created_at)
       SELECT ?,person_id,'address','mailing',? FROM person_corrections WHERE id=?`,
        [ctx.ids.id(), ctx.clock.now(), request.caseId],
      ),
    () =>
      approve().then(
        () => 'approved',
        () => 'refused',
      ),
  );
  expect(fired).toBe(true);
  expect(result).toBe('refused');
  expect(await read()).toEqual(after);
  expect(await currentCorrection(ctx, f.principal)).toEqual({ request, etag: after.etag });
  expect(
    await first(
      ctx.env.DB,
      `SELECT count(*) AS n FROM profile_writes WHERE person_id=(SELECT id FROM people WHERE user_id=?)`,
      [f.owner.id],
    ),
  ).toEqual({ n: 1 });
  expect(await approve()).toMatchObject({ state: 'approved' });
});

it('hides an open import from the scanner and blocks stale decisions while allowing withdrawal', async () => {
  const { ctx, f, request, reviewer } = await setup(scope);
  const actor = await reviewer();
  const closed = { ...ctx, env: { ...ctx.env, PROFILE_PRIVATE_ENABLED: '0' } };
  expect((await reviewSubject(closed, actor.principal, f.owner.id)).request).toBeNull();
  const target = { expectedUserId: f.owner.id, expectedRevision: 1 };
  for (const decision of ['dispute', 'reject'] as const) {
    await expect(
      reviewCorrection(closed, actor.principal, request.caseId, { ...target, decision }),
    ).rejects.toMatchObject({ status: 403 });
  }
  expect(await currentCorrection(closed, f.principal)).toMatchObject({ request });
  expect(await withdrawCorrection(closed, f.principal, request.caseId)).toEqual({
    ...request,
    state: 'cancelled',
  });
});

it('keeps birth proof during a name dispute and blocks bypassing a disputed date', async () => {
  const { ctx, f, request, read, reviewer, approval } = await setup();
  const actor = await reviewer();
  const closed = { ...ctx, env: { ...ctx.env, PROFILE_PRIVATE_ENABLED: '0' } };
  expect(await reviewSubject(closed, actor.principal, f.owner.id)).toMatchObject({
    request: { caseId: request.caseId },
  });
  await reviewCorrection(closed, actor.principal, request.caseId, approval());
  const verified = await read();
  const nameCase = await requestCorrection(
    ctx,
    f.principal,
    { importFields: ['full_name'] },
    verified.etag,
    'name',
  );
  const dispute = { decision: 'dispute', expectedUserId: f.owner.id, expectedRevision: 2 } as const;
  await reviewCorrection(ctx, actor.principal, nameCase.caseId, dispute);
  expect((await read()).verification).toEqual(verified.verification);
  const other = await reviewer();
  await reviewCorrection(ctx, other.principal, nameCase.caseId, { ...dispute, decision: 'reject' });
  const dateCase = await requestCorrection(
    closed,
    f.principal,
    { birthDate: original },
    verified.etag,
    'date',
  );
  await reviewCorrection(ctx, actor.principal, dateCase.caseId, dispute);
  expect((await read()).verification.verifiedUntil).toBeNull();
  expect((await f.patch({ preferredName: 'Changed' }, verified.etag, 'edit')).status).toBe(200);
  const edited = await read();
  await expect(
    requestCorrection(ctx, f.principal, { importFields: ['full_name'] }, edited.etag, 'bypass'),
  ).rejects.toMatchObject({ status: 409 });
  expect((await read()).verification.verifiedUntil).toBeNull();
});
