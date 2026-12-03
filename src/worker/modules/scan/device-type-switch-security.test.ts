import { beforeAll, describe, expect, it } from 'vitest';
import { withTrace } from './action-approval-budget-fixture.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo, deviceAs, bindStaff, staffOf } = t;
beforeAll(() => t.setup('Security'));

describe('the staff binding across a type switch', () => {
  it('a sign-in between the read and the commit is still ended by a switch to Kiosk', async () => {
    const id = await deviceAs('scanner', 'race-bind');
    let raced = false;
    const { result } = await withTrace(
      fx.kit,
      {
        before: async (batch) => {
          if (raced || !batch.some(({ sql }) => sql.includes('scanner_type_changes'))) return;
          raced = true;
          await bindStaff(id);
        },
      },
      () => switchTo(id, 'kiosk'),
    );
    expect(result.status, await result.clone().text()).toBe(200);
    expect(raced).toBe(true);
    expect(await staffOf(id)).toBeNull();
  });

  it('a switch between Scanner and Operator keeps the binding', async () => {
    const id = await deviceAs('scanner', 'keep-bind');
    const staffId = await bindStaff(id);
    expect((await switchTo(id, 'operator')).status).toBe(200);
    expect(await staffOf(id)).toBe(staffId);
    expect((await switchTo(id, 'scanner')).status).toBe(200);
    expect(await staffOf(id)).toBe(staffId);
  });

  it('a switch out of the staff class ends a binding it read', async () => {
    const id = await deviceAs('operator', 'end-bind');
    await bindStaff(id);
    expect((await switchTo(id, 'customer')).status).toBe(200);
    expect(await staffOf(id)).toBeNull();
  });
});
