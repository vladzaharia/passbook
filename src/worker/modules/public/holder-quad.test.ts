import { beforeAll, describe, expect, it } from 'vitest';
import {
  fakeAuth,
  linkToken,
  makeScanStaff,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getMyPass } from '../me/service.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { voidPass } from '../passes/service.ts';
import { clearSettingsCache } from '../settings/service.ts';

const ORIGIN = 'https://wallet.test';
const SENTINEL = '[[pb-quad-code]]';
const TEXT = /^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/;
const actor = { type: 'user', id: 'admin-1' } as const;
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit({
    // The starters bind Q to a back field: the leak runs through it.
    template: (id) => {
      const t = makeTemplate({ id });
      const manifest = t.resolved.manifest as { bindings: unknown[] };
      manifest.bindings.push({
        to: { field: 'quad-code' },
        value: '{{pass.quadCode}}',
        omitIfEmpty: true,
      });
      const json = t.resolved.passJson as { generic: Record<string, unknown> };
      json.generic.backFields = [{ key: 'quad-code', label: 'QuadCode', value: '' }];
      return t;
    },
  });
  app = createApp({ stores: fakeAuth(ORIGIN).stores });
});

async function owned() {
  const user = await makeUser(kit.fx);
  const pass = await kit.pass({ holderEmail: user.primaryEmail });
  return { user, pass };
}

/** What each holder surface shows of Q for this pass: the /p page and GET /me/passes/{id}. */
async function shown(userId: string, pass: Awaited<ReturnType<Kit['pass']>>) {
  const res = await app.request(`${ORIGIN}/p/${await linkToken(kit.env, pass)}`, {}, kit.env);
  const html = await res.text();
  const me = await getMyPass(kit.ctx, userId, pass.id);
  return { page: html.includes('wl-quad-card'), me: me.quadCode };
}

describe('Q follows the barcode gate', () => {
  it('shows on an active pass', async () => {
    const { user, pass } = await owned();
    const out = await shown(user.id, pass);
    expect(out.page).toBe(true);
    expect(out.me).toMatch(TEXT);
  });

  it('is withheld on a linked outlet (page only: the portal keeps the barcode)', async () => {
    const { user, pass } = await owned();
    const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [kit.fx.ids.id(), kit.org.id, staff.id, pass.id, kit.clock.now()],
    );
    const out = await shown(user.id, pass);
    expect(out.page).toBe(false);
    expect(out.me).toMatch(TEXT);
  });

  it('is withheld when the mobile channel is off', async () => {
    const { user, pass } = await owned();
    await run(
      kit.env.DB,
      'INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, 1)',
      [`org:${kit.org.id}`, 'channels.blocked', JSON.stringify(['mobile']), 'test'],
    );
    clearSettingsCache(kit.env.DB);
    try {
      expect(await shown(user.id, pass)).toEqual({ page: false, me: null });
    } finally {
      await run(kit.env.DB, "DELETE FROM settings WHERE scope = ? AND key = 'channels.blocked'", [
        `org:${kit.org.id}`,
      ]);
      clearSettingsCache(kit.env.DB);
    }
  });

  it('is withheld on a voided pass', async () => {
    const { user, pass } = await owned();
    await voidPass(jobCtxOf(kit), actor, pass.id, null);
    expect(await shown(user.id, pass)).toEqual({ page: false, me: null });
  });

  it('is withheld on an ended pass', async () => {
    const { user, pass } = await owned();
    const row = await first<{ pass_json: string }>(
      kit.env.DB,
      'SELECT pass_json FROM pass_versions WHERE pass_id = ? ORDER BY version DESC LIMIT 1',
      [pass.id],
    );
    const json = { ...JSON.parse(row?.pass_json ?? '{}'), expirationDate: '2020-01-01T00:00:00Z' };
    await run(kit.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
      JSON.stringify(json),
      pass.id,
    ]);
    expect(await shown(user.id, pass)).toEqual({ page: false, me: null });
  });

  it('is withheld on a quarantined pass', async () => {
    const { user, pass } = await owned();
    await run(kit.env.DB, 'UPDATE passes SET test_data_quarantined = 1 WHERE id = ?', [pass.id]);
    // Both surfaces answer not found: no page, no portal read, so no Q.
    const res = await app.request(`${ORIGIN}/p/${await linkToken(kit.env, pass)}`, {}, kit.env);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('wl-quad-card');
    await expect(getMyPass(kit.ctx, user.id, pass.id)).rejects.toThrow('Pass not found.');
  });

  it('is withheld while the org is suspended', async () => {
    const { user, pass } = await owned();
    await run(kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [kit.org.id]);
    try {
      expect(await shown(user.id, pass)).toEqual({ page: false, me: null });
    } finally {
      await run(kit.env.DB, "UPDATE orgs SET status = 'active' WHERE id = ?", [kit.org.id]);
    }
  });
});

