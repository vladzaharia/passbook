import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { setLimit } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { createPassRow } from '../passes/create.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { requireApprovedRelease } from '../templates/releases.ts';
import { guestCodeDigest, withGuestCode } from './guest-code.ts';
import { sweepGuestCodes } from './guest-code-jobs.ts';
import { guestCodeOfValue } from './guest-code-mark.ts';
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

const hook = vi.hoisted(() => ({ beforeDelete: undefined as (() => Promise<void>) | undefined }));
vi.mock('./repo-guest-codes.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./repo-guest-codes.ts')>();
  return {
    ...real,
    deleteOtherGuestCodes: async (...args: Parameters<typeof real.deleteOtherGuestCodes>) => {
      const once = hook.beforeDelete;
      hook.beforeDelete = undefined;
      await once?.();
      return real.deleteOtherGuestCodes(...args);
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
  all<{ code_digest: string; expires_at: number }>(
    kit.env.DB,
    'SELECT code_digest, expires_at FROM pass_guest_codes WHERE pass_id = ?',
    [passId],
  );
const rawOf = async (passId: string) => {
  const row = await first<{ personalization: string }>(
    kit.env.DB,
    'SELECT personalization FROM passes WHERE id = ?',
    [passId],
  );
  return JSON.parse(row?.personalization ?? '{}').memberNo as string;
};
const fieldOf = async (passId: string) =>
  guestCodeOfValue(kit.env, { id: passId, orgId: kit.org.id }, await rawOf(passId));
const digestOf = (code: string) => guestCodeDigest(kit.env, kit.org.id, 'live', code);
const setPreset = (preset: string) =>
  run(kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, kit.org.id]);

describe('rotate keeps exactly the code the pass shows', () => {
  it('after a publish step that fails once the pass is committed', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const old = await fieldOf(pass.id);
    flags.failAfterCommit = true;
    try {
      const res = await send(admin(), 'POST', `/passes/${pass.id}/guest-code`);
      expect(res.status).toBe(200);
    } finally {
      flags.failAfterCommit = false;
    }
    const shown = await fieldOf(pass.id);
    expect(shown).not.toBe(old);
    expect((await rowsOf(pass.id)).map((r) => r.code_digest)).toEqual([await digestOf(shown)]);
  });

  it('with two rotates at once', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const results = await Promise.all([
      send(admin(), 'POST', `/passes/${pass.id}/guest-code`),
      send(admin(), 'POST', `/passes/${pass.id}/guest-code`),
    ]);
    for (const r of results) expect([200, 409]).toContain(r.status);
    const shown = await fieldOf(pass.id);
    expect((await rowsOf(pass.id)).map((r) => r.code_digest)).toEqual([await digestOf(shown)]);
  });
});

describe('rotate interleaved with another rotate', () => {
  it('settles on the code the field holds after the other rotate lands between read and delete', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    hook.beforeDelete = async () => {
      expect((await send(admin(), 'POST', `/passes/${pass.id}/guest-code`)).status).toBe(200);
    };
    const rotated = await send(admin(), 'POST', `/passes/${pass.id}/guest-code`);
    expect(rotated.status).toBe(200);
    const shown = await fieldOf(pass.id);
    expect(((await rotated.json()) as { code: string }).code).toBe(shown);
    expect((await rowsOf(pass.id)).map((r) => r.code_digest)).toEqual([await digestOf(shown)]);
  });
});

describe('the code field of a pass', () => {
  it('cannot be edited by a pass update, but the same value may be sent back', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const shown = await rawOf(pass.id);
    const bad = await send(admin(), 'PATCH', `/passes/${pass.id}`, {
      input: { memberNo: 'ZZZZZZ' },
    });
    expect(bad.status).toBe(422);
    const gone = await send(admin(), 'PATCH', `/passes/${pass.id}`, { input: { memberNo: null } });
    expect(gone.status).toBe(422);
    const same = await send(admin(), 'PATCH', `/passes/${pass.id}`, { input: { memberNo: shown } });
    expect(same.status).toBe(200);
    expect(await rawOf(pass.id)).toBe(shown);
  });

  it('moves its expiry when an update moves the guest window', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const until = new Date(kit.clock.now() + 30 * 86_400_000).toISOString();
    const res = await send(admin(), 'PATCH', `/passes/${pass.id}`, {
      input: { validUntil: until },
    });
    expect(res.status).toBe(200);
    expect((await rowsOf(pass.id))[0]?.expires_at).toBe(Date.parse(until));
  });
});

describe('issue cleanup and sweep', () => {
  it('leaves no row when a step before the insert throws', async () => {
    const release = await requireApprovedRelease(kit.ctx, tpl, kit.org.id, 'live', 'apple');
    const issue = (reservedPassId: string, build: boolean) =>
      createPassRow(jobCtxOf(kit), {
        orgId: kit.org.id,
        templateId: tpl,
        templateVersion: release.version,
        releaseId: release.id,
        releaseGeneration: release.generation,
        input: { memberName: 'Anna', plan: 'guest' } as never,
        holderEmail: null,
        mode: 'live',
        source: 'manual',
        actor: { type: 'system', id: null },
        execution: { kind: 'system' },
        ...(build ? { reservedPassId } : {}),
      });
    // Past the reservation, before the pass is written: the retained-claim check refuses.
    await expect(issue('half-issued', true)).rejects.toMatchObject({ code: 'PASS_CONFLICT' });
    expect(await rowsOf('half-issued')).toHaveLength(0);
    // Before the reservation is written at all.
    const total = () => all(kit.env.DB, 'SELECT 1 FROM pass_guest_codes');
    const before = (await total()).length;
    flags.failBuild = true;
    await expect(issue('unused', false)).rejects.toThrow('build down');
    flags.failBuild = false;
    expect(await total()).toHaveLength(before);
    // A code that is held and then released, or never held, leaves nothing.
    const template = await kit.registry.resolve(tpl);
    const issued = await withGuestCode(
      createServiceContext(kit.env),
      { orgId: kit.org.id, mode: 'live' },
      'never-written',
      template.manifest,
      { plan: 'guest' },
    );
    expect(await rowsOf('never-written')).toHaveLength(0);
    await issued.hold();
    expect(await rowsOf('never-written')).toHaveLength(1);
    await issued.release();
    expect(await rowsOf('never-written')).toHaveLength(0);
  });

  it('the sweep empties every expired row, in batches, and keeps live ones', async () => {
    await run(
      kit.env.DB,
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1100)
       INSERT INTO pass_guest_codes (org_id, mode, code_digest, pass_id, expires_at, created_at)
       SELECT ?, 'live', 'sweep-' || i, 'sweep-pass', 1, 1 FROM n`,
      [kit.org.id],
    );
    await run(
      kit.env.DB,
      `INSERT INTO pass_guest_codes (org_id, mode, code_digest, pass_id, expires_at, created_at)
       VALUES (?, 'live', 'sweep-keep', 'sweep-pass', 99999999999999, 1)`,
      [kit.org.id],
    );
    await sweepGuestCodes(createServiceContext(kit.env));
    expect((await rowsOf('sweep-pass')).map((r) => r.code_digest)).toEqual(['sweep-keep']);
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
