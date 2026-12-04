import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { act, kit } from './act-test-fixtures.ts';
import { code, makeHelpSession, raised, setupActionFixture } from './help-raise-test-fixtures.ts';
import { approvalsSince, transitionHelp } from './repo-help-transition.ts';
import { codeOf } from './test-kit.ts';

vi.mock('./live.ts', async (orig) => ({
  ...(await orig<typeof import('./live.ts')>()),
  scanHub: () => ({ toDevice: async () => 1, connected: async () => [] }),
}));
vi.mock('./repo-help-transition.ts', async (orig) => {
  const mod = await orig<typeof import('./repo-help-transition.ts')>();
  return { ...mod, approvalsSince: vi.fn(mod.approvalsSince) };
});

beforeAll(setupActionFixture);
beforeEach(async () => {
  await run(kit.env.DB, "DELETE FROM settings WHERE key = 'scan.approvalPin'");
  await run(
    kit.env.DB,
    "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.approvalPin', '\"never\"', ?)",
    [`org:${kit.org.id}`, kit.clock.now()],
  );
});

const makeKiosk = (id: string) =>
  run(kit.env.DB, "UPDATE scanners SET device_role = 'kiosk' WHERE id = ?", [id]);

describe('a binding on a kiosk is not a staff device', () => {
  it('Approve as: the commit fence refuses a named person whose device became a kiosk', async () => {
    const t = await kit.scanTemplate('Kiosk fence', {
      actions: [
        {
          id: 'add',
          label: 'Add',
          kind: 'add',
          input: 'balance',
          repeat: 'always',
          amount: 1,
          minRole: 'desk',
        },
      ],
    });
    const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
    await run(
      kit.env.DB,
      "UPDATE scanning_sessions SET settings = json_set(settings, '$.approvals', 'desk') WHERE id = ?",
      [s.sessionId],
    );
    const b = await s.device('scan');
    const named = await s.bind(b, 'desk');
    const pass = await kit.scanPass(t, { balance: 0 });
    vi.mocked(approvalsSince)
      .mockResolvedValueOnce(0)
      .mockImplementationOnce(async () => {
        await makeKiosk(b.id);
        return 0;
      });
    const before = (
      await all<{ n: number }>(kit.env.DB, "SELECT COUNT(*) n FROM scans WHERE state='done'")
    )[0]?.n;
    const res = await act(s.first.headers, codeOf(pass), {
      actionId: 'add',
      approval: { approveAs: named.id },
    });
    expect(await code(res)).toBe('APPROVE_AS_NOT_ALLOWED');
    expect(
      (await all<{ n: number }>(kit.env.DB, "SELECT COUNT(*) n FROM scans WHERE state='done'"))[0]
        ?.n,
    ).toBe(before);
  });

  it('a help decision: the transition lands from a scan device and not from a kiosk', async () => {
    const s = await makeHelpSession({ staffRole: 'door' });
    const d = await s.device('scan');
    const staff = await s.bind(d, 'desk');
    const step = async (id: string) => {
      const row = await first<{ org_id: string; mode: 'live' | 'test'; version: number }>(
        kit.env.DB,
        'SELECT org_id, mode, version FROM scan_help_requests WHERE id = ?',
        [id],
      );
      if (!row) throw new Error('no row');
      const binding = {
        scannerId: d.id,
        staffId: staff.id,
        epoch: (
          await first<{ staff_auth_epoch: number }>(
            kit.env.DB,
            'SELECT staff_auth_epoch FROM scanners WHERE id = ?',
            [d.id],
          )
        )?.staff_auth_epoch as number,
        now: kit.clock.now(),
      };
      return transitionHelp(
        kit.env.DB,
        {
          orgId: row.org_id,
          mode: row.mode,
          id,
          version: row.version,
          from: ['open'],
          now: null,
          binding,
        },
        { state: 'cancelled' },
      );
    };
    const a = await raised(s.first.headers);
    expect(await step(a.id)).toBe(true);
    const b = await raised(s.first.headers);
    await makeKiosk(d.id);
    expect(await step(b.id)).toBe(false);
  });
});
