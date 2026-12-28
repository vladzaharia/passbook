import { expect, it } from 'vitest';
import { ScanOutcomeSchema } from '../../../shared/contracts/scan.ts';
import { first, run } from '../../platform/db.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

async function setup(askAt: 'when_added' | 'first_scan' = 'when_added', staffed = true) {
  const f = await fixture(
    false,
    staffed,
    { outputs: ['city'], allowedRequired: [false] },
    undefined,
    { askAt },
  );
  const scan = async (operation = key(), clientTs = f.kit.clock.now()) => {
    const r = await f.kit.post(f.scanner.headers, '/actions', {
      ...f.body,
      idempotencyKey: operation,
      clientTs,
    });
    expect(r.status).toBe(200);
    return ScanOutcomeSchema.parse(await r.json());
  };
  const view = async (id: string | null, receiptId?: string, headers = f.scanner.headers) => {
    const r = await f.kit.post(
      headers,
      `/profile-checks/${id}/view`,
      receiptId ? { operation: 'optional_refresh', receiptId } : { operation: 'optional' },
    );
    expect(r.status).toBe(200);
    return r.json<{ step: string; receiptId: string; outputs: unknown[] }>();
  };
  return { ...f, scan, view };
}

it('allows one narrow, private view at the original named staff visit, with no replay exposure', async () => {
  const f = await setup();
  await f.decide('accept');
  const operation = key();
  const visit = await f.scan(operation);
  expect(visit).toMatchObject({ kind: 'ok', optionalView: true, replay: false });
  expect(ScanOutcomeSchema.safeParse({ ...visit, replay: true }).success).toBe(false);
  expect(ScanOutcomeSchema.safeParse({ ...visit, partyReady: true }).success).toBe(false);
  expect(JSON.stringify(visit)).not.toMatch(/Seattle|Tacoma|Alex Example|Alex Sample|birth_date/);
  expect(await f.view(visit.scanId, undefined, (await f.device()).headers)).toEqual({
    step: 'desk',
  });
  expect(await f.view(visit.scanId)).toEqual({
    step: 'display',
    receiptId: expect.any(String),
    expiresAt: expect.any(Number),
    use: 'once',
    outputs: [{ output: 'city', value: expect.stringMatching(/Seattle|Tacoma/) }],
  });
  expect(await f.view(visit.scanId)).toEqual({ step: 'viewed' });
  expect(await f.scan(operation)).not.toHaveProperty('optionalView');
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM profile_access_events WHERE optional_scan_id=?', [
      visit.scanId,
    ]),
  ).toEqual({ n: 1 });
});

it.each(['pending', 'declined', 'first_scan', 'anonymous', 'late', 'disabled'] as const)(
  'never depends on optional approval or offers a view while %s',
  async (state) => {
    const f = await setup(
      state === 'first_scan' ? 'first_scan' : 'when_added',
      state !== 'anonymous',
    );
    if (state === 'declined') await f.decide('decline');
    else if (state !== 'pending' && state !== 'first_scan') await f.decide('accept');
    if (state === 'disabled') f.kit.env.PROFILE_VIEWS_ENABLED = '0';
    const visit = await f.scan(key(), f.kit.clock.now() - (state === 'late' ? 15000 : 0));
    expect(visit.kind).toBe('ok');
    expect(visit).not.toHaveProperty('optionalView');
    if (state === 'first_scan') await f.decide('accept');
    if (state !== 'anonymous') expect(await f.view(visit.scanId)).toEqual({ step: 'desk' });
  },
);

it.each(['withdrawn', 'different session', 'new encounter', 'timeout', 'disabled'] as const)(
  'closes an active optional view after %s',
  async (state) => {
    const f = await setup();
    await f.decide('accept');
    const visit = await f.scan();
    expect(visit.optionalView).toBe(true);
    const shown = await f.view(visit.scanId);
    expect(shown.step).toBe('display');
    expect(await f.view(visit.scanId, shown.receiptId)).toEqual({ step: 'unchanged' });
    if (state === 'withdrawn') await f.decide('withdraw');
    if (state === 'different session')
      await run(f.db, 'UPDATE scans SET session_id=? WHERE id=?', [f.ctx.ids.id(), visit.scanId]);
    if (state === 'new encounter') await f.scan();
    if (state === 'timeout') f.kit.clock.advance(15000);
    if (state === 'disabled') f.kit.env.PROFILE_VIEWS_ENABLED = '0';
    expect(await f.view(visit.scanId, shown.receiptId)).toEqual({ step: 'desk' });
  },
);

it('serializes an optional disclosure and refuses a parallel opening', async () => {
  const f = await setup();
  await f.decide('accept');
  const visit = await f.scan();
  const results = await Promise.all([f.view(visit.scanId), f.view(visit.scanId)]);
  expect(results.filter((row) => row.step === 'display')).toHaveLength(1);
  expect(results.filter((row) => 'outputs' in row)).toHaveLength(1);
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM profile_access_events WHERE optional_scan_id=?', [
      visit.scanId,
    ]),
  ).toEqual({ n: 1 });
});

it('withdrawal before opening closes the visit without recording an access', async () => {
  const f = await setup();
  await f.decide('accept');
  const visit = await f.scan();
  expect(visit.optionalView).toBe(true);
  await f.decide('withdraw');
  expect(await f.view(visit.scanId)).toEqual({ step: 'desk' });
  expect(
    await first(f.db, 'SELECT id FROM profile_access_events WHERE optional_scan_id=?', [
      visit.scanId,
    ]),
  ).toBeNull();
});
