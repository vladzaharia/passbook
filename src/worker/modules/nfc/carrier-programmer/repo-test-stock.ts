import { STEP_UP_SECONDS } from '../../../../shared/sign-in.ts';
import { grant } from '../../../platform/authority.ts';
import { rawCheck } from '../../../platform/authority-checks.ts';
import { exists, tenantCheck } from '../../../platform/authority-cond.ts';
import { entitled } from '../../../platform/authority-entitled.ts';
import type { Envelope } from '../../../platform/crypto.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { commitCustody } from '../../carriers/repo-assignment.ts';
import type { TenantPassWrite } from '../../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../../passes/repo-authority.ts';
import { sunActiveCheck, sunKeysetCheck } from '../repo-sun.ts';
import { tagSlot } from '../repo-tags-write.ts';
import type { Job } from './repo.ts';

export async function writeTestStock(
  ctx: ServiceContext,
  authority: Extract<TenantPassWrite, { kind: 'session' }>,
  job: Job & { counter: number },
  tagId: string,
  file: Envelope,
) {
  const carrierId = ctx.ids.id();
  const now = ctx.clock.now();
  const seen = {
    keysetId: job.keyset_ref,
    keyVersion: job.key_version,
    slug: job.slug,
    ctr: job.counter,
  };
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.commission',
    principal: tenantPrincipal(authority),
    target: carrierId,
    tables: ['nfc_tags', 'nfc_tag_sun', 'carriers', 'carrier_environments'],
    checks: [
      ...capabilityChecks(authority),
      ...capabilityChecks({ ...authority, capability: 'passes:operate' }),
      rawCheck(
        'actor',
        `EXISTS(SELECT 1 FROM sessions session
        WHERE session.id_hash=? AND session.user_id=? AND session.client='web' AND session.amr='oidc'
        AND session.scope_org_id IS NULL AND session.revoked_at IS NULL AND session.auth_time BETWEEN ? AND ?)`,
        [authority.sessionId, authority.userId, now - STEP_UP_SECONDS * 1000, now],
      ),
      entitled('nfc', 'secure'),
      tagSlot(),
      sunKeysetCheck(seen),
      sunActiveCheck(seen),
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM carrier_programs job
        JOIN nfc_tag_keysets k ON k.id=job.keyset_ref AND k.org_id={org} AND k.mode={mode}
          AND k.slug=job.slug AND k.per_tag=1 AND k.page_keying=0 AND k.diversify=0
        WHERE job.issuer_ref={org} AND job.id=? AND job.test_stock=1 AND job.state='commissioned'
        AND job.operator_ref=? AND job.station_ref=? AND job.target_ref=? AND job.lot_ref=?
        AND job.keyset_ref=? AND job.key_version=? AND job.revision=? AND job.receipt_digest=? AND job.counter=?
        AND job.expires_at>? AND NOT EXISTS(SELECT 1 FROM carrier_programs newer WHERE newer.prior_job_id=job.id)
        AND NOT EXISTS(SELECT 1 FROM carrier_station_evidence report WHERE report.job_id=job.id))`,
        [
          job.id,
          authority.userId,
          job.station_ref,
          job.target_ref,
          job.lot_ref,
          job.keyset_ref,
          job.key_version,
          job.revision,
          job.receipt_digest,
          job.counter,
          now,
        ],
      ),
    ],
  });
  g.insertSelect(
    'nfc_tags',
    ['id', 'tag_ref', 'system', 'hint', 'created_at'],
    [tagId, job.target_ref, 'sun', job.target_ref.slice(0, 4).toUpperCase(), now],
  );
  g.insertJoined('nfc_tag_sun', {
    parents: { tag_id: tagId },
    columns: [
      'keyset_id',
      'key_version',
      'kek_version',
      'iv',
      'wrapped_dek',
      'ciphertext',
      'ctr',
      'ctr_at',
      'uid_fixed',
    ],
    values: [
      job.keyset_ref,
      job.key_version,
      file.kekVersion,
      file.iv,
      file.wrappedDek,
      file.ciphertext,
      job.counter,
      now,
      1,
    ],
  });
  g.insertSelect(
    'carriers',
    ['id', 'lot_id', 'inventory_ref', 'profile', 'custody_state', 'created_at'],
    [carrierId, job.lot_ref, job.target_ref, 'sun', 'commissioned', now],
  );
  g.insertSelect(
    'carrier_environments',
    ['id', 'carrier_id', 'slot', 'system', 'program_id', 'tag_id', 'state'],
    [ctx.ids.id(), carrierId, 1, 'sun', job.id, tagId, 'commissioned'],
  );
  g.assert('lineage', [
    exists('carrier_environments', { carrier_id: carrierId, tag_id: tagId, program_id: job.id }),
  ]);
  await commitCustody(g);
  return { carrierId, state: 'commissioned' as const, generation: 0 };
}
