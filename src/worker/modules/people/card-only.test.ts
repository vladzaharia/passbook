import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { beforeBatch } from '../scan/batch-interceptor-test-support.ts';
import { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { RACE_GRANT_INSERT } from '../scan/race-tags.ts';
import { key } from '../scan/test-kit.ts';
import { assign, desk, policy, uid, values } from './card-only-test-fixtures.ts';
import { expireCardDetails } from './repo-card-expiry.ts';

it('requires a physical current card and the same beneficiary proof before any save', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  const digital = await desk(f);
  expect(digital.receipt.choices).toEqual([]);
  expect((await digital.card('preview', digital.input)).status).toBe(409);
  expect(
    (
      await f.kit.post(f.scanner.headers, '/profile-desk/cancel', {
        caseId: digital.receipt.caseId,
        presentationId: digital.receipt.presentationId,
        expectedRevision: digital.receipt.revision,
        idempotencyKey: key(),
      })
    ).status,
  ).toBe(200);
  const assignment = await assign(f, uid);
  const active = await desk(f);
  expect(active.receipt.choices).toEqual(['card']);
  expect((await active.card('preview', { ...active.input, caseId: f.ctx.ids.id() })).status).toBe(
    409,
  );
  expect(
    (
      await active.card('preview', {
        ...active.input,
        evidence: { kind: 'basic', uid: '04AABBCCDDEE02' },
      })
    ).status,
  ).toBe(409);
  const notice = await active.previewCard();
  const save = { ...active.input, presentation: notice.presentation, volunteered: true, values };
  expect((await active.card('save', { ...save, values: { full_name: 'Real Name' } })).status).toBe(
    422,
  );
  expect((await active.card('save', { ...save, values: {} })).status).toBe(409);
  await run(f.db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [
    f.ctx.clock.now(),
    assignment,
  ]);
  expect((await active.card('save', save)).status).toBe(409);
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM profile_card_details WHERE pass_id=?', [
      f.pass.id,
    ]),
  ).toEqual({ n: 0 });
});

it('stores only an encrypted local set and spends one operation-bound receipt', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  const assignment = await assign(f, uid);
  const d = await desk(f);
  const { continuation } = await d.save();
  expect(
    await first(
      f.db,
      'SELECT length(ciphertext)>0 AS sealed,assignment_id FROM profile_card_details WHERE pass_id=?',
      [f.pass.id],
    ),
  ).toEqual({ sealed: 1, assignment_id: assignment });
  await expect(
    run(
      f.db,
      'UPDATE profile_card_details SET ciphertext=randomblob(20),iv=randomblob(12),wrapped_dek=randomblob(60) WHERE pass_id=?',
      [f.pass.id],
    ),
  ).rejects.toThrow('card-only record immutable');
  await expect(
    run(f.db, 'UPDATE profile_card_details SET wrapped_dek=randomblob(60) WHERE pass_id=?', [
      f.pass.id,
    ]),
  ).rejects.toThrow('card-only record immutable');
  expect((await d.act(continuation, key())).status).toBe(409);
  const admitted = await d.act(continuation);
  expect(admitted.status, JSON.stringify(await admitted.clone().json())).toBe(200);
  expect(await admitted.json()).toMatchObject({ kind: 'ok' });
  expect(
    await first(f.db, 'SELECT used_at FROM profile_card_views WHERE pass_id=?', [f.pass.id]),
  ).toEqual({
    used_at: f.ctx.clock.now(),
  });
  expect(
    await first(f.db, 'SELECT suppressed,required_lock FROM profile_checks WHERE org_id=?', [
      f.pass.orgId,
    ]),
  ).toEqual({
    suppressed: 1,
    required_lock: 1,
  });
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM profile_access_events WHERE pass_id=?', [
      f.pass.id,
    ]),
  ).toEqual({ n: 0 });
});

