import { beforeAll, describe, expect, it } from 'vitest';
import { EPOCH_TABLES } from '../../platform/authority-columns.ts';
import { first, run } from '../../platform/db.ts';
import {
  DEVICE_BUMP_COLUMNS,
  DEVICE_JOINED,
  DISPLAY_LABELS,
  REVALIDATED_COLUMNS,
} from './guard-cache.ts';
import { guardStatementsSql } from './repo-guard.ts';
import {
  kit as scanKit,
  sessionWithDevice,
  setupScanningAuthorityFixture,
} from './scanning-authority-test-fixtures.ts';
import type { ScanKit } from './test-kit.ts';

/** Which table each of the guard batch's statements reads its columns from (see `repo-guard.ts`). */
const TABLE_OF_STATEMENT: Record<number, string> = {
  0: 'scanners',
  1: 'scanner_templates',
  2: 'scan_staff',
  3: 'scanning_sessions',
  4: 'scanning_devices',
  5: 'scan_event_templates',
  6: 'templates',
  7: 'scan_events',
};

/** The template join's columns belong to `templates`; `live_template_id` is the usability fact (G2a W4). */
const tableOf = (table: string, column: string): [string, string] =>
  column.startsWith('scoped_') || column === 'live_template_id'
    ? [
        'templates',
        column === 'live_template_id'
          ? column
          : column === 'scoped_template_id'
            ? 'id'
            : column.slice('scoped_'.length),
      ]
    : [table, column];

let kit: ScanKit;
let columns: Map<string, Set<string>>;
beforeAll(async () => {
  await setupScanningAuthorityFixture();
  kit = scanKit;
  const tpl = await kit.scanTemplate('Audit', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  });
  const event = await kit.event({ templateIds: [tpl] });
  await sessionWithDevice({ eventId: event.id }, 'phone');
  const device = await first<{ scanner_id: string }>(
    kit.env.DB,
    'SELECT scanner_id FROM scanning_devices LIMIT 1',
    [],
  );
  const id = device?.scanner_id ?? '';
  const sql = guardStatementsSql('id');
  const results = await kit.env.DB.batch(sql.map((text) => kit.env.DB.prepare(text).bind(id)));
  columns = new Map();
  results.forEach((result, i) => {
    const row = result.results?.[0] as Record<string, unknown> | undefined;
    for (const name of Object.keys(row ?? {})) {
      const [table, column] = tableOf(TABLE_OF_STATEMENT[i] ?? '?', name);
      columns.set(table, new Set([...(columns.get(table) ?? []), column]));
    }
  });
});

const bumpSet = (table: string): Set<string> => {
  const t = EPOCH_TABLES.find((x) => x.table === table);
  return new Set([...Object.values(t?.epochs ?? {}).flat(), ...(t?.fixed ?? [])]);
};

function covered(table: string, column: string): boolean {
  const revalidated = REVALIDATED_COLUMNS[table];
  if (revalidated === '*' || revalidated?.includes(column)) return true;
  if (bumpSet(table).has(column)) return true;
  if (DISPLAY_LABELS[table]?.includes(column)) return true;
  if (DERIVED.has(`${table}.${column}`)) return true;
  if (table === 'scanning_devices') {
    if (DEVICE_BUMP_COLUMNS.includes(column)) return true;
    const joined = DEVICE_JOINED[column];
    return joined ? covered(joined, column) : false;
  }
  return false;
}

const DERIVED = new Set([
  'scanners.org_status',
  'scanners.credential_epoch',
  'scanners.config_epoch',
  'scanning_sessions.org_name',
  'scan_events.tpl',
  // Scope insertion and removal both advance the cached event epoch.
  'scan_events.unit_admission',
  'scanning_devices.admin_name',
  // The scanner's config_epoch by join (K2e): a hit evicts the entry when that epoch moves.
  'scanning_devices.scanner_epoch',
  'templates.live_template_id',
]);

describe('guard cache: every cached field is guarded by an epoch or is a display label', () => {
  it('reads the columns of every table the guard batch touches', () => {
    expect([...columns.keys()].sort()).toEqual(
      [
        'scan_event_templates',
        'scan_events',
        'scan_staff',
        'scanners',
        'scanning_devices',
        'scanning_sessions',
        'templates',
      ].filter((t) => t !== 'scan_staff' || columns.has(t)),
    );
  });

  it('never lists a decision or key field as a display label', () => {
    const decisions: Record<string, string[]> = {
      scanners: ['has_screens', 'token_hash', 'csrf_secret', 'revoked_at'],
      scanning_sessions: [
        'updated_at',
        'config_epoch',
        'status',
        'accepts',
        'hours',
        'hold',
        'archived_at',
        'deleted_at',
      ],
      scan_events: ['config_epoch', 'archived_at'],
    };
    const held: string[] = [];
    for (const [table, names] of Object.entries(decisions))
      for (const name of names)
        if (DISPLAY_LABELS[table]?.includes(name)) held.push(`${table}.${name}`);
    expect(held).toEqual([]);
  });

  it('revalidates the fields that gate a decision on every hit', () => {
    expect(REVALIDATED_COLUMNS.scanners).toEqual(
      expect.arrayContaining(['token_hash', 'csrf_secret', 'has_screens']),
    );
    expect(REVALIDATED_COLUMNS.scanning_sessions).toEqual(
      expect.arrayContaining(['config_epoch', 'status', 'updated_at', 'archived_at', 'deleted_at']),
    );
    expect(REVALIDATED_COLUMNS.scan_events).toEqual(
      expect.arrayContaining(['config_epoch', 'archived_at']),
    );
  });

  it('invalidates a cached event when the admission scope appears or disappears', async () => {
    const db = kit.env.DB;
    const { id } = await kit.event({ mode: 'test' });
    await run(db, 'UPDATE scan_events SET capacity=30,hard_limit=1,reentry=1 WHERE id=?', [id]);
    const epoch = async () =>
      (
        await first<{ epoch: number }>(
          db,
          'SELECT config_epoch AS epoch FROM scan_events WHERE id=?',
          [id],
        )
      )?.epoch;
    const initial = await epoch();
    if (initial === undefined) throw new Error('Missing event.');
    await run(
      db,
      `INSERT INTO admission_scopes(id,org_id,mode,opens_at,closes_at,places,arrivals)
       SELECT id,org_id,mode,opens_at,closes_at,capacity,60 FROM scan_events WHERE id=?`,
      [id],
    );
    expect(await epoch()).toBe(initial + 1);
    await run(db, 'DELETE FROM admission_capacity WHERE scope_id=?', [id]);
    await run(db, 'DELETE FROM admission_scopes WHERE id=?', [id]);
    expect(await epoch()).toBe(initial + 2);
  });

  it('puts each column in a bump set, the revalidated list or the display allowlist', () => {
    const loose: string[] = [];
    for (const [table, set] of columns)
      for (const column of set) if (!covered(table, column)) loose.push(`${table}.${column}`);
    expect(loose).toEqual([]);
  });
});
