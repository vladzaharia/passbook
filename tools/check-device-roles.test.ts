import { describe, expect, it } from 'vitest';
import { rawRoleComparisons } from './check-device-roles.ts';

const F = 'src/worker/modules/scan/guard.ts';

describe('check-device-roles', () => {
  it('flags a role compared to a literal, either side and either operator', () => {
    for (const text of [
      "if (a.deviceRole !== 'scan') x();",
      "if (scanner?.deviceRole === 'kiosk') x();",
      "if (role === 'monitor') x();",
      "if ('customer' === args.role) x();",
      "if (['scan', 'monitor'].includes(scanner.deviceRole)) x();",
      'switch (role) { case 1: break; }',
      'switch (actor.scanner.deviceRole) { default: }',
      "const devices = door.devices.filter((d) => d.role !== 'monitor');",
      "if (roleOf(device.surface) === 'scan') x();",
      "if ('kiosk' === deviceRoleOf(a)) x();",
    ])
      expect(rawRoleComparisons(F, text)).toHaveLength(1);
  });

  it('allows the predicates, other roles, the owner, tests and other directories', () => {
    expect(rawRoleComparisons(F, 'if (isStaffDeviceRole(a.deviceRole)) x();')).toEqual([]);
    expect(rawRoleComparisons(F, "if (attachment.kind === 'customer') x();")).toEqual([]);
    expect(rawRoleComparisons(F, 'switch (kind) { default: }')).toEqual([]);
    expect(rawRoleComparisons(F, 'if (list.includes(a.kind)) x();')).toEqual([]);
    expect(rawRoleComparisons(F, "// deviceRole === 'scan'")).toEqual([]);
    expect(rawRoleComparisons('src/shared/scan-roles.ts', "role === 'scan'")).toEqual([]);
    expect(rawRoleComparisons('src/worker/modules/scan/a.test.ts', "role === 'scan'")).toEqual([]);
    expect(
      rawRoleComparisons('src/worker/modules/scan/a-test-fixtures.ts', "role === 'scan'"),
    ).toEqual([]);
    expect(rawRoleComparisons('src/web/admin/a.tsx', "role === 'scan'")).toEqual([]);
  });
});
