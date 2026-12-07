import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { first } from '../../platform/db.ts';

/** The record of how a tag is keyed today: its one `keyed` row. */
export async function keyedRecordOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  tagId: string,
): Promise<{
  id: string;
  via: 'device' | 'station' | 'supplier';
  scannerId: string | null;
} | null> {
  const r = await first<{
    id: string;
    via: 'device' | 'station' | 'supplier';
    scanner_id: string | null;
  }>(
    db,
    "SELECT id, via, scanner_id FROM nfc_tag_keying WHERE org_id = ? AND mode = ? AND tag_id = ? AND status = 'keyed'",
    [orgId, mode, tagId],
  );
  return r && { id: r.id, via: r.via, scannerId: r.scanner_id };
}

export interface NewRecord {
  id: string;
  via: 'station' | 'supplier';
  tagId: string;
  tagRef: string;
  hint: string;
  keysetId: string | null;
  programId: string | null;
  apiKeyId: string | null;
  now: number;
}

/** A `station` or `supplier` row: written `keyed`, with the tag it names. */
export function insertRecord(g: Grant, r: NewRecord): GrantedStatement {
  const row = {
    id: r.id,
    tag_ref: r.tagRef,
    hint: r.hint,
    tag_id: r.tagId,
    via: r.via,
    api_key_id: r.apiKeyId,
    keyset_id: r.keysetId,
    program_id: r.programId,
    status: 'keyed',
    started_at: r.now,
    expires_at: r.now,
    keyed_at: r.now,
  };
  return g.insertSelect('nfc_tag_keying', Object.keys(row), Object.values(row), {
    returning: ['id'],
  });
}

/** The tag's keying was done again by another relay: the old record stays, as history. */
export function replaceRecord(g: Grant, id: string): GrantedStatement {
  return g.update('nfc_tag_keying', {
    set: { status: 'replaced' },
    where: { id, status: 'keyed' },
    returning: ['id'],
  });
}
