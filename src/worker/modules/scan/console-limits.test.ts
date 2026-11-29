import { beforeAll, describe, expect, it } from 'vitest';
import { limitSuite, makeSession, refusedWhen, setLimit } from '../../../../test/helpers/index.ts';
import { CreateScannerSchema, CreateScanStaffSchema } from '../../../shared/contracts/scanners.ts';
import { first, run } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import { getStaff } from './repo-staff.ts';
import { createScanner, updateScanner } from './scanners.ts';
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

const makeScanner = (settings: Record<string, unknown> = {}) =>
  createScanner(
    kit.ctx,
    'admin-1',
    'live',
    CreateScannerSchema.parse({
      orgId: kit.org.id,
      name: `Door ${++n}`,
      kind: 'device',
      accepts: { templateIds: [templateId] },
      timeZone: 'UTC',
      settings,
    }),
    ORIGIN,
    authority,
  );

const setDesk = (value: 0 | 1) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'scanning.desk', ?, 1)`,
    [kit.org.id, String(value)],
  );

describe('scanning.desk', () => {
  it('refuses desk actions on Live without the plan, and leaves other scanners alone', async () => {
    await setDesk(0);
    expect(await refusedWhen(() => makeScanner({ deskActions: true }))).toMatchObject({
      status: 403,
      code: 'FEATURE_NOT_INCLUDED',
    });
    expect(await refusedWhen(() => makeScanner())).toBeNull();
    await setDesk(1);
    expect(await refusedWhen(() => makeScanner({ deskActions: true }))).toBeNull();
  });

  it('refuses turning desk actions on by an edit, and a downgrade keeps what is paired', async () => {
    await setDesk(1);
    const desk = await makeScanner({ deskActions: true });
    const plain = await makeScanner();
    await setDesk(0);
    expect(
      await refusedWhen(() =>
        updateScanner(kit.ctx, 'admin-1', plain.id, { settings: { deskActions: true } }, authority),
      ),
    ).toMatchObject({ code: 'FEATURE_NOT_INCLUDED' });
    // Renaming the desk scanner and its settings stay as they were.
    expect(
      await refusedWhen(() =>
        updateScanner(kit.ctx, 'admin-1', desk.id, { name: `Renamed ${++n}` }, authority),
      ),
    ).toBeNull();
    const stored = await first<{ revoked_at: number | null; settings: string }>(
      kit.env.DB,
      'SELECT revoked_at, settings FROM scanners WHERE id = ?',
      [desk.id],
    );
    expect(stored?.revoked_at).toBeNull();
    expect(JSON.parse(stored?.settings ?? '{}').deskActions).toBe(true);
  });

  it('refuses the monitor role on Live without the plan', async () => {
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
    ).toMatchObject({ status: 403, code: 'FEATURE_NOT_INCLUDED' });
  });

  it('is waived in Test only where the route opts in', async () => {
    await setDesk(0);
    const created = await refusedWhen(() =>
      createScanner(
        kit.ctx,
        'admin-1',
        'test',
        CreateScannerSchema.parse({
          orgId: kit.org.id,
          name: `Test door ${++n}`,
          kind: 'device',
          accepts: { templateIds: [templateId] },
          timeZone: 'UTC',
          settings: { deskActions: true },
        }),
        ORIGIN,
        { ...authority, mode: 'test' } as TenantPassWrite,
      ),
    );
    // A Test session may create it; a Live one (above) may not. Go live re-checks it.
    expect(created).toBeNull();
    const stored = await first<{ settings: string }>(
      kit.env.DB,
      'SELECT settings FROM scanners WHERE org_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
      [kit.org.id],
    );
    expect(JSON.parse(stored?.settings ?? '{}').deskActions).toBe(true);
  });
});

describe('re-enabling staff', () => {
  it('holds the scanning.staff cap that creating does', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'scanning.staff', null);
    const { staff } = await makeStaff();
    const row = await getStaff(kit.env.DB, kit.org.id, staff.id);
    if (!row) throw new Error('Missing staff.');
    await updateStaff(kit.ctx, session, authority as never, row, 'live', { disabled: true });
    const held = await count(
      'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL',
    );
    await setLimit(kit.env.DB, kit.org.id, 'scanning.staff', held + 1);
    expect(await refusedWhen(makeStaff)).toBeNull();
    const disabled = await getStaff(kit.env.DB, kit.org.id, staff.id);
    if (!disabled) throw new Error('Missing staff.');
    expect(
      await refusedWhen(() =>
        updateStaff(kit.ctx, session, authority as never, disabled, 'live', { disabled: false }),
      ),
    ).toMatchObject({ code: 'FEATURE_LIMIT_REACHED' });
    expect((await getStaff(kit.env.DB, kit.org.id, staff.id))?.disabledAt).not.toBeNull();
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
