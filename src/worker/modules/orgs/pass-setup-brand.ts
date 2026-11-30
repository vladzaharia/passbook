import type { Json } from '../../../shared/contracts/common.ts';
import { OrgBrandingSchema } from '../../../shared/contracts/orgs.ts';
import type {
  PassSetup,
  PassSetupField,
  PassSetupPatch,
  PassSetupResult,
} from '../../../shared/contracts/pass-setup.ts';
import { orgSetupChecks, type SetupFacts } from '../../../shared/org-setup-checks.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { Actor } from '../../platform/context.ts';
import { first } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type BrandRow, getBrand } from '../brands/repo.ts';
import { patchBrand } from '../brands/service.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { getPassSetup } from './pass-setup.ts';
import { assertOrgBoundKey } from './pass-setup-write.ts';
import { assertSharedWrite } from './shared-write.ts';

type Stored = Record<string, unknown>;
/** The fields a brand overrides; the rest of the setup is the organization's. */
type Overrides = ReturnType<typeof overridesOf>;

const BRAND_KEYS = new Set(['name', 'passColors', 'logoHasName', 'accent', 'support']);
const SUPPORT_KEYS = new Set(['email', 'url']);

function overridesOf(branding: string) {
  const parsed = OrgBrandingSchema.safeParse(JSON.parse(branding));
  return parsed.success ? parsed.data : {};
}

const own = <T>(value: T | null | undefined) =>
  value === null || value === undefined ? {} : { value, source: 'brand' as const };

/** The org's facts with the brand's own values laid over them; what it does not set stays the org's. */
export function brandFacts(
  facts: SetupFacts,
  row: Pick<BrandRow, 'name' | 'branding' | 'revision'>,
): SetupFacts {
  const o: Overrides = overridesOf(row.branding);
  const b = facts.brand;
  return {
    ...facts,
    revision: `${facts.revision}.b${row.revision}`,
    brand: {
      ...b,
      name: { value: row.name, source: 'brand' },
      passColors: { ...b.passColors, ...own(o.passColors) },
      logoHasName: { ...b.logoHasName, ...own(o.logoHasName) },
      accent: { ...b.accent, ...own(o.accent) },
      support: {
        email: { ...b.support.email, ...own(o.supportEmail) },
        url: { ...b.support.url, ...own(o.supportUrl) },
      },
    },
  };
}

const viewOf = (facts: SetupFacts, now: number): PassSetup => ({
  ...facts,
  checks: orgSetupChecks(facts, now),
});

async function requireBrandRow(ctx: ServiceContext, orgId: string, id: string) {
  const row = await getBrand(ctx.env.DB, orgId, id);
  if (!row) throw new NotFoundError('Brand not found.', 'BRAND_NOT_FOUND');
  return row;
}

/** The brand's setup: the org's view with the brand's own values and its revision. */
export async function getBrandSetup(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  brandId: string,
): Promise<PassSetup> {
  const row = await requireBrandRow(ctx, orgId, brandId);
  const { loaded } = await getPassSetup(ctx, auth, orgId);
  return viewOf(brandFacts(loaded.facts, row), ctx.clock.now());
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function invalid(message: string): never {
  throw new ValidationError(message, [], 'PASS_SETUP_BRAND_FIELD');
}

/** What a save changes in the brand row, as new overrides and diff rows. */
function planOf(patch: PassSetupPatch, row: BrandRow) {
  const brand = patch.brand ?? {};
  const support = brand.support ?? {};
  const stored = JSON.parse(row.branding) as Stored;
  const next: Stored = { ...stored };
  const diff: { field: PassSetupField; before: Json; after: Json }[] = [];
  const set = (field: PassSetupField, key: string, value: unknown) => {
    if (value === undefined || same(stored[key], value)) return;
    diff.push({ field, before: (stored[key] ?? null) as Json, after: (value ?? null) as Json });
    if (value === null) delete next[key];
    else next[key] = value;
  };
  set('brand.passColors', 'passColors', brand.passColors);
  set('brand.logoHasName', 'logoHasName', brand.logoHasName);
  set('brand.accent', 'accent', brand.accent);
  set('brand.support.email', 'supportEmail', support.email);
  set('brand.support.url', 'supportUrl', support.url);
  const name = brand.name !== undefined && brand.name !== row.name ? brand.name : row.name;
  if (name !== row.name) diff.push({ field: 'brand.name', before: row.name, after: name });
  const look = (r: Stored, n: string) =>
    JSON.stringify([n, r.logoHasName ?? false, r.passColors ?? null]);
  return { name, next, diff, look: look(stored, row.name) !== look(next, name) };
}

async function livePassesOf(ctx: ServiceContext, orgId: string, brandId: string) {
  const row = await first<{ n: number }>(
    ctx.env.DB,
    `SELECT count(*) AS n FROM passes p JOIN templates t ON t.id = p.template_id
     WHERE p.org_id = ? AND t.brand_id = ? AND p.status = 'active' AND p.deleted_at IS NULL`,
    [orgId, brandId],
  );
  return row?.n ?? 0;
}

/** `PATCH pass-setup?brandId=`: the brand's own look and name. Channels and images stay the organization's. */
export async function patchBrandSetup(
  ctx: ServiceContext,
  actor: Actor,
  auth: AuthContext,
  authority: TenantPassWrite,
  orgId: string,
  brandId: string,
  patch: PassSetupPatch,
  dryRun: boolean,
): Promise<PassSetupResult> {
  const keys = Object.keys(patch.brand ?? {});
  if (keys.length === 0 && !patch.channels)
    throw new ValidationError('Send at least one change.', [], 'PASS_SETUP_EMPTY');
  if (patch.channels || keys.some((k) => !BRAND_KEYS.has(k)))
    invalid(
      'A brand sets its name, pass colors, accent and support; the rest is the organization’s.',
    );
  if (Object.keys(patch.brand?.support ?? {}).some((k) => !SUPPORT_KEYS.has(k)))
    invalid('A brand sets its support email and URL only.');
  assertOrgBoundKey(authority);
  await assertSharedWrite(ctx, authority, orgId, 'the brand kit');
  const row = await requireBrandRow(ctx, orgId, brandId);
  const { loaded } = await getPassSetup(ctx, auth, orgId);
  const current = brandFacts(loaded.facts, row);
  if (patch.expectedRevision !== current.revision || row.status !== 'active')
    throw new ConflictError('The setup changed. Reload and retry.', 'PASS_SETUP_CHANGED');
  const plan = planOf(patch, row);
  const impact = {
    passesToUpdate: plan.look ? await livePassesOf(ctx, orgId, brandId) : 0,
    channelStops: [],
    enrolments: [],
  };
  const now = ctx.clock.now();
  if (dryRun) {
    const next = { ...row, name: plan.name, branding: JSON.stringify(plan.next) };
    return {
      dryRun: true,
      view: viewOf(brandFacts(loaded.facts, next), now),
      diff: plan.diff,
      impact,
    };
  }
  if (plan.diff.length > 0)
    await patchBrand(ctx, actor, orgId, brandId, {
      name: plan.name,
      branding: plan.next as Parameters<typeof patchBrand>[4]['branding'],
      expectedRevision: row.revision,
    });
  return {
    dryRun: false,
    view: await getBrandSetup(ctx, auth, orgId, brandId),
    diff: plan.diff,
    impact,
  };
}
