import { z } from 'zod';
import { IdSchema, PlainLineSchema } from './common.ts';
import { SCREEN_POSTER_CAP, ScreenShaSchema } from './scan-screen.ts';

/**
 * Org screen art (Marquee art store): verdict marks and posters an org uploads once and screens
 * reference by sha. Frozen like the rest of n8-p0 (`scanner-plan.md` §4.1). Everything optional here
 * is optional so an older reader or a stored blob without it still parses.
 */

export const SCREEN_ART_KINDS = ['mark', 'poster'] as const;
export const ScreenArtKindSchema = z.enum(SCREEN_ART_KINDS);
export type ScreenArtKind = z.infer<typeof ScreenArtKindSchema>;

const KB = 1024;
const MB = 1024 * KB;

/** Upload and storage limits, per kind. Platform constants, not plan values. */
export const SCREEN_ART_LIMITS = {
  mark: {
    mimeTypes: ['image/png'],
    maxUploadBytes: 256 * KB,
    minSide: 128,
    maxSide: 2048,
    /** Width over height, inclusive. */
    minAspect: 1 / 2,
    maxAspect: 2,
    /** The whole image fits inside this many pixels per side: 2048 x 2048. */
    maxPixels: 2048 * 2048,
    storedMaxSide: 512,
    storedMaxBytes: 64 * KB,
    perOrg: 24,
  },
  poster: {
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maxUploadBytes: 8 * MB,
    /** The long side must reach `minLongSide` and the short side `minShortSide`. */
    minLongSide: 1280,
    minShortSide: 720,
    maxSide: 8192,
    minAspect: 1 / 2.4,
    maxAspect: 2.4,
    maxPixels: 40_000_000,
    storedMaxSide: 2560,
    storedMaxBytes: 1536 * KB,
    perOrg: 30,
  },
} as const;

export { SCREEN_POSTER_CAP };
export const SCREEN_ART_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const ScreenArtMimeSchema = z.enum(SCREEN_ART_MIME_TYPES);

/** The stored form: PNG for marks, WebP for posters. */
export const SCREEN_ART_STORED_MIME_TYPES = ['image/png', 'image/webp'] as const;

export const SCREEN_ART_NAME_MAX = 40;
const ArtNameSchema = PlainLineSchema(SCREEN_ART_NAME_MAX);

/** Poster cover-crop focus, percent from the top left. */
export const FOCUS_DEFAULT = 50;
const FocusAxisSchema = z.number().int().min(0).max(100);
export const ScreenArtFocusSchema = z.strictObject({ x: FocusAxisSchema, y: FocusAxisSchema });
export type ScreenArtFocus = z.infer<typeof ScreenArtFocusSchema>;

/** Error codes the art store returns (messages in `src/shared/copy/screen-art.ts` follow in SA1). */
export const SCREEN_ART_ERROR_CODES = [
  'SCREEN_ART_QUOTA',
  'SCREEN_ART_UNAVAILABLE',
  'SCREEN_ART_UNKNOWN',
  'SCREEN_ART_LIVE_ONLY',
  'SCREEN_ART_BLOCKED',
  'LENGTH_REQUIRED',
] as const;
/** Upload refusals; the names already exist in the image copy. */
export const SCREEN_ART_IMAGE_CODES = [
  'IMAGE_FORMAT',
  'IMAGE_INVALID',
  'IMAGE_NO_ALPHA',
  'IMAGE_ANIMATED',
  'IMAGE_SIZE',
  'IMAGE_ASPECT',
  'IMAGE_BYTES',
] as const;
export const ScreenArtImageCodeSchema = z.enum(SCREEN_ART_IMAGE_CODES);
export type ScreenArtImageCode = z.infer<typeof ScreenArtImageCodeSchema>;
export const ScreenArtErrorCodeSchema = z.enum(SCREEN_ART_ERROR_CODES);
export type ScreenArtErrorCode = z.infer<typeof ScreenArtErrorCodeSchema>;

/**
 * The declared facts of an upload, checked before any bytes are decoded: type, size and pixel
 * dimensions of the kind's input limits. The body itself is raw bytes; a route passes the facts it
 * reads (header, `Content-Length`, image info) through here.
 */
