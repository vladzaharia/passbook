import { beforeAll, describe, expect, it } from 'vitest';
import { limitSuite, makeSession, refusedWhen, setLimit } from '../../../../test/helpers/index.ts';
import { CreateScannerSchema, CreateScanStaffSchema } from '../../../shared/contracts/scanners.ts';
import { first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import { switchDeviceType } from './device-type-switch.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { getStaffAdmin } from './repo-staff.ts';
import { createScanner, updateScanner } from './scanners.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import { createSetup } from './setups.ts';
import { createStaff, updateStaff } from './staff-admin.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';
import { createZone } from './zones.ts';

const ORIGIN = 'https://wallet.test';
let kit: ScanKit;
let authority: TenantPassWrite;
let session: Parameters<typeof createStaff>[1];
let templateId: string;
let n = 0;

beforeAll(async () => {
  kit = await setupScanKit();
  const fixture = await makeSession(kit.fx, { userId: 'admin-1', roles: ['admin'] });
  const auth = await createSessionStore(kit.env, kit.clock).resolve(fixture.cookieValue);
  if (auth?.kind !== 'session') throw new Error('Missing admin session.');
  session = auth;
  authority = await tenantAuthorityOf(kit.ctx, auth, kit.org.id, 'scanning:manage');
  templateId = await kit.scanTemplate('Door', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
});

const count = async (sql: string) =>
  (await first<{ n: number }>(kit.env.DB, sql, [kit.org.id]))?.n ?? 0;

const makeStaff = () =>
  createStaff(
    kit.ctx,
    session,
    authority as Parameters<typeof createStaff>[2],
    'live',
    CreateScanStaffSchema.parse({ orgId: kit.org.id, name: `Person ${++n}`, role: 'door' }),
  );
limitSuite('scan staff', async () => ({
  db: kit.env.DB,
  orgId: kit.org.id,
  key: 'scanning.staff',
  create: () => refusedWhen(makeStaff),
  count: () =>
    count('SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL'),
}));

limitSuite('scan zones', async () => ({
  db: kit.env.DB,
  orgId: kit.org.id,
  key: 'scanning.zones',
  create: () =>
    refusedWhen(() =>
      createZone(
        kit.ctx,
        'admin-1',
        { orgId: kit.org.id, key: `z${++n}`, name: `Zone ${n}` } as never,
        authority as never,
        'live',
      ),
    ),
  count: () =>
    count('SELECT COUNT(*) AS n FROM scan_zones WHERE org_id = ? AND archived_at IS NULL'),
}));

const makeScanner = (settings: Record<string, unknown> = {}, mode: 'live' | 'test' = 'live') =>
  createScanner(
    kit.ctx,
    'admin-1',
    mode,
    CreateScannerSchema.parse({
      orgId: kit.org.id,
      name: `Door ${++n}`,
      kind: 'device',
      accepts: { templateIds: [templateId] },
      timeZone: 'UTC',
      settings,
    }),
    ORIGIN,
    mode === 'test' ? ({ ...authority, mode: 'test' } as TenantPassWrite) : authority,
  );

const setDesk = (value: 0 | 1) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'scanning.desk', ?, 1)`,
    [kit.org.id, String(value)],
  );

/** The Console layout is the Operator type: it changes on the type route (`switchDeviceType`). */
async function setType(id: string, mode: 'live' | 'test', type: 'scanner' | 'operator') {
  const row = await scanningDeviceRow(kit.env.DB, kit.org.id, id);
  if (!row) throw new Error('Missing device.');
  return switchDeviceType(
    kit.ctx,
    'admin-1',
    id,
    id,
    { type, revision: deviceConfigRevision(row) },
    mode === 'test' ? ({ ...authority, mode: 'test' } as TenantPassWrite) : authority,
  );
}

const storedSurface = async (id: string) =>
  (
    await first<{ surface: string }>(
      kit.env.DB,
      'SELECT surface FROM scanning_devices WHERE scanner_id = ?',
      [id],
    )
  )?.surface;

describe('scanning.desk', () => {
  it('refuses the Console layout on Live without the plan, and leaves Handheld alone', async () => {
    const door = await makeScanner();
    await setDesk(0);
    expect(await refusedWhen(() => setType(door.id, 'live', 'operator'))).toMatchObject({
      status: 403,
      code: 'FEATURE_NOT_INCLUDED',
    });
    expect(await storedSurface(door.id)).toBe('phone');
    expect(await refusedWhen(() => setType(door.id, 'live', 'scanner'))).toBeNull();
    await setDesk(1);
    expect(await refusedWhen(() => setType(door.id, 'live', 'operator'))).toBeNull();
    expect(await storedSurface(door.id)).toBe('operator');
  });

  it('a downgrade keeps the Console a device already has', async () => {
    await setDesk(1);
    const desk = await makeScanner();
    await setType(desk.id, 'live', 'operator');
    await setDesk(0);
    expect(
      await refusedWhen(() =>
        updateScanner(kit.ctx, 'admin-1', desk.id, { name: `Renamed ${++n}` }, authority),
      ),
    ).toBeNull();
    expect(await storedSurface(desk.id)).toBe('operator');
  });

  it('puts acting monitors on every plan', async () => {
    await setDesk(0);
    expect(
      await refusedWhen(() =>
        createSetup(
          kit.ctx,
          'admin-1',
          'live',
          {
            orgId: kit.org.id,
            name: `Monitor ${++n}`,
            kind: 'device',
            deviceRole: 'monitor',
            timeZone: 'UTC',
            watch: { scannerIds: [], allOrg: true },
          },
          ORIGIN,
          authority,
        ),
      ),
    ).toBeNull();
  });

  it('is waived in Test where the route opts in', async () => {
    const door = await makeScanner({}, 'test');
    await setDesk(0);
    expect(await refusedWhen(() => setType(door.id, 'test', 'operator'))).toBeNull();
    expect(await storedSurface(door.id)).toBe('operator');
  });
});

describe('re-enabling staff', () => {
  it('holds the scanning.staff cap that creating does', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'scanning.staff', null);
    const { staff } = await makeStaff();
    const row = await getStaffAdmin(kit.env.DB, kit.org.id, staff.id);
    if (!row) throw new Error('Missing staff.');
    await updateStaff(kit.ctx, session, authority as never, row, 'live', { disabled: true });
    const held = await count(
      'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL',
    );
    await setLimit(kit.env.DB, kit.org.id, 'scanning.staff', held + 1);
    expect(await refusedWhen(makeStaff)).toBeNull();
    const disabled = await getStaffAdmin(kit.env.DB, kit.org.id, staff.id);
    if (!disabled) throw new Error('Missing staff.');
    expect(
      await refusedWhen(() =>
        updateStaff(kit.ctx, session, authority as never, disabled, 'live', { disabled: false }),
      ),
    ).toMatchObject({ code: 'FEATURE_LIMIT_REACHED' });
    expect((await getStaffAdmin(kit.env.DB, kit.org.id, staff.id))?.disabledAt).not.toBeNull();
  });
});

describe('a downgrade keeps what exists', () => {
  it('existing staff and zones are kept below the new cap, only creates are blocked', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'scanning.staff', null);
    await makeStaff();
    const held = await count(
      'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL',
    );
    await setLimit(kit.env.DB, kit.org.id, 'scanning.staff', 0);
    expect(
      await count('SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL'),
    ).toBe(held);
    expect((await refusedWhen(makeStaff))?.code).toBe('FEATURE_LIMIT_REACHED');
  });
});
