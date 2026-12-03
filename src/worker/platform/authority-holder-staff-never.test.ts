import { describe, expect, it } from 'vitest';
import { makePass, makeScanStaff, makeTemplate } from '../../../test/helpers/index.ts';
import { grant } from './authority.ts';
import { coalesceTo, inList, ne } from './authority-expr.ts';
import { codeOf, db, refusal } from './authority-ext-fixtures.ts';
import { HOLDER_PURPOSES } from './authority-granted.ts';
import { PIN, setup } from './authority-holder-staff-fixtures.ts';
import { writePart } from './authority-include.ts';
import { HOLDER_BADGE_PIN_PURPOSE } from './authority-pin.ts';
import { first } from './db.ts';

const OVERRIDE = 'GRANT_SCOPE_OVERRIDE';

describe('holder badge PIN grant: what it never does', () => {
  it('never inserts, upserts, selects into, joins or includes a write on scan_staff', async () => {
    const { pass, g } = await setup('hbn-verbs');
    const cols = ['id', 'org_id', 'name'];
    const vals = ['x', 'o', 'n'];
    const calls: (() => unknown)[] = [
      () => g(pass.id).insertSelect('scan_staff', cols, vals),
      () =>
        g(pass.id).upsert('scan_staff', cols, vals, { conflict: ['id'], set: ['name'] } as never),
      () => g(pass.id).joined('scan_staff', { where: { id: 'x' }, delete: true } as never),
      () => g(pass.id).insertJoined('scan_staff', { parents: {}, values: {} } as never),
      () =>
        g(pass.id).include(
          writePart('UPDATE scan_staff SET name = ? WHERE id = ? AND {grant}', ['n', 'x']),
        ),
    ];
    for (const call of calls) expect(codeOf(call)).not.toBeNull();
  });

  it('refuses a where id that is not a plain string', async () => {
    const { pass, g, staff, link, hashOf } = await setup('hbn-cond');
    await link(staff.id, pass.id);
    for (const id of [ne('x'), inList([staff.id])])
      expect(codeOf(() => g(pass.id).update('scan_staff', { set: PIN, where: { id } }))).toBe(
        OVERRIDE,
      );
    expect(await hashOf(staff.id)).toBeNull();
  });

  it('refuses null, an expression, or a half set for the hash', async () => {
    const { pass, g, staff } = await setup('hbn-set');
    const bad = (set: Record<string, unknown>) =>
      codeOf(() => g(pass.id).update('scan_staff', { set: set as never, where: { id: staff.id } }));
    expect(bad({ ...PIN, badge_pin_hash: null })).toBe(OVERRIDE);
    expect(bad({ ...PIN, badge_pin_hash: coalesceTo('h') })).toBe(OVERRIDE);
    expect(bad({ ...PIN, badge_pin_hash: '' })).toBe(OVERRIDE);
    expect(bad({ badge_pin_hash: 'h' })).toBe(OVERRIDE);
    expect(bad({ ...PIN, badge_pin_set_at: null })).toBe(OVERRIDE);
    expect(bad({ ...PIN, badge_pin_mac_version: 1.5 })).toBe(OVERRIDE);
    expect(bad({ ...PIN, updated_at: coalesceTo(1) })).toBe(OVERRIDE);
  });

  it('writes only scan_staff, whatever the tables list says', async () => {
    const { pass, g } = await setup('hbn-passes');
    expect(
      codeOf(() =>
        g(pass.id).update('passes', { set: { status: 'revoked' }, where: { id: pass.id } }),
      ),
    ).toBe(OVERRIDE);
  });

  it('never writes through a pass the holder does not own, or for staff B', async () => {
    const { x, pass, staff, link, write, org, f, hashOf, g } = await setup('hbn-own');
    const staffB = await makeScanStaff(f, { orgId: org.id, role: 'door' });
    await link(staff.id, pass.id);
    expect(await write(pass.id, staffB.id)).toBeNull();
    // A pass owned by someone else: the session proof fails at commit.
    const other = await makePass(f, {
      orgId: org.id,
      template: makeTemplate({ id: 'tpl-hbn-own' }).resolved,
      ownerUserId: x.s.admin.id,
    });
    await link(staffB.id, other.id);
    const attempt = g(other.id);
    attempt.update('scan_staff', { set: PIN, where: { id: staffB.id } });
    expect(await refusal(attempt.commit())).not.toBeNull();
    expect(await hashOf(staffB.id)).toBeNull();
  });

  it('never sets the PIN through a Test-mode badge link', async () => {
    const { user, f, org, staff, link, g, hashOf } = await setup('hbn-test-mode');
    const testPass = await makePass(f, {
      orgId: org.id,
      template: makeTemplate({ id: 'tpl-hbn-test-mode' }).resolved,
      ownerUserId: user.id,
      mode: 'test',
    });
    await link(staff.id, testPass.id, 'test');
    const attempt = g(testPass.id);
    attempt.update('scan_staff', { set: PIN, where: { id: staff.id } });
    await attempt.commit();
    expect(await hashOf(staff.id)).toBeNull();
  });

  it('is held by a session holder only, never by the other proofs or a join link', async () => {
    const { x, pass, user } = await setup('hbn-proof');
    const other = (principal: Parameters<typeof grant>[1]['principal']) =>
      codeOf(() => grant(x.route, { purpose: HOLDER_BADGE_PIN_PURPOSE, principal }));
    expect(
      other({ kind: 'holder', passId: pass.id, proof: { via: 'verified_email', userId: user.id } }),
    ).not.toBeNull();
    expect(
      other({
        kind: 'holder',
        passId: pass.id,
        proof: { via: 'link', linkId: 'l', generation: 1 } as never,
      }),
    ).not.toBeNull();
    expect(
      other({
        kind: 'holder',
        passId: pass.id,
        proof: {
          via: 'device',
          identityId: 'i',
          serial: 's',
          authToken: 't',
          credentialGeneration: 1,
        },
      }),
    ).not.toBeNull();
    expect(other({ kind: 'join', linkId: 'l', generation: 1 })).not.toBeNull();
  });

  it('the grants table refuses the purpose for a non-holder principal', async () => {
    const { org } = await setup('hbn-check');
    await expect(
      db
        .prepare(
          `INSERT INTO authority_grants (id, scope, org_id, mode, principal, purpose, created_at, leak_guard)
           VALUES ('gx', 'org_mode', ?, 'live', 'user:u', ?, 1, 'gx')`,
        )
        .bind(org.id, HOLDER_BADGE_PIN_PURPOSE)
        .run(),
    ).rejects.toThrow();
    expect(await first(db, "SELECT id FROM authority_grants WHERE id = 'gx'")).toBeNull();
  });

  it('keeps the holder CHECK lists of authority_grants equal to HOLDER_PURPOSES', async () => {
    const row = await first<{ sql: string }>(
      db,
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'authority_grants'",
    );
    const sql = row?.sql ?? '';
    const listOf = (re: RegExp) =>
      [...(re.exec(sql)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(listOf(/NOT GLOB 'holder:\*' OR purpose IN \(([^)]*)\)/)).toEqual(
      [...HOLDER_PURPOSES.session, ...HOLDER_PURPOSES.verified_email].sort(),
    );
    const every = Object.values(HOLDER_PURPOSES).flat().sort();
    expect(listOf(/purpose NOT IN \(([^)]*)\)/)).toEqual(every);
  });
});
