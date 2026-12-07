import { beforeAll, describe, expect, it, vi } from 'vitest';
import { countD1, makeOrg } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { act, kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';
import { setupTillKit } from './guard-api-key-test-fixtures.ts';
import { workspace } from './repo-session-activity-authority-test-fixtures.ts';
import { key } from './test-kit.ts';

const hubCalls: string[] = [];
vi.mock('./live.ts', async (orig) => {
  const mod = await orig<typeof import('./live.ts')>();
  return {
    ...mod,
    scanHub: (...args: Parameters<typeof mod.scanHub>) => {
      const hub = mod.scanHub(...args);
      return new Proxy(hub, {
        get(target, prop, recv) {
          const value = Reflect.get(target, prop, recv);
          if (typeof value !== 'function' || typeof prop !== 'string') return value;
          return (...rest: unknown[]) => {
            hubCalls.push(prop);
            return value.apply(target, rest);
          };
        },
      });
    },
  };
});

beforeAll(setupActionFixture);

const ask = (headers: Record<string, string>, input: unknown) =>
  kit.post(headers, '/identify', {
    idempotencyKey: key(),
    input,
    clientTs: kit.clock.now(),
    via: 'scan',
  });
const body = async (res: Response) => (await res.json()) as Record<string, any>;
const device = async (role: 'door' | 'desk' | 'manager') => {
  if (role !== 'manager')
    return kit.scanner({
      templateIds: [tpl],
      settings: { identify: 'allowed', roleWithoutSignIn: role },
    });
  const staff = await kit.staff('manager', 'Max Manager');
  return kit.scanner({
    templateIds: [tpl],
    staffId: staff.id,
    settings: { staffSignIn: true, identify: 'allowed' },
  });
};
const code = (pass: { scanCode?: string | null }) => ({
  code: pass.scanCode ?? '',
  method: 'camera' as const,
});
const note = (headers: Record<string, string>, passId: string, text: string) =>
  kit.post(headers, `/passes/${passId}/notes`, { body: text, idempotencyKey: key() });

const WATCHED = ['scans', 'scan_presence', 'pass_check_in', 'pass_usage', 'counters'];
const snapshot = async () =>
  Object.fromEntries(
    await Promise.all(
      WATCHED.map(async (t) => [t, await all(kit.env.DB, `SELECT * FROM ${t} ORDER BY 1, 2`, [])]),
    ),
  );

describe('Look up writes nothing but its ledger row', () => {
  it('changes no scan, count, presence or usage, and publishes nothing to the hub', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await device('desk');
    await ask(s.headers, code(pass));
    const before = await snapshot();
    hubCalls.length = 0;
    const out = await body(await ask(s.headers, code(pass)));
    expect(out.outcome).toBe('identified');
    expect(await snapshot()).toEqual(before);
    expect(hubCalls).toEqual([]);
  });

  it('costs about one resolve in database round trips', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await device('door');
    const trips = async (path: '/identify' | '/resolve') => {
      const original = kit.env.DB;
      const counted = countD1(original);
      Object.assign(kit.env, { DB: counted.db });
      try {
        const res = await kit.post(s.headers, path, {
          idempotencyKey: key(),
          input: code(pass),
          clientTs: kit.clock.now(),
          ...(path === '/identify' ? { via: 'scan' } : {}),
        });
        expect(res.status).toBe(200);
        return counted.count();
      } finally {
        Object.assign(kit.env, { DB: original });
      }
    };
    await trips('/resolve');
    const resolve = await trips('/resolve');
    const identify = await trips('/identify');
    // The key lookup and the ledger commit are the only extra trips.
    expect(identify).toBeLessThanOrEqual(resolve + 2);
  });
});

