import { credentialAad, decryptSecret, loadKekRing } from '../../../platform/crypto.ts';
import { ForbiddenError } from '../../../platform/errors.ts';
import { safeEqualBytes, sha256Hex } from '../../../platform/ids.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import type { TenantPassWrite } from '../../passes/http.ts';
import { sealTagKey } from '../keyset-seal.ts';
import { metaKeyOf } from '../program-keys.ts';
import { keysetById } from '../repo-keysets.ts';
import { isSharedSunSlug } from '../repo-sun.ts';
import { activeJob, type Job, sealOf } from './repo.ts';
import { writeTestStock } from './repo-test-stock.ts';
import { type Custody, exchange } from './service.ts';

const refused = () => new ForbiddenError('Test issuer stock unavailable.');

type StationGrant = { job: string; station: string; operator: string; lease: string };

async function verifierFor(ctx: ServiceContext, custody: Custody, job: Job, tagId: string) {
  const scope = { orgId: job.issuer_ref, mode: 'test' as const, keysetId: job.keyset_ref };
  const keyset = await keysetById(ctx.env.DB, job.keyset_ref);
  if (
    !keyset ||
    keyset.orgId !== scope.orgId ||
    keyset.mode !== 'test' ||
    keyset.disabledAt !== null ||
    !keyset.perTag ||
    keyset.pageKeying ||
    keyset.diversify ||
    keyset.slug !== job.slug ||
    isSharedSunSlug(job.slug)
  )
    throw refused();
  const metaId = [job.issuer_ref, job.keyset_ref, job.key_version].join(':');
  const [meta, verifier, admin] = await Promise.all([
    sealOf(custody.privateDb, metaId, 'meta'),
    sealOf(custody.privateDb, job.id, 'verifier'),
    sealOf(custody.privateDb, job.id, 'admin'),
  ]);
  if (
    !meta ||
    !verifier ||
    !admin ||
    verifier.revision !== job.revision - 1 ||
    admin.revision !== verifier.revision
  )
    throw refused();
  const current = await metaKeyOf(ctx, scope, job.key_version);
  if (!current) throw refused();
  try {
    const intended = await decryptSecret(
      custody.ring,
      meta.envelope,
      credentialAad(metaId, null, `carrier:meta:${meta.revision}`),
    );
    try {
      if (!safeEqualBytes(current, intended)) throw refused();
    } finally {
      intended.fill(0);
    }
  } finally {
    current.fill(0);
  }
  const file = await decryptSecret(
    custody.ring,
    verifier.envelope,
    credentialAad(job.id, null, `carrier:verifier:${verifier.revision}`),
  );
  try {
    return await sealTagKey(await loadKekRing(ctx.env), scope, tagId, file);
  } finally {
    file.fill(0);
  }
}

/** Private issuer only. Station qualification reports never authorize inventory. */
export async function publishTestStock(
  ctx: ServiceContext,
  custody: Custody,
  authority: TenantPassWrite,
  station: StationGrant,
) {
  if (
    !custody.testStock ||
    custody.inventory !== ctx.env.DB ||
    custody.referenceRoot !== ctx.env ||
    authority.kind !== 'session' ||
    authority.mode !== 'test' ||
    authority.amr !== 'oidc' ||
    authority.capability !== 'org:manage' ||
    authority.orgId !== custody.issuer ||
    authority.userId !== station.operator
  )
    throw refused();
  const job = await activeJob(
    ctx.env.DB,
    station.job,
    station.station,
    station.operator,
    await sha256Hex(station.lease),
    ctx.clock.now(),
  );
  if (
    job?.test_stock !== 1 ||
    job.issuer_ref !== authority.orgId ||
    job.state !== 'commissioned' ||
    !job.receipt_digest ||
    !job.counter
  )
    throw refused();
  const receipt = await exchange(custody, {
    ...station,
    operation: 'recover',
    revision: job.revision,
    replies: [],
  });
  if (!('receipt' in receipt) || receipt.receipt !== job.receipt_digest) throw refused();

  const tagId = ctx.ids.id();
  const file = await verifierFor(ctx, custody, job, tagId);
  return writeTestStock(ctx, authority, { ...job, counter: job.counter }, tagId, file);
}
