import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { makeOrg, setLimit, setOrgStatus } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { jobGrant } from '../../platform/authority.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { retireGuestRows, setGuestExpiry } from '../quad-codes/repo-guest.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { handleGuestWindow, SWEEP_MAX_COMMITS, sweepGuestCodes } from './guest-code-jobs.ts';
import { mintGuest } from './guest-test-fixtures.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

const flags = vi.hoisted(() => ({ failAfterCommit: false, failBuild: false }));
vi.mock('../passes/builder.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../passes/builder.ts')>();
  return {
    ...real,
    buildArtifact: (...args: Parameters<typeof real.buildArtifact>) => {
      if (flags.failBuild) throw new Error('build down');
      return real.buildArtifact(...args);
    },
  };
});
vi.mock('../nfc/lent-window.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../nfc/lent-window.ts')>();
  return {
    ...real,
    queueLentWindow: (...args: Parameters<typeof real.queueLentWindow>) => {
      if (flags.failAfterCommit) throw new Error('queue down');
      return real.queueLentWindow(...args);
    },
  };
});

let kit: ScanKit;
let fake: ReturnType<typeof fakeAuth>;
let tpl: string;
let send: (
  headers: Record<string, string>,
  method: string,
  path: string,
  body?: unknown,
) => Promise<Response>;
const admin = () => fake.session({ userId: 'admin-1', roles: ['user'] });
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

const rowsOf = (passId: string) =>
  all<{ expires_at: number }>(
    kit.env.DB,
    "SELECT expires_at FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
    [passId],
  );
const fieldOf = async (passId: string) => {
  const row = await first<{ personalization: string }>(
    kit.env.DB,
    'SELECT personalization FROM passes WHERE id = ?',
    [passId],
  );
  return JSON.parse(row?.personalization ?? '{}').memberNo as string;
};
const setPreset = (preset: string) =>
  run(kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, kit.org.id]);

describe('the code field of a pass', () => {
  it('cannot be edited by a pass update, but the same value may be sent back', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const shown = await fieldOf(pass.id);
    const bad = await send(admin(), 'PATCH', `/passes/${pass.id}`, {
      input: { memberNo: 'ZZZZZZ' },
    });
    expect(bad.status).toBe(422);
    const gone = await send(admin(), 'PATCH', `/passes/${pass.id}`, { input: { memberNo: null } });
    expect(gone.status).toBe(422);
    const same = await send(admin(), 'PATCH', `/passes/${pass.id}`, { input: { memberNo: shown } });
    expect(same.status).toBe(200);
    expect(await fieldOf(pass.id)).toBe(shown);
  });

  it('moves its expiry when an update moves the guest window', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, pass);
    const until = new Date(kit.clock.now() + 30 * 86_400_000).toISOString();
    const res = await send(admin(), 'PATCH', `/passes/${pass.id}`, {
      input: { validUntil: until },
    });
    expect(res.status).toBe(200);
    await handleGuestWindow(
      { kind: 'kiosk.guest_window', passId: pass.id, orgId: pass.orgId },
      jobCtxOf(kit),
    );
    expect((await rowsOf(pass.id))[0]?.expires_at).toBe(Date.parse(until));
  });
});

