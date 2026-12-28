import type { Mode } from '../../../shared/contracts/common.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { tenantMatch } from '../../platform/authority-checks.ts';
import { type SqlValue, stmt } from '../../platform/db.ts';
import { eligibleCarrierSql } from '../carriers/repo-eligibility.ts';
import type { TagTypeFacts } from '../nfc/policy.ts';
import type { TagSystemId } from '../nfc/systems/types.ts';
import type { ScanTagAuthority } from './actor.ts';
import { missWindow } from './repo-miss-authority.ts';
import { tagSelectionRevision } from './repo-tag-selection.ts';

/** The tag row and its active binding, in the actor's org and mode. */
export interface TagState {
  id: string;
  system: TagSystemId;
  ref: string;
  status: string;
  hint: string;
  lostAt: number | null;
  /** The tag's type; null is Standard. */
  type: TagTypeFacts | null;
  managed: boolean;
  binding: {
    id: string;
    managed?: true;
    scope: 'pass' | 'user';
    passId: string;
    userId: string | null;
    userActive: boolean;
    revision: string | null;
    /** The binding ends by itself at this time (the type's `binding_days`). */
    expiresAt: number | null;
  } | null;
}

const LIVE_TAG = `t.org_id = ? AND t.mode = ? AND t.tag_ref = ? AND t.status = 'active' AND t.lost_at IS NULL`;

/**
 * Ids of the passes an active binding of this tag reaches: the pass of a pass binding, or every
 * undeleted pass the bound user owns in the tag's org and mode while the account is active (D14).
 */
function tagPassIds(orgId: string, mode: Mode, ref: string): { sql: string; params: SqlValue[] } {
  return {
    sql: `SELECT b.pass_id FROM nfc_tags t
        JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL AND b.scope = 'pass'
        WHERE ${LIVE_TAG}
      UNION ALL
      SELECT o.id FROM nfc_tags t
        JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL AND b.scope = 'user'
        JOIN users u ON u.id = b.user_id AND u.status = 'active'
        JOIN passes o ON o.owner_user_id = b.user_id AND o.org_id = t.org_id AND o.mode = t.mode
          AND o.deleted_at IS NULL
        WHERE ${LIVE_TAG}`,
    params: [orgId, mode, ref, orgId, mode, ref],
  };
}

// Only the ordinary Test scan path may resolve a managed Basic. Badge lookups never opt in.
export const tagStateStmt = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  ref: string,
  now?: number,
) =>
  stmt(
    db,
    `SELECT t.id, t.tag_ref AS ref, t.system, t.status, t.hint, t.lost_at, ce.id AS managed,
      coalesce(cb.id, b.id) AS binding_id, CASE WHEN cb.id IS NOT NULL THEN 'pass' ELSE b.scope END AS scope,
      coalesce(cb.pass_id, b.pass_id) AS pass_id, b.user_id,
      CASE WHEN b.scope = 'user' THEN ${tagSelectionRevision('t', 'b')} END AS selection_revision,
      b.expires_at, (SELECT u.status FROM users u WHERE u.id = b.user_id) AS user_status,
      y.id AS type_id, y.name AS type_name, y.use AS type_use, y.confirm AS type_confirm,
      (SELECT group_concat(tt.template_id) FROM nfc_tag_type_templates tt WHERE tt.type_id = y.id) AS type_templates
    FROM nfc_tags t LEFT JOIN nfc_tag_types y ON y.id = t.type_id
    LEFT JOIN carrier_environments ce ON ce.tag_id=t.id
    LEFT JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL AND ce.id IS NULL
    LEFT JOIN credential_bindings cb ON cb.id = (
      SELECT b.id ${eligibleCarrierSql}
      AND b.credential_id=ce.id AND c.profile='basic' AND t.system='uid' AND t.mode='test')
    WHERE t.org_id = ? AND t.mode = ? AND t.tag_ref = ?`,
    [now ?? null, now ?? null, orgId, mode, ref],
  );

