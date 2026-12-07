import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { insertHost } from './repo-hosts.ts';
import { walkInSeams } from './walk-in.ts';
import { setupWalkIn } from './walk-in-test-fixtures.ts';

let fx: Awaited<ReturnType<typeof setupWalkIn>>;
let kiosk: Record<string, string>;
const post = (b: unknown, h = kiosk) => fx.kit.post(h, '/kiosk/walk-in', b);
let base: { spent: number; state: number[] };
const rawSpent = async () =>
  (
    await all<{ count: number }>(
      fx.kit.env.DB,
      "SELECT count FROM counters WHERE key LIKE 'kiosk:walkin:d:%'",
    )
  ).reduce((n, r) => n + r.count, 0);
const spent = async () => (await rawSpent()) - base.spent;
const state = async () => (await fx.state()).map((n, i) => n - (base.state[i] ?? 0));
const SEE_DESK = { screen: 'see_desk' };

// One setup for the file: every test reads its counters as a delta from `base`, and the one that needs a fresh
// kiosk (the attempt cap) pairs its own.
beforeAll(async () => {
  fx = await setupWalkIn();
  kiosk = await fx.pair();
});
beforeEach(async () => {
  base = { spent: await rawSpent(), state: await fx.state() };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await run(fx.kit.env.DB, 'DROP TRIGGER IF EXISTS fail_after');
});

