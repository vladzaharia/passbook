import { expect, it, vi } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { PersonalProfileSchema } from '../../../shared/contracts/person-profile.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { beforeBatch } from '../scan/batch-interceptor-test-support.ts';
import { designateReviewer, requestCorrection, reviewCorrection } from './corrections.ts';
import { profileHttp, profileOwner } from './profile-test-fixtures.ts';

const candidate = '1998-11-30';
const original = '1999-11-30';
const marker = 'SYNTHETIC-RAW-DOCUMENT-SENTINEL';

async function setup() {
  const clock = new ManualClock(TEST_NOW);
  const ctx = createServiceContext(await makeEnv(), { clock });
  const f = await profileHttp(ctx);
  const initial = PersonalProfileSchema.parse(await (await f.get()).json());
  expect((await f.patch({ birthDate: original }, initial.etag, 'first')).status).toBe(200);
  const after = PersonalProfileSchema.parse(await (await f.get()).json());
  const request = await requestCorrection(ctx, f.principal, candidate, after.etag, 'correction');
  async function reviewer() {
    const director = await profileOwner(ctx, true);
    const reviewer = await profileOwner(ctx, true);
    for (const user of [director, reviewer])
      await run(
        ctx.env.DB,
        `INSERT INTO platform_role_grants(id,user_id,role,granted_by,created_at)
        VALUES (?,?,'platform_admin',?,?)`,
        [ctx.ids.id(), user.owner.id, director.owner.id, clock.now()],
      );
    await designateReviewer(ctx, director.principal, reviewer.owner.id, true);
    return reviewer;
  }
  const approval = () => ({
    decision: 'approve' as const,
    observedDate: candidate,
    source: 'attended_review' as const,
    originalReviewed: true as const,
    holderMatched: true as const,
    evidenceExpiresAt: clock.now() + 86400000,
    expectedUserId: f.owner.id,
    expectedRevision: 1,
  });
  return { ctx, clock, f, after, request, reviewer, approval };
}

it('expires an actual seven-day case and refuses review after its deadline', async () => {
  const f = await setup();
  f.clock.set(f.request.expiresAt);
  const fresh = await f.f.login();
  const current = await f.f.app.request(`${f.f.url}/corrections`, { headers: fresh }, f.ctx.env);
  expect(await current.json()).toMatchObject({
    request: { caseId: f.request.caseId, state: 'expired' },
  });
  const reviewer = await f.reviewer();
  await expect(
    reviewCorrection(f.ctx, reviewer.principal, f.request.caseId, f.approval()),
  ).rejects.toMatchObject({ status: 404 });
  expect(PersonalProfileSchema.parse(await (await f.f.get(fresh)).json()).fields.birthDate).toBe(
    original,
  );
});

it('does not commit a correction if profile revision changes at the write boundary', async () => {
  const f = await setup();
  const reviewer = await f.reviewer();
  const { result, fired } = await beforeBatch(
    f.ctx.env,
    'UPDATE people SET profile_revision=profile_revision+1',
    async () => {
      expect((await f.f.patch({ preferredName: 'Changed' }, f.after.etag, 'edit')).status).toBe(
        200,
      );
    },
    () =>
      reviewCorrection(f.ctx, reviewer.principal, f.request.caseId, f.approval()).then(
        () => 'approved',
        () => 'refused',
      ),
  );
  expect(fired).toBe(true);
  expect(result).toBe('refused');
  const profile = PersonalProfileSchema.parse(await (await f.f.get()).json());
  expect(profile.fields).toMatchObject({ birthDate: original, preferredName: 'Changed' });
  expect(
    await first(f.ctx.env.DB, 'SELECT state,applied_write FROM person_corrections WHERE id=?', [
      f.request.caseId,
    ]),
  ).toEqual({ state: 'pending', applied_write: null });
  expect(
    await first(
      f.ctx.env.DB,
      "SELECT count(*) n FROM person_field_versions WHERE assurance='verified' AND person_id=(SELECT id FROM people WHERE user_id=?)",
      [f.f.owner.id],
    ),
  ).toEqual({ n: 0 });
});

