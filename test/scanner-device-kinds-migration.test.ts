import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { PRE_0297_SEED, scannerKit } from './scanner-device-kinds-seed.ts';

type Migration = { name: string; queries: string[] };
const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
const number = (m: Migration) => Number.parseInt(m.name.slice(0, 4), 10);
const db = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_2 as D1Database;
const { rows, exec, schema, triggers, epochs, counts, dump, epochOf, addScanner } = scannerKit(db);

let before: Map<string, string | null>;
let triggersBefore: Awaited<ReturnType<typeof triggers>>;
let epochsBefore: Record<string, number[]>;
let countsBefore: Record<string, number>;
let dumpBefore: Awaited<ReturnType<typeof dump>>;

beforeAll(async () => {
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) < 297),
  );
  for (const sql of PRE_0297_SEED) await exec(sql);
  before = await schema();
  triggersBefore = await triggers();
  epochsBefore = await epochs();
  countsBefore = await counts();
  dumpBefore = await dump();
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= 297),
  );
});

describe('0297 rebuilds scanners', () => {
  it('changes only the scanners table, its new index and triggers, and scanners_config_epoch', async () => {
    const after = await schema();
    const keys = new Set([...before.keys(), ...after.keys()]);
    const changed = [...keys].filter((k) => before.get(k) !== after.get(k)).toSorted();
    expect(changed).toEqual([
      'index|scanners_personal_staff',
      'table|scanners',
      'trigger|scanners_config_epoch',
      'trigger|scanners_personal_staff_org_insert',
      'trigger|scanners_personal_staff_org_update',
    ]);
  });

  it('recreates every trigger on the closure: 14 on scanners, 29 in all, and adds the staff-org pair', async () => {
    const all = await triggers();
    const added = ['scanners_personal_staff_org_insert', 'scanners_personal_staff_org_update'];
    expect(all.filter((t) => added.includes(t.name)).map((t) => t.name)).toEqual(added.toSorted());
    const after = all.filter((t) => !added.includes(t.name));
    expect(triggersBefore.filter((t) => t.tbl_name === 'scanners')).toHaveLength(14);
    expect(after.filter((t) => t.tbl_name === 'scanners')).toHaveLength(14);
    expect(after.map((t) => t.name)).toEqual(triggersBefore.map((t) => t.name));
    expect(after).toHaveLength(29);
    const body = (list: typeof after) =>
      Object.fromEntries(
        list.filter((t) => t.name !== 'scanners_config_epoch').map((t) => [t.name, t.sql]),
      );
    expect(body(after)).toEqual(body(triggersBefore));
    const configEpoch = after.find((t) => t.name === 'scanners_config_epoch')?.sql ?? '';
    for (const column of [
      'ownership',
      'personal_staff_id',
      'sign_in_ceiling',
      'alerts',
      'coverage',
    ])
      expect(configEpoch).toContain(`NEW.${column} IS NOT OLD.${column}`);
    expect(configEpoch).not.toContain('staff_confirmed_at');
  });

  it('keeps every child row, retires no id and leaves no copy behind', async () => {
    expect(await counts()).toEqual(countsBefore);
    expect(countsBefore.retired_scanner_ids).toBe(0);
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
    expect(
      await rows("SELECT name FROM sqlite_master WHERE name LIKE '\\_keep\\_%' ESCAPE '\\'"),
    ).toEqual([]);
    expect(await rows('SELECT state, ended_at FROM tag_enrollments ORDER BY rowid')).toEqual([
      { state: 'done', ended_at: 2 },
      { state: 'pending', ended_at: null },
    ]);
  });

  it('copies every column of every row, except the ones it rewrites', async () => {
    const rewritten: Record<string, string[]> = {
      scanners: ['device_role', 'kind', 'settings', 'config_epoch', 'credential_epoch'],
      scanning_devices: ['surface', 'effective_surface', 'overrides'],
    };
    const drop = (table: string, r: Record<string, unknown>, keep?: Set<string>) =>
      Object.fromEntries(
        Object.entries(r).filter(
          ([k]) => !(rewritten[table] ?? []).includes(k) && (!keep || keep.has(k)),
        ),
      );
    const now = await dump();
    for (const [table, list] of Object.entries(dumpBefore)) {
      const keep = new Set(Object.keys(list[0] ?? {}));
      expect(
        now[table]?.map((r) => drop(table, r, keep)),
        table,
      ).toEqual(list.map((r) => drop(table, r)));
    }
    const full = dumpBefore.scanners?.find((r) => r.id === 'full') ?? {};
    expect(Object.values(full)).not.toContain(null);
    expect(now.scanners?.find((r) => r.id === 'full')).toMatchObject(full);
    expect(await rows('SELECT id FROM scanners WHERE revoked_at IS NOT NULL')).toEqual([
      { id: 'full' },
    ]);
  });

  it('rewrites roles and surfaces per surface model §4.3', async () => {
    expect(
      await rows('SELECT id, device_role, kind, settings FROM scanners ORDER BY rowid'),
    ).toEqual([
      { id: 's-desk', device_role: 'scan', kind: 'device', settings: '{}' },
      { id: 's-customer', device_role: 'scan', kind: 'device', settings: '{}' },
      { id: 's-phone', device_role: 'scan', kind: 'device', settings: '{}' },
      { id: 'c-auto', device_role: 'customer', kind: 'display', settings: '{}' },
      { id: 'c-customer', device_role: 'customer', kind: 'display', settings: '{}' },
      { id: 'm-plain', device_role: 'scan', kind: 'device', settings: '{"a":1}' },
      { id: 'm-acting', device_role: 'scan', kind: 'device', settings: '{"a":1}' },
      { id: 'm-acting-bare', device_role: 'scan', kind: 'device', settings: '{}' },
      { id: 'm-off', device_role: 'scan', kind: 'device', settings: '{}' },
      { id: 'term', device_role: 'scan', kind: 'terminal', settings: '{}' },
      { id: 'm-stale', device_role: 'monitor', kind: 'display', settings: '{}' },
      { id: 'full', device_role: 'scan', kind: 'device', settings: '{"sound":true}' },
    ]);
    expect(
      await rows(
        'SELECT scanner_id, surface, effective_surface, overrides FROM scanning_devices ORDER BY rowid',
      ),
    ).toEqual([
      { scanner_id: 's-desk', surface: 'operator', effective_surface: 'operator', overrides: '{}' },
      { scanner_id: 's-customer', surface: 'auto', effective_surface: 'phone', overrides: '{}' },
      {
        scanner_id: 's-phone',
        surface: 'auto',
        effective_surface: 'phone',
        overrides: '{"sound":false}',
      },
      { scanner_id: 'c-auto', surface: 'customer', effective_surface: 'customer', overrides: '{}' },
      {
        scanner_id: 'c-customer',
        surface: 'customer',
        effective_surface: 'customer',
        overrides: '{}',
      },
      {
        scanner_id: 'm-plain',
        surface: 'operator',
        effective_surface: 'operator',
        overrides: '{}',
      },
      {
        scanner_id: 'm-acting',
        surface: 'operator',
        effective_surface: 'operator',
        overrides: '{}',
      },
      { scanner_id: 'm-off', surface: 'operator', effective_surface: 'operator', overrides: '{}' },
      { scanner_id: 'm-stale', surface: 'desk', effective_surface: 'desk', overrides: '{}' },
      {
        scanner_id: 'full',
        surface: 'auto',
        effective_surface: 'phone',
        overrides: '{"sound":false}',
      },
    ]);
    expect(await rows('SELECT settings FROM scanning_sessions ORDER BY rowid')).toEqual([
      { settings: '{"sound":true}' },
      { settings: '{}' },
    ]);
  });

  it('moves config_epoch on rewritten rows only, and credential_epoch on each monitor that leaves display', async () => {
    const after = await epochs();
    const moved = Object.keys(after).filter((id) => after[id]?.[0] !== epochsBefore[id]?.[0]);
    expect(moved.toSorted()).toEqual(
      [
        'c-auto',
        'm-acting',
        'm-acting-bare',
        'm-off',
        'm-plain',
        'm-stale',
        's-customer',
        's-desk',
        's-phone',
      ].toSorted(),
    );
    for (const id of moved) expect(after[id]?.[0]).toBeGreaterThan(epochsBefore[id]?.[0] ?? 0);
    const credential = Object.keys(after).filter((id) => after[id]?.[1] !== epochsBefore[id]?.[1]);
    expect(credential.toSorted()).toEqual(['m-acting', 'm-off', 'm-plain']);
  });

  it('gives every existing row the new defaults', async () => {
    const defaults = await rows(
      `SELECT DISTINCT ownership, personal_staff_id, sign_in_ceiling, alerts, coverage, staff_confirmed_at
       FROM scanners`,
    );
    expect(defaults).toEqual([
      {
        ownership: 'shared',
        personal_staff_id: null,
        sign_in_ceiling: 'manager',
        alerts: null,
        coverage: null,
        staff_confirmed_at: null,
      },
    ]);
  });

  it('accepts a kiosk and refuses junk', async () => {
    await addScanner('kiosk', { kind: 'device', device_role: 'kiosk' });
    await addScanner('mine', {
      kind: 'device',
      ownership: 'personal',
      personal_staff_id: 'st1',
      sign_in_ceiling: 'desk',
      alerts: 'ring',
      coverage: '["z1"]',
    });
    await addScanner('admin-own', { kind: 'device', ownership: 'personal' });
    const refused: Record<string, string>[] = [
      { kind: 'device', device_role: 'console' },
      { kind: 'display', device_role: 'kiosk' },
      { kind: 'terminal', device_role: 'kiosk' },
      { kind: 'display', device_role: 'customer', ownership: 'personal' },
      { kind: 'device', device_role: 'kiosk', ownership: 'personal' },
      { kind: 'terminal', ownership: 'personal' },
      { kind: 'device', ownership: 'team' },
      { kind: 'device', personal_staff_id: 'st1' },
      { kind: 'device', sign_in_ceiling: 'owner' },
      { kind: 'device', alerts: 'loud' },
      { kind: 'device', coverage: '{"z1":true}' },
      { kind: 'device', coverage: 'z1' },
    ];
    for (const [i, values] of refused.entries())
      await expect(addScanner(`junk-${i}`, values), JSON.stringify(values)).rejects.toThrow(
        /CHECK constraint failed/,
      );
  });

  it('keeps a Personal device when its staff member goes', async () => {
    await exec(
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at)
       VALUES ('st2', 'o1', 'Pat', 'door', 'h', 1, 1, 1)`,
    );
    await addScanner('pats', { kind: 'device', ownership: 'personal', personal_staff_id: 'st2' });
    await exec("DELETE FROM scan_staff WHERE id = 'st2'");
    expect(
      await rows("SELECT ownership, personal_staff_id FROM scanners WHERE id = 'pats'"),
    ).toEqual([{ ownership: 'personal', personal_staff_id: null }]);
  });
});

describe('0297 keeps a Personal owner in the device org', () => {
  it('refuses another org staff member on insert and update', async () => {
    await exec(
      `INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('o2', 'o2', 'P', 'active', 1, 1)`,
    );
    await exec(
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at)
       VALUES ('st-o2', 'o2', 'Alex', 'door', 'h', 1, 1, 1)`,
    );
    await expect(
      addScanner('cross', { kind: 'device', ownership: 'personal', personal_staff_id: 'st-o2' }),
    ).rejects.toThrow(/personal_staff_org/);
    await addScanner('own', { kind: 'device', ownership: 'personal', personal_staff_id: 'st1' });
    await expect(
      exec("UPDATE scanners SET personal_staff_id = 'st-o2' WHERE id = 'own'"),
    ).rejects.toThrow(/personal_staff_org/);
    await exec("UPDATE scanners SET personal_staff_id = NULL WHERE id = 'own'");
  });
});

