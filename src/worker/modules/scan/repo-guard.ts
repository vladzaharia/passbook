import type { ScannerAuth } from '../../platform/auth.ts';
import { stmt } from '../../platform/db.ts';
import { RACE_EPOCH_SESSION, RACE_EVENT_BY_ID } from './race-tags.ts';
import {
  COLUMNS as SCANNER_COLUMNS,
  type Raw as ScannerRaw,
  type ScannerRow,
  scannerEpochsOf,
  toRow,
} from './repo-device.ts';
import { SELECT as DEVICE_SELECT, type ScanningDeviceRow } from './repo-scanning-devices.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import {
  type Raw as EventRaw,
  type ScannerScope,
  type ScopedTemplate,
  scannerScopeOf,
} from './repo-scope.ts';
import { usableScanTemplateSql } from './repo-scope-releases.ts';
import { SESSION_SELECT } from './repo-session-select.ts';
import { COLUMNS as STAFF_COLUMNS, type StaffRaw } from './repo-staff.ts';
import { staffUsableAs } from './staff-usable.ts';

/** An event row as the guard reads it: the scope columns plus what `captureScanEpochs` compares. */
export type GuardEventRaw = EventRaw & { config_epoch: number; tpl: string };

/**
 * Everything the scanner guard reads, from one D1 batch: one round trip and one snapshot. Every
 * statement finds the scanner itself (`k`), by its token prefix or its id, so no read waits on another.
 */
export interface GuardReads {
  scanner: ScannerRow;
  orgActive: boolean;
  /** The scanner's own template list (`scanner_templates`). */
  scannerTemplates: ScopedTemplate[];
  /** The row for the scanner's `staff_id`, or null. */
  staff: StaffRaw | null;
  session: ScanningSessionRow | null;
  device: ScanningDeviceRow | null;
  /** The scanner's event and every event the session's admits name, by id. */
  events: Map<string, GuardEventRaw>;
  eventTemplates: Map<string, ScopedTemplate[]>;
  /** Usable templates among the ids the session's admits name. */
  usableTemplateIds: Set<string>;
  /** A hit's fresh `paused_at` (kiosk gate); absent on a miss, where the gate reads it itself. */
  pausedAt?: number | null;
}

type Key = 'token_prefix' | 'id';

export const usable = (templateIdSql: string) =>
  usableScanTemplateSql({
    templateIdSql,
    orgIdSql: 'k.org_id',
    modeSql: 'k.mode',
    providerSql: "'apple'",
  });

/** Every string the bound session's `accepts` holds: its event and template ids among them. */
export const ADMIT_IDS = `SELECT j.value FROM scanning_devices d
    JOIN scanning_sessions s ON s.id=d.session_id AND s.org_id=d.org_id AND s.mode=d.mode AND d.mode=k.mode,
    json_tree(CASE WHEN json_valid(s.accepts) THEN s.accepts ELSE '[]' END) j
    WHERE d.scanner_id=k.id AND s.org_id=k.org_id AND j.type='text'`;
const EVENT_IDS = `SELECT k.event_id UNION ${ADMIT_IDS}`;

const statements = (key: Key) => [
  `SELECT ${SCANNER_COLUMNS}, (SELECT status FROM orgs WHERE orgs.id=scanners.org_id) AS org_status
     FROM scanners WHERE ${key} = ?`,
  `SELECT st.template_id,t.id AS scoped_template_id,t.org_id AS scoped_org_id,t.status AS scoped_status,
     CASE WHEN ${usable('t.id')} THEN t.id END AS live_template_id
     FROM scanners k JOIN scanner_templates st ON st.scanner_id=k.id
     LEFT JOIN templates t ON t.id=st.template_id AND (t.org_id=k.org_id OR t.org_id IS NULL) AND t.status!='deleted'
     WHERE k.${key} = ? ORDER BY st.template_id`,
  `SELECT ${STAFF_COLUMNS} FROM scan_staff
     WHERE id = (SELECT staff_id FROM scanners WHERE ${key} = ?1) AND org_id = (SELECT org_id FROM scanners WHERE ${key} = ?1)
       AND ${staffUsableAs(`(SELECT mode FROM scanners WHERE ${key} = ?1)`, '', `(SELECT id FROM scanners WHERE ${key} = ?1)`)}`,
  `${RACE_EPOCH_SESSION} ${SESSION_SELECT} JOIN scanning_devices d ON d.session_id=s.id AND d.org_id=s.org_id AND d.mode=s.mode
     JOIN scanners device ON device.id=d.scanner_id AND device.org_id=d.org_id AND device.mode=d.mode
     WHERE device.${key} = ?`,
  `${DEVICE_SELECT} WHERE s.${key} = ?`,
  `SELECT et.event_id,et.template_id,t.id AS scoped_template_id,t.org_id AS scoped_org_id,t.status AS scoped_status,
     CASE WHEN ${usable('t.id')} THEN t.id END AS live_template_id
     FROM scanners k JOIN scan_event_templates et ON et.event_id IN (${EVENT_IDS})
     JOIN scan_events e ON e.id=et.event_id AND e.org_id=k.org_id AND e.mode=k.mode
     LEFT JOIN templates t ON t.id=et.template_id AND (t.org_id=e.org_id OR t.org_id IS NULL) AND t.status!='deleted'
     WHERE k.${key} = ? ORDER BY et.event_id,et.template_id`,
  `SELECT t.id FROM scanners k JOIN templates t ON (t.org_id=k.org_id OR t.org_id IS NULL) AND t.status!='deleted'
     AND t.id IN (${ADMIT_IDS}) AND ${usable('t.id')}
     WHERE k.${key} = ?`,
  // Last, and ending in its WHERE: a race test appends to statements carrying this tag.
  `${RACE_EVENT_BY_ID} SELECT e.id, e.org_id, e.mode, e.name, e.match_input, e.match_values, e.opens_at, e.closes_at,
     e.time_zone, e.capacity, e.reentry, e.hard_limit, e.accepted_codes, e.note, e.updated_at, e.archived_at, e.config_epoch,
     (SELECT json_group_array(template_id) FROM
       (SELECT template_id FROM scan_event_templates WHERE event_id=e.id ORDER BY template_id)) AS tpl
     FROM scanners k JOIN scan_events e ON e.org_id=k.org_id WHERE k.${key} = ? AND e.id IN (${EVENT_IDS})`,
];

