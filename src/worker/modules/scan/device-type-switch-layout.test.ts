import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { first } from '../../platform/db.ts';
import { withTrace } from './action-approval-budget-fixture.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo, deviceAs, setPlan, path } = t;
beforeAll(() => t.setup('Layout'));
const overridesOf = async (id: string) =>
  JSON.parse(
    (
      await first<{ overrides: string }>(
        fx.kit.env.DB,
        'SELECT overrides FROM scanning_devices WHERE scanner_id = ?',
        [id],
      )
    )?.overrides ?? '{}',
  ) as { display?: { arrangement?: string } };
const arrangementOf = async (id: string) => (await overridesOf(id)).display?.arrangement;

describe('a layout is a plan fit', () => {
  it('a Customer region without the display plan is refused and stores nothing', async () => {
    const id = await deviceAs('scanner', 'layout-plan');
    await setPlan('starter');
    const res = await switchTo(id, 'scanner', { arrangement: 'scanner-customer' });
    await setPlan('business');
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
    expect(await arrangementOf(id)).toBeUndefined();
  });

  it('the same layout on a plan with the display is stored', async () => {
    const id = await deviceAs('scanner', 'layout-ok');
    const res = await switchTo(id, 'scanner', { arrangement: 'scanner-customer' });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await arrangementOf(id)).toBe('scanner-customer');
  });

  it('the plan moving after the read refuses the switch in the grant', async () => {
    const id = await deviceAs('scanner', 'layout-race');
    let raced = false;
    const { result } = await withTrace(
      fx.kit,
      {
        before: async (batch) => {
          if (raced || !batch.some(({ sql }) => sql.includes('UPDATE scanning_devices'))) return;
          raced = true;
          await setPlan('starter');
        },
      },
      () => switchTo(id, 'scanner', { arrangement: 'scanner-customer' }),
    );
    await setPlan('business');
    expect(raced).toBe(true);
    await expectProblem(result, 403, 'FEATURE_NOT_INCLUDED');
    expect(await arrangementOf(id)).toBeUndefined();
  });

  it('a Customer screen and a Kiosk take no layout', async () => {
    const customer = await deviceAs('customer', 'layout-customer');
    await expectProblem(
      await switchTo(customer, 'customer', { arrangement: 'inside' }),
      422,
      'DEVICE_TYPE_UNSUPPORTED',
    );
    const scanner = await deviceAs('scanner', 'layout-kiosk');
    await expectProblem(
      await switchTo(scanner, 'kiosk', { arrangement: 'inside' }),
      422,
      'DEVICE_TYPE_UNSUPPORTED',
    );
  });

  it('a layout key outside the registry is refused on create and on edit', async () => {
    const bad = { display: { arrangement: 'triple-fold' } };
    const created = await fx.call('POST', `/scanning-sessions/${t.sessionId}/devices`, {
      name: 'layout-bad',
      overrides: bad,
    });
    expect(created.status).toBe(422);
    const id = await deviceAs('scanner', 'layout-patch');
    const edited = await fx.call('PATCH', path(id), { overrides: bad });
    expect(edited.status).toBe(422);
    expect(await arrangementOf(id)).toBeUndefined();
  });
});
