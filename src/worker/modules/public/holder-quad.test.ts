import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, linkToken, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getMyPass } from '../me/service.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { voidPass } from '../passes/service.ts';
import { clearSettingsCache } from '../settings/service.ts';

const ORIGIN = 'https://wallet.test';
const TEXT = /^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/;
const actor = { type: 'user', id: 'admin-1' } as const;
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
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
