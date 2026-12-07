import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from './tenant-test-fixtures.ts';

vi.mock('../../../passkit/template/scan-rolling.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../passkit/template/scan-rolling.ts')>()),
  rollingOf: () => ({ interval: 1800 }),
}));
vi.mock('./rolling-keys.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rolling-keys.ts')>()),
  assertTemplateRolls: () => undefined,
}));

let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  kit = await setupKit();
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
});

const enable = (id: string) =>
  app.request(
    `https://wallet.test/api/v1/passes/${id}/rolling`,
    { method: 'POST', headers: auth.admin() },
    kit.env,
  );
const count = async (sql: string, id: string) =>
  (await first<{ n: number }>(kit.env.DB, sql, [id]))?.n;

describe('enable rolling', () => {
  it('seeds the pass, schedules Apple and records the audit row', async () => {
    const pass = await kit.pass();
    expect((await enable(pass.id)).status).toBe(200);
    expect(await count('SELECT COUNT(*) AS n FROM pass_rolling WHERE pass_id = ?', pass.id)).toBe(
      1,
    );
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM pass_rolling_state WHERE pass_id = ? AND channel = 'A'",
        pass.id,
      ),
    ).toBe(1);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ? AND action = 'pass.rolling_enabled'",
        pass.id,
      ),
    ).toBe(1);
  });

  it('retires the pass static QuadCode row', async () => {
    const pass = await kit.pass();
    const live =
      "SELECT COUNT(*) AS n FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL";
    await run(
      kit.env.DB,
      "INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, key_version, created_at) SELECT 'q-' || id, org_id, mode, 'pass', id, 'ref-' || id, 1, 1 FROM passes WHERE id = ?",
      [pass.id],
    );
    expect(await count(live, pass.id)).toBe(1);
    expect((await enable(pass.id)).status).toBe(200);
    expect(await count(live, pass.id)).toBe(0);
  });

  it('a second enable changes nothing', async () => {
    const pass = await kit.pass();
    await enable(pass.id);
    expect((await enable(pass.id)).status).toBe(200);
    expect(await count('SELECT COUNT(*) AS n FROM pass_rolling WHERE pass_id = ?', pass.id)).toBe(
      1,
    );
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ? AND action = 'pass.rolling_enabled'",
        pass.id,
      ),
    ).toBe(1);
  });

  it('refuses a limited key, whether or not its limit admits the pass, and writes nothing', async () => {
    const pass = await kit.pass();
    const other = `tpl-other-${kit.fx.ids.token(4)}`;
    await run(
      kit.env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, active_version, shared, created_at, updated_at)
       VALUES (?, ?, ?, 'Other', 'uploaded', '1', 0, 1, 1)`,
      [other, pass.orgId, other],
    );
    const styles = ['boardingPass', 'coupon', 'eventTicket', 'generic', 'storeCard'];
    for (const limit of [{ templateIds: [other] }, { passStyles: styles }]) {
      const key = await makeApiKey(kit.fx, {
        orgId: pass.orgId,
        scopes: ['passes:read', 'passes:write'],
        ...limit,
      });
      const res = await app.request(
        `https://wallet.test/api/v1/passes/${pass.id}/rolling`,
        { method: 'POST', headers: key.headers },
        kit.env,
      );
      expect(res.status).toBe(403);
      expect(((await res.json()) as { code: string }).code).toBe('API_KEY_RESTRICTED_ROUTE');
    }
    expect(await count('SELECT COUNT(*) AS n FROM pass_rolling WHERE pass_id = ?', pass.id)).toBe(
      0,
    );
    expect(
      await count('SELECT COUNT(*) AS n FROM pass_rolling_state WHERE pass_id = ?', pass.id),
    ).toBe(0);
  });

  it('refuses an org without the plan flag', async () => {
    const pass = await kit.pass();
    await setLimit(kit.env.DB, pass.orgId, 'passes.rolling', 0);
    const res = await enable(pass.id);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await count('SELECT COUNT(*) AS n FROM pass_rolling WHERE pass_id = ?', pass.id)).toBe(
      0,
    );
  });
});
