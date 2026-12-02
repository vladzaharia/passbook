import { beforeAll, describe, expect, it } from 'vitest';
import { EPOCH_TABLES } from '../../platform/authority-columns.ts';
import { first } from '../../platform/db.ts';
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
  await sessionWithDevice({ eventId: event.id }, 'auto');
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
  'scanners.has_screens',
  'scanning_sessions.org_name',
  'scanning_sessions.config_epoch',
  'scan_events.config_epoch',
  'scan_events.tpl',
  'scanning_devices.admin_name',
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

  it('puts each column in a bump set, the revalidated list or the display allowlist', () => {
    const loose: string[] = [];
    for (const [table, set] of columns)
      for (const column of set) if (!covered(table, column)) loose.push(`${table}.${column}`);
    expect(loose).toEqual([]);
  });
});
