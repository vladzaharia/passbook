import { stampedView } from '../../../passkit/build-assets.ts';
import { printArtSlot } from '../../../passkit/template/paper-assets.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { PassJson } from '../../../passkit/types.ts';
import type { AcceptedPasses, AcceptedTemplate } from '../../../shared/contracts/scan-accepted.ts';
import { ADMITS_TEMPLATE_CAP } from '../../../shared/contracts/scanners.ts';
import { normalize } from '../../../shared/pass-view/index.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { brandingFiles } from '../orgs/branding-files.ts';
import { appliedBranding, readBranding, tenantPassJson } from '../passes/branding.ts';
import { isNotFound, resolveTemplate } from '../passes/builder.ts';
import { withBackContacts } from '../passes/contacts.ts';
import { depsOf } from '../passes/deps.ts';
import { issuerName } from '../passes/issuer.ts';
import { getOrg as getPassOrg } from '../passes/repo-read-issuance.ts';
import { defaultPassIdentity, PREVIEW_SCAN_CODE, previewPass } from '../templates/build-check.ts';
import { printOf } from './accepted-prints.ts';
import type { ScanActor } from './actor.ts';
import { readOrgTimeZone } from './repo-org-clock.ts';
import { captureTemplateStamps, type TemplateStamps } from './repo-scope-releases.ts';

const imageName = /^[A-Za-z0-9_@.-]{1,100}\.png$/;
const missing = () => new NotFoundError('Image not found.', 'ASSET_NOT_FOUND');
const SAMPLE_HOLDER = 'Alex Sample';

/** Only a paired scan device reads this: no console session, no API-key till. */
export const isStaffDevice = (actor: ScanActor): boolean =>
  actor.principal === 'scanner' && !actor.apiKeyId && !!actor.scanner;

const assetBaseOf = (id: string) => `/api/v1/scan/accepted-passes/${encodeURIComponent(id)}/assets`;

type Pinned = { version: string } | 'none' | 'many';

/** The version the session would serve: the release's, else the single one a legacy pin holds. */
function pinnedOf(stamps: TemplateStamps, id: string): Pinned {
  const release = stamps.releases.find((s) => s.templateId === id);
  if (release) return release.version ? { version: release.version } : 'none';
  const versions = stamps.legacy.find((s) => s.templateId === id)?.versions ?? [];
  if (versions.length > 1) return 'many';
  const only = versions[0];
  return only ? { version: only } : 'none';
}

/** The sample's codes are the preview value, so no barcode can hold or open a real pass; the tag payload (`nfc`) is dropped. */
export function previewCodes(passJson: PassJson): PassJson {
  const code = <B extends object>(b: B): B => ({
    ...b,
    message: PREVIEW_SCAN_CODE,
    ...('altText' in b ? { altText: PREVIEW_SCAN_CODE } : {}),
  });
  const {
    serialNumber: _serial,
    webServiceURL: _url,
    ...rest
  } = passJson as Record<string, unknown>;
  const { nfc: _nfc, ...open } = rest;
  const record = open as { barcode?: object; barcodes?: object[] };
  return {
    ...open,
    ...(record.barcode ? { barcode: code(record.barcode) } : {}),
    ...(record.barcodes ? { barcodes: record.barcodes.map(code) } : {}),
  } as unknown as PassJson;
}

/** Everything per org, read once for the request. */
async function orgData(ctx: ServiceContext, orgId: string) {
  const [tenant, brand, identity, timeZone] = await Promise.all([
    getPassOrg(ctx.env.DB, orgId),
    orgBrandOf(ctx, orgId),
    defaultPassIdentity(ctx.env),
    readOrgTimeZone(ctx.env.DB, orgId),
  ]);
  return { tenant, brand, identity, timeZone, readBrand: readBranding(tenant?.branding) };
}

type OrgData = Awaited<ReturnType<typeof orgData>>;

function templateOf(
  ctx: ServiceContext,
  org: OrgData,
  resolved: ResolvedTemplate,
  now: Date,
): AcceptedTemplate {
  const { tenant } = org;
  const branding = appliedBranding(org.readBrand, resolved.manifest);
  const template = {
    ...resolved,
    passJson: withBackContacts(
      tenant
        ? tenantPassJson(resolved.passJson, tenant.name, branding, tenant.personal)
        : resolved.passJson,
      { contact: null, passService: null },
    ),
  };
  const built = previewPass(
    ctx.env,
    template,
    template.manifest.sample,
    tenant ? issuerName(tenant.name, tenant.personal, resolved.passJson) : 'Organization',
    now,
    org.timeZone,
    org.identity,
  ).passJson;
  const passJson = previewCodes(built);
  // The version changes with the template, and with the org's images when they are replaced.
  const v = [resolved.version, ...branding.images.map((i) => String(i.sha).slice(0, 8))].join('-');
  const imageUrl = (name: string) =>
    `${assetBaseOf(resolved.id)}/${encodeURIComponent(name)}?v=${v}`;
  const names = new Set([
    ...(stampedView(template, template.manifest.sample) ?? template.assets).map((a) => a.name),
    ...(template.manifest.previewOnlyAssets ?? []),
  ]);
  const view = normalize(passJson, {
    assets: Object.fromEntries([...names].map((n) => [n, imageUrl(n)])),
    timeZone: org.timeZone,
    now,
  });
  const print = printOf(template, passJson, org.timeZone, org.brand.mark, imageUrl);
  return {
    id: resolved.id,
    name: resolved.manifest.name,
    passJson,
    view,
    ...(print ? { [print.kind]: print.ticket } : {}),
  };
}

