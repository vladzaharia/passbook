import { beforeAll, describe, expect, it } from 'vitest';
import { refusedBy, setLimit } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { door, fixture, made, post } from './setup-intent-test-fixtures.ts';

let templateId: string;
beforeAll(async () => {
  await fixture.setup();
  templateId = await fixture.kit.scanTemplate('Setup pass', {
    actions: [{ id: 'entry', label: 'Check in', kind: 'check_in' }],
  });
});

const orgId = () => fixture.kit.org.id;
const held = async (table: 'scan_zones' | 'scan_staff', open: string) =>
  (
    await first<{ n: number }>(
      fixture.kit.env.DB,
      `SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ? AND ${open} IS NULL`,
      [orgId()],
    )
  )?.n ?? 0;
const zones = () => held('scan_zones', 'archived_at');
const staff = () => held('scan_staff', 'disabled_at');

const places = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ ref: `p${i}`, name: `Place ${i}`, max: 10 }));
const people = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ name: `Person ${i}`, role: 'door' }));
const plan = (extra: Record<string, unknown>) => ({
  orgId: orgId(),
  preset: 'front_desk',
  doors: [door(templateId)],
  ...extra,
});

describe('setup apply over a limit', () => {
  it('refuses N zones that do not fit, reporting what is held', async () => {
    const before = await zones();
    await setLimit(fixture.kit.env.DB, orgId(), 'scanning.zones', before + 2);
    const res = await post(plan({ places: places(3), staff: people(1) }));
    const refused = await refusedBy(res);
    expect(refused).toMatchObject({
      status: 403,
      code: 'FEATURE_LIMIT_REACHED',
      feature: 'scanning.zones',
      limit: before + 2,
      used: before,
    });
    expect(await zones()).toBe(before);
    await made(await post(plan({ places: places(2), staff: people(1) })));
    expect(await zones()).toBe(before + 2);
  });

  it('refuses N staff that do not fit, reporting what is held', async () => {
    const before = await staff();
    await setLimit(fixture.kit.env.DB, orgId(), 'scanning.staff', before + 2);
    const refused = await refusedBy(await post(plan({ staff: people(3) })));
    expect(refused).toMatchObject({
      status: 403,
      code: 'FEATURE_LIMIT_REACHED',
      feature: 'scanning.staff',
      limit: before + 2,
      used: before,
    });
    expect(await staff()).toBe(before);
    await made(await post(plan({ staff: people(2) })));
    expect(await staff()).toBe(before + 2);
  });
});
