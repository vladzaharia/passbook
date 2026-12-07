import type { ServiceContext } from '../../platform/service-context.ts';
import { type CredentialReference, credentialReferences } from './credential-references.ts';
import {
  newCredentialEntries,
  newCredentialRefs,
  retiredCredentials,
  type TransferBuild,
  type UnchangedCredential,
} from './credential-transfer-build.ts';
import type { TransferPass } from './repo-credential-transfer-read.ts';

/**
 * The rebuilt credential cannot differ from the live one: every reference that is not freshly
 * random (the barcode and lookup values) is already one of the pass's current references.
 */
export async function unchangedCredential(
  ctx: ServiceContext,
  source: TransferPass,
  build: TransferBuild,
  targetRefs: string[],
  oldRefs: Set<string>,
): Promise<UnchangedCredential | undefined> {
  const fresh = new Set(
    (
      await credentialReferences(ctx.env, source.pass.orgId, source.pass.mode, {
        serial: build.credentials.serial,
        scanCode: build.credentials.scanCode,
      })
    ).map((entry) => entry.ref),
  );
  const stableRefs = targetRefs.filter((ref) => !fresh.has(ref));
  return stableRefs.length > 0 && stableRefs.every((ref) => oldRefs.has(ref))
    ? { source, stableRefs }
    : undefined;
}

/**
 * A new code keeps the desk lookup value (member number, email): it is not a credential. A ref that
 * the barcode, scan code or serial shares with it (Henry's barcode is the member id) stays retired.
 */
export async function settleRotation(
  ctx: ServiceContext,
  source: TransferPass,
  build: TransferBuild,
  authorityKind: string,
): Promise<{ old: CredentialReference[]; targetRefs: string[] }> {
  const retired = await retiredCredentials(ctx, source);
  const built = await newCredentialRefs(ctx, source, build);
  const shared = new Set(
    [...retired, ...(await newCredentialEntries(ctx, source, build))]
      .filter((e) => e.kind !== 'lookup')
      .map((e) => e.ref),
  );
  const kept = new Set(
    authorityKind === 'self-rotate'
      ? retired.filter((e) => e.kind === 'lookup' && !shared.has(e.ref)).map((e) => e.ref)
      : [],
  );
  return {
    old: retired.filter((entry) => !kept.has(entry.ref)),
    targetRefs: built.filter((ref) => !kept.has(ref)),
  };
}
