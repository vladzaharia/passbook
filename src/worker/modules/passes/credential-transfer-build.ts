import { keptGoalOf, withKeptGoal } from '../../../passkit/stamps/rules.ts';
import type { PassJson } from '../../../passkit/types.ts';
import { tokenMac } from '../../platform/capability-token.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  activeRelease,
  requireApprovedRelease,
  type TemplateRelease,
} from '../templates/releases.ts';
import { noRelease, toRelease } from '../templates/releases-domain.ts';
import { getRelease } from '../templates/repo-releases.ts';
import { brandedOrg } from './brand-layer.ts';
import { type Artifact, buildArtifact } from './builder.ts';
import { type CredentialReference, credentialReferences } from './credential-references.ts';
import { ownReleaseIssued } from './repo-credential-own-release.ts';
import {
  type ConnectionTransferContent,
  readTransferPayload,
  type TransferPass,
  type TransferRow,
} from './repo-credential-transfer-read.ts';
import { getOrg } from './repo-read-issuance.ts';
import type { PassReleaseSnapshot } from './repo-release.ts';
import { lookupValueOf, primaryBarcodeMessage } from './scan-code.ts';
import { openPassJson } from './scan-code-at-rest.ts';
import { mintScanCode, revealScanCode, type ScanCodeSeal } from './scan-code-seal.ts';
import { stampMovePlan } from './stamps-keep.ts';

export const conflict = () =>
  new ConflictError(
    'The pass, release or authorization changed. Reload and retry.',
    'PASS_CONFLICT',
  );
/** The rebuilt credential would equal the live one: its pass snapshot and the refs that stay. */
export interface UnchangedCredential {
  source: TransferPass;
  stableRefs: string[];
}
export class CredentialTransferReissueRequired extends ConflictError {
  readonly credentialKeysetCommitment: string;
  /** Set only when no rotation is possible and none is needed; a verified attach may link without one. */
  readonly unchanged: UnchangedCredential | undefined;

  constructor(credentialKeysetCommitment: string, unchanged?: UnchangedCredential) {
    super(
      'This template reuses an existing scanner credential. Reissue the pass with a rotating barcode and lookup before transferring it.',
      'PASS_REISSUE_REQUIRED',
    );
    this.credentialKeysetCommitment = credentialKeysetCommitment;
    this.unchanged = unchanged;
  }
}
type AppleRelease = TemplateRelease & { provider: 'apple' };
/** `own`: the pass's issued release, used because the head is absent or on another version. */
type TransferRelease = AppleRelease & { own: boolean };

/**
 * The release a transfer re-signs under. A pass keeps its own version: its own issued release serves
 * unless the head is that version, so an archived template or a head on another build does not refuse
 * a holder change. A pass with no issued release (pre-cutover) moves to the head, which it needs.
 * A deleted template has no release in use.
 */
export async function approvedForTransfer(
  ctx: ServiceContext,
  source: TransferPass,
): Promise<TransferRelease> {
  const p = source.pass;
  const head = await activeRelease(ctx, p.templateId, p.orgId, p.mode, 'apple');
  const useHead =
    p.releaseId === null ||
    (head !== null && (head.id === p.releaseId || head.version === p.templateVersion));
  const release = useHead
    ? (head ?? (await requireApprovedRelease(ctx, p.templateId, p.orgId, p.mode, 'apple')))
    : await ownRelease(ctx, source);
  if (
    release.provider !== 'apple' ||
    release.templateId !== p.templateId ||
    release.mode !== p.mode ||
    (release.orgId !== null && release.orgId !== p.orgId)
  )
    throw conflict();
  return { ...(release as AppleRelease), own: !useHead };
}