describe('Look up notes follow the read rule', () => {
  it('shows door staff none, and desk and manager the note', async () => {
    const pass = await kit.scanPass(tpl);
    const desk = await device('desk');
    expect((await note(desk.headers, pass.id, 'Waiver unsigned')).status).toBe(200);
    const seen = async (role: 'door' | 'desk' | 'manager') =>
      (await body(await ask((await device(role)).headers, code(pass)))).record.notes;
    expect(await seen('door')).toBeUndefined();
    expect((await seen('desk')).items).toHaveLength(1);
    expect((await seen('manager')).items).toHaveLength(1);
  });

  it('does not widen notes for a door device whose staff member may identify', async () => {
    const pass = await kit.scanPass(tpl);
    const desk = await device('desk');
    await note(desk.headers, pass.id, 'Private');
    const staff = await kit.staff('door', 'Dee Door');
    await run(kit.env.DB, 'UPDATE scan_staff SET identify = 1 WHERE id = ?', [staff.id]);
    const s = await kit.scanner({
      templateIds: [tpl],
      staffId: staff.id,
      settings: { staffSignIn: true, identify: 'off' },
    });
    const out = await body(await ask(s.headers, code(pass)));
    expect(out.outcome).toBe('identified');
    expect(out.record.notes).toBeUndefined();
  });
});

describe('Look up refusals', () => {
  it.each([
    ['kiosk', 'KIOSK_NOT_ALLOWED'],
    ['customer', 'SCREEN_ONLY'],
    ['monitor', 'SCREEN_ONLY'],
  ] as const)('refuses a %s device with %s', async (role, expected) => {
    const pass = await kit.scanPass(tpl);
    const s = await device('desk');
    await run(kit.env.DB, 'UPDATE scanners SET device_role = ? WHERE id = ?', [role, s.id]);
    const res = await ask(s.headers, code(pass));
    expect(res.status).toBe(403);
    expect((await body(res)).code).toBe(expected);
  });

  it("does not find another org's pass", async () => {
    const other = await makeOrg(kit.fx);
    const theirs = await kit.scanTemplate('Theirs', { actions: [] }, { orgId: other.id });
    const pass = await kit.scanPass(theirs, {}, { orgId: other.id });
    const out = await body(await ask((await device('desk')).headers, code(pass)));
    expect(out.outcome).toBe('not_found');
    expect(out.record).toBeUndefined();
  });

  it.each(['paused', 'ended'])('refuses at the route while the session is %s', async (status) => {
    const pass = await kit.scanPass(tpl);
    const s = await device('desk');
    const id = await workspace(
      kit,
      s,
      { templateIds: [tpl] },
      { ...DEFAULT_SETTINGS, roleWithoutSignIn: 'desk', identify: 'allowed' },
    );
    expect((await ask(s.headers, code(pass))).status).toBe(200);
    await run(kit.env.DB, 'UPDATE scanning_sessions SET status = ? WHERE id = ?', [status, id]);
    const res = await ask(s.headers, code(pass));
    expect(res.status).toBe(403);
    expect((await body(res)).code).toBe('SCANNING_SESSION_PAUSED');
  });
});

describe('Look up on a till key', () => {
  it('gets the door projection, with no notes', async () => {
    const t = await setupTillKit();
    const pass = await t.kit.scanPass(t.templateId);
    const desk = await t.kit.scanner({
      templateIds: [t.templateId],
      settings: { roleWithoutSignIn: 'desk' },
    });
    await t.kit.post(desk.headers, `/passes/${pass.id}/notes`, {
      body: 'Desk only',
      idempotencyKey: key(),
    });
    const k = await t.till({
      terminal: {
        settings: {
          flow: 'auto',
          letInAgain: 'anyone',
          roleWithoutSignIn: 'desk',
          identify: 'allowed',
        },
      },
    });
    const res = await t.call(k.headers, '/identify', {
      idempotencyKey: key(),
      input: { code: pass.scanCode ?? '', method: 'camera' },
      clientTs: t.kit.clock.now(),
      via: 'scan',
    });
    expect(res.status).toBe(200);
    const out = await body(res);
    expect(out.outcome).toBe('identified');
    expect(out.record.passes[0].passId).toBe(pass.id);
    expect(out.record.notes).toBeUndefined();
  });
});

describe('Look up leaves the check-in intact', () => {
  it('lets the pass be checked in after a look-up', async () => {
    const pass = await kit.scanPass(tpl);
    const s = await device('door');
    await ask(s.headers, code(pass));
    expect((await act(s.headers, code(pass))).status).toBe(200);
    const row = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) n FROM scans WHERE pass_id = ?',
      [pass.id],
    );
    expect(row?.n).toBe(1);
  });
});