function uploadFactsOf(kind: ScreenArtKind) {
  const limits = SCREEN_ART_LIMITS[kind];
  const mimeTypes = limits.mimeTypes as readonly string[];
  const longMin =
    kind === 'poster' ? SCREEN_ART_LIMITS.poster.minLongSide : SCREEN_ART_LIMITS.mark.minSide;
  const shortMin =
    kind === 'poster' ? SCREEN_ART_LIMITS.poster.minShortSide : SCREEN_ART_LIMITS.mark.minSide;
  const maxPixels = limits.maxPixels;
  const side = z.number().int('IMAGE_INVALID').max(limits.maxSide, 'IMAGE_SIZE');
  return z
    .strictObject({
      contentType: z.string().refine((value) => mimeTypes.includes(value), 'IMAGE_FORMAT'),
      bytes: z.number().int().min(1, 'IMAGE_INVALID').max(limits.maxUploadBytes, 'IMAGE_BYTES'),
      width: side.min(shortMin, 'IMAGE_SIZE'),
      height: side.min(shortMin, 'IMAGE_SIZE'),
    })
    .superRefine((facts, ctx) => {
      const long = Math.max(facts.width, facts.height);
      const aspect = facts.width / facts.height;
      if (long < longMin) ctx.addIssue({ code: 'custom', message: 'IMAGE_SIZE' });
      if (aspect < limits.minAspect || aspect > limits.maxAspect)
        ctx.addIssue({ code: 'custom', message: 'IMAGE_ASPECT' });
      if (facts.width * facts.height > maxPixels)
        ctx.addIssue({ code: 'custom', message: 'IMAGE_SIZE' });
    });
}
export const ScreenArtMarkUploadFactsSchema = uploadFactsOf('mark');
export const ScreenArtPosterUploadFactsSchema = uploadFactsOf('poster');

/** Query of `POST /screen-art/marks`. */
/** A session names the org it acts in; a key of an org uses its own. */
const OrgQuerySchema = IdSchema.optional();
export const ScreenArtMarkUploadQuerySchema = z.strictObject({
  name: ArtNameSchema,
  orgId: OrgQuerySchema,
});
/** An empty `fx` or `fy` is the default, not 0. */
const FocusQuerySchema = z.preprocess(
  (value) => (value === '' || value === undefined ? FOCUS_DEFAULT : value),
  z.coerce.number().int().min(0).max(100),
);
/** Query of `POST /screen-art/posters`: `fx` and `fy` are the focus percent. */
export const ScreenArtPosterUploadQuerySchema = z.strictObject({
  name: ArtNameSchema,
  orgId: OrgQuerySchema,
  fx: FocusQuerySchema,
  fy: FocusQuerySchema,
});
export type ScreenArtPosterUploadQuery = z.infer<typeof ScreenArtPosterUploadQuerySchema>;

export const SCREEN_ART_STATUSES = ['active', 'quarantined'] as const;
export const ScreenArtStatusSchema = z.enum(SCREEN_ART_STATUSES);
export type ScreenArtStatus = z.infer<typeof ScreenArtStatusSchema>;

/** Who added it: a user, or an API key (the Console shows the key's name). */
export const ScreenArtCreatedBySchema = z.strictObject({
  type: z.enum(['user', 'api_key']),
  id: IdSchema,
  keyName: z.string().max(120).optional(),
});

