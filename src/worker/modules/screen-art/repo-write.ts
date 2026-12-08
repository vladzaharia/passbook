import type { ScreenArtFocus, ScreenArtKind } from '../../../shared/contracts/screen-art.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import { maxNow, type SetValue } from '../../platform/authority-expr.ts';
import type { NewScreenArtRow } from './ports.ts';

/** The org holds fewer active rows of the kind than `cap`; evaluated in the insert, so two uploads cannot both pass. */
const underCap = (kind: ScreenArtKind, cap: number) =>
  tenantSql(
    `(SELECT count(*) FROM org_screen_art c WHERE c.org_id = {org} AND c.kind = ? AND c.status = 'active') < ?`,
    [kind, cap],
  );

/** org_id comes from the grant row. */
export function insertStatement(g: Grant, row: NewScreenArtRow, cap: number): GrantedStatement {
  return g.insertSelect(
    'org_screen_art',
    [
      'id',
      'sha',
      'input_sha',
      'r2_key',
      'kind',
      'content_type',
      'width',
      'height',
      'bytes',
      'name',
      'focus_x',
      'focus_y',
      'status',
      'created_by_type',
      'created_by',
      'created_by_key_name',
      'created_at',
      'updated_at',
    ],
    [
      row.id,
      row.sha,
      row.inputSha,
      row.r2Key,
      row.kind,
      row.contentType,
      row.width,
      row.height,
      row.bytes,
      row.name,
      row.focus.x,
      row.focus.y,
      'active',
      row.createdBy.type,
      row.createdBy.id,
      row.createdBy.keyName ?? null,
      row.createdAt,
      row.createdAt,
    ],
    { returning: ['id'], when: [underCap(row.kind, cap)] },
  );
}

export interface ArtPatch {
  name?: string;
  focus?: ScreenArtFocus;
}

/** Only the fields the edit names. An active row only: a quarantined one is not the org's to change. */
export function updateStatement(g: Grant, id: string, p: ArtPatch, now: number): GrantedStatement {
  const set: Record<string, SetValue> = { updated_at: maxNow(now) };
  if (p.name !== undefined) set.name = p.name;
  if (p.focus !== undefined) {
    set.focus_x = p.focus.x;
    set.focus_y = p.focus.y;
  }
  return g.update('org_screen_art', {
    set,
    where: { id, status: 'active' },
    returning: ['id'],
  });
}

export function deleteStatement(g: Grant, id: string): GrantedStatement {
  return g.delete('org_screen_art', { where: { id, status: 'active' }, returning: ['id'] });
}
