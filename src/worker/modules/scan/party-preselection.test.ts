import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { guestTicketOptions, invitationStatus, inviteGuest } from './party-invites.ts';
import { cancelAdmission, confirmAdmission, previewAdmission } from './party-preselection.ts';
import { partyOptions } from './repo-party-options.ts';
import { key } from './test-kit.ts';

it('allows one active party per member and desk, with an exact retry returning the same approval', async () => {
  const f = await partyFixture();
  const alternate = { ...f.selection, operationKey: key(), included: 1 };
  const preview = await previewAdmission(f.ctx, f.member.principal, alternate);
  const other = () =>
    confirmAdmission(f.ctx, f.member.principal, {
      selection: alternate,
      digest: preview.digest,
    });
  const results = await Promise.allSettled([f.confirm(), other()]);
  const winner = results.find((result) => result.status === 'fulfilled');
  if (!winner) throw new Error('Missing approval');
  expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  expect(await first(f.db, 'SELECT count(*) AS n FROM admission_preselections')).toEqual({ n: 1 });
  const retry = results[0]?.status === 'fulfilled' ? f.confirm : other;
  expect(await retry()).toEqual(winner.value);
  await cancelAdmission(f.ctx, f.member.principal, winner.value.id);
  await expect(retry()).rejects.toMatchObject({ code: 'ADMISSION_CHANGED' });
  const replacement = results[0]?.status === 'fulfilled' ? other : f.confirm;
  expect((await replacement()).id).not.toBe(winner.value.id);
});

it('replays concurrent identical confirmations without extending or reviving an expired approval', async () => {
  const f = await partyFixture();
  const [first, second] = await Promise.all([f.confirm(), f.confirm()]);
  expect(second).toEqual(first);
  f.kit.clock.set(first.expiresAt);
  await expect(f.confirm()).rejects.toMatchObject({ code: 'ADMISSION_CHANGED' });
  const selection = { ...f.selection, operationKey: key() };
  const preview = await previewAdmission(f.ctx, f.member.principal, selection);
  const next = await confirmAdmission(f.ctx, f.member.principal, {
    selection,
    digest: preview.digest,
  });
  expect(next.id).not.toBe(first.id);
});

it.each([{ flow: 'auto' }, { direction: 'out' }])(
  'checks effective desk settings before selection, invitation and grant (%o)',
  async (overrides) => {
    const f = await partyFixture();
    const { guest, guestSelection, invitation } = await f.prepareGuest();
    const { passId, expectedUserId, scopeId, scannerId, sessionId } = f.selection;
    await run(f.db, 'UPDATE scanning_devices SET overrides=? WHERE scanner_id=?', [
      JSON.stringify(overrides),
      scannerId,
    ]);
    expect(await partyOptions(f.ctx, f.member.principal)).toEqual([]);
    await expect(f.confirm()).rejects.toMatchObject({ code: 'ADMISSION_CHANGED' });
    await expect(
      inviteGuest(f.ctx, f.member.principal, {
        passId,
        expectedUserId,
        scopeId,
        scannerId,
        sessionId,
        operationKey: key(),
      }),
    ).rejects.toMatchObject({ code: 'ADMISSION_CHANGED' });
    expect(await guestTicketOptions(f.ctx, guest.principal, invitation.code)).toEqual([]);
    await expect(previewAdmission(f.ctx, guest.principal, guestSelection)).rejects.toMatchObject({
      code: 'ADMISSION_CHANGED',
    });
    await expect(invitationStatus(f.ctx, f.member.principal, invitation.id)).rejects.toMatchObject({
      code: 'ADMISSION_CHANGED',
    });
  },
);

it('uses the review-first device override only with staff sign-in and a permitted direction', async () => {
  const f = await partyFixture();
  const { scannerId, sessionId } = f.selection;
  await run(
    f.db,
    "UPDATE scanning_sessions SET settings=json_set(json_remove(settings,'$.direction'),'$.flow','auto') WHERE id=?",
    [sessionId],
  );
  await run(f.db, 'UPDATE scanning_devices SET overrides=? WHERE scanner_id=?', [
    JSON.stringify({ flow: 'choose' }),
    scannerId,
  ]);
  expect(await partyOptions(f.ctx, f.member.principal)).toHaveLength(1);
  await run(
    f.db,
    "UPDATE scanning_sessions SET settings=json_set(settings,'$.staffSignIn',json('false')) WHERE id=?",
    [sessionId],
  );
  expect(await partyOptions(f.ctx, f.member.principal)).toEqual([]);
  await expect(f.confirm()).rejects.toMatchObject({ code: 'ADMISSION_CHANGED' });
});
