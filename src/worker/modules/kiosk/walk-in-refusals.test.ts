import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrg, setLimit } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { recoverIssuanceDeliveries } from '../delivery/issuance-intent.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { insertHost } from './repo-hosts.ts';
import { setupWalkIn } from './walk-in-test-fixtures.ts';

let fx: Awaited<ReturnType<typeof setupWalkIn>>;
let kiosk: Record<string, string>;
const post = (b: unknown, h = kiosk) => fx.kit.post(h, '/kiosk/walk-in', b);
const slotsSpent = async () =>
  (
    await all<{ count: number }>(
      fx.kit.env.DB,
      "SELECT count FROM counters WHERE key LIKE 'kiosk:walkin:d:%'",
    )
  ).reduce((n, r) => n + r.count, 0);
const SEE_DESK = { screen: 'see_desk' };

beforeEach(async () => {
  fx = await setupWalkIn();
  kiosk = await fx.pair();
});

describe('a host the guest may pick', () => {
  const fields = [
    { key: 'firstName', required: true },
    { key: 'lastName', required: true },
    { key: 'email', required: true },
    { key: 'visiting', required: false },
  ];
  const host = async (orgId: string, mode: 'live' | 'test') => {
    const id = fx.kit.fx.ids.id();
    await insertHost(fx.kit.env.DB, {
      id,
      orgId,
      mode,
      displayName: 'Hal',
      email: 'hal@example.com',
      notify: false,
      active: true,
      createdAt: 1,
    });
    return id;
  };
  beforeEach(async () => {
    kiosk = await fx.pair(undefined, {}, { fields });
  });

  it.each([
    ['another org', true],
    ['another mode', false],
  ] as const)('refuses a real host of %s with no pass', async (_n, otherOrg) => {
    const org = otherOrg ? (await makeOrg(fx.kit.fx)).id : fx.kit.org.id;
    const id = await host(org, otherOrg ? 'live' : 'test');
    const before = await fx.state();
    expect((await post(fx.body({ hostId: id }))).status).toBe(422);
    expect(await fx.state()).toEqual(before);
  });

  it('accepts a host of this org and mode', async () => {
    const id = await host(fx.kit.org.id, 'live');
    expect((await post(fx.body({ hostId: id }))).status).toBe(200);
  });
});

describe('an open kiosk_admit', () => {
  it('is cancelled by a walk-in', async () => {
    const id = fx.kit.fx.ids.id();
    const scanner = fx.scannerId();
    await run(
      fx.kit.env.DB,
      `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, raised_at, expires_at, idempotency_key)
       VALUES (?, ?, 'live', 'ses', ?, 'help', 'kiosk_admit', 'desk', 1, 9999999999999, ?)`,
      [id, fx.kit.org.id, scanner ?? '', id],
    );
    expect((await post(fx.body())).status).toBe(200);
    const row = await first<{ state: string }>(
      fx.kit.env.DB,
      'SELECT state FROM scan_help_requests WHERE id = ?',
      [id],
    );
    expect(row?.state).toBe('cancelled');
  });
});

describe('issuing refused', () => {
  it('answers see_desk with no pass or object, gives the cap back and logs a code', async () => {
    await setLimit(fx.kit.env.DB, fx.kit.org.id, 'passes.issuePaused', 1);
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const before = await fx.state();
    const spentBefore = await slotsSpent();
    const res = await post(fx.body());
    expect(await res.json()).toEqual(SEE_DESK);
    expect(await fx.state()).toEqual(before);
    expect(await slotsSpent()).toBe(spentBefore);
    expect(JSON.stringify(spy.mock.calls)).toContain('OVERAGE_CAP_REACHED');
    spy.mockRestore();
  });
});

describe('Test mode', () => {
  it('works without the entitlement', async () => {
    await setLimit(fx.kit.env.DB, fx.kit.org.id, 'scanning.kioskWalkIn', 0);
    const test = await fx.pair([], { mode: 'test' }, { handoff: 'email' });
    const res = await post(fx.body({ acceptances: [] }), test);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()) as { screen: string }).toMatchObject({ screen: 'welcome' });
    const ctx = jobCtxOf(fx.kit);
    await recoverIssuanceDeliveries(ctx);
    const queued = await all<{ id: string }>(
      fx.kit.env.DB,
      "SELECT id FROM outbox WHERE kind = 'email'",
    );
    for (const q of queued) await handleEmailSend({ kind: 'email.send', outboxId: q.id }, ctx);
    const captured = await all<{ recipient: string }>(
      fx.kit.env.DB,
      'SELECT recipient FROM captured_emails',
    );
    expect(captured.map((c) => c.recipient)).toEqual(['zelda.q@example.com']);
  });
});
