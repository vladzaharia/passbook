import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { requireNetworkedLevel, responderCredential } from './help-level.ts';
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

describe('the level a networked responder holds', () => {
  const actorOf = () => ({ orgId: bk.kit.org.id }) as Parameters<typeof requireNetworkedLevel>[1];
  const responder = { userId: null } as Parameters<typeof requireNetworkedLevel>[2];
  const setApprove = (value: string) =>
    run(bk.db, "UPDATE settings SET value = ? WHERE scope = ? AND key = 'scan.levels.approve'", [
      JSON.stringify(value),
      `org:${bk.kit.org.id}`,
    ]);

  it('a staff-PIN responder holds the staff PIN credential, whoever they are', () => {
    expect(responderCredential(responder)).toEqual({ factor: 'staff-pin', pin: 'staff' });
  });

  it('meets low and medium; a staff PIN is not high or top', async () => {
    await run(
      bk.db,
      "INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.approve', '\"low\"', 1)",
      [`org:${bk.kit.org.id}`],
    );
    const met: Record<string, boolean> = {};
    for (const level of ['low', 'medium', 'high', 'top']) {
      await setApprove(level);
      met[level] = await requireNetworkedLevel(bk.kit.ctx, actorOf(), responder);
    }
    expect(met).toEqual({ low: true, medium: true, high: false, top: false });
  });

  it('with badges off, a top approve minimum still applies', async () => {
    await setApprove('top');
    await run(
      bk.db,
      "UPDATE settings SET value = 'false' WHERE scope = ? AND key = 'scan.badges.enabled'",
      [`org:${bk.kit.org.id}`],
    );
    expect(await requireNetworkedLevel(bk.kit.ctx, actorOf(), responder)).toBe(false);
    await run(
      bk.db,
      "UPDATE settings SET value = 'true' WHERE scope = ? AND key = 'scan.badges.enabled'",
      [`org:${bk.kit.org.id}`],
    );
  });
});