/** After the pass exists the answer is settled: see_desk is stored, the slot stays spent, a retry writes nothing. */
describe.each([
  ['the acceptance batch', 'scan_agreement_acceptances'],
  ['the check-in', 'scans'],
])('a failure at %s after the pass exists', (_name, table) => {
  it('answers see_desk, keeps the cap spent and replays without writing', async () => {
    await run(
      fx.kit.env.DB,
      `CREATE TRIGGER fail_after BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    const b = fx.body();
    const res = await post(b);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SEE_DESK);
    const [passes, , objects] = await state();
    expect(passes).toBe(1);
    expect(objects).toBe(table === 'scans' ? 1 : 0);
    expect(await spent()).toBe(1);
    await run(fx.kit.env.DB, 'DROP TRIGGER fail_after');
    const before = await state();
    const again = await post(b);
    expect(await again.json()).toEqual(SEE_DESK);
    expect(await state()).toEqual(before);
    expect((await post(fx.body())).status).toBe(200);
    expect(await spent()).toBe(2);
  });
});

describe('a throw out of createPassIdempotent after the pass committed', () => {
  it('is settled: welcome without a handoff, the slot stays spent, the check-in is written and a replay writes nothing', async () => {
    const paired = await fx.pair([], {}, { handoff: 'email' });
    const db = fx.kit.env.DB;
    const prepare = db.prepare.bind(db);
    // The mail enqueue refuses after the batch: a cancelled intent is a 409 DELIVERY_STALE for the caller.
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (/FROM pass_issuance_deliveries WHERE pass_id/.test(sql))
        throw new ConflictError('stale', 'DELIVERY_STALE');
      return prepare(sql);
    });
    const b = fx.body({ acceptances: [] });
    const res = await post(b, paired);
    expect(res.status).toBe(200);
    const first = (await res.json()) as Record<string, unknown>;
    expect(first.screen).toBe('welcome');
    expect(first).not.toHaveProperty('handoff');
    expect(first).not.toHaveProperty('maskedEmail');
    spy.mockRestore();
    const [passes, , , scans] = [...(await state()), await fx.count('scans')];
    expect(passes).toBe(1);
    expect(scans).toBeGreaterThan(0);
    expect(await spent()).toBe(1);
    const before = await state();
    expect(await (await post(b, paired)).json()).toEqual(first);
    expect(await state()).toEqual(before);
    expect(await spent()).toBe(1);
  });
});

describe('a run that finds the pass already has its acceptances', () => {
  it('stores them once and drops the second run signatures', async () => {
    const agreed = await fx.pair([fx.agreement.agreement], {}, { handoff: 'email' });
    const db = fx.kit.env.DB;
    const prepare = db.prepare.bind(db);
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (/FROM pass_issuance_deliveries WHERE pass_id/.test(sql))
        throw new ConflictError('stale', 'DELIVERY_STALE');
      return prepare(sql);
    });
    const b = fx.body();
    expect(await (await post(b, agreed)).json()).toMatchObject({ screen: 'welcome' });
    const once = await state();
    expect(once[1]).toBe(1);
    // The settled answer is lost (a crash before it was stored): the retry re-runs the whole request.
    await run(db, 'DELETE FROM idempotent_requests');
    // Same key, no stored answer: the guest is already checked in, so the re-run still answers welcome.
    expect(await (await post(b, agreed)).json()).toMatchObject({ screen: 'welcome' });
    spy.mockRestore();
    expect(await state()).toEqual(once);
  });
});

describe('a pre-commit failure', () => {
  it('gives the slot back and releases the key', async () => {
    vi.spyOn(fx.kit.env.BUCKET, 'put').mockRejectedValueOnce(new Error('down'));
    const b = fx.body();
    expect((await post(b)).status).toBe(503);
    expect(await spent()).toBe(0);
    expect((await post(b)).status).toBe(200);
    expect(await spent()).toBe(1);
  });
});

describe('the K7 seams', () => {
  it('a failing seam keeps the welcome and the spent cap; a replay reissues only the handoff', async () => {
    const handoff = vi.spyOn(walkInSeams, 'handoff').mockRejectedValue(new Error('x'));
    const notice = vi.spyOn(walkInSeams, 'hostNotice').mockRejectedValueOnce(new Error('y'));
    const b = fx.body();
    const res = await post(b);
    expect(await res.json()).toEqual({ screen: 'welcome', greet: 'Zelda' });
    expect(await spent()).toBe(1);
    const before = await state();
    expect(await (await post(b)).json()).toEqual({ screen: 'welcome', greet: 'Zelda' });
    expect(await state()).toEqual(before);
    expect(handoff.mock.calls.map((c) => c[3])).toEqual([false, true]);
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it('the stored body never holds a handoff URL, and no seam runs for a guest who was not entered', async () => {
    const issued = {
      id: 'h1',
      token: 't',
      url: 'https://handoff.example/abc',
      expiresAt: 1,
    };
    const handoff = vi.spyOn(walkInSeams, 'handoff').mockResolvedValue(issued);
    await post(fx.body());
    const stored = await all<{ body: string }>(
      fx.kit.env.DB,
      'SELECT body FROM idempotent_requests',
    );
    expect(JSON.stringify(stored)).not.toContain('handoff.example');
    expect(handoff).toHaveBeenCalledTimes(1);
    await run(
      fx.kit.env.DB,
      "CREATE TRIGGER fail_after BEFORE INSERT ON scans BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    expect(await (await post(fx.body())).json()).toEqual(SEE_DESK);
    expect(handoff).toHaveBeenCalledTimes(1);
  });
});

describe('the real seams', () => {
  it('a walk-in issues one handoff and queues one host notice; a replay reissues the link and mails nobody', async () => {
    const send = vi.spyOn(fx.kit.env.JOBS, 'send');
    const hostId = 'host-seam-1';
    await insertHost(fx.kit.env.DB, {
      id: hostId,
      orgId: fx.kit.org.id,
      mode: 'live',
      displayName: 'Sam Host',
      email: 'sam.host@corp.test',
      notify: true,
      active: true,
      createdAt: 1,
    });
    const paired = await fx.pair(
      [fx.agreement.agreement],
      {},
      {
        emailHost: true,
        fields: [
          { key: 'firstName', required: true },
          { key: 'lastName', required: true },
          { key: 'email', required: true },
          { key: 'visiting', required: true },
        ],
      },
    );
    const b = fx.body({ hostId });
    const first = (await (await post(b, paired)).json()) as {
      screen: string;
      hostNotified?: boolean;
      hostName?: string;
      handoff?: { id: string; url: string };
    };
    expect(first).toMatchObject({ screen: 'welcome', hostNotified: true, hostName: 'Sam' });
    const rows = await all<{ body: string }>(
      fx.kit.env.DB,
      'SELECT body FROM idempotent_requests WHERE key = ?',
      [b.idempotencyKey],
    );
    expect(rows[0]?.body ?? '').not.toContain('Sam');
    expect(first.handoff?.url).toMatch(/^https:\/\/.+\/h\/[^/]+$/);
    const notices = () =>
      send.mock.calls.filter((c) => (c[0] as { kind: string }).kind === 'kiosk.host_notice');
    const open = () =>
      all<{ id: string }>(
        fx.kit.env.DB,
        'SELECT id FROM scan_kiosk_handoffs WHERE scanner_id = ? AND revoked_at IS NULL AND opened_at IS NULL',
        [fx.scannerId()],
      );
    expect(await open()).toHaveLength(1);
    expect(notices()).toHaveLength(1);
    const again = (await (await post(b, paired)).json()) as typeof first;
    expect(again.hostNotified).toBeUndefined();
    expect(again).toMatchObject({ hostName: 'Sam' });
    expect(again.handoff?.id).not.toBe(first.handoff?.id);
    expect(await open()).toEqual([{ id: again.handoff?.id }]);
    expect(notices()).toHaveLength(1);
  });
});

describe('the caps', () => {
  it('counts attempts that are refused and never gives them back', async () => {
    const { WALK_IN_ATTEMPTS_PER_10_MIN } = await import('./walk-in-caps.ts');
    const fresh = await fx.pair();
    const bad = () => post({ ...fx.body(), acceptances: [] }, fresh);
    for (let i = 0; i < WALK_IN_ATTEMPTS_PER_10_MIN; i++) expect((await bad()).status).toBe(422);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const over = await post(fx.body(), fresh);
    expect(over.status).toBe(200);
    expect(await over.json()).toEqual({ screen: 'see_desk' });
    const text = JSON.stringify(warn.mock.calls);
    expect(text).toContain('kiosk.walk_in.capped');
    expect(text).toContain('KIOSK_WALK_IN_CAPPED');
  });
});

describe('what the walk-in must not leak', () => {
  it('logs events on the R2-failure and see_desk paths with no guest detail', async () => {
    const sinks = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    vi.spyOn(fx.kit.env.BUCKET, 'put').mockRejectedValueOnce(new Error('down'));
    await post(fx.body());
    await run(
      fx.kit.env.DB,
      "CREATE TRIGGER fail_after BEFORE INSERT ON scans BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    await post(fx.body());
    await run(fx.kit.env.DB, 'DROP TRIGGER fail_after');
    await setLimit(fx.kit.env.DB, fx.kit.org.id, 'passes.issuePaused', 1);
    try {
      await post(fx.body());
    } finally {
      await setLimit(fx.kit.env.DB, fx.kit.org.id, 'passes.issuePaused', 0);
    }
    const text = JSON.stringify(sinks.flatMap((s) => s.mock.calls));
    expect(text).toContain('kiosk.walk_in.signature_store_failed');
    expect(text).toContain('kiosk.walk_in.post_commit_failed');
    expect(text).toContain('kiosk.walk_in.refused');
    for (const secret of ['Zelda', 'Quartermain', 'example.com'])
      expect(text).not.toContain(secret);
  });
});

describe('the stored replay answer', () => {
  it('holds no name or address; a replay names the guest from its own request', async () => {
    const paired = await fx.pair([], {}, { handoff: 'email' });
    const b = fx.body({ acceptances: [] });
    const first = (await (await post(b, paired)).json()) as Record<string, unknown>;
    expect(first).toMatchObject({
      screen: 'welcome',
      greet: 'Zelda',
      maskedEmail: 'z•••@e•••.com',
    });
    const rows = await all<{ body: string }>(
      fx.kit.env.DB,
      'SELECT body FROM idempotent_requests WHERE key = ?',
      [b.idempotencyKey],
    );
    expect(rows).toHaveLength(1);
    const stored = rows[0]?.body ?? '';
    expect(stored).not.toMatch(/Zelda|z•••|example/i);
    const again = (await (await post(b, paired)).json()) as Record<string, unknown>;
    expect(again).toMatchObject({
      screen: 'welcome',
      greet: 'Zelda',
      maskedEmail: 'z•••@e•••.com',
    });
  });
});
