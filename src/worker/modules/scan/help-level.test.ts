import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { requireNetworkedLevel } from './help-level.ts';
import { bk, fixture, setupOverrides } from './override-test-fixtures.ts';

beforeAll(setupOverrides);

describe('a networked approval is held to the approve level', () => {
  it('a staff-PIN responder below the minimum needs an in-person override; a passkey admin does not', async () => {
    const f = await fixture();
    const { kit, db } = bk;
    const actor = { orgId: kit.org.id } as Parameters<typeof requireNetworkedLevel>[1];
    const responder = { userId: null } as Parameters<typeof requireNetworkedLevel>[2];
    await run(
      db,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.approve', '\"top\"', 1)",
      [`org:${kit.org.id}`],
    );
    expect(f.approver.id).toBeTruthy();
    expect(await requireNetworkedLevel(kit.ctx, actor, responder)).toBe(false);
    expect(
      await requireNetworkedLevel(kit.ctx, actor, { userId: 'admin' } as typeof responder),
    ).toBe(true);
  });
});
