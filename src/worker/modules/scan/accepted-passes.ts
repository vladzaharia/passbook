import { stampedView } from '../../../passkit/build-assets.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { AcceptedPasses, AcceptedTemplate } from '../../../shared/contracts/scan-accepted.ts';
import { normalize } from '../../../shared/pass-view/index.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { brandingFiles } from '../orgs/branding-files.ts';
import { appliedBranding, readBranding, tenantPassJson } from '../passes/branding.ts';
import { resolveTemplate } from '../passes/builder.ts';
import { withBackContacts } from '../passes/contacts.ts';
import { depsOf } from '../passes/deps.ts';
import { issuerName } from '../passes/issuer.ts';
import { getOrg as getPassOrg } from '../passes/repo-read-issuance.ts';
import { specDesignOf } from '../prints/pdf-spec-design.ts';
import { defaultPassIdentity, previewPass } from '../templates/build-check.ts';
import type { ScanActor } from './actor.ts';
import { captureTemplateStamps } from './repo-scope-releases.ts';
import { templatesOf } from './session-templates.ts';

const imageName = /^[A-Za-z0-9_@.-]{1,100}\.png$/;
const missing = () => new NotFoundError('Image not found.', 'ASSET_NOT_FOUND');

/** Only a paired scan device reads this: no console session, no API-key till. */
function requireStaffDevice(actor: ScanActor): void {
  if (actor.principal !== 'scanner' || actor.apiKeyId || !actor.scanner) throw new ForbiddenError();
}

const assetBaseOf = (id: string) => `/api/v1/scan/accepted-passes/${encodeURIComponent(id)}/assets`;

/** The template as this session's scope accepts it: the release's version, else the one pinned. */
async function resolveAccepted(ctx: ServiceContext, actor: ScanActor): Promise<ResolvedTemplate[]> {
  const scoped = await templatesOf(ctx, actor);
  if (!scoped) return [];
  const stamps = await captureTemplateStamps(
    ctx.env.DB,
    actor.orgId,
    actor.mode,
    actor.templateIds,
  );
  if (!stamps) return [];
  const versions = new Map<string, string>();
  for (const s of stamps.legacy) if (s.versions[0]) versions.set(s.templateId, s.versions[0]);
  for (const s of stamps.releases) versions.set(s.templateId, s.version);
  const out: ResolvedTemplate[] = [];
  for (const { id } of scoped.templates) {
    const version = versions.get(id);
    if (version) out.push(await resolveTemplate(ctx, actor.orgId, id, version));
  }
  return out;
}

async function viewOf(
  ctx: ServiceContext,
  actor: ScanActor,
  resolved: ResolvedTemplate,
): Promise<AcceptedTemplate> {
  const tenant = await getPassOrg(ctx.env.DB, actor.orgId);
  const branding = appliedBranding(readBranding(tenant?.branding), resolved.manifest);
  const template = {
    ...resolved,
    passJson: withBackContacts(
      tenant
        ? tenantPassJson(resolved.passJson, tenant.name, branding, tenant.personal)
        : resolved.passJson,
      { contact: null, passService: null },
    ),
  };
  const { passJson } = previewPass(
    ctx.env,
    template,
    template.manifest.sample,
    tenant ? issuerName(tenant.name, tenant.personal, resolved.passJson) : 'Organization',
    new Date(ctx.clock.now()),
    actor.timeZone,
    await defaultPassIdentity(ctx.env),
  );
  const base = assetBaseOf(resolved.id);
  const names = new Set([
    ...(stampedView(template, template.manifest.sample) ?? template.assets).map((a) => a.name),
    ...(template.manifest.previewOnlyAssets ?? []),
  ]);
  const view = normalize(passJson, {
    assets: Object.fromEntries([...names].map((n) => [n, `${base}/${encodeURIComponent(n)}`])),
    timeZone: actor.timeZone,
    now: new Date(ctx.clock.now()),
  });
  const paper = resolvePaper(resolved.manifest.paper);
  const design = specDesignOf(paper);
  return {
    id: resolved.id,
    name: resolved.manifest.name,
    style: view.style,
    colors: {
      background: view.colors.background,
      foreground: view.colors.foreground,
      label: view.colors.label,
    },
    view,
    assetBase: base,
    prints: design
      ? [
          {
            kind: isCard(formatOf(paper.size)) ? 'card' : 'paper',
            designId: design.id,
            size: paper.size,
          },
        ]
      : [],
  };
}

/** The flip-through for the Accepted passes sheet: sample passes only, never a holder or a live code. */
export async function acceptedPassesFor(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<AcceptedPasses> {
  requireStaffDevice(actor);
  const templates: AcceptedTemplate[] = [];
  for (const resolved of await resolveAccepted(ctx, actor))
    templates.push(await viewOf(ctx, actor, resolved));
  return { mode: actor.mode, templates };
}

/** One image of an accepted template's sample pass: the org's branding first, then the template's. */
export async function openAcceptedAsset(
  ctx: ServiceContext,
  actor: ScanActor,
  templateId: string,
  name: string,
): Promise<Response> {
  requireStaffDevice(actor);
  if (!imageName.test(name) || !actor.templateIds.includes(templateId)) throw missing();
  const resolved = (await resolveAccepted(ctx, actor)).find((t) => t.id === templateId);
  if (!resolved) throw missing();
  const tenant = await getPassOrg(ctx.env.DB, actor.orgId);
  const branding = appliedBranding(readBranding(tenant?.branding), resolved.manifest);
  const file = (await brandingFiles(ctx.env.BUCKET, actor.orgId, branding.images)).find(
    (f) => f.name === name,
  );
  let body: ReadableStream<Uint8Array>;
  if (file) {
    const object = await ctx.env.BUCKET.get(file.r2Key);
    if (!object) throw missing();
    body = object.body;
  } else {
    const known = new Set([
      ...resolved.assets.map((a) => a.name),
      ...(resolved.manifest.previewOnlyAssets ?? []),
    ]);
    if (!known.has(name)) throw missing();
    body = await depsOf(ctx.env).registry.openAsset(resolved, name);
  }
  return new Response(body, {
    headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=300' },
  });
}
