import { expect, it } from 'vitest';
import { uuidv7 } from '../../platform/ids.ts';
import { account, candidate, original, setup } from './correction-test-fixtures.ts';
import {
  currentCorrection,
  requestCorrection,
  reviewCorrection,
  withdrawCorrection,
} from './corrections.ts';

it('allows a first combined date after an unlocked removal but still requires a lock for date-only corrections', async () => {
  const { ctx, f, read, reviewer, clock } = await account();
  const initial = await read();
  expect((await f.patch({ birthDate: null }, initial.etag, 'clear')).status).toBe(200);
  const cleared = await read();
  expect(cleared.verification.birthDateLocked).toBe(false);
  await expect(
    requestCorrection(ctx, f.principal, { birthDate: candidate }, cleared.etag, 'date'),
  ).rejects.toMatchObject({ status: 409 });
  const request = await requestCorrection(
    ctx,
    f.principal,
    { birthDate: candidate, importFields: ['full_name'] },
    cleared.etag,
    'combined',
  );
  const actor = await reviewer();
  const evidenceExpiresAt = clock.now() + 86_400_000;
  await reviewCorrection(ctx, actor.principal, request.caseId, {
    decision: 'approve',
    source: 'passport',
    observedDate: candidate,
    observedFullName: 'Synthetic Example',
    originalReviewed: true,
    holderMatched: true,
    evidenceExpiresAt,
    expectedUserId: f.owner.id,
    expectedRevision: 1,
  });
  const saved = await read();
  expect(saved.fields).toMatchObject({ birthDate: candidate, fullName: 'Synthetic Example' });
  expect(saved.verification).toMatchObject({
    birthDateLocked: true,
    birthDateSource: 'verified',
    verifiedUntil: evidenceExpiresAt,
  });
  expect((await f.patch({ birthDate: original }, saved.etag, 'edit')).status).toBe(409);
});

it('uses insertion order for same-millisecond cases and preserves the latest unresolved dispute', async () => {
  const { ctx, f, read, reviewer, clock, request, approval } = await setup();
  const first = await reviewer();
  const second = await reviewer();
  await reviewCorrection(ctx, first.principal, request.caseId, approval());
  const verified = await read();
  const start = (key: string, suffix: number, etag = verified.etag) =>
    requestCorrection(
      {
        ...ctx,
        ids: { ...ctx.ids, id: () => uuidv7(clock.now(), new Uint8Array(10).fill(suffix)) },
      },
      f.principal,
      { birthDate: original },
      etag,
      key,
    );
  const cancelled = await start('cancelled', 255);
  await withdrawCorrection(ctx, f.principal, cancelled.caseId);
  const rejected = await start('rejected', 254);
  expect(await currentCorrection(ctx, f.principal)).toEqual({
    request: rejected,
    etag: verified.etag,
  });
  await expect(start('duplicate', 253)).rejects.toMatchObject({ status: 409 });
  const dispute = { decision: 'dispute', expectedUserId: f.owner.id, expectedRevision: 2 } as const;
  await reviewCorrection(ctx, first.principal, rejected.caseId, dispute);
  await reviewCorrection(ctx, second.principal, rejected.caseId, {
    ...dispute,
    decision: 'reject',
  });
  expect((await read()).verification.verifiedUntil).toBe(approval().evidenceExpiresAt);
  const pending = await start('disputed', 252);
  await reviewCorrection(ctx, first.principal, pending.caseId, dispute);
  expect((await read()).verification.verifiedUntil).toBeNull();
  expect((await f.patch({ preferredName: 'Changed' }, verified.etag, 'edit')).status).toBe(200);
  const replacement = await start('replacement', 251, (await read()).etag);
  expect(replacement.state).toBe('disputed');
  expect(await currentCorrection(ctx, f.principal)).toEqual({
    request: replacement,
    etag: (await read()).etag,
  });
  await expect(
    reviewCorrection(ctx, first.principal, replacement.caseId, {
      ...approval(),
      expectedRevision: 3,
      observedDate: original,
    }),
  ).rejects.toMatchObject({ status: 404 });
  await reviewCorrection(ctx, second.principal, replacement.caseId, {
    ...dispute,
    expectedRevision: 3,
    decision: 'reject',
  });
  expect((await read()).verification.verifiedUntil).toBe(approval().evidenceExpiresAt);
});

it('withdraws a disputed import without restoring date proof or dropping the second review', async () => {
  const { ctx, f, read, reviewer, request, approval } = await setup();
  const first = await reviewer();
  const second = await reviewer();
  await reviewCorrection(ctx, first.principal, request.caseId, approval());
  const verified = await read();
  const start = (key: string) =>
    requestCorrection(
      ctx,
      f.principal,
      { birthDate: original, importFields: ['full_name'] },
      verified.etag,
      key,
    );
  const item = await start('dispute');
  const subject = { expectedUserId: f.owner.id, expectedRevision: 2 };
  await reviewCorrection(ctx, first.principal, item.caseId, { ...subject, decision: 'dispute' });
  expect(await withdrawCorrection(ctx, f.principal, item.caseId)).toEqual({
    ...item,
    state: 'cancelled',
  });
  const withdrawn = await read();
  expect(withdrawn.fields).toEqual(verified.fields);
  expect(withdrawn.verification.verifiedUntil).toBeNull();
  const reject = { ...subject, decision: 'reject' } as const;
  await expect(reviewCorrection(ctx, second.principal, item.caseId, reject)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    requestCorrection(ctx, f.principal, { importFields: ['full_name'] }, verified.etag, 'name'),
  ).rejects.toMatchObject({ status: 409 });
  const replacement = await start('replacement');
  expect(replacement.createdAt).toBe(item.createdAt);
  expect(replacement.state).toBe('disputed');
  await expect(
    reviewCorrection(ctx, first.principal, replacement.caseId, reject),
  ).rejects.toMatchObject({ status: 404 });
  await reviewCorrection(ctx, second.principal, replacement.caseId, reject);
  expect((await read()).verification.verifiedUntil).toBe(approval().evidenceExpiresAt);
});
