import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { ARCHIVE_IDLE_MS } from './scanning-session-archive.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const DAY = 24 * 60 * 60 * 1000;

async function status(id: string, status: 'active' | 'paused' | 'ended') {
  const r = await fixture.call('PATCH', `/scanning-sessions/${id}`, { status });
  expect(r.status).toBe(200);
}
async function archive(id: string, headers?: Record<string, string>) {
  return fixture.call('POST', `/scanning-sessions/${id}/archive`, undefined, headers);
}
async function audits(id: string, action: string) {
  const r = await fixture.kit.env.DB.prepare(
    'SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ? AND action = ?',
  )
    .bind(id, action)
    .first<{ n: number }>();
  return r?.n ?? 0;
}
async function names(archived?: boolean) {
  const q = new URLSearchParams({ orgId: fixture.kit.org.id });
  if (archived !== undefined) q.set('archived', String(archived));
  const r = await fixture.call('GET', `/scanning-sessions?${q}`);
  expect(r.status).toBe(200);
  return ((await r.json()) as { items: { id: string }[] }).items.map((i) => i.id);
}

describe('archive and restore a scanning session', () => {
  it('archives a paused session, signs devices out, cancels help and hides it', async () => {
    const { kit, parent, device, call } = fixture;
    const s = await parent('Paused');
    const d = await device(s.id, 'Door');
    await kit.env.DB.prepare(
      `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, raised_at, expires_at, idempotency_key)
       VALUES ('help-sa1', ?, 'live', ?, ?, 'help', 'scanner_help', 'desk', ?, ?, 'help-sa1-key')`,
    )
      .bind(kit.org.id, s.id, d.id, kit.clock.now(), kit.clock.now() + DAY)
      .run();
    await status(s.id, 'paused');
    const r = await archive(s.id);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'ended', archivedAt: expect.any(Number) });
    const scanner = await kit.env.DB.prepare('SELECT revoked_at FROM scanners WHERE id = ?')
      .bind(d.id)
      .first<{ revoked_at: number | null }>();
    expect(scanner?.revoked_at).not.toBeNull();
    const help = await kit.env.DB.prepare(
      "SELECT state FROM scan_help_requests WHERE id = 'help-sa1'",
    ).first<{ state: string }>();
    expect(help?.state).toBe('cancelled');
    expect(await names()).not.toContain(s.id);
    expect(await names(true)).toContain(s.id);
    expect((await call('GET', `/scanning-sessions/${s.id}`)).status).toBe(200);
  });

  it('archives an ended session and an idle active one, refuses a busy active one', async () => {
    const { kit, parent, call } = fixture;
    const ended = await parent('Ended');
    await status(ended.id, 'ended');
    expect((await archive(ended.id)).status).toBe(200);

    const busy = await parent('Busy');
    await status(busy.id, 'active');
    await expectProblem(await archive(busy.id), 409, 'SCANNING_SESSION_IN_USE');

    kit.clock.advance(ARCHIVE_IDLE_MS + 1000);
    const idle = await archive(busy.id);
    expect(idle.status).toBe(200);
    expect(await idle.json()).toMatchObject({ status: 'ended' });
    const list = await call('GET', `/scanning-sessions?orgId=${kit.org.id}&archived=true`);
    expect(list.status).toBe(200);
  });

  it('is idempotent and audits once; restore leaves it ended', async () => {
    const { parent, call } = fixture;
    const s = await parent('Twice');
    await status(s.id, 'ended');
    expect((await archive(s.id)).status).toBe(200);
    expect((await archive(s.id)).status).toBe(200);
    expect(await audits(s.id, 'scanning.session_archive')).toBe(1);

    const restore = () => call('POST', `/scanning-sessions/${s.id}/restore`);
    const r = await restore();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'ended', archivedAt: null });
    expect((await restore()).status).toBe(200);
    expect(await audits(s.id, 'scanning.session_restore')).toBe(1);
    expect(await names()).toContain(s.id);
  });

  it('refuses every write on an archived session and allows a device-less read', async () => {
    const { parent, call } = fixture;
    const s = await parent('Frozen');
    await status(s.id, 'ended');
    await archive(s.id);
    const base = `/scanning-sessions/${s.id}`;
    const writes: [string, string, unknown][] = [
      ['PATCH', base, { name: 'x' }],
      ['POST', `${base}/hold`, { action: 'clear' }],
      ['POST', `${base}/devices`, { name: 'd', surface: 'phone' }],
    ];
    for (const [method, path, body] of writes)
      await expectProblem(await call(method, path, body), 409, 'SCANNING_SESSION_ARCHIVED');
    expect((await call('GET', base)).status).toBe(200);
  });

  it('gives 404 to a non-member, 403 with a read-only key and 404 across orgs for a key', async () => {
    const { kit, fake, parent, userHeaders } = fixture;
    const s = await parent('Guarded');
    expect((await archive(s.id, userHeaders)).status).toBe(404);
    fake.bindApiKeys(kit.env, kit.clock);
    const read = fake.apiKey({ orgId: kit.org.id, scopes: ['scan-setup:read'] as never });
    expect((await archive(s.id, read)).status).toBe(403);
    const foreign = await makeOrg(kit.fx);
    const other = fake.apiKey({
      orgId: foreign.id,
      scopes: ['scanning:write', 'scanning:manage'] as never,
    });
    await expectProblem(await archive(s.id, other), 404, 'SCANNING_SESSION_NOT_FOUND');
    await status(s.id, 'ended');
    const own = fake.apiKey({
      orgId: kit.org.id,
      scopes: ['scanning:write', 'scanning:manage'] as never,
    });
    const r = await archive(s.id, own);
    expect(r.status, await r.clone().text()).toBe(200);
    expect(await audits(s.id, 'scanning.session_archive')).toBe(1);
    const row = await kit.env.DB.prepare(
      "SELECT actor_type FROM audit_log WHERE target_id = ? AND action = 'scanning.session_archive'",
    )
      .bind(s.id)
      .first<{ actor_type: string }>();
    expect(row?.actor_type).toBe('api_key');
    expect((await archive('00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('filters by inactivity and reports lastActivityAt', async () => {
    const { kit, parent, call } = fixture;
    const s = await parent('Quiet');
    const detail = (await (await call('GET', `/scanning-sessions/${s.id}`)).json()) as {
      lastActivityAt: number;
    };
    expect(detail.lastActivityAt).toBeGreaterThan(0);
    const q = (since: number) =>
      call('GET', `/scanning-sessions?orgId=${kit.org.id}&inactiveSince=${since}`);
    const none = (await (await q(detail.lastActivityAt)).json()) as { items: { id: string }[] };
    expect(none.items.map((i) => i.id)).not.toContain(s.id);
    const some = (await (await q(detail.lastActivityAt + 1)).json()) as { items: { id: string }[] };
    expect(some.items.map((i) => i.id)).toContain(s.id);
  });
});