/** The same UID is a live tag with a binding in the other mode: `test_pass` / `live_pass`. */
export const otherModeTagStmt = (db: D1Database, orgId: string, mode: Mode, ref: string) =>
  stmt(
    db,
    `SELECT 1 AS hit FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL
    WHERE ${LIVE_TAG} LIMIT 1`,
    [orgId, mode, ref],
  );

/**
 * The org switch `nfc.tags` and the platform switch `nfc.tagsEnabled`; an absent row means on. The plan is
 * not read: a tag already bound keeps admitting after a downgrade, and a new bind is refused at the bind.
 */
export const tagsSwitchStmt = (db: D1Database, orgId: string) =>
  stmt(
    db,
    `SELECT key, value FROM settings
     WHERE (scope = ? AND key = 'nfc.tags') OR (scope = 'platform' AND key = 'nfc.tagsEnabled')`,
    [`org:${orgId}`],
  );

/** Which of the tag's passes are inside one of the session's zones now (an exit prefers them). */
export const tagInsideStmt = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  ref: string,
  sessionId: string,
) => {
  const ids = tagPassIds(orgId, mode, ref);
  return stmt(
    db,
    `SELECT DISTINCT sp.pass_id FROM scan_presence sp
    JOIN scanning_session_zones z ON z.session_id = ? AND sp.scope = 'zone:' || z.zone_id
    WHERE sp.org_id = ? AND sp.state = 'in' AND sp.pass_id IN (${ids.sql})`,
    [sessionId, orgId, ...ids.params],
  );
};

/** The pass of the heads-up scan an override names. */
export const overriddenPassStmt = (db: D1Database, orgId: string, mode: Mode, scanId: string) =>
  stmt(db, 'SELECT pass_id FROM scans WHERE id = ? AND org_id = ? AND mode = ?', [
    scanId,
    orgId,
    mode,
  ]);

interface RawTag {
  managed: string | null;
  id: string;
  system: TagSystemId;
  ref: string;
  status: string;
  hint: string;
  lost_at: number | null;
  binding_id: string | null;
  scope: 'pass' | 'user' | null;
  pass_id: string | null;
  user_id: string | null;
  user_status: string | null;
  selection_revision: string | null;
  expires_at: number | null;
  type_id: string | null;
  type_name: string | null;
  type_use: TagTypeFacts['use'] | null;
  type_confirm: TagTypeFacts['confirm'] | null;
  /** Comma-separated template ids; ids are UUIDs, so none holds a comma. */
  type_templates: string | null;
}

export function tagStateOf(result: D1Result | undefined): TagState | null {
  const row = result?.results?.[0] as RawTag | undefined;
  if (!row) return null;
  return {
    id: row.id,
    system: row.system,
    ref: row.ref,
    status: row.status,
    hint: row.hint,
    lostAt: row.lost_at,
    managed: !!row.managed,
    type:
      row.type_id && row.type_name && row.type_use && row.type_confirm
        ? {
            id: row.type_id,
            name: row.type_name,
            use: row.type_use,
            confirm: row.type_confirm,
            templateIds: row.type_templates ? row.type_templates.split(',') : [],
          }
        : null,
    binding:
      row.binding_id && row.scope && row.pass_id
        ? {
            id: row.binding_id,
            ...(row.managed ? { managed: true as const } : {}),
            scope: row.scope,
            passId: row.pass_id,
            userId: row.user_id,
            userActive: row.user_status === 'active',
            revision: row.selection_revision,
            expiresAt: row.expires_at,
          }
        : null,
  };
}

