import type { TimedKeys } from '../../../passkit/behaviors/upcoming-events/timed.ts';
import { PassBuildError } from '../../../passkit/build.ts';
import {
  buildPass,
  buildPassPreview,
  crc32,
  packagePassBytes,
  signPass,
} from '../../../passkit/index.ts';
import type { ResolvedTemplate, TemplateRegistry } from '../../../passkit/template/registry.ts';
import type {
  AssetEntry,
  PassJson,
  Personalization,
  ValidationIssue,
} from '../../../passkit/types.ts';
import { PREVIEW_PASS_IDENTITY } from '../../../shared/copy/developer.ts';
import { type FieldIssue, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import type { IdentityRow } from '../identities/repo.ts';
import { type GuestMark, openGuestInput } from '../kiosk/guest-code-mark.ts';
import { getOrgSettings } from '../settings/service.ts';
import { parseAssetName, replacedBy } from './assets.ts';
import { appliedBranding, readBranding } from './branding.ts';
import { type PrefetchedAuthSeal, plainAuthToken } from './build-auth-token.ts';
import { type BuildInputs, readBuildInputs } from './build-reads.ts';
import { brandedOverrides } from './builder-branding.ts';
import { artifactOf, editPass, tenantOf } from './builder-finish.ts';
import { buildIssue } from './builder-issues.ts';
import { backContactsFor } from './contacts.ts';
import { depsOf } from './deps.ts';
import { passArt } from './pass-art.ts';
import { withArt, withPhoto } from './pass-art-rows.ts';
import type { Removal } from './remove-build.ts';
import type { PassStatus } from './repo.ts';
import type { AssetRow } from './repo-history-assets.ts';
import type { StoredPassJson } from './scan-code-at-rest.ts';
import { resolveTemplate } from './template-resolve.ts';

export { displayOf } from './builder-finish.ts';

export interface BuildRequest {
  orgId: string;
  orgName: string;
  personal: boolean;
  passId: string;
  serial: string;
  /** The `auth_token` column value (a MAC), or `{ fresh }` for a token just made and not yet stored. */
  authToken: string | { fresh: string };
  /** Frozen at creation: rebuilds must not change the pass identity (audit B7). */
  webServiceUrl: string;
  identityId: string;
  templateId: string;
  templateVersion?: string;
  personalization: Personalization;
  /** Set by the build: the guest code inputs it opened, put back as marks in the stored JSON. */
  guestMarks?: GuestMark[];
  status: PassStatus;
  /** Bound as `{{pass.scanCode}}`. */
  scanCode?: string;
  /** Raw `orgs.branding`; colours, logo and icon replace the template's (readBranding). */
  branding?: unknown;
  /**
   * An editor's save: without `notify` no field carries a changeMessage; with it only fields whose
   * value differs from `previous` do. Omitted (syncs, upgrades), the template's messages stay.
   */
  changeMessages?: { previous: PassJson | null; notify: boolean; text?: string };
  /** Strips every changeMessage: the update reaches devices without a notification. */
  silent?: boolean;
  /** Set while the pass is removed from Wallet: every build stays the stripped, voided version. */
  removal?: Removal;
  /** Excludes the current holder's uploaded assets and member photo from this build. */
  omitPassAssets?: boolean;
  /** The pass rolls its code, or starts to in this write (its row commits after the build). Read when unset. */
  rolling?: boolean;
  /** Reads the caller already made in a batch; each is used only when it still applies. */
  prefetched?: {
    identityRow: IdentityRow | null;
    /** The org's developer flag, read with it; skips the fence's own read. */
    previewOnly?: boolean;
    /** Inputs read for `templateId`; ignored when the template resolves to another id. */
    inputs: BuildInputs;
    /** The sealed copy of `authToken`, read with them; used only while it still names `authToken`. */
    authSeal?: PrefetchedAuthSeal;
    /** Resolved by the caller (org already checked); used only while it is this `templateId` at this `templateVersion`. */
    template?: ResolvedTemplate;
  };
}

export interface Artifact {
  /** The signed .pkpass; for a developer org the pass JSON, which no wallet can open (`previewOnly`). */
  bytes: Uint8Array;
  /** A developer org's pass: built and stored as a preview, never signed. */
  previewOnly: boolean;
  sha256: string;
  passJson: PassJson;
  storedPassJson: StoredPassJson;
  template: ResolvedTemplate;
  title: string | null;
  subtitle: string | null;
  /** Pass.json plus asset digests; equal hashes mean identical content. */
  contentHash: string;
  /** The `contentHash` this build has with these timed keys (an event boundary's render) put in. */
  contentHashWith(keys: TimedKeys): Promise<string>;
  /** SHA-256 hex of the primary barcode message; null without a barcode. */
  barcodeHash: string | null;
  /** SHA-256 hex of the normalized `scan.lookup` input; null without `scan.lookup` or a value. */
  lookupHash: string | null;
  warnings: ValidationIssue[];
}

export { isNotFound, resolveTemplate } from './template-resolve.ts';

async function withOverrides(
  template: ResolvedTemplate,
  registry: TemplateRegistry,
  bucket: R2Bucket,
  overrides: AssetRow[],
): Promise<{ template: ResolvedTemplate; registry: TemplateRegistry }> {
  if (overrides.length === 0) return { template, registry };
  const replaced = replacedBy(overrides.map((a) => a.name));
  const entries: AssetEntry[] = [];
  for (const a of overrides) {
    const { slot, scale } = parseAssetName(a.name);
    entries.push({
      name: a.name,
      slot,
      scale,
      override: true,
      size: a.size,
      sha1: a.sha1,
      crc32: a.crc32 ?? (await legacyCrc(bucket, a)),
      ...(a.width ? { width: a.width } : {}),
      ...(a.height ? { height: a.height } : {}),
      source: { kind: 'r2', key: a.r2Key },
    });
  }
  const byName = new Map(overrides.map((a) => [a.name, a.r2Key]));
  return {
    template: {
      ...template,
      assets: [...template.assets.filter((a) => !replaced(a.name)), ...entries],
    },
    registry: {
      list: (query) => registry.list(query),
      resolve: (id, version) => registry.resolve(id, version),
      async openAsset(t, name) {
        const key = byName.get(name);
        if (!key) return registry.openAsset(t, name);
        const object = await bucket.get(key);
        if (!object) throw new NotFoundError(`Image ${name} is missing.`, 'ASSET_NOT_FOUND');
        return object.body;
      },
    },
  };
}

/** Rows uploaded before the crc32 column existed. */
async function legacyCrc(bucket: R2Bucket, a: AssetRow): Promise<number> {
  const object = await bucket.get(a.r2Key);
  if (!object) throw new NotFoundError(`Image ${a.name} is missing.`, 'ASSET_NOT_FOUND');
  return crc32(new Uint8Array(await object.arrayBuffer()));
}

/** Resolves, builds, signs and packages one pass. Does not touch R2 or D1 state. */
export async function buildArtifact(ctx: ServiceContext, asked: BuildRequest): Promise<Artifact> {
  const opened = await openGuestInput(
    ctx.env,
    { id: asked.passId, orgId: asked.orgId },
    asked.personalization,
  );
  const req: BuildRequest = { ...asked, personalization: opened.input, guestMarks: opened.marks };
  const deps = depsOf(ctx.env);
  const held = req.prefetched?.template;
  const resolved =
    held && held.id === req.templateId && held.version === req.templateVersion
      ? held
      : await resolveTemplate(ctx, req.orgId, req.templateId, req.templateVersion);
  // A developer org's pass is never signed: its identity is a placeholder and no key is ever read.
  const row = req.prefetched?.identityRow;
  const identity =
    (req.prefetched?.previewOnly ?? (await isPreviewOnlyOrg(ctx.env.DB, req.orgId)))
      ? null
      : row && row.id === req.identityId && deps.identities.byRow
        ? await deps.identities.byRow(row)
        : await deps.identities.byId(req.identityId);
  const branding = appliedBranding(readBranding(req.branding), resolved.manifest);
  const [inputs, contacts, authToken] = await Promise.all([
    req.prefetched && resolved.id === req.templateId && !req.omitPassAssets
      ? req.prefetched.inputs
      : readBuildInputs(ctx.env.DB, req, resolved.id),
    backContactsFor(ctx, req.orgId, req.branding),
    plainAuthToken(ctx.env, req),
  ]);
  const { overrides: originalOverrides, photo, artHashes, rolling: rollingNow } = inputs;
  const passOverrides = withPhoto(originalOverrides, photo);
  const tenant = tenantOf(req, resolved, branding, contacts);
  const branded = { ...resolved, passJson: tenant.passJson };
  const asRolling = { ...req, rolling: req.rolling ?? rollingNow };
  const art = await passArt(ctx, asRolling, branded, deps.registry, photo, passOverrides);
  const { template, registry } = await withOverrides(
    branded,
    deps.registry,
    ctx.env.BUCKET,
    await brandedOverrides(ctx.env.BUCKET, req.orgId, withArt(passOverrides, art), branding),
  );
  const now = new Date(ctx.clock.now());
  const timeZone = (await getOrgSettings(ctx, req.orgId))['org.timeZone'];
  try {
    if (identity === null) {
      // A developer org: the same build, stopped before the signature. The stored object is the pass JSON.
      const built = await buildPassPreview({
        template,
        registry,
        input: req.personalization,
        server: {
          serial: req.serial,
          authToken,
          webServiceURL: req.webServiceUrl,
          organizationName: tenant.issuer,
          identity: PREVIEW_PASS_IDENTITY,
          ...(req.scanCode ? { scanCode: req.scanCode } : {}),
        },
        behaviors: deps.behaviors,
        now,
        timeZone,
      });
      const { planned } = editPass(req, built.passJson);
      const { authenticationToken: _token, ...shown } = built.passJson;
      return await artifactOf({
        bytes: new TextEncoder().encode(JSON.stringify(shown)),
        previewOnly: true,
        built,
        planned,
        req,
        resolved,
        template,
        branding,
        passOverrides,
        artHashes,
      });
    }
    const built = await buildPass({
      template,
      registry,
      input: req.personalization,
      server: {
        serial: req.serial,
        authToken,
        webServiceURL: req.webServiceUrl,
        organizationName: tenant.issuer,
        identity,
        ...(req.scanCode ? { scanCode: req.scanCode } : {}),
      },
      signing: identity.material,
      behaviors: deps.behaviors,
      now,
      timeZone,
    });
    const { resign, planned } = editPass(req, built.passJson);
    let { signed } = built;
    if (resign) {
      const {
        'pass.json': _pass,
        'manifest.json': _manifest,
        signature: _sig,
        ...assets
      } = signed.files;
      signed = await signPass(built.passJson, assets, identity.material, { now });
    }
    return await artifactOf({
      bytes: packagePassBytes(signed),
      previewOnly: false,
      built,
      planned,
      req,
      resolved,
      template,
      branding,
      passOverrides,
      artHashes,
    });
  } catch (error) {
    if (error instanceof PassBuildError) {
      const issues: FieldIssue[] = error.report.issues
        .filter((i) => i.severity === 'error')
        .map(buildIssue);
      throw new ValidationError(
        error.code === 'INVALID_INPUT'
          ? 'The pass input is invalid.'
          : 'The pass failed validation.',
        issues,
        error.code === 'INVALID_INPUT' ? 'PASS_INPUT_INVALID' : 'PASS_INVALID',
      );
    }
    throw error;
  }
}
