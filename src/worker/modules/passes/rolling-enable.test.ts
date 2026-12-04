import { beforeAll, describe, expect, it, vi } from 'vitest';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { createApp } from '../../app.ts';
import { first } from '../../platform/db.ts';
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

  it('refuses an org without the plan flag', async () => {
    const pass = await kit.pass();
    await setLimit(kit.env.DB, pass.orgId, 'passes.rolling', '0');
    const res = await enable(pass.id);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await count('SELECT COUNT(*) AS n FROM pass_rolling WHERE pass_id = ?', pass.id)).toBe(
      0,
    );
  });
});