/** Stored art as the Console and API see it. */
const screenArtShape = {
  id: IdSchema,
  kind: ScreenArtKindSchema,
  sha: ScreenShaSchema,
  contentType: z.enum(SCREEN_ART_STORED_MIME_TYPES),
  width: z.number().int().min(1).max(SCREEN_ART_LIMITS.poster.storedMaxSide),
  height: z.number().int().min(1).max(SCREEN_ART_LIMITS.poster.storedMaxSide),
  bytes: z.number().int().min(1).max(SCREEN_ART_LIMITS.poster.storedMaxBytes),
  name: ArtNameSchema,
  focus: ScreenArtFocusSchema,
  status: ScreenArtStatusSchema,
  createdBy: ScreenArtCreatedBySchema,
  createdAt: z.number().int().min(0),
};
/** A mark stays inside the mark's stored bounds, a poster inside the poster's. */
const withinStoredBounds = (
  art: { kind: ScreenArtKind; width: number; height: number; bytes: number },
  ctx: z.RefinementCtx,
) => {
  const limits = SCREEN_ART_LIMITS[art.kind];
  if (art.width > limits.storedMaxSide || art.height > limits.storedMaxSide)
    ctx.addIssue({ code: 'custom', message: 'IMAGE_SIZE' });
  if (art.bytes > limits.storedMaxBytes) ctx.addIssue({ code: 'custom', message: 'IMAGE_BYTES' });
};
export const ScreenArtSchema = z.strictObject(screenArtShape).superRefine(withinStoredBounds);
export type ScreenArt = z.infer<typeof ScreenArtSchema>;

/** The list row: the same fields. */
export const ScreenArtListItemSchema = ScreenArtSchema;
export type ScreenArtListItem = ScreenArt;

export const ScreenArtListQuerySchema = z.strictObject({
  orgId: OrgQuerySchema,
  kind: ScreenArtKindSchema.optional(),
  cursor: z.string().min(1).max(200).optional(),
});
export const ScreenArtListSchema = z.strictObject({
  items: z
    .array(ScreenArtListItemSchema)
    .max(SCREEN_ART_LIMITS.mark.perOrg + SCREEN_ART_LIMITS.poster.perOrg),
  nextCursor: z.string().nullable(),
});
export type ScreenArtList = z.infer<typeof ScreenArtListSchema>;

/** `PATCH /screen-art/{id}`: `focus` applies to posters only. */
export const ScreenArtPatchSchema = z
  .strictObject({ name: ArtNameSchema, focus: ScreenArtFocusSchema })
  .partial()
  .refine((patch) => patch.name !== undefined || patch.focus !== undefined, 'Nothing to change.');
export type ScreenArtPatch = z.infer<typeof ScreenArtPatchSchema>;

/**
 * What a read client parses with: unknown keys from a newer server are dropped, and an odd
 * `createdBy` reads as absent rather than failing the row.
 */
export const ScreenArtReadSchema = z.object({
  ...screenArtShape,
  createdBy: ScreenArtCreatedBySchema.partial().passthrough().optional().catch(undefined),
});
/** A list read: one unreadable item is skipped, not the whole list. */
export const ScreenArtListReadSchema = z.object({
  items: z
    .array(ScreenArtReadSchema.nullable().catch(null))
    .transform((items) => items.filter((item) => item !== null)),
  nextCursor: z.string().nullable().catch(null),
});

/**
 * Two image routes, two principals. The tenant route (`GET /screen-art/{id}/image`, Console preview)
 * is addressed by row id and needs read authority; the device route serves a sha issued to the
 * calling paired device only. They share no parameters.
 */
export const ScreenArtTenantImageParamsSchema = z.strictObject({ id: IdSchema });
/** Params of the quarantine and release routes. */
export const ScreenArtIdParamsSchema = z.strictObject({ id: IdSchema });
export const ScreenArtDeviceImageParamsSchema = z.strictObject({ sha: ScreenShaSchema });

/** Platform takedown (`platform:orgs` with step-up). */
export const SCREEN_ART_QUARANTINE_REASONS = [
  'unlawful',
  'infringing',
  'phishing',
  'abuse',
  'other',
] as const;
export const ScreenArtQuarantineReasonSchema = z.enum(SCREEN_ART_QUARANTINE_REASONS);
export type ScreenArtQuarantineReason = z.infer<typeof ScreenArtQuarantineReasonSchema>;
export const ScreenArtQuarantineSchema = z.strictObject({
  reason: ScreenArtQuarantineReasonSchema,
});
/** Release takes no body. */
export const ScreenArtReleaseSchema = z.strictObject({});
/** Deleting the kept evidence for a quarantined item, by a platform admin: route params, no body. */
export const ScreenArtEvidenceDeleteParamsSchema = z.strictObject({
  id: IdSchema,
  evidenceId: IdSchema,
});
