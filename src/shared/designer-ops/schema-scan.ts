import { z } from 'zod';
import { LIVE_CODE_ANCHORS } from '@/passkit/art/placement.ts';
import { ScanDisplayDocSchema } from '@/passkit/template/scan-display/schema.ts';
import { PassCheckSchema } from '@/shared/contracts/profile-sharing.ts';
import { ROLLING_INTERVALS } from '@/shared/rolling-code.ts';

const ScanActionKindSchema = z.enum(['check_in', 'add', 'take', 'set', 'use_up']);
const Nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();

/** `null` removes the setting, as in the applier. */
const ActionPatchSchema = z.strictObject({
  id: Nullable(z.string()),
  label: Nullable(z.string()),
  kind: Nullable(ScanActionKindSchema),
  input: Nullable(z.string()),
  amount: Nullable(
    z.union([
      z.number(),
      z.strictObject({
        max: z.number(),
        presets: z.array(z.number()).optional(),
        default: z.number().optional(),
      }),
    ]),
  ),
  value: Nullable(z.json()),
  repeat: Nullable(z.enum(['once', 'daily', 'cooldown', 'always'])),
  cooldownMinutes: Nullable(z.number()),
  minRole: Nullable(z.enum(['door', 'desk', 'manager'])),
  confirm: Nullable(z.boolean()),
  confirmAbove: Nullable(z.number()),
  allowAgain: Nullable(z.boolean()),
  rewardLabel: Nullable(z.string()),
  notify: Nullable(z.boolean()),
  allowOnConnected: Nullable(z.boolean()),
});

const WindowPatchSchema = z.strictObject({
  from: Nullable(z.string()),
  until: Nullable(z.string()),
  earlyMinutes: Nullable(z.number()),
  lateMinutes: Nullable(z.number()),
});

const WeeklyHoursSchema = z.partialRecord(
  z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
  z.array(z.string()),
);
const AccessGrantSchema = z.strictObject({
  zone: z.union([z.string(), z.strictObject({ input: z.string() })]),
  hours: WeeklyHoursSchema.optional(),
});
const PlanKind = z.enum(['always', 'timed', 'guest']);

export const ScanSchemas = {
  'profile-checks': z.strictObject({
    op: z.literal('profile-checks'),
    checks: z.array(PassCheckSchema).max(16),
  }),
  'scan-lookup': z.strictObject({ op: z.literal('scan-lookup'), input: z.string() }),
  'scan-rolling': z.strictObject({
    op: z.literal('scan-rolling'),
    interval: z.literal(ROLLING_INTERVALS).nullable(),
  }),
  'live-code': z.strictObject({ op: z.literal('live-code'), anchor: z.enum(LIVE_CODE_ANCHORS) }),
  'scan-display': z.strictObject({ op: z.literal('scan-display'), display: ScanDisplayDocSchema }),
  'scan-enable': z.strictObject({ op: z.literal('scan-enable') }),
  'scan-action-add': z.strictObject({
    op: z.literal('scan-action-add'),
    kind: ScanActionKindSchema,
  }),
  'scan-action-set': z.strictObject({
    op: z.literal('scan-action-set'),
    id: z.string(),
    patch: ActionPatchSchema,
  }),
  'scan-action-kind': z.strictObject({
    op: z.literal('scan-action-kind'),
    id: z.string(),
    kind: ScanActionKindSchema,
  }),
  'scan-action-remove': z.strictObject({ op: z.literal('scan-action-remove'), id: z.string() }),
  'scan-action-move': z.strictObject({
    op: z.literal('scan-action-move'),
    id: z.string(),
    to: z.number().int(),
  }),
  'scan-window': z.strictObject({ op: z.literal('scan-window'), patch: WindowPatchSchema }),
  'scan-flags': z.strictObject({
    op: z.literal('scan-flags'),
    flags: z.array(
      z.strictObject({
        input: z.string(),
        label: z.string(),
        equals: z.array(z.string()).optional(),
        stop: z.boolean().optional(),
      }),
    ),
  }),
  'access-enable': z.strictObject({ op: z.literal('access-enable') }),
  'access-disable': z.strictObject({ op: z.literal('access-disable') }),
  'access-plan-add': z.strictObject({ op: z.literal('access-plan-add') }),
  'access-plan-set': z.strictObject({
    op: z.literal('access-plan-set'),
    id: z.string(),
    patch: z.strictObject({
      label: z.string().optional(),
      hours: WeeklyHoursSchema.nullable().optional(),
      zones: z.array(AccessGrantSchema).optional(),
      visits: z.number().nullable().optional(),
      days: z.number().nullable().optional(),
    }),
  }),
  'access-plan-kind': z.strictObject({
    op: z.literal('access-plan-kind'),
    id: z.string(),
    kind: PlanKind,
  }),
  'access-plan-remove': z.strictObject({ op: z.literal('access-plan-remove'), id: z.string() }),
  'access-plan-move': z.strictObject({
    op: z.literal('access-plan-move'),
    id: z.string(),
    to: z.number().int(),
  }),
  'access-rules': z.strictObject({
    op: z.literal('access-rules'),
    rules: z
      .strictObject({
        visitGapMinutes: z.number().optional(),
        reentryMinutes: z.number().nullable().optional(),
      })
      .optional(),
  }),
  'access-suspend': z.strictObject({
    op: z.literal('access-suspend'),
    suspend: z.strictObject({ input: z.string(), equals: z.array(z.string()) }).optional(),
  }),
} as const;
