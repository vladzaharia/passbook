import { expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { candidate, original, setup } from './correction-test-fixtures.ts';

it('rejects chip evidence without changing the case or profile and permits separate attended review', async () => {
  const f = await setup();
  const reviewer = await f.reviewer();
  const post = (body: unknown) =>
    f.f.app.request(
      `https://wallet.test/api/v1/users/profile-corrections/${f.request.caseId}/review`,
      {
        method: 'POST',
        headers: { ...reviewer.headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      f.ctx.env,
    );
  const snapshot = async () => ({
    profile: await f.read(),
    correction: await first(f.ctx.env.DB, 'SELECT * FROM person_corrections WHERE id=?', [
      f.request.caseId,
    ]),
    writes: await all(
      f.ctx.env.DB,
      'SELECT w.* FROM profile_writes w JOIN people p ON p.id=w.person_id WHERE p.user_id=?',
      [f.f.owner.id],
    ),
    versions: await all(
      f.ctx.env.DB,
      'SELECT v.* FROM person_field_versions v JOIN people p ON p.id=v.person_id WHERE p.user_id=?',
      [f.f.owner.id],
    ),
  });
  const before = await snapshot();
  expect(before.profile.fields.birthDate).toBe(original);

  for (const body of [
    { ...f.approval(), source: 'passport_chip' },
    { ...f.approval(), source: 'passport', chipEvidence: 'synthetic-untrusted-evidence' },
    { ...f.approval(), source: 'passport', chipVerified: true },
  ]) {
    expect((await post(body)).status).toBe(422);
    expect(await snapshot()).toEqual(before);
  }

  expect((await post(f.approval())).status).toBe(200);
  const profile = await f.read();
  expect(profile.fields.birthDate).toBe(candidate);
  expect(profile.verification).toMatchObject({
    birthDateSource: 'verified',
    birthDateLocked: true,
  });
  expect(
    await first(f.ctx.env.DB, 'SELECT state,evidence FROM person_corrections WHERE id=?', [
      f.request.caseId,
    ]),
  ).toEqual({ state: 'approved', evidence: 'attended_review' });
});
