import type { ProfileActivity } from '../../../shared/contracts/person-profile.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { all, batch, first, stmt } from '../../platform/db.ts';
import { type ProfileAccess, profileGuard } from './repo-access.ts';
import { HISTORY_MS } from './repo-retention.ts';

export interface FieldHead {
  fieldId: string;
  field: string;
  slot: string;
  versionId: string;
  revision: number;
  operation: 'set' | 'remove';
  assurance: 'self' | 'endpoint' | 'verified';
  createdAt: number;
  proofUntil?: number | null;
  iv: ArrayBuffer | number[];
  wrappedDek: ArrayBuffer | number[];
  ciphertext: ArrayBuffer | number[];
  kekVersion: number;
}

export async function readHeads(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
) {
  const guard = profileGuard(session, profile, now, false);
  // The single null child of a new profile is distinct from losing access during the read.
  const rows = await all<FieldHead | { fieldId: null }>(
    db,
    `SELECT f.id AS fieldId, f.field, f.slot, v.id AS versionId, v.revision,
      v.operation, v.assurance, v.created_at AS createdAt, v.kek_version AS kekVersion,
      (SELECT c.proof_until FROM person_corrections c WHERE c.applied_write=v.write_id
        AND c.recovery_epoch=p.recovery_epoch AND c.proof_until>? AND c.state='approved'
        AND NOT EXISTS (SELECT 1 FROM person_corrections x WHERE x.person_id=p.id AND x.state='disputed')) AS proofUntil,
      v.iv, v.wrapped_dek AS wrappedDek, v.ciphertext
    FROM people p LEFT JOIN person_fields f ON f.person_id=p.id
    LEFT JOIN person_field_versions v ON v.field_id=f.id AND v.revision=(
      SELECT MAX(h.revision) FROM person_field_versions h WHERE h.field_id=f.id)
    WHERE p.id=? AND ${guard.sql} ORDER BY f.field, f.slot`,
    [now, profile.id, ...guard.params],
  );
  return rows.length ? rows.filter((row): row is FieldHead => row.fieldId !== null) : null;
}

export interface FieldWrite {
  fieldId: string;
  field: string;
  slot: string;
  id: string;
  operation: FieldHead['operation'];
  assurance: FieldHead['assurance'];
  envelope: Envelope;
}
export interface ProfileWrite {
  id: string;
  keyDigest: string;
  requestDigest: string;
  changes: FieldWrite[];
  contact?: { email: string; verifiedAt: number; verifiedVia: 'magic_link' | 'oidc' };
}

export async function writeReceipt(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  keyDigest: string,
) {
  const guard = profileGuard(session, profile, now, true);
  return first<{ requestDigest: string; revision: number; recoveryEpoch: number }>(
    db,
    `SELECT request_digest AS requestDigest, revision, recovery_epoch AS recoveryEpoch
     FROM profile_writes WHERE person_id=? AND key_digest=? AND ${guard.sql}`,
    [profile.id, keyDigest, ...guard.params],
  );
}

