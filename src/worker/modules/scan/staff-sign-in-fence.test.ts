import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);
const DAY = 86_400_000;

// A clean org each time: PIN-only counts every active person, so earlier staff would change its budget.
beforeEach(async () => {
  const { kit } = fixture;
  kit.clock.advance(DAY);
  await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = ? WHERE org_id = ?', [
    kit.clock.now(),
    kit.org.id,
  ]);
  await run(kit.env.DB, "DELETE FROM counters WHERE key LIKE 'scan:pinonly:%'");
  await run(kit.env.DB, "DELETE FROM settings WHERE key = 'scan.pinOnly'");
});

async function device(fence: { ownership?: string; owner?: string; ceiling?: string }) {
  const { kit, deskTemplate } = fixture;
  const scanner = await kit.scanner({
    templateIds: [deskTemplate],
    settings: { staffSignIn: true },
  });
  await run(
    kit.env.DB,
    'UPDATE scanners SET ownership = ?, personal_staff_id = ?, sign_in_ceiling = ? WHERE id = ?',
    [fence.ownership ?? 'shared', fence.owner ?? null, fence.ceiling ?? 'manager', scanner.id],
  );
  return scanner;
}

const audits = (action: string) =>
  all<{ actor_id: string; target_id: string; detail: string | null }>(
    fixture.kit.env.DB,
    'SELECT actor_id, target_id, detail FROM audit_log WHERE action = ?',
    [action],
  );

describe('sign-in ceiling', () => {
  it('refuses a named sign-in above the ceiling, with an audit row of ids only', async () => {
    const { kit, signIn, problem, binding } = fixture;
    const manager = await makeScanStaff(kit.fx, {
      orgId: kit.org.id,
      role: 'manager',
      pin: '482913',
    });
    const scanner = await device({ ceiling: 'desk' });
    await problem(
      await signIn(scanner.headers, manager),
      403,
      'SIGN_IN_ROLE_NOT_ALLOWED',
      manager.pin,
    );
    expect((await binding(scanner.id)).staffId).toBeNull();
    const rows = await audits('scanner.sign_in_role_refused');
    expect(rows.filter((r) => r.actor_id === scanner.id)).toEqual([
      { actor_id: scanner.id, target_id: manager.id, detail: null },
    ]);
  });

  it('lets a person at or below the ceiling in', async () => {
    const { kit, signIn, session } = fixture;
    const desk = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '246801' });
    const scanner = await device({ ceiling: 'desk' });
    expect((await session(await signIn(scanner.headers, desk), desk.pin)).staff?.id).toBe(desk.id);
  });

  it('refuses a PIN-only sign-in above the ceiling', async () => {
    const { kit, call, problem, binding } = fixture;
    const desk = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '135790' });
    const scanner = await device({ ceiling: 'door' });
    await problem(
      await call('POST', '/scan/staff', scanner.headers, { pin: desk.pin }),
      403,
      'SIGN_IN_ROLE_NOT_ALLOWED',
      desk.pin,
    );
    expect((await binding(scanner.id)).staffId).toBeNull();
    expect(
      (await audits('scanner.sign_in_role_refused')).filter((r) => r.target_id === desk.id),
    ).toHaveLength(1);
  });
});

describe('Personal device', () => {
  it('takes its owner, by name or by PIN', async () => {
    const { kit, signIn, signOut, call, session } = fixture;
    const owner = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '357913' });
    const scanner = await device({ ownership: 'personal', owner: owner.id });
    expect((await session(await signIn(scanner.headers, owner), owner.pin)).staff?.id).toBe(
      owner.id,
    );
    await signOut(scanner.headers);
    const byPin = await call('POST', '/scan/staff', scanner.headers, { pin: owner.pin });
    expect((await session(byPin, owner.pin)).staff?.id).toBe(owner.id);
  });

  it('refuses anyone else by name or by PIN, and audits each with ids only', async () => {
    const { kit, signIn, call, problem, binding } = fixture;
    const owner = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '357913' });
    const other = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '468024' });
    const scanner = await device({ ownership: 'personal', owner: owner.id });
    await problem(await signIn(scanner.headers, other), 403, 'SIGN_IN_NOT_THIS_DEVICE', other.pin);
    await problem(
      await call('POST', '/scan/staff', scanner.headers, { pin: other.pin }),
      403,
      'SIGN_IN_NOT_THIS_DEVICE',
      other.pin,
    );
    expect((await binding(scanner.id)).staffId).toBeNull();
    const rows = (await audits('scanner.sign_in_owner_refused')).filter(
      (r) => r.actor_id === scanner.id,
    );
    expect(rows).toEqual([
      { actor_id: scanner.id, target_id: other.id, detail: null },
      { actor_id: scanner.id, target_id: other.id, detail: null },
    ]);
  });

  it('a wrong PIN is still a wrong PIN, not a refusal that names the owner', async () => {
    const { kit, signIn, problem } = fixture;
    const owner = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: '357913' });
    const scanner = await device({ ownership: 'personal', owner: owner.id });
    await problem(await signIn(scanner.headers, owner, '000000'), 400, 'PIN_INVALID');
  });
});
