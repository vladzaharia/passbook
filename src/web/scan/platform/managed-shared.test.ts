import { expect, it } from 'vitest';
import { managedSession } from '../../admin/scanning/sessions/test-fixtures.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { managedShared } from './native-runtime.ts';

it('offers private capture only on the active named Test staff device in the selected workspace', () => {
  const session = { ...managedSession, mode: 'test' as const };
  const device = managedSession.devices[0]!;
  const workspace = { session, device };
  const staff = { role: 'desk' as const, id: 'staff', name: 'Sam' };
  const scanner = {
    ...sessionFixture().scanner!,
    mode: 'test' as const,
    id: device.id,
    orgId: session.orgId,
  };
  const base = sessionFixture({ scanner, staff, workspace });
  expect(managedShared(base)).toBe(true);
  expect(managedShared({ ...base, staff: { ...staff, role: 'manager' } })).toBe(true);
  for (const row of [
    sessionFixture({ scanner, staff }),
    sessionFixture({ ...base, staff: null }),
    sessionFixture({ ...base, staff: { ...staff, role: 'door' } }),
    sessionFixture({ ...base, staff: { ...staff, pinResetRequired: true } }),
    sessionFixture({ ...base, pausedBy: 'desk' }),
    sessionFixture({ ...base, principal: 'admin' }),
    sessionFixture({ ...base, state: 'closed' }),
    sessionFixture({ ...base, scanner: { ...scanner, deviceRole: 'kiosk' } }),
    sessionFixture({ ...base, scanner: { ...scanner, id: 'another' } }),
    sessionFixture({ ...base, scanner: { ...scanner, mode: 'live' } }),
    sessionFixture({ ...base, workspace: { session: managedSession, device } }),
    sessionFixture({ ...base, workspace: { session: { ...session, orgId: 'other' }, device } }),
    sessionFixture({ ...base, workspace: { session, device: { ...device, sessionId: 'old' } } }),
    sessionFixture({ ...base, workspace: { session: { ...session, hoursInvalid: true }, device } }),
    sessionFixture({
      ...base,
      workspace: {
        session: {
          ...session,
          window: { by: 'hours', open: false, opensAt: null, closesAt: null },
        },
        device,
      },
    }),
  ])
    expect(managedShared(row)).toBe(false);
});