async function ownRelease(ctx: ServiceContext, source: TransferPass): Promise<TemplateRelease> {
  const p = source.pass;
  const issued = await ownReleaseIssued(ctx.env.DB, p.id);
  const row = issued && p.releaseId ? await getRelease(ctx.env.DB, p.releaseId) : null;
  if (!row) throw noRelease();
  return toRelease(row);
}
export function releaseSnapshot(release: AppleRelease): PassReleaseSnapshot {
  return {
    id: release.id,
    generation: release.generation,
    orgId: release.orgId,
    candidateHash: release.candidateHash,
    provider: 'apple',
  };
}
/** Clone mapped content before any await; only JSON objects and known field-source values apply. */
export function captureContent(value: ConnectionTransferContent): ConnectionTransferContent {
  let captured: unknown;
  try {
    captured = JSON.parse(JSON.stringify(value));
  } catch {
    throw new ValidationError('Invalid mapped pass content.');
  }
  if (!captured || typeof captured !== 'object' || Array.isArray(captured))
    throw new ValidationError();
  const row = captured as Record<string, unknown>;
  if (
    !row.personalization ||
    typeof row.personalization !== 'object' ||
    Array.isArray(row.personalization) ||
    !row.fieldSources ||
    typeof row.fieldSources !== 'object' ||
    Array.isArray(row.fieldSources) ||
    Object.values(row.fieldSources).some(
      (value) => value !== 'manual' && value !== 'connection' && value !== 'import',
    )
  )
    throw new ValidationError('Invalid mapped pass content.');
  return captured as ConnectionTransferContent;
}
export function transferPayloadAad(transferId: string, orgId: string, mode: string): string {
  return credentialAad(transferId, orgId, `pass-credential-transfer:${mode}`);
}
export async function transferContent(
  ctx: ServiceContext,
  transfer: TransferRow,
  source: TransferPass,
): Promise<ConnectionTransferContent> {
  if (transfer.source_connection_id === null)
    return { personalization: source.pass.personalization, fieldSources: source.pass.fieldSources };
  const row = await readTransferPayload(ctx.env.DB, transfer.id);
  if (!row) throw conflict();
  const raw = await decryptSecretText(
    await loadKekRing(ctx.env),
    {
      kekVersion: row.kek_version,
      iv: new Uint8Array(row.iv),
      wrappedDek: new Uint8Array(row.wrapped_dek),
      ciphertext: new Uint8Array(row.ciphertext),
    },
    transferPayloadAad(transfer.id, transfer.org_id, transfer.mode),
  );
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw conflict();
  }
  return captureContent(decoded as ConnectionTransferContent);
}
interface NewCredentials {
  serial: string;
  authToken: string;
  /** The new code, for the credential references and the build only. */
  scanCode: string;
  /** What the column stores for it. */
  scanCodeDigest: string;
  scanCodeSeal: ScanCodeSeal;
}
interface TransferBuild {
  credentials: NewCredentials;
  artifact: Artifact;
  content: ConnectionTransferContent;
}
export async function buildTransfer(
  ctx: ServiceContext,
  source: TransferPass,
  release: AppleRelease,
  captured: ConnectionTransferContent,
): Promise<TransferBuild> {
  const p = source.pass;
  // A pass with no issued release moves to the head: its stamps move like any other version change.
  const moved =
    release.version === p.templateVersion
      ? {}
      : (
          await stampMovePlan(
            ctx,
            { orgId: p.orgId, templateId: p.templateId, version: release.version },
            [p.templateVersion],
          )
        )({
          templateVersion: p.templateVersion,
          personalization: captured.personalization,
          fieldSources: withKeptGoal(captured.fieldSources, keptGoalOf(p.fieldSources), 'manual'),
        });
  const content: ConnectionTransferContent = { ...captured, ...moved };
  const base = await getOrg(ctx.env.DB, p.orgId);
  if (base?.status !== 'active') throw conflict();
  const org = await brandedOrg(ctx.env.DB, base, p.brandId, ctx.log);
  const minted = await mintScanCode(ctx, { passId: p.id, orgId: p.orgId });
  const credentials = {
    serial: ctx.ids.id(),
    authToken: ctx.ids.token(),
    scanCode: minted.code,
    scanCodeDigest: minted.digest,
    scanCodeSeal: minted.seal,
  };
  if (
    credentials.serial === p.serial ||
    (await tokenMac(ctx.env, 'apple-auth', credentials.authToken)) === p.authToken ||
    credentials.scanCodeDigest === p.scanCodeDigest
  )
    throw conflict();
  // The previous holder's personalization marker is retired at START and must not affect this build.
  const artifact = await buildArtifact(ctx, {
    orgId: p.orgId,
    orgName: org.name,
    personal: org.personal,
    branding: org.branding,
    passId: p.id,
    serial: credentials.serial,
    authToken: { fresh: credentials.authToken },
    scanCode: credentials.scanCode,
    webServiceUrl: p.webServiceUrl,
    identityId: p.identityId,
    templateId: p.templateId,
    templateVersion: release.version,
    personalization: content.personalization,
    status: p.status,
    omitPassAssets: true,
    ...(p.removedAt !== null
      ? { removal: { at: p.removedAt, message: source.removalMessage } }
      : {}),
  });
  if (artifact.template.id !== release.templateId || artifact.template.version !== release.version)
    throw conflict();
  return { credentials, artifact, content };
}
/** The pre-transfer scan code: the opened seal, or the column while it still holds the code itself. */
function priorScanCode(ctx: ServiceContext, source: TransferPass): Promise<string | null> {
  const p = source.pass;
  return revealScanCode(
    ctx.env,
    { id: p.id, orgId: p.orgId, scanCode: p.scanCodeDigest },
    source.scanCodeSeal,
  );
}
function priorBarcode(source: TransferPass, code: string | null): string | null {
  if (!source.priorPassJson) return null;
  try {
    const prior = JSON.parse(source.priorPassJson) as PassJson;
    return primaryBarcodeMessage(code === null ? prior : openPassJson(prior, code));
  } catch {
    throw conflict();
  }
}
export async function retiredCredentials(
  ctx: ServiceContext,
  source: TransferPass,
): Promise<CredentialReference[]> {
  const code = await priorScanCode(ctx, source);
  const lookupValue = source.lookupInput
    ? lookupValueOf(source.pass.personalization, source.lookupInput)
    : null;
  return credentialReferences(ctx.env, source.pass.orgId, source.pass.mode, {
    scanCode: code,
    serial: source.pass.serial,
    barcodeMessage: priorBarcode(source, code),
    barcodeHash: source.pass.barcodeHash,
    lookupValue,
    lookupHash: source.lookupHash,
  });
}
export async function newCredentialRefs(
  ctx: ServiceContext,
  source: TransferPass,
  build: TransferBuild,
): Promise<string[]> {
  return [...new Set((await newCredentialEntries(ctx, source, build)).map((entry) => entry.ref))];
}
async function newCredentialEntries(
  ctx: ServiceContext,
  source: TransferPass,
  build: TransferBuild,
): Promise<CredentialReference[]> {
  const input = build.artifact.template.manifest.scan?.lookup?.input;
  const lookupValue = input ? lookupValueOf(build.content.personalization, input) : null;
  return credentialReferences(ctx.env, source.pass.orgId, source.pass.mode, {
    serial: build.credentials.serial,
    scanCode: build.credentials.scanCode,
    barcodeMessage: primaryBarcodeMessage(build.artifact.passJson),
    barcodeHash: build.artifact.barcodeHash,
    lookupValue,
    lookupHash: build.artifact.lookupHash,
  });
}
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