it('never transfers values across cards or repeats a disclosure after loss', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  const assignment = await assign(f, uid);
  await (await desk(f)).save();
  const other = '04AABBCCDDEE02';
  await assign(f, other);
  const d = await desk(f);
  const swapped = { ...d.input, evidence: { kind: 'basic', uid: other } };
  expect((await d.previewCard(swapped)).existing).toBe(false);
  const notice = await d.previewCard();
  expect(notice.existing).toBe(true);
  const read = { ...d.input, presentation: notice.presentation };
  expect((await d.card('view', { ...read, evidence: swapped.evidence })).status).toBe(409);
  const opened = await d.card('view', read);
  expect(opened.status, JSON.stringify(await opened.clone().json())).toBe(200);
  const display = (await opened.json()) as { receiptId: string; values: object };
  expect(display.values).toEqual(values);
  expect((await d.card('view', read)).status).toBe(409);
  await run(f.db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [
    f.ctx.clock.now(),
    assignment,
  ]);
  expect(
    await first(
      f.db,
      'SELECT ciphertext IS NULL AS erased,wrapped_dek IS NULL AS unwrapped FROM profile_card_details WHERE assignment_id=?',
      [assignment],
    ),
  ).toEqual({
    erased: 1,
    unwrapped: 1,
  });
  expect(
    (
      await d.card('outcome', {
        receiptId: display.receiptId,
        outcome: 'matched',
        idempotencyKey: key(),
      })
    ).status,
  ).toBe(409);
});

it('uses a fresh SUN reservation exactly once and never downgrades to a UID', async () => {
  const f = await protectedTap(policy);
  await f.decide('decline');
  const d = await desk(f);
  expect((await d.card('preview', d.input)).status).toBe(409);
  const reserved = (await (await f.reserve()).json()) as { presentation: string };
  const input = {
    ...d.input,
    idempotencyKey: f.operation.idempotencyKey,
    evidence: { kind: 'sun', presentation: reserved.presentation },
  };
  const notice = await d.previewCard(input);
  const save = { ...input, presentation: notice.presentation, values, volunteered: true };
  const response = await d.card('save', save);
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  expect((await d.card('save', save)).status).toBe(409);
  expect(
    await first(f.db, 'SELECT state FROM scan_presentations WHERE pass_id=?', [f.pass.id]),
  ).toEqual({ state: 'used' });
});

it('rejects stale permission and destroys the local key at the disclosed end', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  await assign(f, uid);
  const d = await desk(f);
  const { continuation } = await d.save();
  await run(
    f.db,
    'UPDATE profile_desk_permissions SET may_card=0,revision=revision+1 WHERE org_id=?',
    [f.pass.orgId],
  );
  expect((await d.act(continuation)).status).toBe(409);
  f.kit.clock.advance(600000);
  await expireCardDetails(
    createJobContext(f.ctx.env, 'profile.card_expiry', { clock: f.kit.clock }),
  );
  expect(
    await first(
      f.db,
      'SELECT ciphertext IS NULL AS erased,wrapped_dek IS NULL AS unwrapped,ended_at FROM profile_card_details WHERE pass_id=?',
      [f.pass.id],
    ),
  ).toEqual({
    erased: 1,
    unwrapped: 1,
    ended_at: f.ctx.clock.now(),
  });
});

it('rolls back when the issuer closes the assignment inside a save race', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  const assignment = await assign(f, uid);
  const d = await desk(f);
  const notice = await d.previewCard();
  const { result, fired } = await beforeBatch(
    f.kit.env,
    RACE_GRANT_INSERT,
    (db) =>
      run(db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [
        f.ctx.clock.now(),
        assignment,
      ]),
    () =>
      d.card('save', { ...d.input, presentation: notice.presentation, volunteered: true, values }),
  );
  expect(fired).toBe(true);
  expect(result.status).toBe(409);
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM profile_card_details WHERE pass_id=?', [
      f.pass.id,
    ]),
  ).toEqual({ n: 0 });
  expect(
    await first(f.db, 'SELECT state FROM profile_desk_cases WHERE id=?', [d.receipt.caseId]),
  ).toEqual({ state: 'open' });
});

it('permits one matched observation on a new presentation and leaves the central request refused', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  await assign(f, uid);
  await (await desk(f)).save();
  const d = await desk(f);
  const notice = await d.previewCard();
  const response = await d.card('view', { ...d.input, presentation: notice.presentation });
  const display = (await response.json()) as { receiptId: string };
  const outcome = { receiptId: display.receiptId, outcome: 'matched', idempotencyKey: key() };
  const recorded = await d.card('outcome', outcome);
  expect(recorded.status, JSON.stringify(await recorded.clone().json())).toBe(200);
  expect(await recorded.json()).toMatchObject({
    step: 'continue',
    continuation: display.receiptId,
  });
  expect((await d.card('outcome', outcome)).status).toBe(409);
  expect((await d.act(display.receiptId)).status).toBe(200);
  expect(
    await first(f.db, 'SELECT suppressed FROM profile_checks WHERE org_id=?', [f.pass.orgId]),
  ).toEqual({ suppressed: 1 });
});
