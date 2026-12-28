import { first, stmt } from '../../platform/db.ts';
import type { AdmissionHistory, AdmissionPreread, PresenceRow } from './admission-types.ts';
import { VIA_JOIN, VIA_SQL } from './occupancy/repo.ts';
import type { ScanEventRow } from './repo-scope.ts';
import {
  boundPassRef,
  type PassRef,
  type SpecPass,
  specParams,
  withSpec,
} from './repo-spec-pass.ts';

/** A configured but absent event uses the same unscoped admission history as before. */
const selectedEventSql = `CASE WHEN ?=1 THEN ?
  ELSE (SELECT id FROM scan_events WHERE id=? AND org_id=?) END`;

/** The entry-history CTE over `passRef` (it reads the `selected_event` CTE). */
const historyBodySql = (passRef: PassRef) => `entries AS (SELECT at FROM scans
      WHERE org_id=? AND pass_id=${passRef.sql}
        AND ((SELECT id FROM selected_event) IS NULL OR event_id=(SELECT id FROM selected_event))
        AND outcome='ok' AND action_kind='check_in' AND (direction IS NULL OR direction='in') AND undone_by IS NULL
      UNION ALL SELECT last_at FROM scan_gates WHERE org_id=? AND pass_id=${passRef.sql}
        AND ((SELECT id FROM selected_event) IS NULL OR scope='event:'||(SELECT id FROM selected_event))
        AND kind='check_in' AND state IN ('in','out'))`;

const selectedEventParams = (eventId: string | null, knownEvent: boolean, orgId: string) => [
  knownEvent ? 1 : 0,
  eventId,
  eventId,
  orgId,
];

/** The presence row of the admission scope: the event's when one is selected, else the unscoped one. */
const presenceBodySql = (passRef: PassRef, select: string) => `SELECT ${select}
      FROM scan_presence x LEFT JOIN scans s ON s.id=x.last_scan_id AND s.org_id=x.org_id
      ${VIA_JOIN}
      WHERE x.org_id=? AND x.pass_id=${passRef.sql}
        AND x.scope=COALESCE('event:'||(SELECT id FROM selected_event),'')`;

const PRESENCE_COLUMNS = [
  'pass_id',
  'org_id',
  'scope',
  'state',
  'tracking',
  'entered_at',
  'first_at',
  'last_entry_at',
  'last_scan_id',
  'prev_state',
  'prev_tracking',
  'prev_entered_at',
  'prev_first_at',
  'prev_last_entry_at',
  'prev_scan_id',
  'mode',
  'due_at',
  'seq',
  'prev_seq',
] as const;

/**
 * History and presence of one pass in one statement (a speculative read keys it by `passRef`): the
 * `first_at` and `last_at` of the entries, and the presence row as JSON.
 */
export function admissionMergedStmt(
  db: D1Database,
  orgId: string,
  passRef: PassRef,
  eventId: string | null,
  knownEvent: boolean,
  spec: SpecPass | null = null,
) {
  const presence = `json_object(${PRESENCE_COLUMNS.map((c) => `'${c}',x.${c}`).join(',')},
    'changed_at',CASE WHEN x.state='in' THEN x.entered_at ELSE s.at END,'via',${VIA_SQL})`;
  return stmt(
    db,
    `${withSpec(spec, `selected_event(id) AS (SELECT ${selectedEventSql}), ${historyBodySql(passRef)}`)}
    SELECT h.first_at, h.last_at, (${presenceBodySql(passRef, presence)}) AS presence
    FROM (SELECT MIN(at) AS first_at,MAX(at) AS last_at FROM entries) h`,
    [
      ...specParams(spec),
      ...selectedEventParams(eventId, knownEvent, orgId),
      orgId,
      ...passRef.params,
      orgId,
      ...passRef.params,
      orgId,
      ...passRef.params,
    ],
  );
}

/** Split a row of `admissionMergedStmt` into the shapes `admissionReads` returns. */
export function admissionFromMergedRow(
  row: { first_at: number | null; last_at: number | null; presence: string | null } | null,
) {
  return {
    history: (row ? { first_at: row.first_at, last_at: row.last_at } : null) as Omit<
      AdmissionHistory,
      'today_at'
    > | null,
    presence: (row?.presence ? JSON.parse(row.presence) : null) as PresenceRow | null,
  };
}

/** Fixed-event candidate histories only. Selection never supplies the winning action's snapshot. */
export async function eventAdmissionReads(
  db: D1Database,
  orgId: string,
  eventId: string,
  passIds: string[],
): Promise<ReadonlyMap<string, AdmissionPreread> | undefined> {
  if (passIds.length < 2) return;
  const rows = await db.batch<NonNullable<Parameters<typeof admissionFromMergedRow>[0]>>(
    passIds.map((id) => admissionMergedStmt(db, orgId, boundPassRef(id), eventId, true)),
  );
  // A partial read cannot be matched by position. Use the ordinary per-pass read instead.
  if (rows.length !== passIds.length) return;
  const admissions = new Map<string, AdmissionPreread>();
  for (const [index, id] of passIds.entries()) {
    const result = rows[index];
    const row = result?.results[0];
    if (!result?.success || !row || result.results.length !== 1) continue;
    const read = admissionFromMergedRow(row);
    const p = read.presence;
    if (p && (p.org_id !== orgId || p.pass_id !== id || p.scope !== `event:${eventId}`)) continue;
    admissions.set(id, { eventId, ...read });
  }
  return admissions;
}

export const presenceOf = (db: D1Database, orgId: string, passId: string, scope: string) =>
  first<PresenceRow>(db, 'SELECT * FROM scan_presence WHERE org_id=? AND pass_id=? AND scope=?', [
    orgId,
    passId,
    scope,
  ]);

export async function admissionReads(
  db: D1Database,
  orgId: string,
  passId: string,
  eventId: string | null,
  knownEvent: ScanEventRow | null,
  additional: readonly D1PreparedStatement[] = [],
  /** The history and presence a speculative read took; only the event is read here when it is missing. */
  preread?: Pick<AdmissionPreread, 'history' | 'presence'>,
) {
  const needsEventRead = !!eventId && !knownEvent;
  if (preread && !needsEventRead)
    return {
      history: preread.history,
      presence: preread.presence,
      event: knownEvent,
      additional: additional.length ? await db.batch([...additional]) : [],
    };
  const passRef = boundPassRef(passId);
  const results = await db.batch([
    admissionMergedStmt(db, orgId, passRef, eventId, !!knownEvent),
    ...(needsEventRead
      ? [
          stmt(
            db,
            `SELECT id,org_id AS orgId,mode,name,match_input AS matchInput,
      match_values AS matchValues,opens_at AS opensAt,closes_at AS closesAt,time_zone AS timeZone,
      capacity,reentry,note,updated_at AS updatedAt,archived_at AS archivedAt
      FROM scan_events WHERE id=? AND org_id=?`,
            [eventId, orgId],
          ),
        ]
      : []),
    ...additional,
  ]);
  const rawEvent = needsEventRead
    ? (results[1]?.results?.[0] as
        | (Omit<ScanEventRow, 'reentry'> & { reentry: number })
        | undefined)
    : undefined;
  return {
    ...admissionFromMergedRow(
      (results[0]?.results?.[0] ?? null) as Parameters<typeof admissionFromMergedRow>[0],
    ),
    event: knownEvent ?? (rawEvent ? { ...rawEvent, reentry: rawEvent.reentry === 1 } : null),
    additional: results.slice(needsEventRead ? 2 : 1),
  };
}
