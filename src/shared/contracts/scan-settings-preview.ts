import { z } from 'zod';
import { JsonSchema, PlainLineSchema, withinJsonDepth } from './common.ts';
import { ScanOutcomeSchema } from './scan.ts';
import { ScanAdminScopeSchema } from './scan-base.ts';
import { ScanCustomerViewSchema } from './scan-customer.ts';
import { CustomerDisplaySettingsSchema } from './scan-customer-display.ts';
import { KioskViewSchema } from './scan-kiosk.ts';
import { ScreenShaSchema } from './scan-screen.ts';
import {
  GroupKeySchema,
  refineSettingsAt,
  type ScreenKind,
  ScreenResolutionSchema,
  settingsAtShape,
} from './scan-settings-base.ts';

/** Preview states per kind: the pane's tabs. */
export const STAFF_PREVIEW_STATES = ['ready', 'ok', 'heads_up', 'refused', 'lookup'] as const;
/** What the guest-screen preview draws: one verdict slot, or the idle (`ready`) and review bodies. */
export const CUSTOMER_PREVIEW_STATES = [
  'in',
  'out',
  'value',
  'hold',
  'desk',
  'ready',
  'review',
] as const;
/** @deprecated The S1b name for `CUSTOMER_PREVIEW_STATES`; removed once #1374 imports the new name. */
export const PREVIEW_STATES = CUSTOMER_PREVIEW_STATES;
export const KIOSK_PREVIEW_STATES = [
  'attract',
  'checking',
  'welcome',
  'see_desk',
  'find_me',
  'walk_in',
  'help',
  'paused',
  'closed',
  'locked',
  'offline',
] as const;

/** Index into the draft's `verdict.routes` (at most 8): the sample renders as if that rule matched. */
const RouteRuleSchema = z.number().int().min(0).max(7);

/**
 * @deprecated S1b's `POST /scan/devices/{id}/customer-display/preview`, kept one deploy. Removed
 * when that route moves to `ScreenPreviewRequestSchema` (design order step 5). C1 owns the shape;
 * #1374 imports it. The sample is fixed data: no name, template or zone ids.
 */
export const CustomerDisplayPreviewRequestSchema = z.strictObject({
  /** The console's organization: a device token is refused, so the admin scope is the only one. */
  scope: ScanAdminScopeSchema,
  settings: CustomerDisplaySettingsSchema,
  sample: z.strictObject({
    state: z.enum(CUSTOMER_PREVIEW_STATES),
    rule: RouteRuleSchema.optional(),
    until: PlainLineSchema(24).optional(),
    partial: z.literal(true).optional(),
  }),
});
export type CustomerDisplayPreviewRequest = z.infer<typeof CustomerDisplayPreviewRequestSchema>;

/** The view the device would be sent, and the mask shas its `ScreenInfo.marks` would list. */
export const CustomerDisplayPreviewSchema = z.strictObject({
  view: ScanCustomerViewSchema,
  marks: z.array(ScreenShaSchema).max(4),
});
export type CustomerDisplayPreview = z.infer<typeof CustomerDisplayPreviewSchema>;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** True when any string or key in a JSON value holds a UUID. Iterative, like `withinJsonDepth`. */
export const carriesUuid = (value: unknown): boolean => {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string' && UUID.test(v)) return true;
    if (v !== null && typeof v === 'object')
      for (const [key, child] of Object.entries(v)) {
        if (UUID.test(key)) return true;
        stack.push(child);
      }
  }
  return false;
};

const draft = z
  .strictObject({ groups: z.record(GroupKeySchema, JsonSchema) })
  .superRefine((d, ctx) => withinJsonDepth(d.groups, ctx));
const at = z.strictObject(settingsAtShape);

const requestOf = <K extends ScreenKind, S extends z.ZodType>(kind: K, sample: S) =>
  z
    .strictObject({
      scope: ScanAdminScopeSchema,
      kind: z.literal(kind),
      at,
      draft,
      sample,
    })
    .superRefine((req, ctx) => refineSettingsAt({ kind, ...req.at }, ctx, ['at']));

const stateOnly = <S extends readonly [string, ...string[]]>(states: S) =>
  z.strictObject({ state: z.enum(states) });

const kioskRequest = requestOf('kiosk', stateOnly(KIOSK_PREVIEW_STATES)).superRefine((req, ctx) => {
  if (carriesUuid(req.draft))
    ctx.addIssue({ code: 'custom', path: ['draft'], message: 'A kiosk preview takes no ids.' });
});

/**
 * `POST /screen-preview`: a draft over `SCREEN_SAMPLE` at a level (the same level rule as the
 * read). Handlers render the fixed sample only: no live template, holder or pass, nothing written.
 */
export const ScreenPreviewRequestSchema = z.discriminatedUnion('kind', [
  requestOf('scanner', stateOnly(STAFF_PREVIEW_STATES)),
  requestOf('operator', stateOnly(STAFF_PREVIEW_STATES)),
  requestOf(
    'customer',
    z.strictObject({
      state: z.enum(CUSTOMER_PREVIEW_STATES),
      rule: RouteRuleSchema.optional(),
      partial: z.literal(true).optional(),
    }),
  ),
  kioskRequest,
]);
export type ScreenPreviewRequest = z.infer<typeof ScreenPreviewRequestSchema>;

const marks = z.array(ScreenShaSchema).max(4);
/** The reported screen for the "Auto · now" readout; null before the device has reported one. */
const resolution = ScreenResolutionSchema.nullable();
/** Staff kinds: the outcome card, or null on Ready and Look-up. */
const staffPreview = <K extends 'scanner' | 'operator'>(kind: K) =>
  z.strictObject({ kind: z.literal(kind), view: ScanOutcomeSchema.nullable(), marks, resolution });

export const ScreenPreviewSchema = z.discriminatedUnion('kind', [
  staffPreview('scanner'),
  staffPreview('operator'),
  z.strictObject({ kind: z.literal('customer'), view: ScanCustomerViewSchema, marks, resolution }),
  /** Null on the client-only states (attract, checking, find me, walk-in, help, offline). */
  z.strictObject({ kind: z.literal('kiosk'), view: KioskViewSchema.nullable(), marks, resolution }),
]);
export type ScreenPreview = z.infer<typeof ScreenPreviewSchema>;