it('refuses evidence that expires between review and the atomic write', async () => {
  const f = await setup();
  const reviewer = await f.reviewer();
  const approval = { ...f.approval(), evidenceExpiresAt: f.clock.now() + 1 };
  const now = f.clock.now();
  const clock = vi.spyOn(f.clock, 'now');
  clock
    .mockReturnValueOnce(now)
    .mockReturnValueOnce(now)
    .mockReturnValue(approval.evidenceExpiresAt);
  try {
    await expect(
      reviewCorrection(f.ctx, reviewer.principal, f.request.caseId, approval),
    ).rejects.toMatchObject({ status: 409 });
  } finally {
    clock.mockRestore();
  }
  expect(PersonalProfileSchema.parse(await (await f.f.get()).json()).fields.birthDate).toBe(
    original,
  );
  expect(
    await first(f.ctx.env.DB, 'SELECT state,applied_write FROM person_corrections WHERE id=?', [
      f.request.caseId,
    ]),
  ).toEqual({ state: 'pending', applied_write: null });
});

it('refuses a superseded case while the replacement is reviewed', async () => {
  const f = await setup();
  const reviewer = await f.reviewer();
  expect((await f.f.patch({ preferredName: 'Updated' }, f.after.etag, 'edit')).status).toBe(200);
  const profile = PersonalProfileSchema.parse(await (await f.f.get()).json());
  const replacement = await requestCorrection(
    f.ctx,
    f.f.principal,
    candidate,
    profile.etag,
    'replacement',
  );
  expect(replacement.caseId).not.toBe(f.request.caseId);
  await expect(
    reviewCorrection(f.ctx, reviewer.principal, f.request.caseId, f.approval()),
  ).rejects.toMatchObject({ status: 404 });
  const approved = await reviewCorrection(f.ctx, reviewer.principal, replacement.caseId, {
    ...f.approval(),
    expectedRevision: 2,
  });
  expect(approved).toMatchObject({ state: 'approved', caseId: replacement.caseId });
  expect(PersonalProfileSchema.parse(await (await f.f.get()).json()).fields.birthDate).toBe(
    candidate,
  );
});

it('accepts attended manual review without storing a raw document or candidate in audit metadata', async () => {
  const f = await setup();
  const reviewer = await f.reviewer();
  const request = () =>
    f.f.app.request(
      `https://wallet.test/api/v1/users/profile-corrections/${f.request.caseId}/review`,
      {
        method: 'POST',
        headers: { ...reviewer.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ ...f.approval(), document: marker }),
      },
      f.ctx.env,
    );
  expect((await request()).status).toBe(422);
  expect(
    await reviewCorrection(f.ctx, reviewer.principal, f.request.caseId, f.approval()),
  ).toMatchObject({ state: 'approved' });
  const profile = PersonalProfileSchema.parse(await (await f.f.get()).json());
  expect(profile.fields.birthDate).toBe(candidate);
  expect(profile.verification).toMatchObject({
    birthDateSource: 'verified',
    birthDateLocked: true,
  });
  const correction = await first(f.ctx.env.DB, 'SELECT * FROM person_corrections WHERE id=?', [
    f.request.caseId,
  ]);
  expect(correction).toMatchObject({ state: 'approved', evidence: 'attended_review' });
  const columns = await all<{ name: string; type: string }>(
    f.ctx.env.DB,
    'PRAGMA table_info(person_corrections)',
  );
  expect(columns.some((column) => column.type.toUpperCase() === 'BLOB')).toBe(false);
  expect(columns.some((column) => /document|image|barcode|raw/i.test(column.name))).toBe(false);
  const writes = await all(
    f.ctx.env.DB,
    'SELECT w.* FROM profile_writes w JOIN people p ON p.id=w.person_id WHERE p.user_id=?',
    [f.f.owner.id],
  );
  const encrypted = await all<{ ciphertext: string }>(
    f.ctx.env.DB,
    `SELECT hex(v.ciphertext) AS ciphertext FROM person_field_versions v
      JOIN people p ON p.id=v.person_id WHERE p.user_id=? AND v.assurance='verified'`,
    [f.f.owner.id],
  );
  expect(encrypted).toHaveLength(1);
  const rawHex = Array.from(new TextEncoder().encode(candidate), (byte) =>
    byte.toString(16).padStart(2, '0'),
  )
    .join('')
    .toUpperCase();
  expect(encrypted[0]?.ciphertext).not.toContain(rawHex);
  const audit = await all(
    f.ctx.env.DB,
    'SELECT * FROM audit_log WHERE actor_id IN (?,?) OR target_id=?',
    [f.f.owner.id, reviewer.owner.id, f.request.caseId],
  );
  for (const record of [correction, writes, audit]) {
    const text = JSON.stringify(record);
    expect(text).not.toContain(candidate);
    expect(text).not.toContain(original);
    expect(text).not.toContain(marker);
  }
});
