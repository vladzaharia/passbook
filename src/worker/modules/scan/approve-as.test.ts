import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { act, kit, out } from './act-test-fixtures.ts';
import { code, makeHelpSession, raise, setupActionFixture } from './help-raise-test-fixtures.ts';
import { onShiftStaff } from './repo-approvers.ts';
import { approvalsSince } from './repo-help-transition.ts';
import { codeOf, key } from './test-kit.ts';

const rings = vi.hoisted(() => [] as { scannerId?: string; body: Record<string, unknown> }[]);
vi.mock('./live.ts', async (orig) => ({
  ...(await orig<typeof import('./live.ts')>()),
  scanHub: () => ({
    toDevice: async (input: { scannerId?: string }, body: Record<string, unknown>) => {
      rings.push({ scannerId: input.scannerId, body });
      return 1;
    },
    connected: async () => [],
  }),
}));

vi.mock('./repo-help-transition.ts', async (orig) => {
  const mod = await orig<typeof import('./repo-help-transition.ts')>();
  return { ...mod, approvalsSince: vi.fn(mod.approvalsSince) };
});

beforeAll(setupActionFixture);

const ADD = {
  id: 'add',
  label: 'Add',
  kind: 'add',
  input: 'balance',
  repeat: 'always',
  amount: 1,
  minRole: 'desk',
} as const;

const setMode = async (mode: string | null) => {
  await run(kit.env.DB, "DELETE FROM settings WHERE key = 'scan.approvalPin'");
  if (mode)
    await run(
      kit.env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.approvalPin', ?, ?)",
      [`org:${kit.org.id}`, JSON.stringify(mode), kit.clock.now()],
    );
};
beforeEach(async () => {
  rings.length = 0;
  await setMode('never');
});

/** A door on `first`, a desk person on shift on `b`, and a pass. */
async function world(approvals: 'desk' | 'managers' = 'desk') {
  const t = await kit.scanTemplate('Approve as', { actions: [ADD] });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  await run(
    kit.env.DB,
    "UPDATE scanning_sessions SET settings = json_set(settings, '$.approvals', ?) WHERE id = ?",
    [approvals, s.sessionId],
  );
  const b = await s.device('scan');
  const named = await s.bind(b, 'desk');
  const pass = await kit.scanPass(t, { balance: 0 });
  const go = (over: Record<string, unknown> = {}, h = s.first.headers) =>
    act(h, codeOf(pass), { actionId: 'add', approval: { approveAs: named.id }, ...over });
  return { s, b, named, pass, go };
}

const decided = (scanId: string) =>
  all<{ detail: string }>(
    kit.env.DB,
    "SELECT detail FROM audit_log WHERE action = 'scan.approval.decided' AND target_id = ?",
    [scanId],
  );

