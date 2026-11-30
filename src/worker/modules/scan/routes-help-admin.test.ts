import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { createScannerStore } from './auth-store.ts';
import { kit, makeHelpSession, raised, setupActionFixture } from './help-raise-test-fixtures.ts';
import { grantScanMembership } from './test-kit.ts';

const fake = fakeAuth('https://wallet.test');
let app: ReturnType<typeof createApp>;
let call: (path: string, headers?: Record<string, string>) => Promise<Response>;
let session: Awaited<ReturnType<typeof makeHelpSession>>;
let other: Awaited<ReturnType<typeof makeHelpSession>>;
let mine: { id: string };
let second: { id: string };
let theirs: { id: string };
let testRow: { id: string };
let outsider: Record<string, string>;
const ids = (body: { items: { id: string }[] }) => body.items.map((r) => r.id);

beforeAll(async () => {
  await setupActionFixture();
  fake.bindSessions(kit.env.DB, kit.clock);
  fake.bindApiKeys(kit.env, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  call = (path, headers = fake.admin()) =>
    Promise.resolve(
      app.request(`https://wallet.test/api/v1/scan-help${path}`, { headers }, kit.env),
    );
  session = await makeHelpSession();
  mine = await raised(session.first.headers);
  kit.clock.advance(1000);
  const second_device = await session.device('scan');
  await session.bind(second_device, 'desk');
  second = await raised(second_device.headers, {
    idempotencyKey: '0190a7b0-0000-7000-8000-0000000000aa',
  });
  const org = await makeOrg(kit.fx);
  other = await makeHelpSession({ orgId: org.id });
  theirs = await raised(other.first.headers);
  const testSession = await makeHelpSession({ mode: 'test' });
  testRow = await raised(testSession.first.headers);
  outsider = fake.session({ userId: (await makeUser(kit.fx)).id, roles: ['user'] });
});

describe('GET /scan-help', () => {
  it('lists a session newest first for an admin', async () => {
    const res = await call(`?sessionId=${session.sessionId}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string }[] };
    expect(ids(body)).toEqual([second.id, mine.id]);
    expect(ids(body)).not.toContain(theirs.id);
  });

  it('a session user must name the session', async () => {
    await expectProblem(await call(''), 422, 'VALIDATION');
  });

  it('filters by scannerId (requester or decider), state and dates', async () => {
    const q = (extra: string) => call(`?sessionId=${session.sessionId}&${extra}`);
    const byDevice = (await (await q(`scannerId=${session.first.id}`)).json()) as {
      items: { id: string }[];
    };
    expect(ids(byDevice)).toEqual([mine.id]);
    await run(kit.env.DB, 'UPDATE scan_help_requests SET decided_by_scanner_id=? WHERE id=?', [
      session.first.id,
      second.id,
    ]);
    const either = (await (await q(`scannerId=${session.first.id}`)).json()) as {
      items: { id: string }[];
    };
    expect(ids(either).sort()).toEqual([mine.id, second.id].sort());
    expect(ids((await (await q('state=denied')).json()) as { items: { id: string }[] })).toEqual(
      [],
    );
    expect(ids((await (await q('state=open')).json()) as { items: { id: string }[] })).toHaveLength(
      2,
    );
    const row = (await (await call(`/${second.id}`)).json()) as { raisedAt: number };
    expect(
      ids((await (await q(`from=${row.raisedAt}`)).json()) as { items: { id: string }[] }),
    ).toEqual([second.id]);
    expect(
      ids((await (await q(`to=${row.raisedAt - 1}`)).json()) as { items: { id: string }[] }),
    ).toEqual([mine.id]);
  });

  it('a key lists its own org without naming a session, and not the other mode', async () => {
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scan-setup:read'] });
    const body = (await (await call('', key)).json()) as { items: { id: string }[] };
    expect(ids(body)).toEqual(expect.arrayContaining([mine.id, second.id]));
    expect(ids(body)).not.toContain(theirs.id);
    expect(ids(body)).not.toContain(testRow.id);
    const testKey = fake.apiKey({ orgId: kit.org.id, scopes: ['scan-setup:read'], mode: 'test' });
    expect(ids((await (await call('', testKey)).json()) as { items: { id: string }[] })).toEqual([
      testRow.id,
    ]);
  });

  it('refuses a key without the scope and an outsider', async () => {
    await expectProblem(
      await call('', fake.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] })),
      403,
      'MISSING_SCOPE',
    );
    const res = await call(`?sessionId=${session.sessionId}`, outsider);
    expect(res.status).toBe(404);
    // An admin of this org finds no session of another.
    expect((await call(`?sessionId=${other.sessionId}`)).status).toBe(404);
  });
});

describe('GET /scan-help by scanner and cursor', () => {
  it('lists one scanner’s requests with no sessionId, inside its session', async () => {
    const res = await call(`?scannerId=${session.first.id}`);
    expect(res.status, await res.clone().text()).toBe(200);
    const listed = ids((await res.json()) as { items: { id: string }[] });
    expect(listed).toContain(mine.id);
    expect(listed).not.toContain(theirs.id);
    await expectProblem(
      await call(`?scannerId=${other.first.id}`),
      404,
      'SCANNING_SESSION_NOT_FOUND',
    );
    await expectProblem(await call('?scannerId=missing'), 404, 'HELP_NOT_FOUND');
    expect((await call(`?scannerId=${session.first.id}`, outsider)).status).toBe(404);
  });

  it('a cursor from the other mode positions nothing', async () => {
    const res = await call(`?sessionId=${session.sessionId}&cursor=${testRow.id}`);
    expect(ids((await res.json()) as { items: { id: string }[] })).toEqual([]);
  });
});

describe('GET /scan-help/{id}', () => {
  it('reads as not found for a member without scanning:read', async () => {
    const user = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, kit.org.id, user.id, ['template_author']);
    const headers = fake.session({ userId: user.id, roles: ['user'] });
    await expectProblem(await call(`/${mine.id}`, headers), 404, 'HELP_NOT_FOUND');
  });

  it('reads one request for an admin and a key', async () => {
    expect(await (await call(`/${mine.id}`)).json()).toMatchObject({ id: mine.id, state: 'open' });
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scan-setup:read'] });
    const r = await call(`/${mine.id}`, key);
    expect(r.status, await r.clone().text()).toBe(200);
  });

  it('is the same 404 for a missing id, another org, another mode and an outsider', async () => {
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scan-setup:read'] });
    for (const [id, headers] of [
      ['missing', fake.admin()],
      [theirs.id, key],
      [testRow.id, key],
      [mine.id, outsider],
    ] as const)
      await expectProblem(await call(`/${id}`, headers), 404, 'HELP_NOT_FOUND');
  });

  it('refuses a key without the scope', async () => {
    await expectProblem(
      await call(`/${mine.id}`, fake.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] })),
      403,
      'MISSING_SCOPE',
    );
  });
});

describe('POST /scan-help/{id}/resolve', () => {
  const post = (id: string, outcome: string, headers: Record<string, string> = fake.admin()) =>
    Promise.resolve(
      app.request(
        `https://wallet.test/api/v1/scan-help/${id}/resolve`,
        {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ outcome }),
        },
        kit.env,
      ),
    );

  it('refuses an API key even with the scope', async () => {
    const key = fake.apiKey({ orgId: kit.org.id, scopes: ['scanning:write'] });
    await expectProblem(await post(mine.id, 'handled', key), 401, 'UNAUTHENTICATED');
  });

  it('is a 404 for another org and for an outsider', async () => {
    await expectProblem(await post(theirs.id, 'handled'), 404, 'HELP_NOT_FOUND');
    await expectProblem(await post(mine.id, 'handled', outsider), 404, 'HELP_NOT_FOUND');
  });

  it('refuses approve and deny', async () => {
    await expectProblem(await post(mine.id, 'approved'), 422, 'VALIDATION');
  });

  it('closes a request, audits it, repeats as a no-op and refuses a second outcome', async () => {
    const res = await post(mine.id, 'handled');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ id: mine.id, state: 'handled', resolvedBy: 'admin' });
    const rows = await all<{ action: string }>(
      kit.env.DB,
      "SELECT action FROM audit_log WHERE target_id = ? AND action LIKE 'scan.help.%'",
      [mine.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['scan.help.handled']);
    expect((await post(mine.id, 'handled')).status).toBe(200);
    await expectProblem(await post(mine.id, 'cancelled'), 409, 'HELP_STALE');
  });

  it('cancels another request', async () => {
    const res = await post(second.id, 'cancelled');
    expect(await res.json()).toMatchObject({ state: 'cancelled', resolvedBy: 'admin' });
  });
});
