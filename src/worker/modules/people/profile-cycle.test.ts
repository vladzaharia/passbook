import { expect, it } from 'vitest';
import { PresentationReceiptSchema } from '../../../shared/contracts/scan-credentials.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first } from '../../platform/db.ts';
import { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { assign, desk, policy, uid, values } from './card-only-test-fixtures.ts';

it('blocks a stale manager handoff without interrupting cancellation or exposing the case', async () => {
  const f = await fixture(true, true);
  const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
  if (step.step !== 'review') throw new Error('Missing Test prompt');
  const { attemptId } = step.request;
  const mint = () =>
    f.kit.post(f.scanner.headers, `/profile-checks/${attemptId}/referral`, {
      idempotencyKey: key(),
    });
  f.kit.env.PROFILE_PROMPTS_ENABLED = '0';
  expect((await mint()).status).toBe(404);
  f.kit.env.PROFILE_PROMPTS_ENABLED = '1';
  const prepared = await (await mint()).json<{ dispatchRef: string }>();
  const { dispatchRef } = prepared;
  f.kit.env.PROFILE_VIEWS_ENABLED = '0';
  const post = (path: string, body: object) =>
    f.kit.post(f.scanner.headers, `/profile-referrals/${path}`, body);
  expect((await post('exchange', { dispatchRef, idempotencyKey: key() })).status).toBe(404);
  expect((await post('cancel', { dispatchRef })).status).toBe(200);
  expect(
    await first(f.db, 'SELECT state,help_id FROM profile_help_referrals WHERE attempt_id=?', [
      attemptId,
    ]),
  ).toEqual({ state: 'cancelled', help_id: null });
});

it('refuses disabled local details, a stale form and a previously approved continuation', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  await assign(f, uid);
  const d = await desk(f);
  const notice = await d.previewCard();
  f.kit.env.PROFILE_PROMPTS_ENABLED = '0';
  expect(
    (
      await d.card('save', {
        ...d.input,
        presentation: notice.presentation,
        values,
        volunteered: true,
      })
    ).status,
  ).toBe(409);
  expect(
    await first(f.db, 'SELECT id FROM profile_card_details WHERE pass_id=?', [f.pass.id]),
  ).toBeNull();
  f.kit.env.PROFILE_PROMPTS_ENABLED = '1';
  const { continuation } = await d.save();
  const next = await desk(f);
  const preview = await next.previewCard();
  f.kit.env.PROFILE_VIEWS_ENABLED = '0';
  expect(
    (await next.card('view', { ...next.input, presentation: preview.presentation })).status,
  ).toBe(409);
  expect((await d.act(continuation)).status).toBe(409);
  expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
});

it('does not burn a fresh counter after disabling views, but recovers and cancels an older reservation', async () => {
  const f = await protectedTap();
  f.kit.env.PROFILE_VIEWS_ENABLED = '0';
  expect((await f.post('/intent', f.operation)).status).toBe(409);
  expect((await f.post('', { intent: f.intent, evidence: f.evidence })).status).toBe(409);
  expect(await f.counter()).toEqual({ ctr: 1 });
  f.kit.env.PROFILE_VIEWS_ENABLED = '1';
  const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
  f.kit.env.PROFILE_VIEWS_ENABLED = '0';
  expect(await (await f.status()).json()).toEqual(receipt);
  expect(
    await (await f.post('/cancel', { presentation: receipt.presentation })).json(),
  ).toMatchObject({ state: 'cancelled' });
  expect(await f.counter()).toEqual({ ctr: 2 });
});
