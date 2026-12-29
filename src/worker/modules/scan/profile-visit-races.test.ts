import { expect, it } from 'vitest';
import {
  PresentationIntentSchema,
  PresentationReceiptSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first } from '../../platform/db.ts';
import { protectedTap } from './presentation-test-fixtures.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key, startScanCredentialTransfer } from './test-kit.ts';

it('releases one advance approval to one reader and preserves the disclosure after transfer stops the act', async () => {
  const f = await fixture(true, true);
  await f.decide('accept');
  const other = await f.device();
  async function prepare(headers: typeof f.scanner.headers) {
    const result = ProfilePreflightResultSchema.parse(await (await f.preflight(headers)).json());
    if (result.step !== 'wait') throw new Error('Missing staff check');
    const { attemptId } = result;
    const post = (op: string, payload: object) =>
      f.kit.post(headers, `/profile-checks/${attemptId}/${op}`, payload);
    const open = () => post('view', { operation: 'open' });
    return { open, attemptId, post, headers };
  }
  const one = await prepare(f.scanner.headers);
  const two = await prepare(other.headers);
  const count = () =>
    first(f.db, 'SELECT count(*) n FROM profile_access_events WHERE pass_id=?', [f.pass.id]);
  expect(await count()).toEqual({ n: 0 });
  const replies = await Promise.all([one.open(), two.open()]);
  const parsed = await Promise.all(
    replies.map(async (r) => {
      expect(r.status).toBeLessThan(500);
      return StaffProfileViewSchema.safeParse(await r.json());
    }),
  );
  const winner = parsed.findIndex((r) => r.success && r.data.step === 'display');
  expect(parsed.filter((r) => r.success && r.data.step === 'display')).toHaveLength(1);
  const response = parsed[winner]?.data;
  if (response?.step !== 'display') throw new Error('Missing private display');
  const reader = winner === 0 ? one : two;
  expect(await count()).toEqual({ n: 1 });
  expect(await (await reader.open()).json()).toEqual({ step: 'viewed' });
  const outcome = await reader.post('outcome', {
    receiptId: response.receiptId,
    outcome: 'matched',
    idempotencyKey: key(),
  });
  expect(outcome.status).toBe(200);
  await startScanCredentialTransfer(f.kit, f.pass.id);
  const act = await f.kit.post(reader.headers, '/actions', {
    ...f.body,
    clientTs: f.ctx.clock.now(),
    continuation: reader.attemptId,
  });
  expect(act.status).toBe(409);
  expect(await count()).toEqual({ n: 1 });
  expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
});

it('consumes a SUN counter across two independently authorized readers even when the winning response is lost and cancelled', async () => {
  const f = await protectedTap();
  const other = await f.device();
  const second = { ...f.operation, idempotencyKey: key() };
  const next = PresentationIntentSchema.parse(
    await (await f.post('/intent', second, other.headers)).json(),
  );
  const requests = [
    { headers: f.scanner.headers, intent: f.intent, op: f.operation },
    { headers: other.headers, intent: next, op: second },
  ];
  const replies = await Promise.all(
    requests.map((r) => f.post('', { intent: r.intent, evidence: f.evidence }, r.headers)),
  );
  expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = requests[replies.findIndex((r) => r.ok)];
  if (!winner) throw new Error('No authorized reader');
  const status = await f.post(
    '/status',
    { idempotencyKey: winner.op.idempotencyKey },
    winner.headers,
  );
  const { state, presentation } = PresentationReceiptSchema.parse(await status.json());
  expect(state).toBe('reserved');
  expect((await f.post('/cancel', { presentation }, winner.headers)).status).toBe(200);
  expect(
    (await f.preflight(winner.headers, { ...winner.op, input: { presentation } })).status,
  ).toBe(409);
  const repeat = await f.post('/intent', { ...f.operation, idempotencyKey: key() });
  expect((await f.post('', { intent: await repeat.json(), evidence: f.evidence })).status).toBe(
    409,
  );
  expect(await f.counter()).toEqual({ ctr: 2 });
  expect(
    await first(f.db, 'SELECT count(*) n FROM scan_presentations WHERE pass_id=?', [f.pass.id]),
  ).toEqual({ n: 1 });
  expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
});
