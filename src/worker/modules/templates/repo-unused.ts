import type { Check } from '../../platform/authority-checks.ts';
import { first } from '../../platform/db.ts';

export type UnusedReason = 'passes' | 'forks' | 'scanning' | 'tag_types' | 'referenced';

const rowWith = (table: string, column: string) => (id: () => string) =>
  `EXISTS (SELECT 1 FROM ${table} WHERE ${column} = ${id()})`;
const listedIn = (table: string, column: string) => (id: () => string) =>
  `EXISTS (SELECT 1 FROM ${table} x, json_each(x.${column}) j WHERE j.value = ${id()})`;

/** What points at a template besides its own history; each entry is an EXISTS over one referrer. */
const GROUPS: { reason: UnusedReason; exists: ((id: () => string) => string)[] }[] = [
  { reason: 'passes', exists: [rowWith('passes', 'template_id')] },
  { reason: 'forks', exists: [rowWith('template_forks', 'upstream_id')] },
  {
    reason: 'scanning',
    exists: [
      (id) =>
        `EXISTS (SELECT 1 FROM scan_event_templates se JOIN scan_events e ON e.id = se.event_id
          WHERE se.template_id = ${id()} AND e.archived_at IS NULL)`,
      rowWith('scanner_templates', 'template_id'),
      // An archived or deleted session no longer uses the template.
      (id) =>
        `EXISTS (SELECT 1 FROM scanning_sessions s WHERE s.archived_at IS NULL AND s.deleted_at IS NULL
          AND (s.setup_template_id = ${id()} OR (s.accepts IS NOT NULL AND EXISTS
            (SELECT 1 FROM json_each(s.accepts, '$.templateIds') j WHERE j.value = ${id()}))))`,
    ],
  },
  { reason: 'tag_types', exists: [rowWith('nfc_tag_type_templates', 'template_id')] },
  {
    reason: 'referenced',
    exists: [
      rowWith('join_links', 'template_id'),
      rowWith('connections', 'default_template_id'),
      rowWith('pass_imports', 'template_id'),
      rowWith('pass_prints', 'template_id'),
      rowWith('pass_issuance_deliveries', 'template_id'),
      rowWith('scan_practice_kits', 'template_id'),
      rowWith('ai_threads', 'result_template_id'),
      rowWith('identity_moves', 'template_id'),
      listedIn('message_rules', 'template_ids'),
      listedIn('webhook_endpoints', 'template_ids'),
    ],
  },
];

/** Nothing outside the template's own rows points at it; the batch fails when something does by then. */
export const noReferences = (templateId: string): Check => ({
  reason: 'lineage',
  ok: (b) => {
    const id = () => b.bind(templateId);
    return `NOT (${GROUPS.flatMap((g) => g.exists.map((e) => e(id))).join(' OR ')})`;
  },
});

/** The first kind of reference found, or null when the template is unused. */
export async function firstReference(
  db: D1Database,
  templateId: string,
): Promise<UnusedReason | null> {
  const columns = GROUPS.map(
    (g, i) => `(${g.exists.map((e) => e(() => '?1')).join(' OR ')}) AS g${i}`,
  ).join(', ');
  const row = await first<Record<string, number>>(db, `SELECT ${columns}`, [templateId]);
  if (!row) return null;
  const hit = GROUPS.findIndex((_, i) => row[`g${i}`] === 1);
  return hit < 0 ? null : (GROUPS[hit]?.reason ?? null);
}

/** A Live pass or a Live release: Live is never removed from here. */
export async function hasLiveUse(db: D1Database, templateId: string): Promise<boolean> {
  const row = await first<{ found: number }>(
    db,
    `SELECT 1 AS found WHERE EXISTS (SELECT 1 FROM passes WHERE template_id = ?1 AND mode = 'live')
       OR EXISTS (SELECT 1 FROM template_releases WHERE template_id = ?1 AND mode = 'live')`,
    [templateId],
  );
  return !!row;
}
