import { z } from 'zod';
import { OrgIdSchema, TimestampSchema } from './common.ts';

export const AI_UNAVAILABLE_REASONS = [
  'no_key',
  'platform_off',
  'budget_paused',
  'org_off',
] as const;

export const AssistantStatusQuerySchema = z.object({ orgId: OrgIdSchema.optional() });

export const AssistantStatusSchema = z.object({
  available: z.boolean(),
  /** Why it is unavailable; null when it is available. */
  reason: z.enum(AI_UNAVAILABLE_REASONS).nullable(),
  credits: z.object({
    used: z.number().int().nonnegative(),
    /** The plan's monthly allowance; null when the plan has no row for it. */
    limit: z.number().int().nonnegative().nullable(),
    /** When the org's current period ends (ms), in the org's time zone. */
    resetsAt: TimestampSchema,
    timeZone: z.string(),
  }),
  /** The next self-serve plan up when it grants more `ai.credits` than the current one; null on the top plan, Enterprise and off-ladder plans. */
  nextPlan: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** The platform budget is spent. */
  paused: z.boolean(),
  /** Org banner: the platform budget is at 80% or more, or the org has no credits left. */
  banner: z.enum(['budget_low', 'credits_out']).nullable(),
});
export type AssistantStatus = z.infer<typeof AssistantStatusSchema>;

export const AssistantTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new') }),
  z.object({ kind: z.literal('template'), id: z.string().min(1).max(100) }),
  /** A Test pass: the run proposes changes to its input. A Live pass is not found. */
  z.object({ kind: z.literal('pass'), id: z.string().min(1).max(100) }),
]);

export const StartRunSchema = z.object({
  orgId: OrgIdSchema.optional(),
  target: AssistantTargetSchema,
  /** Continues a thread of the caller's own. */
  threadId: z.string().min(1).max(100).optional(),
  message: z.string().trim().min(1).max(4000),
  /** Images the member added to the run: at most two. */
  imageAssetIds: z.array(z.string().min(1).max(100)).max(2).optional(),
});
export type StartRun = z.infer<typeof StartRunSchema>;

export const UploadImageSchema = z.object({
  orgId: OrgIdSchema.optional(),
  /** A PNG, base64, at most 2 MB. */
  data: z.string().min(1).max(3_000_000),
});
export const UploadImageResponseSchema = z.object({
  /** Pass it in `imageAssetIds` when starting a run. */
  id: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  size: z.number().int(),
});

export const StartRunResponseSchema = z.object({
  runId: z.string(),
  operationId: z.string(),
});

export const RUN_STATUSES = [
  'queued',
  'running',
  'done',
  'proposal',
  'question',
  'cancelled',
  'capped',
  'refused',
  'upstream_error',
  'failed',
  'killed',
  'crashed',
] as const;

export const RunIdParamSchema = z.object({ id: z.string().min(1).max(100) });
export const ThreadIdParamSchema = RunIdParamSchema;
export const DeleteThreadResponseSchema = z.object({ ok: z.literal(true) });

export const AssistantRunSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  kind: z.enum(['create', 'modify']),
  status: z.enum(RUN_STATUSES),
  operationId: z.string().nullable(),
  phase: z.enum(['reading', 'choosing', 'drafting', 'checking', 'making', 'ready']).nullable(),
  phaseDetail: z.string().nullable(),
  /** The model's latest short sentence, plain text. */
  interim: z.string().nullable(),
  credits: z.object({ reserved: z.number().int(), charged: z.number().int() }),
  /**
   * A modify run's proposal. A template's: the version it was made on and the ops it would save. A Test pass's:
   * the revision it was made on and the input fields it would change, each with its value now and after.
   */
  proposal: z
    .object({
      kind: z.enum(['template', 'pass']),
      /** Template proposal. */
      templateId: z.string().optional(),
      baseVersion: z.string().optional(),
      ops: z.array(z.record(z.string(), z.unknown())).optional(),
      /** Pass proposal. */
      passId: z.string().optional(),
      baseRevision: z.number().int().optional(),
      changes: z
        .array(z.object({ field: z.string(), before: z.unknown(), after: z.unknown() }))
        .optional(),
    })
    .nullable(),
  /** A `question` run's links the member did not write; replying with them confirms them. */
  links: z.array(z.string()),
  /** The template a finished create run made. */
  resultTemplateId: z.string().nullable(),
  /** What a finished create made; the release and pass are null when the member could not make them. */
  result: z
    .object({
      templateId: z.string(),
      testReleaseId: z.string().nullable(),
      testPassId: z.string().nullable(),
    })
    .nullable(),
  /** The current valid draft as the pass-view data PassCard renders; absent before Drafting has one. */
  preview: z.record(z.string(), z.unknown()).nullable(),
  /** Short label/value rows for the result card, built from the draft; null until the run is done. */
  summary: z.array(z.object({ label: z.string(), value: z.string() })).nullable(),
  startedAt: TimestampSchema,
  endedAt: TimestampSchema.nullable(),
});
type RunWire = z.infer<typeof AssistantRunSchema>;
export type AssistantProposal =
  | { kind: 'template'; templateId: string; baseVersion: string; ops: Record<string, unknown>[] }
  | {
      kind: 'pass';
      passId: string;
      baseRevision: number;
      changes: { field: string; before?: unknown; after?: unknown }[];
    };
