import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { insertAdminKeys } from './repo-admin-keys.ts';
import { audited, type KeysetAuthority, keysetGrant } from './repo-keysets-write.ts';
import { tagSlot } from './repo-tags-write.ts';

/** Refs (of the org and mode) that already name a tag, whatever its system. */
export async function existingRefs(
  db: D1Database,
  orgId: string,
  mode: Mode,
  refs: string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < refs.length; i += 90) {
    const part = refs.slice(i, i + 90);
    const rows = await all<{ tag_ref: string }>(
      db,
      `SELECT tag_ref FROM nfc_tags WHERE org_id = ? AND mode = ? AND tag_ref IN (${part.map(() => '?').join(', ')})`,
      [orgId, mode, ...part],
    );
    for (const r of rows) found.add(r.tag_ref);
  }
  return found;
}

/**
 * The tags of this keyset that hold their own key, by ref: what a replace import may re-key. A tag with admin keys
 * is on the tag's own keys already (programmed, rekeyed or supplied with K0): its stored K2 is what the tag holds.
 */
export async function ownKeyTags(
  db: D1Database,
  orgId: string,
  mode: Mode,
  keysetId: string,
  refs: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < refs.length; i += 90) {
    const part = refs.slice(i, i + 90);
    const rows = await all<{ tag_ref: string; id: string }>(
      db,
      `SELECT t.tag_ref, t.id FROM nfc_tags t JOIN nfc_tag_sun s ON s.tag_id = t.id
       WHERE t.org_id = ? AND t.mode = ? AND s.keyset_id = ? AND s.kek_version IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM nfc_tag_admin_keys a WHERE a.tag_id = t.id)
         AND t.tag_ref IN (${part.map(() => '?').join(', ')})`,
      [orgId, mode, keysetId, ...part],
    );
    for (const r of rows) found.set(r.tag_ref, r.id);
  }
  return found;
}

export interface ImportedTag {
  tagId: string;
  ref: string;
  hint: string;
  /** The tag's own file key, sealed for this tag, keyset, mode and org. */
  envelope: Envelope;
  /** The tag's admin keys (its supplied K0; K3 and K4 unknown), when the supplier gave K0: what a rekey authenticates with. */
  admin?: Envelope;
}

/**
 * Adds tags as spares on a per-tag keyset, in one batch: each its `nfc_tags` row and its side row with the
 * sealed key, the counter at 0, on the active version `version`. A tag that appeared meanwhile (same ref)
 * leaves no side row, so its entry in `inserts` comes back empty. Refused if the keyset was disabled or rotated.
 */
export function importGrant(
  ctx: ServiceContext,
  a: KeysetAuthority,
  keyset: { id: string; version: number },
  tags: ImportedTag[],
): { grant: Grant; inserts: GrantedStatement[] } {
  const now = ctx.clock.now();
  const g = keysetGrant(
    ctx,
    'org_mode.nfc.keyset.import',
    a,
    [
      tagSlot(tags.length),
      rowIs('nfc_tag_keysets', keyset.id, { disabled_at: null, per_tag: 1 }),
      exactlyOne(
        'nfc_tag_keys',
        { keyset_id: keyset.id, version: keyset.version, state: 'active' },
        'keyset_id',
      ),
    ],
    ['nfc_tags', 'nfc_tag_sun', 'nfc_tag_admin_keys'],
  );
  const inserts = tags.map((t) => {
    g.upsert(
      'nfc_tags',
      ['id', 'tag_ref', 'system', 'hint', 'label', 'created_at'],
      [t.tagId, t.ref, 'sun', t.hint, null, now],
      { doNothing: true },
    );
    const sun = g.insertJoined('nfc_tag_sun', {
      parents: { tag_id: t.tagId },
      columns: [
        'keyset_id',
        'key_version',
        'kek_version',
        'iv',
        'wrapped_dek',
        'ciphertext',
        'ctr',
        'ctr_at',
      ],
      values: [
        keyset.id,
        keyset.version,
        t.envelope.kekVersion,
        t.envelope.iv,
        t.envelope.wrappedDek,
        t.envelope.ciphertext,
        0,
        now,
      ],
      returning: ['tag_id'],
    });
    if (t.admin) insertAdminKeys(g, t.tagId, keyset, t.admin, now);
    return sun;
  });
  audited(g, {
    ctx,
    a,
    keysetId: keyset.id,
    action: 'tag_keyset.import',
    detail: { attempted: tags.length, version: keyset.version },
  });
  return { grant: g, inserts };
}

/**
 * Replaces the sealed own key of tags already on a per-tag keyset, in one batch, on the active version
 * `version`. Counters and bindings stay; a tag stops verifying until written with the new key. A tag that
 * left the keyset meanwhile changes nothing, so its entry in `updates` comes back empty. Refused if the
 * keyset was disabled or rotated.
 */
export function rekeyGrant(
  ctx: ServiceContext,
  a: KeysetAuthority,
  keyset: { id: string; version: number },
  tags: Pick<ImportedTag, 'tagId' | 'envelope'>[],
): { grant: Grant; updates: GrantedStatement[] } {
  const g = keysetGrant(
    ctx,
    'org_mode.nfc.keyset.rekey',
    a,
    [
      rowIs('nfc_tag_keysets', keyset.id, { disabled_at: null, per_tag: 1 }),
      exactlyOne(
        'nfc_tag_keys',
        { keyset_id: keyset.id, version: keyset.version, state: 'active' },
        'keyset_id',
      ),
    ],
    ['nfc_tag_sun'],
  );
  const updates = tags.map((t) =>
    g.joined('nfc_tag_sun', {
      via: 'tag_id',
      where: { tag_id: t.tagId, keyset_id: keyset.id },
      set: {
        key_version: keyset.version,
        kek_version: t.envelope.kekVersion,
        iv: t.envelope.iv,
        wrapped_dek: t.envelope.wrappedDek,
        ciphertext: t.envelope.ciphertext,
      },
      returning: ['tag_id'],
    }),
  );
  audited(g, {
    ctx,
    a,
    keysetId: keyset.id,
    action: 'tag_keyset.rekey',
    detail: { attempted: tags.length, version: keyset.version, tagIds: tags.map((t) => t.tagId) },
  });
  return { grant: g, updates };
}
