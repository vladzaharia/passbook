import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { dataSignals } from './repo-staff-kit-signals.ts';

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
  [...(await dataSignals(fixture.kit.env.DB, fixture.kit.org.id, 'live', sessionId, ids))].sort();

describe('dataSignals', () => {
  it('reads nothing from a plain template and no zones, badges or bundles', async () => {
    const session = await fixture.parent('Signals plain');
    const tpl = await fixture.kit.scanTemplate('Plain', CHECK_IN as never);
    expect(await signals(session.id, [tpl])).toEqual([]);
    expect(await signals(session.id, [])).toEqual([]);
  });

  it('reads a pickup print design', async () => {
    const session = await fixture.parent('Signals pickup');
    const tpl = await fixture.kit.scanTemplate('Pickup', CHECK_IN as never, {
      paper: { schema: 1, size: 'letter', barcode: 'qr', kind: 'pickup', ink: 'mono' },
    });
    expect(await signals(session.id, [tpl])).toEqual(['pickup_template', 'print_design_template']);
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
    await zone('sig-b', 'track');
    expect(await signals(session.id, [])).toEqual(['counted_place', 'several_doors']);
    await run(
      kit.env.DB,
      'INSERT INTO scanning_session_zones (session_id, zone_id, sort) VALUES (?, ?, 0)',
      [session.id, a],
    );
    expect(await signals(session.id, [])).toEqual(['several_doors']);
  });
});