export async function saveChanges(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  write: ProfileWrite,
) {
  const guard = profileGuard(session, profile, now, true);
  const revision = profile.revision + 1;
  const contact = write.contact;
  const recheck = contact
    ? `AND EXISTS(SELECT 1 FROM user_emails WHERE email=? AND user_id=?
    AND verified_at=? AND verified_via=?)`
    : '';
  const birth = write.changes.some(
    (change) => change.field === 'birth_date' && change.operation === 'set',
  );
  const firstBirth = birth
    ? 'AND NOT EXISTS(SELECT 1 FROM person_birth_locks WHERE person_id=people.id)'
    : '';
  const statements = [
    stmt(
      db,
      `UPDATE people SET profile_revision=profile_revision+1,updated_at=?
      WHERE id=? AND ${guard.sql} ${recheck} ${firstBirth}
      AND NOT EXISTS(SELECT 1 FROM profile_writes WHERE person_id=? AND key_digest=?)`,
      [
        now,
        profile.id,
        ...guard.params,
        ...(contact
          ? [contact.email, profile.userId, contact.verifiedAt, contact.verifiedVia]
          : []),
        profile.id,
        write.keyDigest,
      ],
    ),
    stmt(
      db,
      `INSERT INTO profile_writes(id,person_id,recovery_epoch,revision,key_digest,request_digest,created_at)
      SELECT ?,?,?,?,?,?,? WHERE changes()=1`,
      [
        write.id,
        profile.id,
        profile.recoveryEpoch,
        revision,
        write.keyDigest,
        write.requestDigest,
        now,
      ],
    ),
  ];
  // The write ID is minted for this attempt only. Losing the revision race inserts no receipt or child.
  for (const change of write.changes) {
    const { fieldId, field, slot, id, operation, assurance, envelope: e } = change;
    statements.push(
      stmt(
        db,
        `INSERT INTO person_fields (id,person_id,field,slot,created_at)
        SELECT ?,person_id,?,?,? FROM profile_writes WHERE id=?
        ON CONFLICT(person_id,field,slot) DO NOTHING`,
        [fieldId, field, slot, now, write.id],
      ),
      stmt(
        db,
        `INSERT INTO person_field_versions
        (id,person_id,field_id,revision,write_id,operation,assurance,created_at,kek_version,iv,wrapped_dek,ciphertext)
        SELECT ?,person_id,?,revision,id,?,?,?,?,?,?,? FROM profile_writes WHERE id=?`,
        [
          id,
          fieldId,
          operation,
          assurance,
          now,
          e.kekVersion,
          e.iv,
          e.wrappedDek,
          e.ciphertext,
          write.id,
        ],
      ),
    );
  }
  const [advanced] = await batch(db, statements);
  return advanced?.meta.changes === 1;
}
export function profileActivityRows(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  cursor: string | undefined,
  limit: number,
) {
  const guard = profileGuard(session, profile, now, false);
  return all<ProfileActivity>(
    db,
    `SELECT v.id, f.field, v.operation, v.created_at AS createdAt
     FROM person_field_versions v JOIN person_fields f ON f.id=v.field_id
     JOIN retained_person_versions retained ON retained.id=v.id
     WHERE v.person_id=? AND retained.person_id=? AND (retained.rank=1 OR retained.created_at>?)
       AND ${guard.sql}
       ${cursor ? 'AND (v.revision,v.id)<(SELECT revision,id FROM person_field_versions WHERE id=? AND person_id=?)' : ''}
     ORDER BY v.revision DESC,v.id DESC LIMIT ?`,
    [
      profile.id,
      profile.id,
      now - HISTORY_MS,
      ...guard.params,
      ...(cursor ? [cursor, profile.id] : []),
      limit + 1,
    ],
  );
}
export function historyRows(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  field: string,
) {
  const guard = profileGuard(session, profile, now, true);
  return all<FieldHead>(
    db,
    `SELECT f.id AS fieldId,f.field,f.slot,v.id AS versionId,v.revision,
      v.operation,v.assurance,v.created_at AS createdAt,v.kek_version AS kekVersion,
      v.iv,v.wrapped_dek AS wrappedDek,v.ciphertext
    FROM person_fields f JOIN person_field_versions v ON v.field_id=f.id
    JOIN retained_person_versions retained ON retained.id=v.id
    WHERE f.person_id=? AND f.field=? AND f.slot='primary' AND retained.person_id=?
      AND (retained.rank=1 OR retained.created_at>?) AND ${guard.sql}
    ORDER BY v.revision DESC LIMIT 6`,
    [profile.id, field, profile.id, now - HISTORY_MS, ...guard.params],
  );
}

export const birthLocked = (db: D1Database, personId: string) =>
  first<{ yes: number }>(db, 'SELECT 1 AS yes FROM person_birth_locks WHERE person_id=?', [
    personId,
  ]).then((row) => !!row);