/** The guard's statements, exported for the depth test that runs them in workerd. */
export const guardStatementsSql = statements;

/** Read everything the guard needs for one scanner in one batch; null when no scanner matches. */
export async function readGuard(
  db: D1Database,
  key: Key,
  value: string,
): Promise<GuardReads | null> {
  const results = await db.batch(statements(key).map((text) => stmt(db, text, [value])));
  const rows = <T>(i: number): T[] => (results[i]?.results ?? []) as T[];
  const scanner = rows<ScannerRaw & { org_status: string | null }>(0)[0];
  if (!scanner) return null;
  const eventTemplates = new Map<string, ScopedTemplate[]>();
  for (const row of rows<ScopedTemplate & { event_id: string }>(5)) {
    const { event_id, ...template } = row;
    eventTemplates.set(event_id, [...(eventTemplates.get(event_id) ?? []), template]);
  }
  return {
    scanner: toRow(scanner),
    orgActive: scanner.org_status === 'active',
    scannerTemplates: rows<ScopedTemplate>(1),
    staff: rows<StaffRaw>(2)[0] ?? null,
    session: rows<ScanningSessionRow>(3)[0] ?? null,
    device: rows<ScanningDeviceRow>(4)[0] ?? null,
    usableTemplateIds: new Set(rows<{ id: string }>(6).map((r) => r.id)),
    events: new Map(rows<GuardEventRaw>(7).map((r) => [r.id, r])),
    eventTemplates,
  };
}

/** The reads `resolve` made with the credential, so the guard does not read again. */
const guardReads = new WeakMap<ScannerAuth, GuardReads>();
export const keepGuardReads = (auth: ScannerAuth, reads: GuardReads) => guardReads.set(auth, reads);

/** The scanner row did not move between two reads: same binding, configuration and credential. */
const sameScanner = (a: ScannerRow, b: ScannerRow) => {
  const [x, y] = [scannerEpochsOf(a), scannerEpochsOf(b)];
  return (
    a.id === b.id &&
    a.orgId === b.orgId &&
    a.mode === b.mode &&
    a.eventId === b.eventId &&
    a.staffId === b.staffId &&
    a.staffSince === b.staffSince &&
    a.staffAuthEpoch === b.staffAuthEpoch &&
    a.updatedAt === b.updatedAt &&
    x.credential === y.credential &&
    x.config === y.config
  );
};

/**
 * The guard's reads for a scanner credential: the store's own, or, for an API key's terminal, one
 * batch by id. Undefined when the terminal's row moved since the key read it; the guard then reads
 * each part on its own as before.
 */
export async function scannerGuardReads(
  db: D1Database,
  auth: ScannerAuth,
  keyRow?: ScannerRow,
): Promise<GuardReads | undefined> {
  const kept = guardReads.get(auth);
  if (kept || !keyRow) return kept;
  const reads = await readGuard(db, 'id', keyRow.id);
  return reads && sameScanner(reads.scanner, keyRow) ? reads : undefined;
}

/** The scanner's scope and staff row from the guard's reads (`readScannerScope` without a trip). */
export function scannerScopeFrom(reads: GuardReads, staffId: string | null): ScannerScope {
  const { scanner } = reads;
  const staff = staffId && reads.staff?.id === staffId ? reads.staff : undefined;
  if (scanner.eventId === null)
    return scannerScopeOf(scanner, staff, reads.scannerTemplates, undefined);
  const templates = reads.eventTemplates.get(scanner.eventId) ?? [];
  return scannerScopeOf(scanner, staff, templates, reads.events.get(scanner.eventId));
}
