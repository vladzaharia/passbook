import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { dataFacts, dataSignals } from './repo-staff-kit-signals.ts';

const NOW = 1_800_000_000_000;
const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const CHECK_IN = { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] };

async function zone(key: string, occupancy: 'off' | 'track' = 'off') {
  const { kit } = fixture;
  const id = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO scan_zones (id, org_id, key, name, occupancy, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, kit.org.id, key, key, occupancy, kit.clock.now(), kit.clock.now()],
  );
  return id;
}

const signals = async (sessionId: string, ids: readonly string[] | null) =>
  [
    ...(await dataSignals(fixture.kit.env.DB, fixture.kit.org.id, 'live', sessionId, ids, NOW)),
  ].sort();

describe('dataSignals', () => {
  it('reads nothing from a plain template and no zones, badges or bundles', async () => {
    const session = await fixture.parent('Signals plain');
    const tpl = await fixture.kit.scanTemplate('Plain', CHECK_IN as never);
    expect(await signals(session.id, [tpl])).toEqual([]);
    expect(await signals(session.id, [])).toEqual([]);
  });

  it('reads store, guest and template-linked signals from the accepted templates only', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Signals templates');
    const store = await kit.scanTemplate('Store', CHECK_IN as never, {
      passStyle: { storeCard: { primaryFields: [] } },
    });
    const guest = await kit.scanTemplate('Guest', {
      ...CHECK_IN,
      access: {
        input: { plan: 'tier', until: 'endsAt' },
        plans: [{ id: 'guest', label: 'Guest', kind: 'guest', zones: [{ zone: '*' }] }],
      },
    } as never);
    expect(await signals(session.id, [store])).toEqual(['stamp_store_coupon_template']);
    expect(await signals(session.id, [guest])).toEqual(['guest_template']);

    const linked = await kit.scanTemplate('Linked', CHECK_IN as never);
    const pass = await kit.scanPass(linked);
    await run(
      kit.env.DB,
      "INSERT INTO bundles (id, org_id, mode, name, token, created_at) VALUES (?, ?, 'live', 'b', ?, 1)",
      ['bundle-sig', kit.org.id, `h1:${kit.fx.ids.token()}`],
    );
    await run(
      kit.env.DB,
      'INSERT INTO bundle_passes (bundle_id, pass_id, position) VALUES (?, ?, 0)',
      ['bundle-sig', pass.id],
    );
    const staff = await kit.staff('door', 'Badge holder');
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_at)
       VALUES (?, ?, ?, ?, 'live', 1)`,
      ['badge-sig', kit.org.id, staff.id, pass.id],
    );
    expect(await signals(session.id, [linked])).toEqual([
      'badge_signin',
      'badge_template',
      'bundle_template',
    ]);
    expect(await signals(session.id, [guest])).toEqual(['badge_signin', 'guest_template']);
    await run(kit.env.DB, 'DELETE FROM scan_staff_badges WHERE id = ?', ['badge-sig']);
  });

  it('reads several doors and a counted place from zones', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Signals zones');
    const a = await zone('sig-a');
    expect(await signals(session.id, [])).toEqual([]);
    const b = await zone('sig-b', 'track');
    expect(await signals(session.id, [])).toEqual(['counted_place', 'several_doors']);
    const link = (id: string, sort: number) =>
      run(
        kit.env.DB,
        'INSERT INTO scanning_session_zones (session_id, zone_id, sort) VALUES (?, ?, ?)',
        [session.id, id, sort],
      );
    await link(a, 0);
    // One linked zone is one door.
    expect(await signals(session.id, [])).toEqual([]);
    await link(b, 1);
    expect(await signals(session.id, [])).toEqual(['counted_place', 'several_doors']);
  });

  it('reads managers from the org staff and counts them', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Signals managers');
    const before = await dataFacts(kit.env.DB, kit.org.id, 'live', session.id, [], NOW);
    expect(before.signals.has('managers_set')).toBe(false);
    const boss = await kit.staff('manager', 'Boss');
    const after = await dataFacts(kit.env.DB, kit.org.id, 'live', session.id, [], NOW);
    expect(after.signals.has('managers_set')).toBe(true);
    expect(after.counts.managers_set).toBe(1);
    await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [boss.id]);
    const off = await dataFacts(kit.env.DB, kit.org.id, 'live', session.id, [], NOW);
    expect(off.signals.has('managers_set')).toBe(false);
  });

  it('counts live guest codes and active hosts together, and drops expired and inactive ones', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Signals guests');
    const org = kit.org.id;
    const facts = () => dataFacts(kit.env.DB, org, 'live', session.id, [], NOW);
    expect((await facts()).signals.has('guest_codes')).toBe(false);
    await run(
      kit.env.DB,
      `INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, key_version, expires_at, created_at)
       VALUES (?, ?, 'live', 'guest', ?, 'old', 1, ?, 1)`,
      [kit.fx.ids.id(), org, (await kit.pass()).id, NOW - 1],
    );
    await run(
      kit.env.DB,
      `INSERT INTO scan_hosts (id, org_id, mode, display_name, email, active, created_at)
       VALUES ('host-off', ?, 'live', 'H', 'h@example.com', 0, 1)`,
      [org],
    );
    expect((await facts()).signals.has('guest_codes')).toBe(false);
    await run(
      kit.env.DB,
      `INSERT INTO scan_hosts (id, org_id, mode, display_name, email, active, created_at)
       VALUES ('host-on', ?, 'live', 'H', 'h2@example.com', 1, 1)`,
      [org],
    );
    const hostOnly = await facts();
    expect(hostOnly.signals.has('guest_codes')).toBe(true);
    expect(hostOnly.counts.guest_codes).toBe(1);
    await run(
      kit.env.DB,
      `INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, key_version, expires_at, created_at)
       VALUES (?, ?, 'live', 'guest', ?, 'new', 1, ?, 1)`,
      [kit.fx.ids.id(), org, (await kit.pass()).id, NOW + 1000],
    );
    expect((await facts()).counts.guest_codes).toBe(2);
  });

  it('counts printed passes only on the accepted templates', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Signals prints');
    const mine = await kit.scanTemplate('Printed', CHECK_IN as never);
    const other = await kit.scanTemplate('Not printed', CHECK_IN as never);
    const pass = await kit.scanPass(mine);
    await run(
      kit.env.DB,
      `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation, created_by, created_at)
       VALUES ('print-sig', ?, ?, 'live', ?, ?, 1, 'u', 1)`,
      [pass.id, kit.org.id, 'a'.repeat(64), 'b'.repeat(32)],
    );
    const facts = (ids: readonly string[]) =>
      dataFacts(kit.env.DB, kit.org.id, 'live', session.id, ids, NOW);
    expect((await facts([mine])).counts.prints_issued).toBe(1);
    expect((await facts([other])).signals.has('prints_issued')).toBe(false);
  });
});
