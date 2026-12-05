import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { requireNetworkedLevel, responderCredential } from './help-level.ts';
import { bk, fixture, setupOverrides } from './override-test-fixtures.ts';

beforeAll(setupOverrides);

const ok = async (...a: Parameters<typeof requireNetworkedLevel>) =>
  (await requireNetworkedLevel(...a)).ok;

describe('a networked approval is held to the approve level', () => {
  it('a staff-PIN responder below the minimum needs an in-person override; an admin responder holds High, not Top', async () => {
    const f = await fixture();
    const { kit, db } = bk;
    const actor = { orgId: kit.org.id } as Parameters<typeof requireNetworkedLevel>[1];
    const responder = { userId: null, level: null } as Parameters<typeof requireNetworkedLevel>[2];
    await run(
      db,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.approve', '\"top\"', 1)",
      [`org:${kit.org.id}`],
    );
    expect(f.approver.id).toBeTruthy();
    expect(await ok(kit.ctx, actor, responder)).toBe(false);
    const admin = { userId: 'admin', level: null } as typeof responder;
    expect(await ok(kit.ctx, actor, admin)).toBe(false);
    await run(
      db,
      "UPDATE settings SET value = '\"high\"' WHERE scope = ? AND key = 'scan.levels.approve'",
      [`org:${kit.org.id}`],
    );
    expect(await ok(kit.ctx, actor, admin)).toBe(true);
  });
});

describe('the level a networked responder holds', () => {
  const actorOf = () => ({ orgId: bk.kit.org.id }) as Parameters<typeof requireNetworkedLevel>[1];
  const responder = { userId: null, level: null } as Parameters<typeof requireNetworkedLevel>[2];
  const setApprove = (value: string) =>
    run(bk.db, "UPDATE settings SET value = ? WHERE scope = ? AND key = 'scan.levels.approve'", [
      JSON.stringify(value),
      `org:${bk.kit.org.id}`,
    ]);

  it('a staff-PIN responder holds the staff PIN credential, whoever they are', () => {
    expect(responderCredential(responder)).toEqual({ factor: 'staff-pin', pin: 'staff' });
  });

  it('a step-up is offered to a badge binding when High reaches the minimum, never to a PIN or at top', async () => {
    const badge = { orgId: bk.kit.org.id, scanner: { staffVia: 'badge' } } as unknown as Parameters<
      typeof requireNetworkedLevel
    >[1];
    const seen: Record<string, [boolean, boolean]> = {};
    for (const level of ['medium', 'high', 'top']) {
      await run(
        bk.db,
        "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.approve', ?, 1) ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value",
        [`org:${bk.kit.org.id}`, JSON.stringify(level)],
      );
      const onBadge = await requireNetworkedLevel(bk.kit.ctx, badge, responder);
      const onPin = await requireNetworkedLevel(bk.kit.ctx, actorOf(), responder);
      seen[level] = [onBadge.canStepUp, onPin.canStepUp];
    }
    expect(seen).toEqual({ medium: [true, false], high: [true, false], top: [false, false] });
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
      met[level] = await ok(bk.kit.ctx, actorOf(), responder);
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
    expect(await ok(bk.kit.ctx, actorOf(), responder)).toBe(false);
    await run(
      bk.db,
      "UPDATE settings SET value = 'true' WHERE scope = ? AND key = 'scan.badges.enabled'",
      [`org:${bk.kit.org.id}`],
    );
  });
});

describe('the level a badge-signed-in responder holds', () => {
  const actor = () => ({ orgId: bk.kit.org.id }) as Parameters<typeof requireNetworkedLevel>[1];
  const who = (level: string | null) =>
    ({ userId: null, level }) as unknown as Parameters<typeof requireNetworkedLevel>[2];
  const setApprove = (value: string) =>
    run(bk.db, "UPDATE settings SET value = ? WHERE scope = ? AND key = 'scan.levels.approve'", [
      JSON.stringify(value),
      `org:${bk.kit.org.id}`,
    ]);

  it('follows the ladder: static is low, staff PIN and secure NFC medium, +PIN high, Polaris ID high', async () => {
    const { credentialLevel } = await import('./badge-level.ts');
    const on = { enabled: true };
    expect([
      credentialLevel({ factor: 'static', pin: 'none' }, on),
      credentialLevel({ factor: 'staff-pin', pin: 'staff' }, on),
      credentialLevel({ factor: 'secure-nfc', pin: 'none' }, on),
      credentialLevel({ factor: 'rolling', pin: 'personal' }, on),
      credentialLevel({ factor: 'polaris', pin: 'none' }, on),
    ]).toEqual(['low', 'medium', 'medium', 'high', 'high']);
  });

  it('a static-badge (low) sign-in does not meet approve medium; medium and high do', async () => {
    await setApprove('medium');
    const met: Record<string, boolean> = {};
    for (const level of ['low', 'medium', 'high', 'top'])
      met[level] = await ok(bk.kit.ctx, actor(), who(level));
    expect(met).toEqual({ low: false, medium: true, high: true, top: true });
  });

  it('a PIN sign-in (no binding level) is held to the staff PIN level', async () => {
    await setApprove('medium');
    expect(await ok(bk.kit.ctx, actor(), who(null))).toBe(true);
    await setApprove('high');
    expect(await ok(bk.kit.ctx, actor(), who(null))).toBe(false);
  });
});