function scopeInvalid(ctx: ServiceContext, actor: ScanActor): ConflictError {
  ctx.log.warn('scan.accepted.scope_invalid', {
    orgId: actor.orgId,
    code: 'ACCEPTED_SCOPE_INVALID',
  });
  return new ConflictError(
    'This device has no usable passes. Ask a manager.',
    'ACCEPTED_SCOPE_INVALID',
  );
}

/**
 * The flip-through for the Accepted passes sheet: sample passes only, never a holder or a live code.
 * A scope the session itself refuses is a 409 here, not an empty sheet; a template that is gone or
 * pinned to several versions is skipped and logged.
 */
export async function acceptedPassesFor(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<AcceptedPasses> {
  if (actor.templateIds.length > ADMITS_TEMPLATE_CAP) throw scopeInvalid(ctx, actor);
  const [stamps, org] = await Promise.all([
    captureTemplateStamps(ctx.env.DB, actor.orgId, actor.mode, actor.templateIds),
    orgData(ctx, actor.orgId),
  ]);
  if (!stamps) throw scopeInvalid(ctx, actor);
  const now = new Date(ctx.clock.now());
  const templates: AcceptedTemplate[] = [];
  const skip = (templateId: string, code: string) =>
    ctx.log.warn('scan.accepted.template_skipped', { orgId: actor.orgId, templateId, code });
  for (const id of actor.templateIds) {
    const pinned = pinnedOf(stamps, id);
    if (pinned === 'none') throw scopeInvalid(ctx, actor);
    if (pinned === 'many') {
      skip(id, 'ACCEPTED_TEMPLATE_PINNED');
      continue;
    }
    try {
      templates.push(
        templateOf(ctx, org, await resolveTemplate(ctx, actor.orgId, id, pinned.version), now),
      );
    } catch (error) {
      if (!isNotFound(error)) throw error;
      skip(id, 'ACCEPTED_TEMPLATE_GONE');
    }
  }
  return {
    mode: actor.mode,
    org: { name: org.brand.name, color: org.brand.accent ?? '' },
    holder: SAMPLE_HOLDER,
    timeZone: org.timeZone,
    now: now.toISOString(),
    templates,
  };
}

export interface AcceptedAsset {
  body: ReadableStream<Uint8Array>;
  contentType: 'image/png';
}

/**
 * One image of an accepted template's sample pass: the org's branding first, then the template's.
 * Resolves only the template asked for, after an id-only check against the accepted set. Print art
 * slots are refused as the pass-asset route refuses them.
 */
export async function openAcceptedAsset(
  ctx: ServiceContext,
  actor: ScanActor,
  templateId: string,
  name: string,
): Promise<AcceptedAsset> {
  if (!imageName.test(name) || printArtSlot(name) || !actor.templateIds.includes(templateId))
    throw missing();
  const stamps = await captureTemplateStamps(ctx.env.DB, actor.orgId, actor.mode, [templateId]);
  const pinned = stamps ? pinnedOf(stamps, templateId) : 'none';
  if (typeof pinned === 'string') throw missing();
  let resolved: ResolvedTemplate;
  try {
    resolved = await resolveTemplate(ctx, actor.orgId, templateId, pinned.version);
  } catch (error) {
    if (isNotFound(error)) throw missing();
    throw error;
  }
  const tenant = await getPassOrg(ctx.env.DB, actor.orgId);
  const branding = appliedBranding(readBranding(tenant?.branding), resolved.manifest);
  const file = (await brandingFiles(ctx.env.BUCKET, actor.orgId, branding.images)).find(
    (f) => f.name === name,
  );
  if (file) {
    const object = await ctx.env.BUCKET.get(file.r2Key);
    if (!object) throw missing();
    return { body: object.body, contentType: 'image/png' };
  }
  const known = new Set([
    ...resolved.assets.map((a) => a.name),
    ...(resolved.manifest.previewOnlyAssets ?? []),
  ]);
  if (!known.has(name)) throw missing();
  return {
    body: await depsOf(ctx.env).registry.openAsset(resolved, name),
    contentType: 'image/png',
  };
}