describe('approve as (D29)', () => {
  it('records the tapper as approved_by and the named person as approved_for, audits, rings', async () => {
    const w = await world();
    const res = await w.go();
    const o = await out(res);
    expect(res.status, JSON.stringify(o)).toBe(200);
    expect(o.kind).toBe('ok');
    const [row] = await all<{ approved_by: string; approved_for: string }>(
      kit.env.DB,
      'SELECT approved_by, approved_for FROM scans WHERE id = ?',
      [o.scanId as string],
    );
    expect(row?.approved_for).toBe(w.named.id);
    expect(row?.approved_by).toBe(w.s.staff.id);
    const [audit] = await decided(o.scanId as string);
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({
      via: 'approve_as',
      approveAsStaffId: w.named.id,
      tappedByStaffId: w.s.staff.id,
    });
    expect(rings).toHaveLength(1);
    expect(rings[0]?.scannerId).toBe(w.b.id);
    expect(rings[0]?.body).toHaveProperty('approvedInName');
  });

  it.each([null, 'always', 'shared'])('is refused when the mode is %s', async (mode) => {
    await setMode(mode);
    const w = await world();
    const res = await w.go();
    expect(await code(res)).toBe('APPROVE_AS_NOT_ALLOWED');
  });

  it('is refused when only a manager may approve', async () => {
    const w = await world('managers');
    expect(await code(await w.go())).toBe('APPROVE_AS_NOT_ALLOWED');
  });

  it('is refused for oneself', async () => {
    const w = await world();
    expect(await code(await w.go({ approval: { approveAs: w.s.staff.id } }))).toBe(
      'APPROVE_AS_NOT_ALLOWED',
    );
  });

  it('is refused for someone not on shift', async () => {
    const w = await world();
    await run(kit.env.DB, 'UPDATE scanners SET staff_id = NULL WHERE id = ?', [w.b.id]);
    expect(await code(await w.go())).toBe('APPROVE_AS_NOT_ALLOWED');
  });

  it('is refused from a device with no signed-in person', async () => {
    const w = await world();
    const d = await w.s.device('scan');
    expect(await code(await w.go({}, d.headers))).toBe('STAFF_REQUIRED');
  });

  it.each(['approved_by', 'approved_for'] as const)(
    'counts against both caps: a full hour for %s refuses',
    async (side) => {
      const w = await world();
      const first = await out(await w.go());
      expect(first.kind).toBe('ok');
      const cols = (await all<{ name: string }>(kit.env.DB, 'PRAGMA table_info(scans)')).map(
        (c) => c.name,
      );
      const rest = cols.filter((c) => c !== 'id' && c !== 'idempotency_key');
      const who = side === 'approved_by' ? w.s.staff.id : w.named.id;
      for (let i = 0; i < 60; i++)
        await run(
          kit.env.DB,
          `INSERT INTO scans (id, idempotency_key, ${rest.join(',')})
           SELECT ?, ?, ${rest.join(',')} FROM scans WHERE id = ?`,
          [kit.fx.ids.id(), key(), first.scanId as string],
        );
      await run(kit.env.DB, `UPDATE scans SET ${side} = ? WHERE approved_for IS NOT NULL`, [who]);
      expect(await code(await w.go())).toBe('HELP_APPROVER_LIMIT');
    },
  );

  it('writes a scan.approval.capped audit row when the cap refuses', async () => {
    const w = await world();
    const first = await out(await w.go());
    const cols = (await all<{ name: string }>(kit.env.DB, 'PRAGMA table_info(scans)')).map(
      (c) => c.name,
    );
    const rest = cols.filter((c) => c !== 'id' && c !== 'idempotency_key');
    for (let i = 0; i < 60; i++)
      await run(
        kit.env.DB,
        `INSERT INTO scans (id, idempotency_key, ${rest.join(',')})
         SELECT ?, ?, ${rest.join(',')} FROM scans WHERE id = ?`,
        [kit.fx.ids.id(), key(), first.scanId as string],
      );
    expect(await code(await w.go())).toBe('HELP_APPROVER_LIMIT');
    const rows = await all(
      kit.env.DB,
      "SELECT 1 FROM audit_log WHERE action = 'scan.approval.capped'",
    );
    expect(rows.length).toBeGreaterThan(0);
  });

  it('counts Approve as in the same cap help decisions use', async () => {
    const w = await world();
    const before = await approvalsSince(kit.env.DB, {
      orgId: kit.org.id,
      mode: 'live',
      staffId: w.named.id,
      userId: null,
      since: 0,
    });
    expect((await out(await w.go())).kind).toBe('ok');
    const after = await approvalsSince(kit.env.DB, {
      orgId: kit.org.id,
      mode: 'live',
      staffId: w.named.id,
      userId: null,
      since: 0,
    });
    expect(after).toBe(before + 1);
  });

  it('does not count a revoked device as on shift', async () => {
    const w = await world();
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      w.b.id,
    ]);
    expect(await code(await w.go())).toBe('APPROVE_AS_NOT_ALLOWED');
  });

  describe('a binding made before the person changed (stale auth_epoch)', () => {
    const bump = (id: string) =>
      run(kit.env.DB, 'UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE id = ?', [id]);

    it('is not listed on shift and cannot be named', async () => {
      const w = await world();
      const list = () =>
        onShiftStaff(kit.env.DB, {
          orgId: kit.org.id,
          mode: 'live',
          sessionId: w.s.sessionId,
          exceptScannerId: w.s.first.id,
          exceptStaffId: w.s.staff.id,
          now: kit.clock.now(),
        });
      expect((await list()).map((r) => r.id)).toContain(w.named.id);
      await bump(w.named.id);
      expect((await list()).map((r) => r.id)).not.toContain(w.named.id);
      expect(await code(await w.go())).toBe('APPROVE_AS_NOT_ALLOWED');
    });

    it('a person changed between the read and the commit is refused and nothing is written', async () => {
      const w = await world();
      // The pre-check reads the cap for both people; the epoch moves after the named person was read.
      vi.mocked(approvalsSince)
        .mockResolvedValueOnce(0)
        .mockImplementationOnce(async () => {
          await bump(w.named.id);
          return 0;
        });
      const before = (
        await all<{ n: number }>(kit.env.DB, "SELECT COUNT(*) n FROM scans WHERE state='done'")
      )[0]?.n;
      // The commit fence refuses; the re-read then finds them off shift and answers with that.
      expect(await code(await w.go())).toBe('APPROVE_AS_NOT_ALLOWED');
      const after = (
        await all<{ n: number }>(kit.env.DB, "SELECT COUNT(*) n FROM scans WHERE state='done'")
      )[0]?.n;
      expect(after).toBe(before);
    });

    it('a binding that moved on its own (scan_staff untouched) is refused by the commit fence alone', async () => {
      const w = await world();
      const moveBinding = () =>
        run(
          kit.env.DB,
          'UPDATE scanners SET staff_auth_epoch = staff_auth_epoch + 1 WHERE id = ?',
          [w.b.id],
        );
      vi.mocked(approvalsSince)
        .mockResolvedValueOnce(0)
        .mockImplementationOnce(async () => {
          await moveBinding();
          return 0;
        });
      const done = () =>
        all<{ n: number }>(kit.env.DB, "SELECT COUNT(*) n FROM scans WHERE state='done'");
      const before = (await done())[0]?.n;
      expect(await code(await w.go())).toBe('APPROVE_AS_NOT_ALLOWED');
      expect((await done())[0]?.n).toBe(before);
    });

    it('the tapper whose own epoch moved is refused before the pre-read matters', async () => {
      const w = await world();
      await bump(w.s.staff.id);
      const res = await w.go();
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await code(res)).toBe('STAFF_REQUIRED');
    });
  });

  it('lets only the named person raise approve_as_review', async () => {
    const w = await world();
    const o = await out(await w.go());
    const topic = { kind: 'approval', topic: 'approve_as_review', scanId: o.scanId };
    expect(await code(await raise(w.s.first.headers, topic))).toBe('HELP_FORBIDDEN');
    const ok = await raise(w.b.headers, topic);
    expect(ok.status, await ok.clone().text()).toBe(200);
  });

  describe('the commit fence', () => {
    const doneCount = async () =>
      (await all<{ n: number }>(kit.env.DB, "SELECT COUNT(*) n FROM scans WHERE state='done'"))[0]
        ?.n ?? 0;
    const fillCap = async (w: Awaited<ReturnType<typeof world>>) => {
      const first = await out(await w.go());
      const cols = (await all<{ name: string }>(kit.env.DB, 'PRAGMA table_info(scans)')).map(
        (c) => c.name,
      );
      const rest = cols.filter((c) => c !== 'id' && c !== 'idempotency_key');
      for (let i = 0; i < 60; i++)
        await run(
          kit.env.DB,
          `INSERT INTO scans (id, idempotency_key, ${rest.join(',')})
           SELECT ?, ?, ${rest.join(',')} FROM scans WHERE id = ?`,
          [kit.fx.ids.id(), key(), first.scanId as string],
        );
      return first.scanId as string;
    };
    it('a cap filled between the check and the commit is refused as the cap, audited, not as a staff change', async () => {
      const w = await world();
      await fillCap(w);
      const before = await doneCount();
      // The pre-check reads an empty hour for both people; the commit's fence sees the full one.
      vi.mocked(approvalsSince).mockResolvedValueOnce(0).mockResolvedValueOnce(0);
      const res = await w.go();
      expect(await code(res)).toBe('HELP_APPROVER_LIMIT');
      const after = await doneCount();
      expect(after).toBe(before);
      const rows = await all(
        kit.env.DB,
        "SELECT 1 FROM audit_log WHERE action = 'scan.approval.capped'",
      );
      expect(rows.length).toBeGreaterThan(0);
    });

    it('a mode that moved off never between the read and the commit refuses the commit', async () => {
      const w = await world();
      const before = await doneCount();
      vi.mocked(approvalsSince).mockImplementationOnce(async () => {
        await setMode('always');
        return 0;
      });
      const res = await w.go();
      expect(await code(res)).toBe('SCAN_CONFIG_CHANGED');
      const after = await doneCount();
      expect(after).toBe(before);
    });
  });
});
