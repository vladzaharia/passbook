import { describe, expect, it } from 'vitest';
import {
  editSessionAuthority,
  makeOrg,
  makeScanStaff,
  makeSession,
  makeUser,
  withoutTrigger,
} from '../../../test/helpers/index.ts';
import { grant } from './authority.ts';
import { rowIs } from './authority-checks.ts';
import { codeOf, db, refusal } from './authority-ext-fixtures.ts';
import { scopeOf } from './authority-granted.ts';
import type { Principal } from './authority-principal.ts';
import { STAFF_LINK_PURPOSE, STAFF_LINK_TABLES } from './authority-staff-link.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { first, run } from './db.ts';
import { sha256Hex } from './ids.ts';

type Link = Extract<Principal, { kind: 'staff_link' }>;

/** A linked staff person in a standard org with an open scanning session, signed in with Polaris ID. */
async function seed(label: string) {
  const x = await setupGrant(label);
  const { f, org } = x.s;
  const user = await makeUser(f);
  const staff = await makeScanStaff(f, { orgId: org.id });
  await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
  const session = await makeSession(f, { userId: user.id, roles: ['user'], amr: 'oidc' });
  const hash = await sha256Hex(session.cookieValue);
  const principal = (over: Partial<Link> = {}): Link => ({
    kind: 'staff_link',
    userId: user.id,
    sessionIdHash: hash,
    orgId: org.id,
    staffId: staff.id,
    scanningSessionId: x.s.scanningSessionId,
    mode: 'live',
    ...over,
  });
  const join = (over: Partial<Link> = {}, id = f.ids.id()) => {
    const g = grant(x.route, {
      purpose: STAFF_LINK_PURPOSE,
      principal: principal(over),
      target: id,
      tables: STAFF_LINK_TABLES,
    });
    const now = f.clock.now();
    g.insertSelect(
      'scanners',
      ['id', 'kind', 'name', 'settings', 'time_zone', 'staff_id', 'created_at', 'updated_at'],
      [id, 'device', `Dev ${id}`, '{}', 'UTC', over.staffId ?? staff.id, now, now],
    );
    g.insertSelect(
      'scanning_devices',
      ['scanner_id', 'session_id', 'staff_user_id', 'device_key'],
      [id, x.s.scanningSessionId, over.userId ?? user.id, `key-${id}`],
    );
    return { g, id };
  };
  const scannerRow = (id: string) =>
    first<{ org_id: string; staff_id: string }>(
      db,
      'SELECT org_id, staff_id FROM scanners WHERE id = ?',
      [id],
    );
  return { x, user, staff, session, hash, principal, join, scannerRow };
}

/** What a rebind writes besides its credential: assurance cleared, marks at the join. */
const cleared = (now: number) => ({
  staff_level: null,
  staff_step_level: null,
  staff_step_seen_at: null,
  staff_badge_id: null,
  staff_badge_credential_generation: null,
  staff_badge_lifecycle_generation: null,
  staff_since: now,
  staff_seen_at: now,
  staff_confirmed_at: now,
});

