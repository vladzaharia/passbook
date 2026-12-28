import {
  type CredentialOfflineScope,
  type RecordSnapshot,
  RecordSnapshotSchema,
} from '../../../shared/contracts/credential-offline.ts';
import { verifyRecordSnapshot } from '../../../shared/credential-offline.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  changed,
  currentTrust,
  independent,
  invalid,
  requireAdministrator,
} from '../credential-offline/record-keys.ts';
import type { Administrator } from '../credential-offline/repo-record-trust.ts';
import { prepareRosterSeals } from '../scan/tag-import-seal.ts';
import { deniedRecordIds } from './repo-record-denials.ts';
import * as repo from './repo-record-issues.ts';

async function requireDenials(ctx: ServiceContext, snapshot: RecordSnapshot) {
  const now = ctx.clock.now();
  const denials = new Set(
    snapshot.denials.filter((d) => d.effectiveAt <= now).map((d) => d.subjectDigest),
  );
  const required = await deniedRecordIds(ctx.env.DB, snapshot.scope, now);
  if (required.some((id) => !denials.has(id))) throw changed();
}

async function check(ctx: ServiceContext, snapshot: RecordSnapshot) {
  const { row, trust } = await currentTrust(ctx, snapshot.scope);
  const prior = await repo.latestCatalog(ctx.env.DB, snapshot.scope.orgId, row.id);
  const previous = prior ? RecordSnapshotSchema.parse(JSON.parse(prior.snapshot)) : null;
  const verified = await verifyRecordSnapshot(
    snapshot,
    trust,
    ctx.clock.now(),
    previous?.denialWatermark ?? 0,
  );
  if (!verified) throw invalid();
  await requireDenials(ctx, verified);
  if (previous) {
    if (snapshot.issuedAt <= previous.issuedAt) throw changed();
    for (const [i, denial] of previous.denials.entries())
      if (JSON.stringify(denial) !== JSON.stringify(snapshot.denials[i])) throw changed();
    for (const entry of previous.catalogs) {
      const current = snapshot.catalogs.find((c) => c.catalog.version === entry.catalog.version);
      if (JSON.stringify(current) !== JSON.stringify(entry)) throw changed();
    }
  }
  return { row, prior };
}

export async function proposeCatalog(
  ctx: ServiceContext,
  admin: Administrator,
  snapshot: RecordSnapshot,
) {
  requireAdministrator(admin, snapshot.scope.orgId);
  const { row, prior } = await check(ctx, snapshot);
  const id = ctx.ids.id();
  const digest = await sha256Hex(JSON.stringify(snapshot));
  await repo.stageCatalog(ctx, admin, id, row, prior, snapshot, digest);
  return { id, digest, state: 'pending' as const };
}

export async function approveCatalog(
  ctx: ServiceContext,
  admin: Administrator,
  id: string,
  digest: string,
) {
  requireAdministrator(admin, admin.orgId);
  const stored = await repo.catalogById(ctx.env.DB, admin.orgId, id);
  if (!stored) throw new NotFoundError();
  independent(admin, stored, digest);
  const snapshot = RecordSnapshotSchema.parse(JSON.parse(stored.snapshot));
  if ((await sha256Hex(JSON.stringify(snapshot))) !== digest) throw changed();
  const { row, prior } = await check(ctx, snapshot);
  if (row.id !== stored.trust_id) throw changed();
  const seals =
    snapshot.scope.profile === 'basic' ? await prepareRosterSeals(ctx, admin, snapshot) : null;
  await repo.approveCatalog(ctx, admin, stored, row, prior, seals);
  return { id, digest, state: 'approved' as const };
}

/** Internal use only. No reader-supplied keys or fallback to an earlier approval. */
export async function approvedPolicy(ctx: ServiceContext, scope: CredentialOfflineScope) {
  const { row, trust } = await currentTrust(ctx, scope);
  const head = await repo.latestCatalog(ctx.env.DB, scope.orgId, row.id);
  if (!head) throw changed();
  const snapshot = await verifyRecordSnapshot(JSON.parse(head.snapshot), trust, ctx.clock.now(), 0);
  if (!snapshot) throw changed();
  await requireDenials(ctx, snapshot);
  return { row, head, snapshot, trust };
}

export async function approvedSnapshot(ctx: ServiceContext, scope: CredentialOfflineScope) {
  return (await approvedPolicy(ctx, scope)).snapshot;
}
