import { describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { all, first } from '../../platform/db.ts';
import { type StaffLinkKit, setupStaffLinkKit } from './staff-link-test-fixtures.ts';

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

interface Ending {
  name: string;
  /** The R6a trigger that would revoke the link scanner before the binding is read, dropped for the binding case. */
  trigger: string | null;
  /** Why the binding ends when the scanner is left alive. */
  reason: string;
  /** Disabling the row revokes its bound scanners in the service too, so the binding never gets to end on its own. */
  serviceRevokes?: boolean;
  act: (k: StaffLinkKit) => Promise<Response>;
}

const link = (k: StaffLinkKit) => `/scan-staff/${k.staff.id}/link?orgId=${k.kit.org.id}`;
const ENDINGS: Ending[] = [
  {
    name: 'unlinking the person',
    trigger: 'scan_staff_link_ended_user',
    reason: 'unlinked',
    act: (k) => k.call('DELETE', link(k), k.admin),
  },
  {
    name: 'relinking the row to someone else',
    trigger: 'scan_staff_link_ended_user',
    reason: 'auth_epoch',
    act: async (k) => {
      const other = await makeUser(k.kit.fx);
      expect((await k.call('DELETE', link(k), k.admin)).status).toBe(200);
      return k.call('PUT', link(k), k.admin, { email: other.primaryEmail });
    },
  },
  {
    name: 'disabling the staff row',
    trigger: 'scan_staff_link_ended_disabled',
    reason: 'disabled',
    serviceRevokes: true,
    act: (k) =>
      k.call('PATCH', `/scan-staff/${k.staff.id}?orgId=${k.kit.org.id}`, k.admin, {
        disabled: true,
      }),
  },
  {
    name: 'disabling the user',
    trigger: 'users_staff_link_deactivated',
    reason: 'auth_epoch',
    act: (k) => k.call('PATCH', `/users/${k.user.id}`, k.admin, { status: 'disabled' }),
  },
  {
    name: 'signing out everywhere',
    trigger: null,
    reason: 'auth_epoch',
    act: (k) => k.call('POST', '/me/sessions/revoke-all', k.login.headers, {}),
  },
];

async function joined(k: StaffLinkKit) {
  const res = await k.join();
  expect(res.status).toBe(200);
  const cookie = cookieOf(res);
  expect((await k.call('GET', '/scan/session', { cookie })).status).toBe(200);
  return { cookie };
}

describe.each(ENDINGS)('$name', (ending) => {
  it('revokes the link scanner, so its token stops', async () => {
    const k = await setupStaffLinkKit();
    const { cookie } = await joined(k);
    const done = await ending.act(k);
    expect(done.status).toBeLessThan(300);
    expect((await k.call('GET', '/scan/session', { cookie })).status).toBe(401);
    expect(
      await first(
        k.kit.env.DB,
        'SELECT revoked_reason FROM scanners WHERE revoked_at IS NOT NULL AND staff_via = ?',
        ['link'],
      ),
    ).toMatchObject({ revoked_reason: 'staff_link_ended' });
  });

  it.runIf(ending.trigger)('ends the staff session on its own, with its reason', async () => {
    const k = await setupStaffLinkKit();
    const { cookie } = await joined(k);
    await withoutTrigger(k.kit.env.DB, ending.trigger ?? '', async () => {
      const done = await ending.act(k);
      expect(done.status).toBeLessThan(300);
      const res = await k.call('GET', '/scan/session', { cookie });
      if (ending.serviceRevokes) {
        // The service revokes the bound scanner itself, whatever the trigger does.
        expect(res.status).toBe(401);
        expect(((await res.json()) as { code: string }).code).toBe('SCANNER_REVOKED');
        return;
      }
      expect(res.status).toBe(200);
      expect(((await res.json()) as { workspace: unknown; staff: unknown }).staff).toBeNull();
    });
    if (ending.serviceRevokes) return;
    const rows = await all<{ detail: string }>(
      k.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scan.staff_binding.ended' AND target_id = ?",
      [k.staff.id],
    );
    expect(rows.map((r) => JSON.parse(r.detail))).toEqual([{ reason: ending.reason }]);
  });
});