describe('staff_link actor: the refusal matrix', () => {
  it('joins for a live link, an OIDC session and a standard active org', async () => {
    const { join, scannerRow, x, user } = await seed('sl-ok');
    const { g, id } = join();
    await g.commit();
    expect((await scannerRow(id))?.org_id).toBe(x.s.org.id);
    const dev = await first<{ mode: string; staff_user_id: string }>(
      db,
      'SELECT mode, staff_user_id FROM scanning_devices WHERE scanner_id = ?',
      [id],
    );
    expect(dev).toEqual({ mode: 'live', staff_user_id: user.id });
  });

  type Case = [name: string, arrange: (s: Awaited<ReturnType<typeof seed>>) => Promise<unknown>];
  const cases: Case[] = [
    [
      'no session row',
      async (s) => void (await run(db, 'DELETE FROM sessions WHERE id_hash = ?', [s.hash])),
    ],
    [
      'a magic-link session',
      async (s) =>
        void (await editSessionAuthority(
          db,
          "UPDATE sessions SET amr = 'magic_link' WHERE id_hash = ?",
          [s.hash],
        )),
    ],
    [
      'a break-glass session',
      async (s) =>
        void (await editSessionAuthority(
          db,
          "UPDATE sessions SET amr = 'breakglass' WHERE id_hash = ?",
          [s.hash],
        )),
    ],
    [
      'a revoked session',
      async (s) =>
        void (await run(db, 'UPDATE sessions SET revoked_at = 1 WHERE id_hash = ?', [s.hash])),
    ],
    [
      'an expired session',
      async (s) =>
        void (await editSessionAuthority(
          db,
          'UPDATE sessions SET expires_at = 1 WHERE id_hash = ?',
          [s.hash],
        )),
    ],
    [
      'an idle session',
      async (s) =>
        void (await editSessionAuthority(
          db,
          'UPDATE sessions SET idle_expires_at = 1 WHERE id_hash = ?',
          [s.hash],
        )),
    ],
    [
      'an inactive user',
      async (s) =>
        void (await run(db, "UPDATE users SET status = 'disabled' WHERE id = ?", [s.user.id])),
    ],
    [
      'no link',
      async (s) =>
        void (await run(db, 'UPDATE scan_staff SET user_id = NULL WHERE id = ?', [s.staff.id])),
    ],
    [
      'a link to another user',
      async (s) => {
        const other = await makeUser(s.x.s.f);
        await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [other.id, s.staff.id]);
      },
    ],
    [
      'a disabled staff row',
      async (s) =>
        void (await run(db, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [s.staff.id])),
    ],
    [
      'a staff row in another org',
      async (s) => {
        const other = await makeOrg(s.x.s.f);
        await run(db, 'UPDATE scan_staff SET org_id = ? WHERE id = ?', [other.id, s.staff.id]);
      },
    ],
    [
      'a suspended org',
      async (s) =>
        void (await run(db, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [s.x.s.org.id])),
    ],
    [
      'a developer (sandbox) org',
      async (s) =>
        withoutTrigger(db, 'orgs_kind_immutable', () =>
          run(db, "UPDATE orgs SET kind = 'developer' WHERE id = ?", [s.x.s.org.id]),
        ),
    ],
    [
      'a personal org',
      async (s) =>
        withoutTrigger(db, 'orgs_personal_fixed', () =>
          run(db, 'UPDATE orgs SET personal_user_id = ? WHERE id = ?', [s.user.id, s.x.s.org.id]),
        ),
    ],
  ];
  for (const [name, arrange] of cases)
    it(`is refused for ${name}`, async () => {
      const s = await seed(`sl-${name.replace(/\W+/g, '-')}`);
      await arrange(s);
      const { g, id } = s.join();
      expect(await refusal(g.commit())).not.toBeNull();
      expect(await s.scannerRow(id)).toBeNull();
    });

  it('is refused when the principal names another user, staff row or org', async () => {
    const s = await seed('sl-names');
    const other = await makeUser(s.x.s.f);
    const otherOrg = await makeOrg(s.x.s.f);
    const colleague = await makeScanStaff(s.x.s.f, { orgId: s.x.s.org.id });
    for (const over of [
      { userId: other.id },
      { staffId: colleague.id },
      { orgId: otherOrg.id },
    ] satisfies Partial<Link>[]) {
      const { g, id } = s.join(over);
      expect(await refusal(g.commit())).not.toBeNull();
      expect(await s.scannerRow(id)).toBeNull();
    }
  });

  it('is refused in a developer org even in Test mode', async () => {
    const s = await seed('sl-dev-test');
    await withoutTrigger(db, 'orgs_kind_immutable', () =>
      run(db, "UPDATE orgs SET kind = 'developer' WHERE id = ?", [s.x.s.org.id]),
    );
    const { g, id } = s.join({ mode: 'test' });
    expect(await refusal(g.commit())).not.toBeNull();
    expect(await s.scannerRow(id)).toBeNull();
  });

  it('is refused when the session hash is another session: another user, or the same user by email link', async () => {
    const s = await seed('sl-other-session');
    const f = s.x.s.f;
    const other = await makeUser(f);
    const theirs = await makeSession(f, { userId: other.id, roles: ['user'], amr: 'oidc' });
    const mail = await makeSession(f, { userId: s.user.id, roles: ['user'], amr: 'magic_link' });
    for (const cookie of [theirs.cookieValue, mail.cookieValue]) {
      const { g, id } = s.join({ sessionIdHash: await sha256Hex(cookie) });
      expect(await refusal(g.commit())).not.toBeNull();
      expect(await s.scannerRow(id)).toBeNull();
    }
  });

  it('is refused for an event session that is not open', async () => {
    const s = await seed('sl-session');
    const make = (checks: ReturnType<typeof rowIs>[]) => {
      const id = s.x.s.f.ids.id();
      const g = grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(),
        target: id,
        tables: STAFF_LINK_TABLES,
        checks,
      });
      const now = s.x.s.f.clock.now();
      g.insertSelect(
        'scanners',
        ['id', 'kind', 'name', 'settings', 'time_zone', 'staff_id', 'created_at', 'updated_at'],
        [id, 'device', `D ${id}`, '{}', 'UTC', s.staff.id, now, now],
      );
      return { g, id };
    };
    const open = rowIs('scanning_sessions', s.x.s.scanningSessionId, { status: 'active' });
    await run(db, "UPDATE scanning_sessions SET status = 'paused' WHERE id = ?", [
      s.x.s.scanningSessionId,
    ]);
    const paused = make([open]);
    expect(await refusal(paused.g.commit())).not.toBeNull();
    expect(await s.scannerRow(paused.id)).toBeNull();
    await run(db, "UPDATE scanning_sessions SET status = 'active' WHERE id = ?", [
      s.x.s.scanningSessionId,
    ]);
    await make([open]).g.commit();
  });

  it('is refused after the staff epoch moves (stale epoch after unlink)', async () => {
    const s = await seed('sl-epoch');
    const read = (
      await first<{ auth_epoch: number }>(db, 'SELECT auth_epoch FROM scan_staff WHERE id = ?', [
        s.staff.id,
      ])
    )?.auth_epoch as number;
    await run(db, 'UPDATE scan_staff SET user_id = NULL WHERE id = ?', [s.staff.id]);
    await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [s.user.id, s.staff.id]);
    const id = s.x.s.f.ids.id();
    const g = grant(s.x.route, {
      purpose: STAFF_LINK_PURPOSE,
      principal: s.principal(),
      target: id,
      tables: STAFF_LINK_TABLES,
      checks: [rowIs('scan_staff', s.staff.id, { auth_epoch: read, user_id: s.user.id })],
    });
    const now = s.x.s.f.clock.now();
    g.insertSelect(
      'scanners',
      ['id', 'kind', 'name', 'settings', 'time_zone', 'staff_id', 'created_at', 'updated_at'],
      [id, 'device', 'D', '{}', 'UTC', s.staff.id, now, now],
    );
    expect(await refusal(g.commit())).not.toBeNull();
    expect(await s.scannerRow(id)).toBeNull();
  });

  it('is refused a device insert without the grant scanning session', async () => {
    const s = await seed('sl-nosession');
    const id = s.x.s.f.ids.id();
    const mk = (over: Record<string, string>) => {
      const g = grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(),
        target: id,
        tables: STAFF_LINK_TABLES,
      });
      return () =>
        g.insertSelect(
          'scanning_devices',
          ['scanner_id', 'staff_user_id', ...Object.keys(over)],
          [id, s.user.id, ...Object.values(over)],
        );
    };
    expect(codeOf(mk({}))).toBe('GRANT_SCOPE_OVERRIDE');
    expect(codeOf(mk({ session_id: 'another-session' }))).toBe('GRANT_SCOPE_OVERRIDE');
    expect(codeOf(mk({ session_id: s.x.s.scanningSessionId }))).toBeNull();
  });

  it('rebinds only a live device of the same scanning session', async () => {
    const s = await seed('sl-rebind');
    const { g, id } = s.join();
    await g.commit();
    const rebind = async (over: Partial<Link>) => {
      const r = grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(over),
        target: id,
        tables: STAFF_LINK_TABLES,
      });
      r.update('scanners', {
        set: { name: 'again', ...cleared(s.x.route.clock.now()) },
        where: { id },
      });
      return r.commit();
    };
    expect(await refusal(rebind({ scanningSessionId: 'another-session' }))).not.toBeNull();
    await run(db, 'UPDATE scanners SET revoked_at = 9 WHERE id = ?', [id]);
    expect(await refusal(rebind({}))).not.toBeNull();
    await run(db, 'UPDATE scanners SET revoked_at = NULL WHERE id = ?', [id]);
    await rebind({});
    expect(
      (await first<{ name: string }>(db, 'SELECT name FROM scanners WHERE id = ?', [id]))?.name,
    ).toBe('again');
  });

  it('pins the rebind values: no assurance, no idle extension, marks at now, scan devices only', async () => {
    const s = await seed('sl-rebind-pins');
    const { g, id } = s.join();
    await g.commit();
    const now = s.x.s.f.clock.now();
    const build = (set: Record<string, string | number | null>) => {
      const r = grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(),
        target: id,
        tables: STAFF_LINK_TABLES,
      });
      r.update('scanners', { set, where: { id } });
      return r;
    };
    const times = { staff_since: now, staff_seen_at: now, staff_confirmed_at: now };
    const nulls = {
      staff_level: null,
      staff_step_level: null,
      staff_step_seen_at: null,
      staff_badge_id: null,
      staff_badge_credential_generation: null,
      staff_badge_lifecycle_generation: null,
    };
    const marks = { ...times, ...nulls };
    const bads: Record<string, string | number | null>[] = [
      { staff_level: 3 },
      { staff_until: now + 1 },
      { staff_step_level: 2 },
      { staff_badge_id: 'b' },
      { staff_since: now - 3_600_000 },
      { staff_seen_at: now + 3_600_000 },
      { staff_confirmed_at: null },
    ];
    for (const bad of bads)
      expect(codeOf(() => build({ ...marks, ...bad }))).toBe('GRANT_SCOPE_OVERRIDE');
    // A rebind that drops a column to clear keeps the old assurance.
    expect(codeOf(() => build({ ...times, staff_level: null }))).toBe('GRANT_SCOPE_OVERRIDE');
    await build(marks).commit();
    await run(db, "UPDATE scanners SET device_role = 'kiosk' WHERE id = ?", [id]);
    expect(await refusal(build(marks).commit())).not.toBeNull();
  });
});