export type AssistantRun = Omit<RunWire, 'proposal'> & { proposal: AssistantProposal | null };

/** A template proposal saves a version; a pass proposal moves the pass to a new revision. */
export const ApplyRunResponseSchema = z.object({
  templateId: z.string().optional(),
  version: z.string().optional(),
  passId: z.string().optional(),
  revision: z.number().int().optional(),
});

export const AssistantThreadSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  targetKind: z.enum(['new', 'template', 'pass']),
  targetId: z.string().nullable(),
  resultTemplateId: z.string().nullable(),
  createdAt: TimestampSchema,
  lastActivityAt: TimestampSchema,
  runs: z.array(z.object({ id: z.string(), status: z.enum(RUN_STATUSES) })),
  messages: z.array(
    z.object({ runId: z.string(), role: z.enum(['user', 'assistant']), text: z.string() }),
  ),
});
export type AssistantThread = z.infer<typeof AssistantThreadSchema>;
export type ApplyRunResponse =
  | { templateId: string; version: string }
  | { passId: string; revision: number };
export const AI_BUDGET_THRESHOLDS = [50, 80, 95, 100] as const;

export const AssistantBudgetSchema = z.object({
  /** Platform month (`YYYY-MM`) the figures cover. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  /** Spend plus open reservations, in USD. */
  spentUsd: z.number().nonnegative(),
  budgetUsd: z.number().nonnegative(),
  /** Thresholds already fired this month. */
  thresholds: z.array(z.union([z.literal(50), z.literal(80), z.literal(95), z.literal(100)])),
  /** `ai.enabled` is false. */
  killed: z.boolean(),
  paused: z.boolean(),
  /** Top orgs by spend this month (at most 10), highest first. */
  topOrgs: z.array(
    z.object({
      orgId: z.string(),
      name: z.string(),
      credits: z.number().int().nonnegative(),
      usd: z.number().nonnegative(),
    }),
  ),
  /** Spend per day of the month, in the platform zone America/Los_Angeles, oldest first. */
  daily: z.array(z.object({ day: z.string(), usd: z.number().nonnegative() })),
  /** Month-end spend, a straight line from the month to date (spent so far / days elapsed x days in month). */
  forecastUsd: z.number().nonnegative(),
  runs: z.number().int().nonnegative(),
  credits: z.number().int().nonnegative(),
  /** Who switched the assistant off and when; null while it is on or when no audit row names it. */
  turnedOff: z.object({ by: z.string().nullable(), at: TimestampSchema }).nullable(),
});
export type AssistantBudget = z.infer<typeof AssistantBudgetSchema>;

export const TemplateIdParamSchema = z.object({ id: z.string().min(1).max(100) });

/**
 * `GET /assistant/templates/{id}/history`: what the assistant did to a template's versions. A client joins it
 * to the versions list by `version`. Only versions an assistant run saved, and the head when it was moved back
 * to an older version, are listed. Run ids and prompts come from the run's draft and thread text, which are
 * purged after 30 days: a version older than that is no longer listed, though its template version stays.
 */
export const AssistantTemplateHistorySchema = z.object({
  headVersion: z.string().nullable(),
  versions: z.array(
    z.object({
      version: z.string(),
      /** The run that saved this version; null for a restored head no run made, and for another member's run unless the caller manages the org. */
      runId: z.string().nullable(),
      /** The run's first member message; null when the thread text was purged. */
      prompt: z.string().nullable(),
      /** Credits the run was charged; null for another member's run unless the caller manages the org. */
      credits: z.number().int().nonnegative().nullable(),
      /** The head was moved back onto this older version (a restore). */
      restored: z.boolean(),
      appliedAt: TimestampSchema.nullable(),
    }),
  ),
});
export type AssistantTemplateHistory = z.infer<typeof AssistantTemplateHistorySchema>;
