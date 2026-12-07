import { beforeEach, describe, expect, it } from 'vitest';
import type { Mode } from '../../../shared/contracts/common.ts';
import { all, run } from '../../platform/db.ts';
import { staffFacts } from './repo-badge-reads.ts';
import { managersStmt } from './repo-counts.ts';
import { helpStaff } from './repo-help.ts';
import { respondersExist } from './repo-help-reach.ts';
import {
  kit,
  member,
  setupPairingAuthorityFixture,
} from './repo-pairing-authority-split-test-fixtures.ts';
import { pinOnlyStaffCountStatement } from './repo-pin-only.ts';
import { staffListStmt, staffSearchStmt } from './repo-session.ts';
import {
  approverStatement,
  getStaff,
  getStaffAdmin,
  managerRosterStatement,
  pinOnlyCandidatesStatement,
} from './repo-staff.ts';
import { staffUsableAs, staffUsableIn, staffUsableSql } from './staff-usable.ts';

setupPairingAuthorityFixture();

const MIGRATION = '0577_scan_practice_staff';
const NOW = 1_700_000_000_000;
const NAME = 'Practice Pat';
let id = '';
let tag = '';

async function addPractice(
  creator: string | null,
  name = NAME,
  practice = 1,
  pinTag: string | null = tag,
) {
  const rid = `pr-${kit.fx.ids.token(8)}`;
  await run(
    kit.env.DB,
    `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,pin_tag,practice,created_by,created_at,updated_at)
     VALUES (?,?,?,'manager','x',?,?,?,?,?,?)`,
    [rid, kit.org.id, name, NOW, pinTag, practice, creator, NOW, NOW],
  );
  return rid;
}

beforeEach(async () => {
  tag = `tag-${kit.fx.ids.token(6)}`;
  await run(kit.env.DB, 'DELETE FROM scan_staff WHERE org_id = ? AND practice = 1', [kit.org.id]);
  id = await addPractice(null);
});

const pinCount = async (m: Mode) =>
  (await pinOnlyStaffCountStatement(kit.env.DB, kit.org.id, m).first<{ count: number }>())?.count ??
  0;
const hasManager = async (m: Mode) =>
  (await managersStmt(kit.env.DB, kit.org.id, m).first<{ has: number }>())?.has ?? 0;

const MODES = [
  ['live', false],
  ['test', true],
  [undefined, false],
  [null, false],
  ['bogus', false],
  ['TEST', false],
] as const;

describe('the staff mode guard', () => {
  it('treats anything but test as live', () => {
    for (const [mode, usable] of MODES) {
      expect(staffUsableIn(mode)).toBe(usable ? 'test' : 'live');
      expect(staffUsableSql(mode, 's')).toBe(usable ? '1 = 1' : 's.practice = 0');
    }
    expect(staffUsableAs('x.mode', 's')).toBe(
      "(s.practice = 0 OR (x.mode = 'test' AND (s.created_by IS NULL OR s.created_by = NULL)))",
    );
  });

  // One test per authority path: a practice row is refused on Live (and on an unknown mode), and works in Test.
  const paths: [string, (mode: Mode) => Promise<boolean>][] = [
    [
      'staff sign-in and lookup check-in (getStaff)',
      async (m) => !!(await getStaff(kit.env.DB, kit.org.id, id, m)),
    ],
    [
      'PIN approval by name (approverStatement)',
      async (m) =>
        (await approverStatement(kit.env.DB, kit.org.id, id, m).all()).results.length > 0,
    ],
    [
      'PIN approval roster (managerRosterStatement)',
      async (m) =>
        (
          await managerRosterStatement(kit.env.DB, kit.org.id, m).all<{ id: string }>()
        ).results.some((r) => r.id === id),
    ],
    [
      'PIN-only sign-in (pinOnlyCandidatesStatement)',
      async (m) =>
        (
          await pinOnlyCandidatesStatement(kit.env.DB, kit.org.id, tag, m).all<{ id: string }>()
        ).results.some((r) => r.id === id),
    ],
    ['PIN-only gate count', async (m) => (await pinCount(m)) > (await pinCount('live'))],
    [
      'staff list',
      async (m) =>
        (await staffListStmt(kit.env.DB, kit.org.id, m).all<{ id: string }>()).results.some(
          (r) => r.id === id,
        ),
    ],
    [
      'staff search',
      async (m) =>
        (
          await staffSearchStmt(kit.env.DB, kit.org.id, 'Practice', m).all<{ id: string }>()
        ).results.some((r) => r.id === id),
    ],
    [
      'approver counts (managersStmt)',
      async (m) => (await hasManager(m)) > (await hasManager('live')),
    ],
    [
      'badge sign-in facts (staffFacts)',
      async (m) => !!(await staffFacts(kit.env.DB, kit.org.id, id, m as 'live' | 'test')),
    ],
    [
      'help approver (helpStaff)',
      async (m) => !!(await helpStaff(kit.env.DB, kit.org.id, id, m as 'live' | 'test')),
    ],
    ['help responders (respondersExist)', async (m) => respondersExist(kit.env.DB, kit.org.id, m)],
  ];

  for (const [name, reaches] of paths) {
    it(`${name}: refused on Live, works in Test`, async () => {
      // Real staff cannot hide the practice row: remove every other manager so only it can match.
      await run(kit.env.DB, 'DELETE FROM scan_staff WHERE org_id = ? AND id <> ?', [
        kit.org.id,
        id,
      ]);
      for (const [mode, usable] of MODES)
        expect(await reaches(mode as Mode), `${name} ${String(mode)}`).toBe(usable);
    });
  }

  it('admin reads still see a practice row', async () => {
    expect(await getStaffAdmin(kit.env.DB, kit.org.id, id)).not.toBeNull();
  });
});

describe(`migration ${MIGRATION}`, () => {
  it('keeps one Sam row per org, allows one row per creator, and keeps the flag fixed', async () => {
    await expect(addPractice(null, 'Second Sam', 1, null)).rejects.toThrow();
    const a = await member();
    const b = await member();
    const users = await all<{ id: string }>(kit.env.DB, 'SELECT id FROM users ORDER BY id LIMIT 2');
    if (users.length === 2 && a && b) {
      const [u1, u2] = users.map((u) => u.id);
      await addPractice(u1 ?? null, 'Learner One', 1, null);
      await addPractice(u2 ?? null, 'Learner Two', 1, null);
      await expect(addPractice(u1 ?? null, 'Learner One More', 1, null)).rejects.toThrow();
    }
    await expect(
      run(kit.env.DB, 'UPDATE scan_staff SET practice = 0 WHERE id = ?', [id]),
    ).rejects.toThrow();
  });

  it('refuses an account link or a badge on a practice row', async () => {
    const user = (await all<{ id: string }>(kit.env.DB, 'SELECT id FROM users LIMIT 1'))[0]?.id;
    expect(user).toBeTruthy();
    await expect(
      run(kit.env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user ?? '', id]),
    ).rejects.toThrow(/account link/);
    await expect(
      run(
        kit.env.DB,
        `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,user_id,created_by,created_at,updated_at)
         VALUES (?,?,?,'manager','x',?,1,?,?,?,?)`,
        [`pl-${id}`, kit.org.id, 'Linked', NOW, user ?? '', user ?? '', NOW, NOW],
      ),
    ).rejects.toThrow(/account link/);
    await expect(
      run(
        kit.env.DB,
        `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, 'test', NULL, ?)`,
        [`bd-${id}`, kit.org.id, id, `ps-${id}`, NOW],
      ),
    ).rejects.toThrow(/no badge/);
  });
});
