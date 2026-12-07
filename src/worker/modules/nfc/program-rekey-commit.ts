import { exactlyOne } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { ne } from '../../platform/authority-expr.ts';
import type { KekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { sealTagKey } from './keyset-seal.ts';
import { nfcChecks, programAudit, scopeOf } from './program-hold.ts';
import { rekeyRecord } from './program-keying-commit.ts';
import { sealAdmin } from './program-seal.ts';
import { type ProgramAuthority, type ProgramRow, programGrant } from './repo-programs.ts';
import { moveProgram } from './repo-programs-write.ts';

const TABLES = [
  'nfc_tag_programs',
  'nfc_tag_sun',
  'nfc_tag_admin_keys',
  'nfc_tag_jobs',
  'nfc_tag_keying',
];

/**
 * The end of a rekey, after every response and the read-back verified under the new keys: the tag's K2 and its
 * K0, K3 and K4 are replaced where they are sealed, the key version and rekey count move, and the row ends, in one
 * batch. Before this the old keys stay. Nothing here makes a tag, a binding or a limit check: the tag is the org's
 * already.
 */
export async function commitRekey(
  ctx: ServiceContext,
  a: ProgramAuthority,
  ring: KekRing,
  m: { row: ProgramRow; keys: Uint8Array[]; slug: string; ctr: number; tagId: string; gen: number },
): Promise<void> {
  const { row, tagId } = m;
  const scope = scopeOf(row);
  const now = ctx.clock.now();
  const sun = await sealTagKey(ring, scope, tagId, m.keys[2] as Uint8Array);
  const admin = await sealAdmin(ring, scope, tagId, m.keys);
  const g = programGrant(
    ctx,
    a,
    [
      ...nfcChecks(),
      exactlyOne(
        'nfc_tag_programs',
        { id: row.id, state: 'scripted', step: 'result', sess_iv: row.session?.iv ?? null },
        undefined,
        'stale',
      ),
      exactlyOne(
        'nfc_tag_keysets',
        { id: row.keysetId, slug: m.slug, disabled_at: null },
        undefined,
        'stale',
      ),
      exactlyOne(
        'nfc_tag_keys',
        { keyset_id: row.keysetId, version: row.keyVersion, state: ne('retired') },
        'keyset_id',
        'stale',
      ),
    ],
    TABLES,
  );
  g.joined('nfc_tag_sun', {
    via: 'tag_id',
    where: { tag_id: tagId, keyset_id: row.keysetId },
    set: {
      key_version: row.keyVersion,
      kek_version: sun.kekVersion,
      iv: sun.iv,
      wrapped_dek: sun.wrappedDek,
      ciphertext: sun.ciphertext,
      ctr: m.ctr,
      ctr_at: now,
    },
    require: 'one',
    returning: ['tag_id'],
  });
  g.joined('nfc_tag_admin_keys', {
    via: 'tag_id',
    where: { tag_id: tagId, keyset_id: row.keysetId, rekey_gen: m.gen },
    set: {
      key_version: row.keyVersion,
      kek_version: admin.kekVersion,
      iv: admin.iv,
      wrapped_dek: admin.wrappedDek,
      ciphertext: admin.ciphertext,
    },
    inc: ['rekey_gen'],
    require: 'one',
    returning: ['tag_id'],
  });
  moveProgram(g, row.id, {
    from: ['scripted'],
    step: 'result',
    to: 'programmed',
    toStep: 'done',
    now,
    session: null,
    tagId,
    clearKeys: true,
    errorCode: null,
    refusal: null,
  });
  await rekeyRecord(ctx, g, a, row, tagId, now);
  // A rekey job has the one item: the program's end settles it in the same batch.
  if (a.jobId)
    g.update('nfc_tag_jobs', {
      set: { state: 'done', ended_at: now, ended_by: 'device', done_count: 1, error_code: null },
      where: { id: a.jobId, kind: 'rekey', ended_at: null },
    });
  grantedAudit(g, ctx, programAudit(a, row, 'nfc_tag.rekeyed', { tagId, gen: m.gen + 1 }), [
    exists('nfc_tag_programs', { id: row.id, state: 'programmed' }),
  ]);
  await g.commit();
  ctx.log.info('nfc.program.rekeyed', { orgId: row.orgId, programId: row.id, hint: row.hint });
}
