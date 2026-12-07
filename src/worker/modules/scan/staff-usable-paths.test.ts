import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Check } from '../../platform/authority-checks.ts';
import { Binds } from '../../platform/authority-principal.ts';
import { all, first, run } from '../../platform/db.ts';
import { tpl } from './act-test-fixtures.ts';
import {
  type Device,
  kit,
  makeHelpSession,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { boundDeviceIds } from './repo-approvals.ts';
import { onShiftStaff } from './repo-approvers.ts';
import { readGuard } from './repo-guard.ts';
import { hitStatements } from './repo-guard-hit.ts';
import { reachRows } from './repo-help-reach.ts';
import { insertOverride } from './repo-override.ts';
import { confirmCheck, overrideCheck } from './repo-override-grant.ts';
import { responderSubscriptions } from './repo-push.ts';
import { redeemCheck } from './repo-redeem-grant.ts';
import { noStaffBindingCheck } from './repo-scan-checks.ts';
import { onlyApproverCheck } from './repo-staff.ts';

beforeAll(setupActionFixture);

// One Live-refusal test per guarded site: a practice row bound or named there is refused in Live and used in Test.
const WORLDS = [
  ['live', false],
  ['test', true],
] as const;
const db = () => kit.env.DB;

let practiceId = '';

beforeEach(async () => {
  await run(
    db(),
    'UPDATE scanners SET staff_id = NULL WHERE staff_id IN (SELECT id FROM scan_staff WHERE practice = 1)',
  );
  await run(db(), 'DELETE FROM scan_staff WHERE org_id = ? AND practice = 1', [kit.org.id]);
  practiceId = `pr-${kit.fx.ids.token(8)}`;
  const now = kit.clock.now();
  await run(
    db(),
    `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_by,created_at,updated_at)
     VALUES (?,?,?,'manager','x',?,1,NULL,?,?)`,
    [practiceId, kit.org.id, 'Practice Pat', now, now, now],
  );
});

const bindPractice = async (d: Device) => {
  const now = kit.clock.now();
  await run(
    db(),
    `UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?),
       staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?`,
    [practiceId, now, practiceId, now, now, d.id],
  );
};

/** A session in the mode, with a second handheld signed in as the practice row. */
async function world(mode: 'live' | 'test') {
  const w = await makeHelpSession({ mode });
  const other = await w.device('scan');
  await bindPractice(other);
  return { w, other };
}

/** Run a Check's SQL as a bare SELECT; `from` and `tail` carry an alias the check names. */
async function holds(c: Check, from = '', tail: (string | number)[] = []): Promise<boolean> {
  const b = new Binds();
  const sql = c.ok(b, 'org_mode');
  return (
    (await first<{ ok: number }>(db(), `SELECT ${sql} AS ok ${from}`, [...b.params, ...tail]))
      ?.ok === 1
  );
}

describe('every staff-authority site refuses a practice row on Live', () => {
  for (const [mode, usable] of WORLDS) {
    it(`guard read (${mode})`, async () => {
      const { other } = await world(mode);
      const g = await readGuard(db(), 'id', other.id);
      expect(!!g?.staff).toBe(usable);
    });

    it(`guard cache hit (${mode})`, async () => {
      const { w, other } = await world(mode);
      const out = await db().batch(
        hitStatements(db(), other.id, kit.org.id, w.sessionId, [], [], true),
      );
      expect((out[1]?.results ?? []).length).toBe(usable ? 1 : 0);
    });

    it(`no-staff-binding check (${mode})`, async () => {
      const { other } = await world(mode);
      // True means the device holds no valid binding; a practice binding counts only in Test.
      const none = await holds(
        noStaffBindingCheck(other.id, kit.clock.now()),
        'FROM (SELECT ? AS mode) a',
        [mode],
      );
      expect(none).toBe(!usable);
    });

    it(`push responders (${mode})`, async () => {
      const { w, other } = await world(mode);
      await run(
        db(),
        `INSERT INTO scan_push_subscriptions (id, org_id, mode, scanner_id, staff_id, kek_version, iv, wrapped_dek, ciphertext, created_at)
         VALUES (?, ?, ?, ?, ?, 1, X'00', X'00', X'00', 1)`,
        [`sub-${other.id}`, kit.org.id, mode, other.id, practiceId],
      );
      const rows = await responderSubscriptions(db(), {
        orgId: kit.org.id,
        mode,
        sessionId: w.sessionId,
        excludeScannerId: w.first.id,
        now: kit.clock.now(),
      });
      expect(rows.length > 0).toBe(usable);
    });

    it(`help reach (${mode})`, async () => {
      const { w } = await world(mode);
      const rows = await reachRows(
        db(),
        {
          orgId: kit.org.id,
          mode,
          sessionId: w.sessionId,
          requesterScannerId: w.first.id,
          requesterStaffId: null,
          needs: 'manager',
        },
        kit.clock.now(),
      );
      expect(rows.length > 0).toBe(usable);
    });

    it(`receipt devices (${mode})`, async () => {
      const { w } = await world(mode);
      const ids = await boundDeviceIds(db(), {
        orgId: kit.org.id,
        mode,
        staffId: practiceId,
        exceptScannerId: w.first.id,
        now: kit.clock.now(),
      });
      expect(ids.length > 0).toBe(usable);
    });

    it(`approvers on shift (${mode})`, async () => {
      const { w } = await world(mode);
      const rows = await onShiftStaff(db(), {
        orgId: kit.org.id,
        mode,
        sessionId: w.sessionId,
        exceptScannerId: w.first.id,
        exceptStaffId: w.staff.id,
        now: kit.clock.now(),
      });
      expect(rows.some((r) => r.id === practiceId)).toBe(usable);
    });

    it(`only-approver check (${mode})`, async () => {
      // Real managers and desks are out of the way, so only the practice row can count as another approver.
      await run(db(), 'UPDATE scan_staff SET disabled_at = 1 WHERE org_id = ? AND practice = 0', [
        kit.org.id,
      ]);
      const alone = await holds(onlyApproverCheck(kit.org.id, 'nobody', mode, true));
      expect(alone).toBe(!usable);
    });

    it(`override open (${mode})`, async () => {
      const { w, other } = await world(mode);
      const id = kit.fx.ids.id();
      await insertOverride(db(), {
        id,
        orgId: kit.org.id,
        mode,
        scannerId: other.id,
        requesterStaffId: practiceId,
        kind: 'act',
        requestHash: 'r',
        summaryHash: 's',
        bindingHash: 'b',
        receipt: 'rc',
        summary: '{}',
        needs: 'manager',
        now: kit.clock.now(),
        ttlMs: 60_000,
      });
      void w;
      const rows = await all(db(), 'SELECT id FROM scan_overrides WHERE id = ?', [id]);
      expect(rows.length > 0).toBe(usable);
    });
  }
});

describe('override and redeem checks refuse a practice requester or approver on Live', () => {
  const rawOverride = async (o: {
    mode: 'live' | 'test';
    scannerId: string;
    requester: string;
    approver?: { staffId: string; badgeId: string };
  }) => {
    const id = kit.fx.ids.id();
    const now = kit.clock.now();
    const epoch = async (sid: string) =>
      (
        await first<{ auth_epoch: number }>(
          db(),
          'SELECT auth_epoch FROM scan_staff WHERE id = ?',
          [sid],
        )
      )?.auth_epoch ?? 0;
    await run(
      db(),
      `INSERT INTO scan_overrides
         (id, org_id, mode, scanner_id, requester_staff_id, requester_auth_epoch, kind, request_hash, summary_hash,
          binding_hash, receipt, summary, needs, state, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'act', 'rh', 'sh', 'bh', 'rc', '{}', 'manager', 'open', ?, ?)`,
      [
        id,
        kit.org.id,
        o.mode,
        o.scannerId,
        o.requester,
        await epoch(o.requester),
        now,
        now + 600_000,
      ],
    );
    if (o.approver) {
      const revision =
        (
          await first<{ config_revision: number }>(
            db(),
            'SELECT config_revision FROM orgs WHERE id = ?',
            [kit.org.id],
          )
        )?.config_revision ?? 0;
      await run(
        db(),
        `UPDATE scan_overrides SET state = 'granted', approver_staff_id = ?, approver_badge_id = ?, approver_auth_epoch = ?,
           factor = 'static', pin_kind = 'none', decided_level = 'low', config_revision = ?, granted_at = ?, grant_expires_at = ?
         WHERE id = ?`,
        [
          o.approver.staffId,
          o.approver.badgeId,
          await epoch(o.approver.staffId),
          revision,
          now,
          now + 300_000,
          id,
        ],
      );
    }
    return id;
  };

  const badgeFor = async (staffId: string, mode: 'live' | 'test') => {
    const pass = await kit.scanPass(tpl, {}, { mode });
    const id = kit.fx.ids.id();
    await run(
      db(),
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      [id, kit.org.id, staffId, pass.id, mode, kit.clock.now()],
    );
    return id;
  };

  for (const [mode, usable] of WORLDS) {
    it(`override lineage names a practice requester (${mode})`, async () => {
      const { other } = await world(mode);
      const id = await rawOverride({ mode, scannerId: other.id, requester: practiceId });
      const ok = await holds(
        confirmCheck({
          id,
          orgId: kit.org.id,
          mode,
          scannerId: other.id,
          expect: 'open',
          now: kit.clock.now(),
        }),
      );
      expect(ok).toBe(usable);
    });

    it(`override spend names a practice requester or approver (${mode})`, async () => {
      const { other } = await world(mode);
      const real = await kit.staff('manager');
      const badge = await badgeFor(real.id, mode);
      const spend = (id: string, requester: string) =>
        holds(
          overrideCheck(
            kit.org.id,
            mode,
            {
              overrideId: id,
              scannerId: other.id,
              requestHash: 'rh',
              bindingHash: 'bh',
              needs: 'manager',
              requesterStaffId: requester,
              scanId: 'scan-1',
            },
            kit.clock.now(),
          ),
        );
      const byPracticeRequester = await rawOverride({
        mode,
        scannerId: other.id,
        requester: practiceId,
        approver: { staffId: real.id, badgeId: badge },
      });
      expect(await spend(byPracticeRequester, practiceId)).toBe(usable);
      const byPracticeApprover = await rawOverride({
        mode,
        scannerId: other.id,
        requester: real.id,
        approver: { staffId: practiceId, badgeId: badge },
      });
      expect(await spend(byPracticeApprover, real.id)).toBe(usable);
    });

    it(`redeem names a practice approver (${mode})`, async () => {
      const { w, other } = await world(mode);
      const pass = await kit.scanPass(tpl, {}, { mode });
      const id = kit.fx.ids.id();
      const now = kit.clock.now();
      const epoch =
        (
          await first<{ auth_epoch: number }>(
            db(),
            'SELECT auth_epoch FROM scan_staff WHERE id = ?',
            [practiceId],
          )
        )?.auth_epoch ?? 0;
      await run(
        db(),
        `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, state,
           pass_id, raised_at, expires_at, grant_expires_at, idempotency_key, version, request_hash,
           decided_by_staff_id, decided_by_scanner_id, decided_auth_epoch)
         VALUES (?, ?, ?, ?, ?, 'approval', 'act', 'manager', 'approved', ?, ?, ?, ?, ?, 1, 'rh', ?, ?, ?)`,
        [
          id,
          kit.org.id,
          mode,
          w.sessionId,
          w.first.id,
          pass.id,
          now,
          now + 60_000,
          now + 60_000,
          kit.fx.ids.token(),
          practiceId,
          other.id,
          epoch,
        ],
      );
      const ok = await holds(
        redeemCheck(
          kit.org.id,
          mode,
          { id: practiceId, authEpoch: epoch },
          {
            requestId: id,
            requesterScannerId: w.first.id,
            requestHash: 'rh',
            passId: pass.id,
            needs: 'manager',
            scanId: 'scan-1',
          },
          now,
        ),
      );
      expect(ok).toBe(usable);
    });
  }
});
