import { z } from 'zod';
import { IdSchema, PageQuerySchema, PlainLineSchema, pageOf, TimestampSchema } from './common.ts';
import { EntitlementPresetSchema } from './entitlements.ts';
import { OrgSettingsSchema } from './settings.ts';

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** An uploaded pass image: sha-256 of the @3x PNG and its pixel size. */
export const BrandingImageSchema = z.object({
  sha: z.string().regex(/^[0-9a-f]{64}$/),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
});
export const BrandingSlotSchema = z.enum(['logo', 'icon']);
/** The PassBook footer: Text, Logo or None (gated by entitlement). */
export const BrandMarkSchema = z.enum(['full', 'small', 'none']);
export type BrandMark = z.infer<typeof BrandMarkSchema>;

export const OrgBrandingSchema = z.object({
  accent: HexColorSchema.optional(),
  /** Digits of the pass code; absent: the default blue. */
  passCodeDigitColor: HexColorSchema.optional(),
  supportEmail: z.string().max(254).optional(),
  supportUrl: z.string().max(500).optional(),
  /** pass.json backgroundColor, foregroundColor and labelColor for the org's passes. */
  passColors: z
    .object({ background: HexColorSchema, foreground: HexColorSchema, label: HexColorSchema })
    .optional(),
  /** Set by the image upload endpoint; ignored on update. */
  logo: BrandingImageSchema.optional(),
  icon: BrandingImageSchema.optional(),
  /** The web logo (holder pages, emails); set by its own endpoint, ignored on update. */
  web: BrandingImageSchema.optional(),
  /** Set through the brand kit; kept on update. Absent: full. */
  mark: BrandMarkSchema.optional(),
  /** The logo already shows the org name, so passes leave logoText empty. */
  logoHasName: z.boolean().optional(),
});

export const OrgSchema = z.object({
  id: IdSchema,
  slug: z.string(),
  name: z.string(),
  status: z.enum(['active', 'suspended', 'deleted']),
  /** A personal org: it belongs to one platform admin. The owner is shown to platform admins only. */
  personal: z.boolean().default(false),
  /** A `developer` org is a test-only sandbox: it never holds Live. */
  kind: z.enum(['standard', 'developer']).optional(),
  defaultIdentityId: IdSchema.nullable(),
  branding: OrgBrandingSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  /** Moves with name, slug, branding, default identity and settings; send it back with a save. */
  configRevision: z.number().int().optional(),
  /** Only on a save that restyles live passes: how many will be rebuilt and pushed. */
  passesToUpdate: z.number().int().optional(),
});
export type OrgDto = z.infer<typeof OrgSchema>;

export const OrgSummarySchema = OrgSchema.extend({
  counts: z.object({
    passes: z.number().int(),
    templates: z.number().int(),
    connections: z.number().int(),
    apiKeys: z.number().int(),
    /** Active members; absent from older payloads. */
    members: z.number().int().optional(),
  }),
  /** Counts stop at 100000 so a large org never costs a scan. */
  countsCapped: z.boolean(),
  /** Platform views only: who a personal org belongs to. */
  personalOwner: z.object({ id: IdSchema, name: z.string().nullable() }).nullable().optional(),
});

/**
 * What a platform admin sees in the org directory: the summary without tenant data, plus which plan the org is on
 * (null when it has no features row).
 */
export const PlatformOrgSummarySchema = OrgSummarySchema.pick({
  id: true,
  slug: true,
  name: true,
  status: true,
  personal: true,
  createdAt: true,
  counts: true,
  countsCapped: true,
  personalOwner: true,
}).extend({
  plan: z.object({ preset: z.string(), label: z.string() }).nullable().optional(),
});

/** The personal orgs the platform does not list, named for the views that show an org by id. */
export const PersonalOrgLabelsSchema = pageOf(z.object({ orgId: IdSchema, label: z.string() }));

export const OrgListQuerySchema = PageQuerySchema.extend({
  /** Name or slug contains. */
  q: z.string().max(200).optional(),
  /** Developer sandboxes: left out when omitted (`hide`), added with `show`, alone with `only`. */
  sandboxes: z.enum(['hide', 'show', 'only']).optional(),
});

/** Presets that belong to one kind of org and are never chosen: sandboxes (developer) and personal orgs (personal). */
export const ORG_BOUND_PRESETS = ['developer', 'personal'] as const;

export const CreateOrgSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  name: PlainLineSchema(120),
  defaultIdentityId: IdSchema.nullable().optional(),
  branding: OrgBrandingSchema.optional(),
  /** The org's Features (entitlements); `standard` when omitted. */
  // The developer preset is for sandboxes, which are made through /developer/sandbox only; personal is for personal orgs.
  preset: EntitlementPresetSchema.exclude(ORG_BOUND_PRESETS).optional(),
  /** Join the new org as its admin, with the invitation and membership made in the same batch. On when omitted. */
  addMe: z.boolean().optional(),
});
export const UpdateOrgSchema = CreateOrgSchema.omit({ preset: true, addMe: true })
  .partial()
  .extend({
    status: z.enum(['active', 'suspended']).optional(),
    /** The `configRevision` the form was loaded with; a save from older values is a 409. */
    configRevision: z.number().int().optional(),
  });
/** Suspend stops pass updates and API keys for the org; audited as org.suspend / org.reactivate. */
export const OrgStatusSchema = z.object({ status: z.enum(['active', 'suspended']) });
export const OrgListSchema = pageOf(OrgSummarySchema);

/** A PNG at @3x (base64); the @2x is derived from it when omitted. */
export const UploadBrandingImageSchema = z.object({
  x3: z.base64().max(560_000),
  x2: z.base64().max(560_000).optional(),
  configRevision: z.number().int().optional(),
});
export const BrandingSlotParamSchema = z.object({ id: IdSchema, slot: BrandingSlotSchema });

/**
 * The pass email preview with the org page's unsaved values: `buddy`, and the support email and
 * URL (empty clears one, as Save would). An absent value is the saved one.
 */
export const EmailPreviewQuerySchema = z.object({
  buddy: z.enum(['0', '1']).optional(),
  supportEmail: z
    .union([z.literal(''), OrgSettingsSchema.shape['support.email'].unwrap()])
    .optional(),
  supportUrl: z.union([z.literal(''), OrgSettingsSchema.shape['support.url'].unwrap()]).optional(),
});

/** A security notice to an org's admins, mailed as written. `sent` is the admins reached, `failed` those not. */
export const SecurityNoticeSchema = z.object({
  subject: z
    .string()
    .trim()
    .min(1)
    .max(150)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a subject is one line
    .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/, 'One line.'),
  body: z.string().trim().min(1).max(5000),
});
export const SecurityNoticeResultSchema = z.object({
  sent: z.number().int(),
  failed: z.number().int(),
});

export const REVOKE_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;
export const RevokeCredentialsSchema = z.object({ since: TimestampSchema });
export const RevokeCredentialsResultSchema = z.object({
  keys: z.number().int(),
  scanners: z.number().int(),
  invitations: z.number().int(),
  developerInvitations: z.number().int(),
  memberships: z.number().int(),
  staff: z.number().int(),
  sessions: z.number().int(),
  endpoints: z.number().int(),
  /** Connections changed since then: their credentials are rotated by hand. */
  connections: z.array(z.object({ id: IdSchema, name: z.string() })),
});