describe('0297 keeps the 0052 epoch triggers', () => {
  const bumps = async (sql: string, id = 'kiosk') => {
    const was = await epochOf(id);
    await exec(sql);
    const now = await epochOf(id);
    return [(now?.c ?? 0) - (was?.c ?? 0), (now?.k ?? 0) - (was?.k ?? 0)];
  };

  it('bumps config_epoch for device config and the new admin columns, not for a PIN proof', async () => {
    expect(
      await bumps(`UPDATE scanners SET settings = '{"sound":true}' WHERE id = 'kiosk'`),
    ).toEqual([1, 0]);
    expect(
      await bumps("UPDATE scanners SET time_zone = 'America/New_York' WHERE id = 'kiosk'"),
    ).toEqual([1, 0]);
    expect(await bumps("UPDATE scanners SET device_role = 'scan' WHERE id = 'kiosk'")).toEqual([
      1, 0,
    ]);
    expect(await bumps("UPDATE scanners SET sign_in_ceiling = 'door' WHERE id = 'kiosk'")).toEqual([
      1, 0,
    ]);
    expect(await bumps("UPDATE scanners SET alerts = 'off' WHERE id = 'kiosk'")).toEqual([1, 0]);
    expect(await bumps(`UPDATE scanners SET coverage = '["z2"]' WHERE id = 'kiosk'`)).toEqual([
      1, 0,
    ]);
    expect(await bumps("UPDATE scanners SET ownership = 'personal' WHERE id = 'kiosk'")).toEqual([
      1, 0,
    ]);
    expect(await bumps("UPDATE scanners SET personal_staff_id = 'st1' WHERE id = 'kiosk'")).toEqual(
      [1, 0],
    );
    expect(await bumps("UPDATE scanners SET staff_confirmed_at = 5 WHERE id = 'kiosk'")).toEqual([
      0, 0,
    ]);
  });

  it('bumps credential_epoch for the credential columns', async () => {
    expect(
      await bumps(
        "UPDATE scanners SET token_prefix = 'tp9', token_hash = 'th9' WHERE id = 'kiosk'",
      ),
    ).toEqual([0, 1]);
    expect(await bumps("UPDATE scanners SET expires_at = 9 WHERE id = 'kiosk'")).toEqual([0, 1]);
  });

  it('bumps config_epoch for scanner_templates and scanning_devices writes', async () => {
    expect(
      await bumps("INSERT INTO scanner_templates (scanner_id, template_id) VALUES ('kiosk', 't1')"),
    ).toEqual([1, 0]);
    expect(
      await bumps(
        "UPDATE scanner_templates SET scanner_id = 's-desk' WHERE scanner_id = 's-phone'",
        's-phone',
      ),
    ).toEqual([1, 0]);
    expect(await bumps("DELETE FROM scanner_templates WHERE scanner_id = 'kiosk'")).toEqual([1, 0]);
    expect(
      await bumps(
        `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode) VALUES ('kiosk', 'ss1', 'o1', 'live')`,
      ),
    ).toEqual([1, 0]);
    expect(
      await bumps("UPDATE scanning_devices SET surface = 'operator' WHERE scanner_id = 'kiosk'"),
    ).toEqual([1, 0]);
    await expect(
      exec(
        `INSERT OR REPLACE INTO scanning_devices (scanner_id, session_id, org_id, mode) VALUES ('kiosk', 'ss1', 'o1', 'live')`,
      ),
    ).rejects.toThrow(/UNIQUE constraint failed: scanning_devices.scanner_id/);
    expect(await bumps("DELETE FROM scanning_devices WHERE scanner_id = 'kiosk'")).toEqual([1, 0]);
  });

  it('refuses a lower epoch and a changed identity', async () => {
    await expect(exec("UPDATE scanners SET config_epoch = 0 WHERE id = 'kiosk'")).rejects.toThrow(
      /epoch_monotonic/,
    );
    await expect(
      exec("UPDATE scanners SET credential_epoch = 0 WHERE id = 'kiosk'"),
    ).rejects.toThrow(/epoch_monotonic/);
    await expect(exec("UPDATE scanners SET created_at = 7 WHERE id = 'kiosk'")).rejects.toThrow(
      /scanners identity is immutable/,
    );
  });
});
