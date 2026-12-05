import { expect } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { nextUid, type ResolveKit, resolveKit } from './badge-resolve-test-fixtures.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

export const SET = {
  id: 'tier',
  label: 'Set tier',
  kind: 'set',
  input: 'tier',
  minRole: 'desk',
} as const;

export let bk: ResolveKit;
export let templateId: string;
/** One resolve kit, the org's badges on, and a set action that needs a Desk. */
export async function setupOverrides(): Promise<void> {
  bk = await resolveKit();
  const { kit } = bk;
  templateId = await kit.scanTemplate('Override desk', { actions: [SET] });
  await run(
    bk.db,
    "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.badges.enabled', 'true', 1)",
    [`org:${kit.org.id}`],
  );
}

let tapSeq = 10;
const keysets = new WeakMap<object, Awaited<ReturnType<typeof sunKeyset>>>();

/** A door handheld with a staff member signed in, a pass whose action needs a Manager, and a Manager's Secure badge. */
export async function fixture(
  approverRole: 'manager' | 'door' = 'manager',
  options: { unreachable?: boolean } = {},
) {
  const { kit, db } = bk;
  const device = await kit.scanner({
    orgId: kit.org.id,
    templateIds: [templateId],
    settings: { staffSignIn: true },
  });
  const requester = await kit.staff('door');
  const now = kit.clock.now();
  await run(
    db,
    'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
    [requester.id, now, requester.id, now, now, device.id],
  );
  const target = await kit.scanPass(templateId, { tier: 'Silver' });
  const holderEmail = `badge-${++tapSeq}@example.com`;
  const badgePass = await bk.pass(options.unreachable ? {} : { holderEmail });
  const owner = await makeUser(kit.fx, { primaryEmail: holderEmail });
  if (!options.unreachable)
    await run(db, 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [owner.id, badgePass.id]);
  let ks = keysets.get(kit);
  if (!ks) {
    ks = await sunKeyset(kit, kit.org.id);
    keysets.set(kit, ks);
  }
  const uid = nextUid('04c3');
  await enrolledSunTag(kit, ks, uid, badgePass, 5);
  kit.clock.advance(1000);
  const approver = await kit.staff(approverRole);
  const accept = (await import('./repo-staff-badge-admin.ts')).badgeTags;
  const ids = (await accept(db, kit.org.id, 'live', badgePass.id)).map((t) => t.id);
  expect((await bk.link(approver.id, badgePass.id, { accept: ids })).ok).toBe(true);
  const act = {
    idempotencyKey: key(),
    input: codeOf(target),
    clientTs: kit.clock.now(),
    actionId: 'tier',
    value: 'Gold',
  };
  const tap = async () => ({ tag: await sunTap(ks, uid, ++tapSeq), method: 'nfc' });
  const start = () =>
    kit.post(device.headers, '/approvals/override', { kind: 'act', request: act });
  const confirm = (id: string, read: unknown) =>
    kit.post(device.headers, `/approvals/override/${id}`, { read });
  return { device, requester, approver, owner, badgePass, holderEmail, act, tap, start, confirm };
}

export const rowOf = (id: string) =>
  first<{
    state: string;
    request_hash: string;
    summary_hash: string;
    binding_hash: string;
    requester_staff_id: string;
    needs: string;
    scanner_id: string;
  }>(bk.db, 'SELECT * FROM scan_overrides WHERE id = ?', [id]);

export async function opened(f: Awaited<ReturnType<typeof fixture>>) {
  const res = await f.start();
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as { challenge: string; summary: { holder: string | null } };
}
