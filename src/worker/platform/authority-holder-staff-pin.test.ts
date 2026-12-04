import { describe, expect, it } from 'vitest';
import { makeOrg, makePass, makeScanStaff, makeTemplate } from '../../../test/helpers/index.ts';
import { codeOf, db } from './authority-ext-fixtures.ts';
import { PIN, setup } from './authority-holder-staff-fixtures.ts';
import { run } from './db.ts';

describe('holder badge PIN grant', () => {
  it('sets the badge PIN columns of a person actively linked to its pass', async () => {
    const { pass, staff, link, write } = await setup('hbp-ok');
    await link(staff.id, pass.id);
    expect(await write(pass.id, staff.id)).toBe('h');
  });

  it('never writes a person with no active link, an ended link, or in another org', async () => {
    const { pass, staff, link, write, f } = await setup('hbp-nolink');
    expect(await write(pass.id, staff.id)).toBeNull();
    await link(staff.id, pass.id);
    await run(db, "UPDATE scan_staff_badges SET ended_at = 9, end_cause = 'unlinked'", []);
    expect(await write(pass.id, staff.id)).toBeNull();
    const foreign = await makeScanStaff(f, { orgId: (await makeOrg(f)).id, role: 'door' });
    expect(await write(pass.id, foreign.id)).toBeNull();
  });

  it("never writes through a link on another person's pass", async () => {
    const { x, pass, staff, link, write, org, f, template } = await setup('hbp-pass');
    const theirs = await makePass(f, {
      orgId: org.id,
      template: template.resolved,
      ownerUserId: x.s.admin.id,
    });
    await link(staff.id, theirs.id);
    expect(await write(pass.id, staff.id)).toBeNull();
  });

  it('never writes across modes', async () => {
    const { x, staff, write, org, f, link } = await setup('hbp-mode');
    const testPass = await makePass(f, {
      orgId: org.id,
      template: makeTemplate({ id: 'tpl-hbp-mode-test' }).resolved,
      ownerUserId: x.s.user.id,
      mode: 'test',
    });
    // The live link on a test pass is refused by the insert trigger; no link, no write.
    await expect(link(staff.id, testPass.id)).rejects.toThrow();
    expect(await write(testPass.id, staff.id)).toBeNull();
  });

  it('refuses every other column, increments, returned columns and where keys', async () => {
    const { pass, staff, link, g } = await setup('hbp-cols');
    await link(staff.id, pass.id);
    const attempt = (o: Parameters<ReturnType<typeof g>['update']>[1]) =>
      codeOf(() => g(pass.id).update('scan_staff', o));
    for (const col of ['role', 'disabled_at', 'pin_hash', 'name', 'auth_epoch', 'org_id'])
      expect(await attempt({ set: { ...PIN, [col]: 1 }, where: { id: staff.id } })).toBe(
        'GRANT_SCOPE_OVERRIDE',
      );
    expect(await attempt({ set: PIN, inc: ['pin_version'], where: { id: staff.id } })).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(await attempt({ set: PIN, where: { role: 'door' } })).toBe('GRANT_SCOPE_OVERRIDE');
    expect(
      await attempt({ set: PIN, where: { id: staff.id }, returning: ['badge_pin_hash'] }),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(await attempt({ where: { id: staff.id } })).toBe('GRANT_SCOPE_OVERRIDE');
  });

  it('refuses delete and the other holder purposes on scan_staff', async () => {
    const { pass, staff, link, g } = await setup('hbp-ops');
    await link(staff.id, pass.id);
    expect(codeOf(() => g(pass.id).delete('scan_staff', { where: { id: staff.id } }))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    for (const purpose of ['org_mode.pass.holder_remove', 'org_mode.nfc.tag.holder_lost'])
      expect(
        codeOf(() =>
          g(pass.id, purpose).update('scan_staff', { set: PIN, where: { id: staff.id } }),
        ),
      ).toBe('GRANT_SCOPE_OVERRIDE');
  });
});