const variants = (q: string) => {
  const bare = q.replace(' ', '');
  return [q, bare, `${bare.slice(0, 4)}-${bare.slice(4)}`];
};

/** The full bodies of /p, GET /me/passes/{id} and GET /me/passes. */
async function bodies(userId: string, pass: Awaited<ReturnType<Kit['pass']>>) {
  const meApp = createApp({
    clock: kit.clock,
    stores: { ...denyAllStores, sessions: createSessionStore(kit.env, kit.clock) },
  });
  const { headers } = await makeSession(kit.fx, { userId });
  const get = async (url: string) => {
    const res = await meApp.request(`${ORIGIN}${url}`, { headers }, kit.env);
    return res.text();
  };
  const page = await (
    await meApp.request(`${ORIGIN}/p/${await linkToken(kit.env, pass)}`, {}, kit.env)
  ).text();
  return [page, await get(`/api/v1/me/passes/${pass.id}`), await get('/api/v1/me/passes')];
}

describe('Q is in no response body where the barcode is withheld', () => {
  const quadOf = async (userId: string, pass: Awaited<ReturnType<Kit['pass']>>) => {
    const q = (await getMyPass(kit.ctx, userId, pass.id)).quadCode;
    if (!q) throw new Error('no Q on the active pass');
    return variants(q);
  };

  it('appears for an active pass', async () => {
    const { user, pass } = await owned();
    const [page = '', one = '', list = ''] = await bodies(user.id, pass);
    const q = await quadOf(user.id, pass);
    for (const body of [one, list]) expect(q.some((v) => body.includes(v))).toBe(true);
    expect(q.some((v) => page.includes(v))).toBe(true);
    expect(page).toContain('wl-quad-card');
    for (const body of [page, one, list]) expect(body).not.toContain(SENTINEL);
  });

  const states: Array<
    [string, (pass: Awaited<ReturnType<Kit['pass']>>) => Promise<() => Promise<void>>, boolean?]
  > = [
    [
      'a linked outlet',
      async (pass) => {
        const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
        await run(
          kit.env.DB,
          `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
          [kit.fx.ids.id(), kit.org.id, staff.id, pass.id, kit.clock.now()],
        );
        return async () => {};
      },
      true,
    ],
    [
      'mobile off',
      async () => {
        await run(
          kit.env.DB,
          'INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, ?, 1)',
          [`org:${kit.org.id}`, 'channels.blocked', JSON.stringify(['mobile']), 'test'],
        );
        clearSettingsCache(kit.env.DB);
        return async () => {
          await run(
            kit.env.DB,
            "DELETE FROM settings WHERE scope = ? AND key = 'channels.blocked'",
            [`org:${kit.org.id}`],
          );
          clearSettingsCache(kit.env.DB);
        };
      },
    ],
    [
      'void',
      async (pass) => {
        await voidPass(jobCtxOf(kit), actor, pass.id, null);
        return async () => {};
      },
    ],
    [
      'ended',
      async (pass) => {
        const row = await first<{ pass_json: string }>(
          kit.env.DB,
          'SELECT pass_json FROM pass_versions WHERE pass_id = ? ORDER BY version DESC LIMIT 1',
          [pass.id],
        );
        const json = {
          ...JSON.parse(row?.pass_json ?? '{}'),
          expirationDate: '2020-01-01T00:00:00Z',
        };
        await run(kit.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
          JSON.stringify(json),
          pass.id,
        ]);
        return async () => {};
      },
    ],
    [
      'quarantined',
      async (pass) => {
        await run(kit.env.DB, 'UPDATE passes SET test_data_quarantined = 1 WHERE id = ?', [
          pass.id,
        ]);
        return async () => {};
      },
    ],
    [
      'a suspended org',
      async () => {
        await run(kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [kit.org.id]);
        return async () => {
          await run(kit.env.DB, "UPDATE orgs SET status = 'active' WHERE id = ?", [kit.org.id]);
        };
      },
    ],
  ];

  it.each(states)('%s', async (_name, setup, linked) => {
    const { user, pass } = await owned();
    const q = await quadOf(user.id, pass);
    const undo = await setup(pass);
    try {
      // The portal keeps the barcode of a linked outlet, so Q follows it there: only /p is checked.
      const all = await bodies(user.id, pass);
      for (const body of all) expect(body).not.toContain(SENTINEL);
      for (const body of linked === true ? all.slice(0, 1) : all) {
        for (const v of q) expect(body).not.toContain(v);
      }
    } finally {
      await undo();
    }
  });
});