describe('staff_link grant rules', () => {
  it('is refused for every other principal kind', async () => {
    const s = await seed('sl-kinds');
    const p: Principal[] = [
      {
        kind: 'membership',
        membershipId: s.x.s.membershipId,
        mode: 'live',
        via: 'deferred',
        orgAccessRevision: 1,
        userAccessRevision: 1,
        allowRequestContext: true,
      },
      { kind: 'api_key', keyId: s.x.s.key.id, scope: 'passes:write' },
      { kind: 'scanner', scannerId: s.x.s.scannerId, credentialEpoch: 1 },
      { kind: 'join', linkId: 'l', generation: 1 },
      { kind: 'requester', userId: s.user.id, sessionIdHash: s.hash, orgId: s.x.s.org.id },
      { kind: 'platform', userId: s.x.s.admin.id, sessionIdHash: 'h', orgId: s.x.s.org.id },
    ];
    for (const principal of p)
      expect(
        codeOf(() =>
          scopeOf({
            purpose: STAFF_LINK_PURPOSE,
            principal,
            target: 'r',
            tables: STAFF_LINK_TABLES,
          }),
        ),
      ).toBe('GRANT_BAD_PRINCIPAL');
  });

  it('holds only its purpose, org_mode scope, a target and its tables', async () => {
    const s = await seed('sl-shape');
    const bad = (input: Partial<Parameters<typeof scopeOf>[0]>) =>
      codeOf(() =>
        scopeOf({
          purpose: STAFF_LINK_PURPOSE,
          principal: s.principal(),
          target: 'r',
          tables: STAFF_LINK_TABLES,
          ...input,
        }),
      );
    expect(bad({})).toBeNull();
    expect(bad({ purpose: 'org_mode.scan.pairing.redeem' })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ purpose: 'org.scan.staff_link.join' })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ purpose: 'platform.scan.staff_link.join' })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ target: undefined })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ tables: undefined })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ tables: ['scanners', 'passes'] })).toBe('GRANT_BAD_PRINCIPAL');
  });

  it('refuses a read fence', async () => {
    const s = await seed('sl-read');
    const { authorityPredicate } = await import('./authority-read.ts');
    expect(() => authorityPredicate(s.principal(), { scope: 'org_mode', now: 1 })).toThrow(
      /holds grants, not reads/,
    );
  });

  it('refuses a table outside the grant list, delete, upsert, children, raw parts and a copy', async () => {
    const s = await seed('sl-verbs');
    const mk = () =>
      grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(),
        target: 'tgt',
        tables: STAFF_LINK_TABLES,
      });
    const now = 1;
    expect(codeOf(() => mk().insertSelect('passes', ['id'], ['x']))).not.toBeNull();
    expect(codeOf(() => mk().delete('scanners', { where: { id: 'tgt' } }))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(
      codeOf(() => mk().upsert('scanners', ['id', 'name'], ['tgt', 'n'], { update: ['name'] })),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(
      codeOf(() =>
        mk().insertJoined('scanning_devices', {
          parents: {},
          columns: ['scanner_id'],
          rows: [['tgt']],
        } as never),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(codeOf(() => mk().include({ sql: 'SELECT 1', params: [] } as never))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(
      codeOf(() =>
        mk().insertSelect('scanners', ['id', 'staff_id', 'created_at'], ['tgt', s.staff.id, now], {
          from: { table: 'scanners', where: { id: 'x' }, copy: { name: 'name' } },
        }),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
  });

  it('writes only its own scanner row: id is the target, staff_id its staff row, role scan', async () => {
    const s = await seed('sl-bind');
    const mk = () =>
      grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(),
        target: 'tgt',
        tables: STAFF_LINK_TABLES,
      });
    const cols = ['id', 'staff_id', 'device_role'];
    expect(codeOf(() => mk().insertSelect('scanners', cols, ['other', s.staff.id, 'scan']))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(codeOf(() => mk().insertSelect('scanners', cols, ['tgt', 'other', 'scan']))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(codeOf(() => mk().insertSelect('scanners', cols, ['tgt', s.staff.id, 'kiosk']))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(codeOf(() => mk().insertSelect('scanners', ['id', 'staff_id'], ['tgt', null]))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(
      codeOf(() =>
        mk().insertSelect('scanning_devices', ['scanner_id', 'staff_user_id'], ['tgt', 'someone']),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(
      codeOf(() =>
        mk().insertSelect(
          'scanning_devices',
          ['scanner_id', 'staff_user_id'],
          ['other', s.user.id],
        ),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
  });

  it('updates only the target scanner, never its identity, and only a device the person joined', async () => {
    const s = await seed('sl-update');
    const { g, id } = s.join();
    await g.commit();
    const mk = (target: string) =>
      grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(),
        target,
        tables: STAFF_LINK_TABLES,
      });
    expect(
      codeOf(() => mk(id).update('scanners', { set: { name: 'n' }, where: { id: 'other' } })),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(
      codeOf(() => mk(id).update('scanners', { set: { name: 'n', org_id: 'o' }, where: { id } })),
    ).not.toBeNull();
    expect(
      codeOf(() => mk(id).update('scanners', { set: { device_role: 'kiosk' }, where: { id } })),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(codeOf(() => mk(id).update('scanners', { set: { staff_id: 'x' }, where: { id } }))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(
      codeOf(() => mk(id).update('passes', { set: { name: 'n' }, where: { id } })),
    ).not.toBeNull();
    // Own device: allowed.
    const ok = mk(id);
    ok.update('scanners', {
      set: { name: 'renamed', ...cleared(s.x.route.clock.now()) },
      where: { id },
    });
    await ok.commit();
    expect(
      (await first<{ name: string }>(db, 'SELECT name FROM scanners WHERE id = ?', [id]))?.name,
    ).toBe('renamed');
    // A scanner this person never joined: refused in SQL.
    const stray = s.x.s.scannerId;
    const bad = mk(stray);
    bad.update('scanners', {
      set: { name: 'hijack', ...cleared(s.x.route.clock.now()) },
      where: { id: stray },
    });
    expect(await refusal(bad.commit())).not.toBeNull();
    expect(
      (await first<{ name: string }>(db, 'SELECT name FROM scanners WHERE id = ?', [stray]))?.name,
    ).not.toBe('hijack');
  });
  it('writes a credential within the device limit and nothing about revocation', async () => {
    const s = await seed('sl-credential');
    const { g, id } = s.join();
    await g.commit();
    const mk = () =>
      grant(s.x.route, {
        purpose: STAFF_LINK_PURPOSE,
        principal: s.principal(),
        target: id,
        tables: STAFF_LINK_TABLES,
      });
    const now = s.x.route.clock.now();
    const ok = mk();
    ok.update('scanners', {
      set: {
        token_prefix: 'abcd1234',
        token_hash: 'h',
        csrf_secret: 'c',
        expires_at: now + 1000,
        ...cleared(now),
      },
      where: { id },
    });
    await ok.commit();
    for (const expires of [now - 1, now + 400 * 86_400_000, 'soon'])
      expect(
        codeOf(() => mk().update('scanners', { set: { expires_at: expires }, where: { id } })),
      ).toBe('GRANT_SCOPE_OVERRIDE');
    for (const col of ['revoked_at', 'revoked_reason', 'sign_in_ceiling', 'personal_staff_id'])
      expect(codeOf(() => mk().update('scanners', { set: { [col]: null }, where: { id } }))).toBe(
        'GRANT_SCOPE_OVERRIDE',
      );
  });
});