export function tagsOn(result: D1Result | undefined): boolean {
  for (const row of (result?.results ?? []) as { key: string; value: unknown }[]) {
    if (typeof row.value !== 'string') return false;
    try {
      const v = JSON.parse(row.value) as unknown;
      // The org row defaults to on (shared/contracts/settings.ts): only an explicit false turns tags off.
      if (row.key === 'nfc.tags') {
        if ((v as { enabled?: unknown } | null)?.enabled === false) return false;
      } else if (v !== true) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export const passIdsOf = (result: D1Result | undefined): Set<string> =>
  new Set(
    ((result?.results ?? []) as { pass_id: string | null }[]).flatMap((r) => r.pass_id ?? []),
  );

/**
 * The scan's tag, binding and pass are still what the read chose, in the grant's transaction: the tag is
 * active and not lost, the binding active, and the pass is the bound pass or one the bound user still owns
 * in the tag's org and mode with an active account. A transfer or a lost report racing the scan refuses it.
 */
export function tagBindingCheck(tag: ScanTagAuthority, now: number): Check {
  if (tag.managed)
    return {
      reason: 'lineage',
      ok: (b, scope) => {
        const { sql, params } = managedBinding(tag, now, tenantMatch('nfc_tags', 't', scope));
        let i = 0;
        return sql.replaceAll('?', () => b.bind(params[i++]));
      },
    };
  return {
    reason: 'lineage',
    ok: (b, scope) =>
      `EXISTS (SELECT 1 FROM tag_bindings tb JOIN nfc_tags t ON t.id = tb.tag_id
        JOIN passes tp ON tp.id = ${b.bind(tag.passId)}
        WHERE tb.id = ${b.bind(tag.bindingId)} AND tb.tag_id = ${b.bind(tag.tagId)}
          AND tb.ended_at IS NULL AND tb.scope = ${b.bind(tag.scope)}
          AND tb.expires_at IS ${b.bind(tag.expiresAt)} AND (tb.expires_at IS NULL OR tb.expires_at > ${b.bind(now)})
          AND t.tag_ref = ${b.bind(tag.tagRef)} AND t.system = ${b.bind(tag.system)}
          AND t.type_id IS ${b.bind(tag.type?.id ?? null)}
          AND t.status = 'active' AND t.lost_at IS NULL AND ${tenantMatch('nfc_tags', 't', scope)}
          AND NOT EXISTS (SELECT 1 FROM carrier_environments e WHERE e.tag_id=t.id)
          AND tp.org_id = t.org_id AND tp.mode = t.mode AND tp.deleted_at IS NULL
          AND tp.owner_generation = ${b.bind(tag.ownerGeneration)}
          AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers pending
            WHERE pending.pass_id = tp.id AND pending.state = 'pending')
          AND (tb.scope = 'pass' AND tb.pass_id = tp.id
              AND tp.credential_generation = tb.holder_generation AND tp.owner_user_id IS tb.holder_owner
            OR tb.scope = 'user' AND tp.owner_user_id = tb.user_id
              AND ${tagSelectionRevision('t', 'tb')} = ${b.bind(tag.selectionRevision)}
              AND EXISTS (SELECT 1 FROM users tu WHERE tu.id = tb.user_id AND tu.status = 'active')))`,
  };
}

export function managedBinding(tag: ScanTagAuthority, now: number, tenant: string) {
  return {
    sql: `EXISTS (SELECT 1 ${eligibleCarrierSql}
      AND t.mode='test' AND t.system='uid' AND c.profile='basic' AND ${tenant}
      AND t.id=? AND t.tag_ref=? AND t.type_id IS ?
      AND b.id=? AND b.pass_id=? AND p.owner_generation=?)`,
    params: [
      now,
      now,
      tag.tagId,
      tag.tagRef,
      tag.type?.id ?? null,
      tag.bindingId,
      tag.passId,
      tag.ownerGeneration,
    ],
  };
}

/** A miss counts while the tag is still unknown in the actor's org and mode. */
export const unknownTagWindow = (ref: string) =>
  missWindow(
    'NOT EXISTS (SELECT 1 FROM nfc_tags t WHERE t.org_id = {org} AND t.mode = {mode} AND t.tag_ref = ?)',
    [ref],
  );
