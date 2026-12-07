import type { Check } from '../../platform/authority-checks.ts';
import { first } from '../../platform/db.ts';

export type UnusedReason =
  | 'passes'
  | 'forks'
  | 'scanning'
  | 'tag_types'
  | 'referenced'
  | 'authority_revoked';

type Exists = (id: () => string, org: () => string) => string;

/** A referrer row in the template's own org; `scoped: false` for a table without `org_id`. */
const rowWith =
  (table: string, column: string, scoped = true): Exists =>
  (id, org) =>
    `EXISTS (SELECT 1 FROM ${table} WHERE ${column} = ${id()}${scoped ? ` AND org_id = ${org()}` : ''})`;
const listedIn =
  (table: string, column: string): Exists =>
  (id, org) =>
    `EXISTS (SELECT 1 FROM ${table} x, json_each(x.${column}) j WHERE x.org_id = ${org()} AND j.value = ${id()})`;

/** What points at a template besides its own history; each entry is an EXISTS over one referrer. */
const GROUPS: { reason: UnusedReason; exists: Exists[] }[] = [
  { reason: 'passes', exists: [rowWith('passes', 'template_id')] },
  { reason: 'forks', exists: [rowWith('template_forks', 'upstream_id', false)] },
  {
    reason: 'scanning',
    exists: [
      (id, org) =>
        `EXISTS (SELECT 1 FROM scan_event_templates se JOIN scan_events e ON e.id = se.event_id
          WHERE se.template_id = ${id()} AND e.org_id = ${org()} AND e.archived_at IS NULL)`,
      rowWith('scanner_templates', 'template_id', false),
      // An archived or deleted session no longer uses the template.
      (id, org) =>
        `EXISTS (SELECT 1 FROM scanning_sessions s WHERE s.org_id = ${org()} AND s.archived_at IS NULL AND s.deleted_at IS NULL
          AND (s.setup_template_id = ${id()} OR (s.accepts IS NOT NULL AND EXISTS
            (SELECT 1 FROM json_each(s.accepts, '$.templateIds') j WHERE j.value = ${id()}))))`,
    ],
  },
  { reason: 'tag_types', exists: [rowWith('nfc_tag_type_templates', 'template_id', false)] },
  {
    reason: 'referenced',
    exists: [
      rowWith('join_links', 'template_id'),
      rowWith('connections', 'default_template_id'),
      rowWith('pass_imports', 'template_id'),
      rowWith('scan_practice_kits', 'template_id'),
      rowWith('ai_threads', 'result_template_id'),
      rowWith('identity_moves', 'template_id'),
      listedIn('message_rules', 'template_ids'),
      listedIn('webhook_endpoints', 'template_ids'),
    ],
  },
];

/**
 * Nothing outside the template's own rows points at it; the batch fails when something does by then.
 * A join link cascades and a connection is nulled by the delete, so those two are checked in every org.
 */
export const noReferences = (orgId: string, templateId: string): Check => ({
  reason: 'lineage',
  ok: (b) => {
    const id = () => b.bind(templateId);
    const org = () => b.bind(orgId);
    const scoped = GROUPS.flatMap((g) => g.exists.map((e) => e(id, org)));
    const anyOrg = [
      rowWith('join_links', 'template_id', false),
      rowWith('connections', 'default_template_id', false),
    ].map((e) => e(id, org));
    return `NOT (${[...scoped, ...anyOrg].join(' OR ')})`;
  },
});

const liveUse = (id: () => string) =>
  `EXISTS (SELECT 1 FROM passes WHERE template_id = ${id()} AND mode = 'live')
     OR EXISTS (SELECT 1 FROM template_releases WHERE template_id = ${id()} AND mode = 'live')`;

/** No Live pass and no Live release, fenced in the batch so Live is never removed from here. */
export const noLiveUse = (templateId: string): Check => ({
  reason: 'lineage',
  ok: (b) => `NOT (${liveUse(() => b.bind(templateId))})`,
});

/** The first kind of reference found, or null when the template is unused. */
export async function firstReference(
  db: D1Database,
  orgId: string,
  templateId: string,
): Promise<UnusedReason | null> {
  const columns = GROUPS.map(
    (g, i) =>
      `(${g.exists
        .map((e) =>
          e(
            () => '?1',
            () => '?2',
          ),
        )
        .join(' OR ')}) AS g${i}`,
  ).join(', ');
  const row = await first<Record<string, number>>(db, `SELECT ${columns}`, [templateId, orgId]);
  if (!row) return null;
  const hit = GROUPS.findIndex((_, i) => row[`g${i}`] === 1);
  return hit < 0 ? null : (GROUPS[hit]?.reason ?? null);
}

/** A Live pass or a Live release: Live is never removed from here. */
export async function hasLiveUse(db: D1Database, templateId: string): Promise<boolean> {
  const row = await first<{ found: number }>(db, `SELECT 1 AS found WHERE ${liveUse(() => '?1')}`, [
    templateId,
  ]);
  return !!row;
}