describe('sweep', () => {
  it('retires every expired guest row, in batches, and keeps live ones', async () => {
    const live = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, live, kit.clock.now() + 3_600_000);
    const gone = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, gone, kit.clock.now() + 1_000);
    kit.clock.advance(2_000);
    await sweepGuestCodes(jobCtxOf(kit));
    expect(await rowsOf(live.id)).toHaveLength(1);
    expect(await rowsOf(gone.id)).toHaveLength(0);
  });

  const liveRows = (passId: string) =>
    all<{ id: string }>(
      kit.env.DB,
      `SELECT id FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL`,
      [passId],
    );

  it("retires a suspended org's expired rows and still reaches the other orgs", async () => {
    const other = await makeOrg(kit.fx);
    const otherTpl = await kit.scanTemplate(
      'Guest other',
      { actions: [CHECK_IN], access: ACCESS, roles: { guestCode: 'memberNo' } },
      { orgId: other.id },
    );
    const a = await kit.scanPass(tpl, { plan: 'guest' });
    const b = await kit.scanPass(otherTpl, { plan: 'guest' }, { orgId: other.id });
    await mintGuest(kit, a, kit.clock.now() + 1_000);
    await mintGuest(kit, b, kit.clock.now() + 1_000);
    await setOrgStatus(kit.env.DB, other.id, 'suspended', kit.clock.now());
    kit.clock.advance(2_000);
    await sweepGuestCodes(jobCtxOf(kit));
    expect(await liveRows(a.id)).toHaveLength(0);
    expect(await liveRows(b.id)).toHaveLength(0);
  });

  it('stops at its query allowance and leaves the rest for the next run', async () => {
    expect(SWEEP_MAX_COMMITS).toBeGreaterThan(0);
    const one = await kit.scanPass(tpl, { plan: 'guest' });
    const two = await kit.scanPass(tpl, { plan: 'guest' }, { mode: 'test' });
    await mintGuest(kit, one, kit.clock.now() + 1_000);
    await mintGuest(kit, two, kit.clock.now() + 1_000);
    kit.clock.advance(2_000);
    // Live and Test rows are two groups, so two commits; the allowance admits one.
    let n = 0;
    const ctx = { ...jobCtxOf(kit), queries: () => (n += 200) };
    await sweepGuestCodes(ctx);
    const left = (await liveRows(one.id)).length + (await liveRows(two.id)).length;
    expect(left).toBe(1);
    await sweepGuestCodes(jobCtxOf(kit));
    expect((await liveRows(one.id)).length + (await liveRows(two.id)).length).toBe(0);
  });

  it('keeps a row whose window was extended after the select', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, pass, kit.clock.now() + 1_000);
    kit.clock.advance(2_000);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET expires_at = ? WHERE pass_id = ?', [
      kit.clock.now() + 60_000,
      pass.id,
    ]);
    const g = jobGrant(jobCtxOf(kit), {
      purpose: 'org_mode.job.kiosk.guest_sweep',
      job: 'kiosk.guest_sweep',
      orgId: pass.orgId,
      mode: pass.mode,
      inactiveOk: true,
      tables: ['pass_quad_codes'],
    });
    const [row] = await liveRows(pass.id);
    retireGuestRows(g, [row?.id ?? ''], kit.clock.now());
    await g.commit();
    expect(await liveRows(pass.id)).toHaveLength(1);
  });
});

describe('guest window', () => {
  it('lets a stale job lose to a newer one', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, pass);
    const from = (await rowsOf(pass.id))[0]?.expires_at ?? null;
    const write = async (to: number) => {
      const g = jobGrant(jobCtxOf(kit), {
        purpose: 'org_mode.job.kiosk.guest_window',
        job: 'kiosk.guest_window',
        orgId: pass.orgId,
        mode: pass.mode,
        target: pass.id,
        tables: ['pass_quad_codes'],
      });
      setGuestExpiry(g, pass.id, to, from);
      await g.commit();
    };
    await write(from === null ? 0 : from + 5_000);
    await write(from === null ? 0 : from + 9_000);
    expect((await rowsOf(pass.id))[0]?.expires_at).toBe((from ?? 0) + 5_000);
  });
});

describe('hosts', () => {
  const create = (name: string) =>
    send(admin(), 'POST', `/scan-hosts?orgId=${kit.org.id}`, {
      displayName: name,
      email: `${name.replace(/\W/g, '')}@example.com`,
    });
  const find = async (q: string, planned = true) => {
    const tpl = await kit.scanTemplate('Gym', { actions: [CHECK_IN] });
    const device = await pairKiosk(kit, tpl);
    if (!planned) await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 0);
    const res = await kit.get(device.headers, `/kiosk/hosts?q=${encodeURIComponent(q)}`);
    const body = (await res.json()) as { code?: string; items?: { displayName: string }[] };
    return { res, names: body.items, code: body.code };
  };

  it('matches % and _ literally', async () => {
    await create('Qa_b Pat');
    await create('Qaxb Pat');
    await create('Qa%b Pat');
    expect((await find('qa_b')).names?.map((h) => h.displayName)).toEqual(['Qa_b Pat']);
    expect((await find('qa%b')).names?.map((h) => h.displayName)).toEqual(['Qa%b Pat']);
  });

  it('leaves out an inactive host', async () => {
    const res = await create('Zed Inactive');
    const host = (await res.json()) as { id: string };
    expect((await find('zed in')).names).toHaveLength(1);
    await send(admin(), 'PATCH', `/scan-hosts/${host.id}`, { active: false });
    expect((await find('zed in')).names).toHaveLength(0);
  });

  it('is refused in Live without the plan', async () => {
    await setPreset('starter');
    try {
      const { res, code } = await find('pat', false);
      expect(res.status).toBe(403);
      expect(code).toBe('FEATURE_NOT_INCLUDED');
    } finally {
      await setPreset('legacy');
    }
  });
});

describe('API key scopes', () => {
  it('a scanning key cannot rotate a code, and a read key cannot add a host', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const scans = fake.apiKey({ orgId: kit.org.id, scopes: ['scans:write'] });
    expect((await send(scans, 'POST', `/passes/${pass.id}/guest-code`)).status).toBe(403);
    const reader = fake.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] });
    const add = await send(reader, 'POST', `/scan-hosts?orgId=${kit.org.id}`, {
      displayName: 'Key Host',
      email: 'key@example.com',
    });
    expect(add.status).toBe(403);
  });
});
