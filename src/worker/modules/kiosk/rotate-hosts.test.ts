import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { GUEST_CODE_SENTINEL } from '../passes/guest-code-seal.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { guestCodeDigest } from './guest-code.ts';
import { ACTOR_ROTATES } from './guest-code-limits.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let fake: ReturnType<typeof fakeAuth>;
const admin = () => fake.session({ userId: 'admin-1', roles: ['user'] });
let tpl: string;
let send: (
  headers: Record<string, string>,
  method: string,
  path: string,
  body?: unknown,
) => Promise<Response>;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  send = (headers, method, path, body) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}`,
        {
          method,
          headers: { ...headers, 'content-type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        kit.env,
      ),
    );
}, 30_000);

const digestRows = (passId: string) =>
  all<{ code_digest: string }>(
    kit.env.DB,
    'SELECT code_digest FROM pass_guest_codes WHERE pass_id = ?',
    [passId],
  );
const setPreset = (preset: string) =>
  run(kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, kit.org.id]);

describe('POST /passes/{id}/guest-code', () => {
  it('replaces the code: the old digest goes, the new one is stored, the field changes', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const old = await guestCodeOf(kit.env, pass);
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((l) => void lines.push(String(l))),
    );
    const res = await send(admin(), 'POST', `/passes/${pass.id}/guest-code`);
    for (const s of spies) s.mockRestore();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { code: string };
    expect(lines.join('\n')).not.toContain(body.code);
    expect(body.code).not.toBe(old);
    const rows = await digestRows(pass.id);
    expect(rows).toEqual([
      { code_digest: await guestCodeDigest(kit.env, kit.org.id, 'live', body.code) },
    ]);
    expect(rows[0]?.code_digest).not.toBe(await guestCodeDigest(kit.env, kit.org.id, 'live', old));
    expect(JSON.stringify(rows)).not.toContain(body.code);
    const stored = await first<{ personalization: string }>(
      kit.env.DB,
      'SELECT personalization FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(JSON.parse(stored?.personalization ?? '{}').memberNo).toBe(GUEST_CODE_SENTINEL);
    expect(stored?.personalization).not.toContain(body.code);
    expect(await guestCodeOf(kit.env, pass)).toBe(body.code);
    const audit = await first<{ detail: string | null }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'pass.guest_code_rotate' AND target_id = ?",
      [pass.id],
    );
    expect(audit).not.toBeNull();
    expect(audit?.detail ?? '').not.toContain(body.code);
    expect(JSON.parse(audit?.detail ?? '{}')).toEqual({ expiresAt: expect.any(Number) });
  });

  it('refuses past the actor cap with 429 and retry-after, and changes nothing', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const before = JSON.stringify(
      await first(kit.env.DB, 'SELECT personalization FROM passes WHERE id = ?', [pass.id]),
    );
    const rowsBefore = await digestRows(pass.id);
    const now = kit.clock.now();
    const windowStart = now - (now % (10 * 60 * 1000));
    await run(
      kit.env.DB,
      "UPDATE counters SET count = ? WHERE key LIKE 'guest-code:actor:%' AND window_start = ?",
      [ACTOR_ROTATES, windowStart],
    );
    const res = await send(admin(), 'POST', `/passes/${pass.id}/guest-code`);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await res.json()) as { code: string }).code).toBe('RATE_LIMITED');
    expect(
      JSON.stringify(
        await first(kit.env.DB, 'SELECT personalization FROM passes WHERE id = ?', [pass.id]),
      ),
    ).toBe(before);
    expect(await digestRows(pass.id)).toEqual(rowsBefore);
    await run(kit.env.DB, "DELETE FROM counters WHERE key LIKE 'guest-code:%'");
  });

  it('refuses a pass with no guest code', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold', memberNo: 'M-9' });
    const res = await send(admin(), 'POST', `/passes/${pass.id}/guest-code`);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('GUEST_CODE_NOT_ENABLED');
  });

  it('is gated: refused in Live without the plan, waived in Test', async () => {
    const live = await kit.scanPass(tpl, { plan: 'guest' });
    const test = await kit.scanPass(tpl, { plan: 'guest' }, { mode: 'test' });
    await setPreset('starter');
    try {
      const refused = await send(admin(), 'POST', `/passes/${live.id}/guest-code`);
      expect(refused.status).toBe(403);
      expect(((await refused.json()) as { code: string }).code).toBe('FEATURE_NOT_INCLUDED');
      const testHeaders = { ...admin(), 'x-passbook-mode': 'test' };
      const ok = await send(testHeaders, 'POST', `/passes/${test.id}/guest-code`);
      expect(ok.status).toBe(200);
    } finally {
      await setPreset('legacy');
    }
  });
});

describe('scan hosts', () => {
  it('creates, lists and edits a host; the address is normalised and never audited', async () => {
    const res = await create(admin(), 'Ada Lovelace', 'Ada@Example.COM ');
    expect(res.status).toBe(201);
    const host = (await res.json()) as { id: string; email: string };
    expect(host.email).toBe('ada@example.com');
    const list = await send(admin(), 'GET', `/scan-hosts?orgId=${kit.org.id}`);
    expect(((await list.json()) as { items: { id: string }[] }).items.map((h) => h.id)).toContain(
      host.id,
    );
    const patched = await send(admin(), 'PATCH', `/scan-hosts/${host.id}`, {
      active: false,
    });
    expect(patched.status).toBe(200);
    const audits = await all<{ detail: string | null }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE action LIKE 'scan_host.%' AND target_id = ?",
      [host.id],
    );
    expect(audits).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain('example.com');
  });

  it('keeps test and live hosts apart', async () => {
    const res = await create(
      { ...admin(), 'x-passbook-mode': 'test' },
      'Test Host',
      'th@example.com',
    );
    const host = (await res.json()) as { id: string };
    const liveEdit = await send(admin(), 'PATCH', `/scan-hosts/${host.id}`, {
      active: false,
    });
    expect(liveEdit.status).toBe(404);
  });

  it('shows another org no host', async () => {
    const res = await create(admin(), 'Grace Hopper', 'grace@example.com');
    const host = (await res.json()) as { id: string };
    const other = await first<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM orgs WHERE id <> ? LIMIT 1',
      [kit.org.id],
    );
    if (other) {
      const hidden = await send(admin(), 'GET', `/scan-hosts?orgId=${other.id}`);
      expect([403, 404]).toContain(hidden.status);
    }
    expect(host.id).toBeTruthy();
  });

  it('is gated on the plan in Live', async () => {
    await setPreset('starter');
    try {
      const res = await create(admin(), 'Nope', 'nope@example.com');
      expect(res.status).toBe(403);
      expect(((await res.json()) as { code: string }).code).toBe('FEATURE_NOT_INCLUDED');
    } finally {
      await setPreset('legacy');
    }
  });
});

describe('GET /scan/kiosk/hosts', () => {
  it('returns id and name only, never an email, and caps at five', async () => {
    for (let i = 0; i < 7; i++) await create(admin(), `Pat Person ${i}`, `pat${i}@example.com`);
    const tpl = await kit.scanTemplate('Gym', { actions: [CHECK_IN] });
    const device = await pairKiosk(kit, tpl);
    const res = await kit.get(device.headers, '/kiosk/hosts?q=pat');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Record<string, unknown>[] };
    expect(body.items).toHaveLength(5);
    for (const item of body.items) expect(Object.keys(item).sort()).toEqual(['displayName', 'id']);
    expect(JSON.stringify(body)).not.toContain('@');
  });

  it('refuses a device that is not a kiosk', async () => {
    const device = await kit.scanner({ deviceRole: 'scan' });
    const res = await kit.get(device.headers, '/kiosk/hosts?q=pat');
    expect(res.status).toBe(403);
  });

  it('requires three letters', async () => {
    const tpl = await kit.scanTemplate('Gym', { actions: [CHECK_IN] });
    const device = await pairKiosk(kit, tpl);
    const res = await kit.get(device.headers, '/kiosk/hosts?q=pa');
    expect(res.status).toBe(422);
  });

  it('matches the start of a word, not the middle', async () => {
    await create(admin(), 'Anna Patel', 'anna.patel@example.com');
    const tpl = await kit.scanTemplate('Gym', { actions: [CHECK_IN] });
    const device = await pairKiosk(kit, tpl);
    const names = async (q: string) =>
      (
        (await (await kit.get(device.headers, `/kiosk/hosts?q=${q}`)).json()) as {
          items: { displayName: string }[];
        }
      ).items.map((i) => i.displayName);
    expect(await names('pat')).toContain('Anna Patel');
    expect(await names('nna')).not.toContain('Anna Patel');
    expect(await names('ate')).not.toContain('Anna Patel');
  });
});

function create(headers: Record<string, string>, name: string, email: string) {
  return send(headers, 'POST', `/scan-hosts?orgId=${kit.org.id}`, { displayName: name, email });
}
