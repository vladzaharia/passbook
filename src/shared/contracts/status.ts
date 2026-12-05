import { z } from 'zod';
import { CursorQuerySchema, IdSchema, pageOf, TimestampSchema } from './common.ts';

/** Honest vocabulary, sorted by severity in the UI. */
export const ComponentStateSchema = z.enum([
  'failing',
  'degraded',
  'not_configured',
  'configured',
  /** An optional feature with nothing using it. Neutral, not a problem. */
  'not_in_use',
  'verified',
]);

export const ComponentStatusSchema = z.object({
  id: z.string(),
  kind: z.enum([
    'database',
    'storage',
    'queue',
    'workflow',
    'identity',
    'email',
    'oidc',
    'connection',
    'cron',
    'build',
  ]),
  label: z.string(),
  state: ComponentStateSchema,
  detail: z.string().nullable(),
  checkedAt: TimestampSchema,
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});
export const StatusResponseSchema = z.object({
  overall: ComponentStateSchema,
  build: z.object({
    id: z.string().nullable(),
    tag: z.string().nullable(),
    timestamp: z.string().nullable(),
  }),
  components: z.array(ComponentStatusSchema),
});
/** `fresh=1` skips the short status cache (Recheck). */
export const StatusQuerySchema = z.object({ fresh: z.enum(['0', '1']).optional() });
export const HealthResponseSchema = z.object({ ok: z.literal(true) });

export const WorkflowRunSchema = z.object({
  instanceId: z.string(),
  kind: z.enum(['template_import', 'bulk_reissue', 'connection_sync', 'broadcast', 'pass_import']),
  orgId: z.string().nullable(),
  targetId: z.string().nullable(),
  status: z.enum(['queued', 'running', 'complete', 'errored', 'terminated']),
  startedAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
  errorCode: z.string().nullable(),
});
export const WorkflowRunListSchema = pageOf(WorkflowRunSchema);

/** What the public page shows of a component: a name and one of three states. Nothing about any organization. */
export const PublicStateSchema = z.enum(['operational', 'degraded', 'outage', 'off']);
export const PublicComponentIdSchema = z.enum([
  'api',
  'apple_push',
  'email',
  'webhooks',
  'google',
  'samsung',
]);
/** The components a note can name: the public six, plus the door scanner. */
export const IncidentComponentSchema = z.enum([...PublicComponentIdSchema.options, 'scanning']);
export const IncidentStatusSchema = z.enum([
  'investigating',
  'identified',
  'monitoring',
  'resolved',
]);
export const IncidentImpactSchema = z.enum(['notice', 'degraded', 'outage']);
const BodySchema = z.string().trim().min(1).max(600);
export const IncidentUpdateSchema = z.object({
  id: IdSchema,
  status: IncidentStatusSchema,
  impact: IncidentImpactSchema,
  body: z.string(),
  postedAt: TimestampSchema,
  editedAt: TimestampSchema.nullable(),
});
/** Public and org views share this core. No audience, target, author or org field, by construction. */
export const PublicIncidentSchema = z.object({
  id: IdSchema,
  title: z.string(),
  /** The latest update's text, kept for readers of the earlier JSON. */
  note: z.string(),
  component: IncidentComponentSchema.nullable(),
  impact: IncidentImpactSchema,
  status: IncidentStatusSchema,
  startedAt: TimestampSchema,
  updatedAt: TimestampSchema,
  resolvedAt: TimestampSchema.nullable(),
  titleEditedAt: TimestampSchema.nullable(),
  /** Newest first. */
  updates: z.array(IncidentUpdateSchema).max(20),
});
export const AdminIncidentSchema = PublicIncidentSchema.extend({
  audience: z.enum(['all', 'orgs']),
  orgs: z.array(z.object({ id: IdSchema, name: z.string() })),
  withdrawnAt: TimestampSchema.nullable(),
  updates: z
    .array(
      IncidentUpdateSchema.extend({
        postedBy: z.string().nullable(),
        /** The author's name as an audit row shows it. Null for a removed author or a name that looks like an address or token. */
        postedByLabel: z.string().nullable(),
      }),
    )
    .max(51),
});
export const IncidentAudienceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('orgs'), orgIds: z.array(IdSchema).min(1).max(50) }),
]);
/** A platform admin opens a note. Without an audience it is platform-wide, as before. */
export const OpenIncidentSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** The first update's text. */
  note: BodySchema,
  component: IncidentComponentSchema.nullable().default(null),
  impact: IncidentImpactSchema,
  status: IncidentStatusSchema.exclude(['resolved']).default('investigating'),
  audience: IncidentAudienceSchema.default({ kind: 'all' }),
});
export const PostIncidentUpdateSchema = z.object({
  status: IncidentStatusSchema,
  /** Default: the note's current impact. */
  impact: IncidentImpactSchema.optional(),
  body: BodySchema,
});
export const ResolveIncidentSchema = z.object({ body: BodySchema.optional() });
export const EditIncidentSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    orgIds: z.array(IdSchema).min(1).max(50).optional(),
  })
  .refine((v) => v.title !== undefined || v.orgIds !== undefined, 'Change the title or the orgs.');
export const EditIncidentUpdateSchema = z.object({ body: BodySchema });
export const IncidentUpdateParamSchema = z.object({ id: IdSchema, updateId: IdSchema });
export const IncidentListSchema = pageOf(AdminIncidentSchema);
/** Every incident ever opened: open first, then newest. `component=all` is the whole service; `state=closed` is resolved or withdrawn. */
export const IncidentListQuerySchema = CursorQuerySchema.extend({
  state: z.enum(['open', 'closed', 'resolved', 'withdrawn']).optional(),
  impact: IncidentImpactSchema.optional(),
  component: z.enum([...IncidentComponentSchema.options, 'all']).optional(),
  audience: z.enum(['all', 'orgs']).optional(),
  /** Matches the title. An empty value counts as absent. */
  q: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => v || undefined),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
export const PublicStatusSchema = z.object({
  overall: z.enum(['operational', 'degraded', 'outage']),
  components: z.array(
    z.object({ id: PublicComponentIdSchema, label: z.string(), state: PublicStateSchema }),
  ),
  incidents: z.array(PublicIncidentSchema),
  checkedAt: TimestampSchema,
});
export type PublicStatus = z.infer<typeof PublicStatusSchema>;

/** What an organization sees: the public core, plus who it is for and whether this person closed it. */
export const OrgNoticeSchema = PublicIncidentSchema.extend({
  /** `org` is a note aimed at this organization. The view never says which others share it. */
  audience: z.enum(['platform', 'org']),
  dismissed: z.boolean(),
  dismissible: z.boolean(),
});
/** Every open note this organization may read; no cursor, the list is short. */
export const OrgNoticeListSchema = z.object({ items: z.array(OrgNoticeSchema).max(100) });
export const OrgNoticesParamSchema = z.strictObject({ id: IdSchema });
export const OrgNoticeParamSchema = z.strictObject({ id: IdSchema, noticeId: IdSchema });
export const DismissNoticeSchema = z.object({ updateId: IdSchema });
/** The scanner's view: the latest update only. */
export const ScanNoticeSchema = z.object({
  id: IdSchema,
  title: z.string(),
  body: z.string(),
  status: IncidentStatusSchema,
  impact: IncidentImpactSchema,
  updatedAt: TimestampSchema,
});
/** A note affects scanning on `scanning` at any impact, or on the whole service or `api` at degraded or outage. */
export const SCANNER_NOTICE_RULE = {
  anyImpact: ['scanning'],
  seriousOnly: [null, 'api'],
} as const;
