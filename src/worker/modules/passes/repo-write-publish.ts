import type { Personalization } from '../../../passkit/types.ts';
import type { Grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { coalesceTo, type SetValue } from '../../platform/authority-expr.ts';
import type { HolderPrincipal } from '../../platform/authority-principal.ts';
import type { Clock } from '../../platform/clock.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { PassQuadPlan } from '../quad-codes/repo.ts';
import type { TenantPassWrite } from './http.ts';
import type { ConnectionPassContext } from './repo-connection-context.ts';
import type { FieldSources, PassCause, PassStatus } from './repo-map.ts';
import type { PassReleaseSnapshot } from './repo-release.ts';
import { permitsPassMutation } from './repo-write-authority.ts';
import { casConnector } from './repo-write-publish-connector.ts';
import { casGranted, type PublishCommit } from './repo-write-publish-granted.ts';
import { type PublishPassSnapshot, permitsPublishRelease } from './repo-write-publish-snapshot.ts';
import type { RollingSeedPlan } from './rolling-keys.ts';
import type { ScanCodeSeal } from './scan-code-seal.ts';

export interface PublishWrite {
  id: string;
  expectedVersion: number;
  previousModifiedAt: number;
  now: number;
  templateVersion: string;
  /** The approved target release; required when the template version changes. */
  release?: PassReleaseSnapshot | undefined;
  /** For a legacy same-version pass, fence the absence of scoped release history. */
  requireNoReleaseHistory?: boolean | undefined;
  personalization: Personalization;
  fieldSources: FieldSources;
  displayTitle: string | null;
  displaySubtitle: string | null;
  externalId: string | null;
  status: PassStatus;
  objectKey: string;
  objectSha256: string;
  objectSize: number;
  contentHash: string;
  cause: PassCause;
  /** Why beside the cause (scan, broadcast, ...); copied to pass_versions.source by the trigger. */
  source: string | null;
  /** The run (change, action or undo) whose write this is; trigger 0188 stamps its target row. */
  writeRef?: string | undefined;
  actorType: string | null;
  actorId: string | null;
  passJson: string;
  barcodeHash: string | null;
  lookupHash: string | null;
  /** Written only while the pass has none (lazy backfill). */
  scanCode: string;
  /** The sealed copy of a newly minted code, written with the pass update. */
  scanCodeSeal?: ScanCodeSeal | null | undefined;
  /** The QuadCode row of a newly minted code. */
  quad?: PassQuadPlan | undefined;
  /** Replaces the stored scan code instead of filling it once (a new code), with its mark. */
  rotation?:
    | {
        oldCodeHash: string;
        oldRosterHash?: string | undefined;
        rolling?: RollingSeedPlan | undefined;
      }
    | undefined;
  /** Owner/credentials and lifecycle observed when this publish began. */
  expectedPass: PublishPassSnapshot;
  /** Set only for an explicitly staged removal represented by this artifact. */
  publishedRemovalGeneration?: number | undefined;
  connectionContext?: ConnectionPassContext | undefined;
  connectionState?: ConnectionStateWrite | undefined;
  authority?: TenantPassWrite | undefined;
  holder?: HolderPrincipal | undefined;
  closedOk?: true | undefined;
  /** A scan's grant in place of a tenant's: its rows commit in this write's batch. */
  commit?: PublishCommit | undefined;
  /** Required with authority, so its expiry is checked immediately before the batch. */
  clock?: Clock | undefined;
  /** Further checks of the same grant (deferred work re-proves its starter). */
  extraChecks?: readonly Check[] | undefined;
  /** Tenant publishes only (`authority`, no `commit` or `connectionContext`): extra rows in the pass write's batch. Any other publish throws. */
  alsoCommit?: ((g: Grant, version: number) => void) | undefined;
}

export interface ConnectionStateWrite {
  syncErrorCode: string | null;
}

/**
 * Compare-and-swap publish. RETURNING (not meta.changes) identifies the winner because D1 counts
 * trigger writes. Returns the new version, or null when another writer got there first.
 */
export async function casPublish(ctx: ServiceContext, w: PublishWrite): Promise<number | null> {
  if (w.alsoCommit && (w.commit || w.connectionContext || !w.authority))
    throw new Error(
      'alsoCommit needs a tenant publish: authority, no commit or connection context.',
    );
  if (!permitsPassMutation(w.authority)) return null;
  const release = w.release;
  const changesTemplateVersion = w.templateVersion !== w.expectedPass.templateVersion;
  if (
    !permitsPublishRelease(
      w.expectedPass,
      w.templateVersion,
      release,
      w.requireNoReleaseHistory ?? false,
    )
  )
    return null;
  if (
    w.publishedRemovalGeneration !== undefined &&
    (w.source !== 'remove' ||
      w.status !== 'voided' ||
      w.expectedPass.removedAt === null ||
      w.publishedRemovalGeneration !== w.expectedPass.lifecycleGeneration)
  )
    return null;
  if (w.authority && !w.clock) throw new Error('A clock is required for tenant authority.');
  const sameSecond = Math.floor(w.now / 1000) === Math.floor(w.previousModifiedAt / 1000);
  const personalization = JSON.stringify(w.personalization);
  const fieldSources = JSON.stringify(w.fieldSources);
  // A tenant publish is one grant. Connector and legacy-without-history writes have no tenant principal
  // (or need the absence of a head), so they keep the compare-and-swap statement below.
  {
    const set: Record<string, SetValue> = {
      template_version: w.templateVersion,
      ...(changesTemplateVersion && release ? { release_id: release.id } : {}),
      personalization,
      field_sources: fieldSources,
      display_title: w.displayTitle,
      display_subtitle: w.displaySubtitle,
      external_id: w.externalId,
      status: w.status,
      object_key: w.objectKey,
      object_sha256: w.objectSha256,
      object_size: w.objectSize,
      content_hash: w.contentHash,
      modified_at: w.now,
      modified_collision: sameSecond ? 1 : 0,
      sync_error_code: w.connectionState?.syncErrorCode ?? null,
      pending_cause: w.cause,
      pending_actor_type: w.actorType,
      pending_actor_id: w.actorId,
      pending_pass_json: w.passJson,
      pending_source: w.source,
      ...(w.writeRef ? { write_ref: w.writeRef } : {}),
      barcode_hash: w.barcodeHash,
      lookup_hash: w.lookupHash,
      scan_code: w.rotation ? w.scanCode : coalesceTo(w.scanCode),
      removal_published_generation:
        w.publishedRemovalGeneration ??
        (w.expectedPass.removedAt !== null &&
        w.expectedPass.removalPublishedGeneration === w.expectedPass.lifecycleGeneration
          ? w.expectedPass.lifecycleGeneration
          : null),
    };
    const common = {
      id: w.id,
      expectedVersion: w.expectedVersion,
      expectedPass: w.expectedPass,
      release,
      requireNoReleaseHistory: w.requireNoReleaseHistory ?? false,
      set,
      removalClaim: w.publishedRemovalGeneration !== undefined,
      rotation: w.rotation
        ? {
            oldCodeHash: w.rotation.oldCodeHash,
            oldRosterHash: w.rotation.oldRosterHash,
            rolling: w.rotation.rolling,
            rotatedAt: w.now,
            actorType: w.actorType ?? 'system',
            actorId: w.actorId,
          }
        : undefined,
      scanCodeSeal: w.scanCodeSeal ?? null,
      scanCodeDigest: w.scanCode,
      quad: w.quad,
      extraChecks: w.extraChecks,
    };
    // A tenant publish is one grant. A connector (or legacy no-principal) publish is a connection job grant.
    if (w.commit && !w.connectionContext) return casGranted(ctx, { ...common, commit: w.commit });
    return w.authority && !w.connectionContext
      ? casGranted(ctx, { ...common, authority: w.authority, alsoCommit: w.alsoCommit })
      : casConnector(ctx, {
          ...common,
          bumpVersion: true,
          context: w.connectionContext,
          authority: w.authority,
          holder: w.holder,
          ...(w.closedOk ? { closedOk: true as const } : {}),
        });
  }
}

/** Metadata-only change (no new object, no push). Still bumps the version. */
export async function casMeta(
  ctx: ServiceContext,
  id: string,
  expectedVersion: number,
  set: {
    personalization: Personalization;
    fieldSources: FieldSources;
    externalId: string | null;
    templateVersion: string;
    /** The approved target release; required when the template version changes. */
    release?: PassReleaseSnapshot | undefined;
    /** For a legacy same-version pass, fence the absence of scoped release history. */
    requireNoReleaseHistory?: boolean | undefined;
    contentHash: string;
    barcodeHash: string | null;
    lookupHash: string | null;
    scanCode: string;
    scanCodeSeal?: ScanCodeSeal | null | undefined;
    quad?: PassQuadPlan | undefined;
    /** The object key the pass keeps (a metadata write adds no object). */
    objectKey: string;
    expectedPass: PublishPassSnapshot;
    connectionContext?: ConnectionPassContext | undefined;
    connectionState?: ConnectionStateWrite | undefined;
    authority?: TenantPassWrite | undefined;
    holder?: HolderPrincipal | undefined;
    /** A scan's grant in place of a tenant's: its rows commit in this write's batch. */
    commit?: PublishCommit | undefined;
    /** Required with authority, so its expiry is checked immediately before the batch. */
    clock?: Clock | undefined;
    extraChecks?: readonly Check[] | undefined;
    /** The run (change, action or undo) whose write this is; trigger 0188 stamps its target row. */
    writeRef?: string | undefined;
  },
): Promise<number | null> {
  if (!permitsPassMutation(set.authority)) return null;
  const release = set.release;
  const changesTemplateVersion = set.templateVersion !== set.expectedPass.templateVersion;
  if (
    !permitsPublishRelease(
      set.expectedPass,
      set.templateVersion,
      release,
      set.requireNoReleaseHistory ?? false,
    )
  )
    return null;
  if (set.authority && !set.clock) throw new Error('A clock is required for tenant authority.');
  const personalization = JSON.stringify(set.personalization);
  const fieldSources = JSON.stringify(set.fieldSources);
  const common = {
    id,
    expectedVersion,
    expectedPass: set.expectedPass,
    release,
    requireNoReleaseHistory: set.requireNoReleaseHistory ?? false,
    set: {
      personalization,
      field_sources: fieldSources,
      external_id: set.externalId,
      template_version: set.templateVersion,
      ...(changesTemplateVersion && release ? { release_id: release.id } : {}),
      content_hash: set.contentHash,
      barcode_hash: set.barcodeHash,
      lookup_hash: set.lookupHash,
      scan_code: coalesceTo(set.scanCode),
      ...(set.writeRef ? { write_ref: set.writeRef } : {}),
      ...(set.connectionState ? { sync_error_code: set.connectionState.syncErrorCode } : {}),
    },
    scanCodeSeal: set.scanCodeSeal ?? null,
    scanCodeDigest: set.scanCode,
    quad: set.quad,
    extraChecks: set.extraChecks,
  };
  if (set.commit && !set.connectionContext)
    return casGranted(ctx, { ...common, commit: set.commit });
  return set.authority && !set.connectionContext
    ? casGranted(ctx, { ...common, authority: set.authority })
    : casConnector(ctx, {
        ...common,
        bumpVersion: true,
        context: set.connectionContext,
        authority: set.authority,
        holder: set.holder,
      });
}
