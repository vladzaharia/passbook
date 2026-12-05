import { z } from 'zod';
import { IdSchema, JsonSchema, pageOf, TimestampSchema, withinJsonDepth } from './common.ts';
import { TemplateReleaseStateSchema } from './template-release-flow.ts';

export const PassStyleSchema = z.enum([
  'generic',
  'posterGeneric',
  'storeCard',
  'coupon',
  'eventTicket',
  'boardingPass',
]);

export const AssetEntrySchema = z.object({
  name: z.string(),
  slot: z.string(),
  scale: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  locale: z.string().optional(),
  size: z.number().int(),
  sha1: z.string(),
  crc32: z.number().int(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
});

export const ValidationIssueSchema = z.object({
  severity: z.enum(['error', 'warning', 'info']),
  code: z.string(),
  message: z.string(),
  path: z.string().optional(),
  params: z.record(z.string(), z.string()).optional(),
  fix: z
    .object({ action: z.enum(['upload_logo', 'upload_icon']) })
    .optional()
    .describe('An in-place fix: add the organization logo or icon.'),
});
export const ValidationReportSchema = z.object({
  ok: z.boolean(),
  issues: z.array(ValidationIssueSchema),
});

export const TemplateSummarySchema = z.object({
  id: IdSchema,
  orgId: IdSchema.nullable(),
  orgName: z.string().nullable(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  origin: z.enum(['baked', 'uploaded']),
  status: z.enum(['active', 'archived', 'deleted']),
  activeVersion: z.string().nullable(),
  styles: z.array(PassStyleSchema),
  /** A PassBook design to start from. Passes are issued from templates, never from a blueprint. */
  blueprint: z.boolean().default(false),
  /** An unassigned upload that every org may use. Unshared ones are staged for the platform. */
  shared: z.boolean().default(false),
  /** `display.icon` of the shown version: a curated icon id (a blueprint's glyph). */
  icon: z.string().nullable().default(null),
  /** `display.group` of the shown version: a blueprint's gallery group. */
  group: z.string().nullable().default(null),
  /** `display.family` of the shown version: blueprints of one family share a gallery tile. */
  family: z.object({ id: z.string(), label: z.string() }).optional(),
  /** `display.variant` of the shown version: this blueprint's label inside its family. */
  variant: z.string().optional(),
  /** `display.aliases` of the shown version: extra words the gallery search matches. */
  aliases: z.array(z.string()).default([]),
  /** The draft's brand; null is the organization itself. Live passes follow their release's brand. */
  brandId: IdSchema.nullable().default(null),
  /** The blueprint this template was made from. */
  fromBlueprint: z.object({ id: IdSchema, name: z.string() }).nullable().default(null),
  /** A Live review request for the newest version is waiting for a peer (an uploaded template only). */
  openReview: z.boolean().default(false),
  passCount: z.number().int(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type TemplateSummaryDto = z.infer<typeof TemplateSummarySchema>;

export const TemplateVersionSchema = z.object({
  version: z.string(),
  createdAt: TimestampSchema,
  createdBy: IdSchema.nullable(),
  assets: z.array(AssetEntrySchema),
  report: ValidationReportSchema,
  active: z.boolean(),
  /** A different version with the same known pass build key as the active version. */
  displayOnly: z.boolean(),
  /** Live passes on this version. */
  passCount: z.number().int().default(0),
});

export const TemplateVersionDetailSchema = TemplateVersionSchema.extend({
  manifest: JsonSchema,
  passJson: z.record(z.string(), z.unknown()),
});

/** The JSON Schema a pass's `input` must satisfy (GET /templates/{id}/input-schema). */
export const TemplateInputSchemaSchema = z.record(z.string(), JsonSchema);

export const TemplateDetailSchema = TemplateSummarySchema.extend({
  /** The version an ops call starts from: send it as `baseVersion`. Null for a built-in template. */
  headVersion: z.string().nullable(),
  /** JSON Schema (with x-label, x-group, x-order, x-widget, x-enumLabels) for the active version. */
  inputSchema: JsonSchema,
  sample: z.record(z.string(), JsonSchema),
  manifest: JsonSchema,
  versions: z.array(TemplateVersionSchema),
  /** Live passes on a version other than the active one: waiting for the automatic update. */
  passesOnOlderVersions: z.number().int().default(0),
  /** Of those, the passes the update could not move: their fields no longer fit the active version. */
  passesBlocked: z.number().int().default(0),
  /** Archived, uploaded and never released: Restore flips it back without a release. */
  restorable: z.boolean().default(false),
  /** Where releasing stands and the caller's next step. Absent for baked templates, blueprints and staged uploads. */
  release: TemplateReleaseStateSchema.optional(),
});

const BoolQuery = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

export const TemplateListQuerySchema = z.object({
  orgId: IdSchema.optional(),
  includeArchived: BoolQuery.optional(),
  origin: z.enum(['baked', 'uploaded']).optional(),
  /** true lists blueprints only; the default lists templates only. */
  blueprint: BoolQuery.optional(),
  status: z.enum(['active', 'archived']).optional(),
  /** Matches name or slug, case-insensitive. */
  q: z.string().trim().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export const TemplateListSchema = pageOf(TemplateSummarySchema);

export const UploadTemplateQuerySchema = z.object({
  orgId: IdSchema.optional(),
  name: z.string().max(120).optional(),
});
export const UploadTemplateResponseSchema = z.object({
  uploadId: IdSchema,
  workflowInstanceId: z.string(),
});
export const ImportStatusSchema = z.object({
  uploadId: IdSchema,
  status: z.enum(['queued', 'running', 'complete', 'errored', 'terminated']),
  step: z.string().nullable(),
  templateId: IdSchema.nullable(),
  version: z.string().nullable(),
  report: ValidationReportSchema.nullable(),
  error: z.string().nullable(),
});

export const UploadListQuerySchema = z.object({
  orgId: IdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});
export const UploadSummarySchema = z.object({
  uploadId: IdSchema,
  name: z.string().nullable(),
  status: ImportStatusSchema.shape.status,
  templateId: IdSchema.nullable(),
  version: z.string().nullable(),
  error: z.string().nullable(),
  /** Errors and warnings in the report. */
  issues: z.number().int(),
  createdAt: TimestampSchema,
});
export const UploadListSchema = pageOf(UploadSummarySchema);

export const TemplateVersionParamSchema = z.object({
  id: IdSchema,
  version: z.string().min(1).max(64),
});
export const TemplateAssetParamSchema = TemplateVersionParamSchema.extend({
  name: z.string().min(1).max(200),
});
export const DeleteTemplateResponseSchema = z.object({
  ok: z.literal(true),
  outcome: z.enum(['deleted', 'archived']),
});

/** Id of the baked template built from templates/<slug>/. */
export function bakedTemplateId(slug: string): string {
  return `baked:${slug}`;
}

export const CloneTemplateSchema = z.object({
  orgId: IdSchema,
  name: z.string().min(1).max(120).optional(),
});
export const ShareTemplateSchema = z.object({ shared: z.boolean() });
export const UpdateTemplateSchema = z.object({ orgId: IdSchema.nullable() });
export const UpdateManifestSchema = z.object({
  manifest: z.record(z.string(), JsonSchema).superRefine(withinJsonDepth),
});
export const PreviewRequestSchema = z.object({
  version: z.string().optional(),
  /** Preview as this org's pass: its name, colours, logo and icon. */
  orgId: IdSchema.optional(),
  input: z.record(z.string(), JsonSchema).superRefine(withinJsonDepth).optional(),
  locale: z.string().max(35).optional(),
});
export const PreviewResponseSchema = z.object({
  passJson: z.record(z.string(), z.unknown()),
  warnings: z.array(ValidationIssueSchema),
  assetBaseUrl: z.string(),
  /** Image files the preview can load: package files plus preview-only extras. */
  assetNames: z.array(z.string()),
});

export const PreviewBatchQuerySchema = z.object({
  /** Comma-separated template ids, at most 50. */
  ids: z
    .string()
    .transform((v) => [...new Set(v.split(',').filter(Boolean))])
    .pipe(z.array(IdSchema).min(1).max(50)),
});
/** Default-sample previews for many templates in one request; ids the caller cannot read are left out. */
export const PreviewBatchSchema = z.object({
  items: z.array(PreviewResponseSchema.extend({ id: IdSchema })),
});

/** One-sentence text for the `error` code of a failed import. */
export const IMPORT_ERROR_MESSAGES: Record<string, string> = {
  IMPORT_INVALID: 'The package has errors. Fix them and upload again.',
  IMPORT_FAILED: 'The import failed. Upload it again.',
  UPLOAD_MISSING: 'The upload expired. Upload it again.',
  WORKFLOW_START: 'Could not start the import. Try again.',
  TEMPLATE_BAKED: 'That name belongs to a built-in template. Use another name.',
  NOT_A_ZIP: 'The file is not a zip archive.',
  ZIP_INVALID: 'The archive is damaged or unsupported.',
  ZIP_COMPRESSION: 'The archive uses an unsupported compression.',
  ARCHIVE_TOO_LARGE: 'The archive is too large. The limit is 15 MB.',
  ENTRY_TOO_LARGE: 'A file in the archive is larger than 5 MB.',
  COMPRESSION_RATIO: 'A file in the archive expands too much.',
  TOO_MANY_ENTRIES: 'The archive has too many files.',
  PATH_DUPLICATE: 'The archive has duplicate file names.',
};

export function importErrorMessage(code: string | null): string | null {
  if (!code) return null;
  return IMPORT_ERROR_MESSAGES[code] ?? 'The import failed. Check the report and upload again.';
}
