import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import {
  body,
  kit,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { closeHelpOnDevice } from './override-close-help.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;
const MIN = 60_000;

const approveLevel = (level: string) =>
  run(
    kit.env.DB,
    `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.approve', ?, 1)
     ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
    [`org:${kit.org.id}`, JSON.stringify(level)],
  );

async function setup(withAnswerer = true) {
  const t = await kit.scanTemplate('Levels desk', { actions: [SET] });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  const act = {
    idempotencyKey: key(),
    input: codeOf(pass),
    clientTs: kit.clock.now(),
    actionId: 'tier',
    value: 'Gold',
  };
  const answerer = withAnswerer ? await s.device('scan') : null;
  if (answerer) await s.bind(answerer, 'manager');
  const res = await raise(s.first.headers, { kind: 'approval', topic: 'act', act });
  expect(res.status, await res.clone().text()).toBe(200);
  const out = await body<{
    request: Req;
    needsLevel?: string;
    reachable?: boolean;
  }>(res);
  return { s, answerer, out, request: out.request };
}

describe('networked approval levels', () => {
  it('a raise reports the level it needs and how many people can answer', async () => {
    await approveLevel('medium');
    const { out } = await setup();
    expect(out).toMatchObject({ needsLevel: 'medium', reachable: true });
    expect(out.request).toMatchObject({ needsLevel: 'medium' });
  });

  it('a raise with nobody else signed in reaches no one', async () => {
    await approveLevel('medium');
    const { out } = await setup(false);
    expect(out.reachable).toBe(false);
  });

  it('a PIN-only responder below the level gets the level fields and no step-up', async () => {
    await approveLevel('top');
    const { answerer, request } = await setup();
    const res = await resolve(answerer?.headers ?? {}, request.id, 'approved', request.version);
    expect(res.status).toBe(403);
    const out = (await res.json()) as { have: string };
    expect(out).toMatchObject({ code: 'APPROVAL_LEVEL', required: 'top', stepUp: false });
    expect(['low', 'medium', 'high']).toContain(out.have);
    await approveLevel('medium');
  });

  it('an approval records the level it was decided at', async () => {
    await approveLevel('medium');
    const { answerer, request } = await setup();
    const done = await body<Req & { decidedLevel: string }>(
      await resolve(answerer?.headers ?? {}, request.id, 'approved', request.version),
    );
    expect(done.state).toBe('approved');
    expect(['medium', 'high', 'top']).toContain(done.decidedLevel);
    const audit = await first<{ detail: string }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE target_id = ? AND action = 'scan.approval.decided'",
      [request.id],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({
      via: 'remote',
      level: done.decidedLevel,
      factor: 'staff-pin',
    });
  });
});

describe('come here', () => {
  async function coming() {
    await approveLevel('medium');
    const c = await setup();
    const asked = c.request;
    const first = await resolve(c.answerer?.headers ?? {}, asked.id, 'come_here', asked.version);
    expect(first.status, await first.clone().text()).toBe(200);
    return { ...c, first: await body<Req>(first) };
  }

  it('keeps the claim, shows the coming name and extends the expiry to five minutes from now', async () => {
    const { answerer, request, first: done } = await coming();
    expect(done).toMatchObject({ state: 'claimed' });
    expect(typeof done.comingName).toBe('string');
    expect(done.expiresAt).toBe(kit.clock.now() + 5 * MIN);
    const read = await kit.get(answerer?.headers ?? {}, `/help/${request.id}`);
    expect(read.status).toBe(200);
  });

  it('a second come_here does not extend again', async () => {
    const { answerer, request, first: done } = await coming();
    kit.clock.set(kit.clock.now() + 2 * MIN);
    const again = await body<Req>(
      await resolve(answerer?.headers ?? {}, request.id, 'come_here', done.version),
    );
    expect(again.expiresAt).toBe(done.expiresAt);
    expect(again.comingName).toBe(done.comingName);
  });

  it('the requester reads who is coming', async () => {
    const { s, request } = await coming();
    const detail = await body<{ request: Req }>(
      await kit.get(s.first.headers, `/help/${request.id}`),
    );
    expect(detail.request.comingName).toBeTruthy();
  });
});

describe('a spent override closes the networked request', () => {
  it('a spent override closes the request as handled, resolved_by requester', async () => {
    await approveLevel('medium');
    const { s, request } = await setup();
    const row = await first<{ request_hash: string }>(
      kit.env.DB,
      'SELECT request_hash FROM scan_help_requests WHERE id = ?',
      [request.id],
    );
    await closeHelpOnDevice(
      kit.ctx,
      { orgId: kit.org.id, mode: 'live' },
      { scannerId: s.first.id, requestHash: row?.request_hash ?? '' },
    );
    const after = await first<{ state: string; resolved_by: string }>(
      kit.env.DB,
      'SELECT state, resolved_by FROM scan_help_requests WHERE id = ?',
      [request.id],
    );
    expect(after).toEqual({ state: 'handled', resolved_by: 'requester' });
  });
});

describe('a released claim', () => {
  it('clears who is coming for the requester', async () => {
    await approveLevel('medium');
    const c = await setup();
    const first = await body<Req>(
      await resolve(c.answerer?.headers ?? {}, c.request.id, 'come_here', c.request.version),
    );
    expect(first.comingName).toBeTruthy();
    const freed = await kit.post(c.answerer?.headers ?? {}, `/help/${c.request.id}/release`, {});
    expect(freed.status, await freed.clone().text()).toBe(200);
    const detail = await body<{ request: Req }>(
      await kit.get(c.s.first.headers, `/help/${c.request.id}`),
    );
    expect(detail.request.state).toBe('open');
    expect(detail.request.comingName ?? null).toBeNull();
  });
});

describe('who can answer', () => {
  it('does not count a staff-bound device an admin joined', async () => {
    await approveLevel('medium');
    const t = await kit.scanTemplate('Reach desk', { actions: [SET] });
    const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
    const answerer = await s.device('scan');
    await s.bind(answerer, 'manager');
    const admin = await makeUser(kit.fx, {});
    await run(kit.env.DB, 'UPDATE scanning_devices SET admin_user_id = ? WHERE scanner_id = ?', [
      admin.id,
      answerer.id,
    ]);
    const pass = await kit.scanPass(t, { tier: 'Silver' });
    const res = await raise(s.first.headers, {
      kind: 'approval',
      topic: 'act',
      act: {
        idempotencyKey: key(),
        input: codeOf(pass),
        clientTs: kit.clock.now(),
        actionId: 'tier',
        value: 'Gold',
      },
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await body<{ reachable?: boolean }>(res)).reachable).toBe(false);
  });
});
