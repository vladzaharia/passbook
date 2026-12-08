import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { SHARED_REACH_CONFIRM_MS } from '../../../shared/contracts/scan-help-events.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);

async function signedIn(pin: string) {
  const { kit, call, session, deskTemplate } = fixture;
  const manager = await makeScanStaff(kit.fx, {
    orgId: kit.org.id,
    role: 'manager',
    pin,
  });
  const scanner = await kit.scanner({
    templateIds: [deskTemplate],
    settings: { staffSignIn: true },
  });
  const body = await session(
    await call('POST', '/scan/staff', scanner.headers, { pin: manager.pin }),
  );
  return { manager, scanner, body };
}

describe('a Manager who signed in by PIN alone', () => {
  it('acts as door staff, and the PIN again raises them for two minutes', async () => {
    const { kit, call, session } = fixture;
    const { manager, scanner, body } = await signedIn('482915');
    expect(body.staff?.role).toBe('door');
    // A step-up with the wrong PIN raises nothing.
    const miss = await call('POST', '/scan/staff/step-up', scanner.headers, { pin: '000000' });
    expect(miss.status).toBeGreaterThanOrEqual(400);
    const raised = await session(
      await call('POST', '/scan/staff/step-up', scanner.headers, { pin: manager.pin }),
    );
    expect(raised.staff?.role).toBe('manager');
    kit.clock.advance(SHARED_REACH_CONFIRM_MS + 1_000);
    const later = await session(await call('GET', '/scan/session', scanner.headers));
    expect(later.staff?.role).toBe('door');
  });

  it('refuses a step-up with no PIN', async () => {
    const { call } = fixture;
    const { scanner } = await signedIn('593726');
    const none = await call('POST', '/scan/staff/step-up', scanner.headers, {});
    expect(none.status).toBeGreaterThanOrEqual(400);
  });
});
