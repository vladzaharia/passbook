import { z } from 'zod';
import {
  ARRANGEMENT_KEYS,
  DEVICE_KINDS,
  type DisplayRole,
  REGION_REASONS,
  ROLES,
  type SecondaryRole,
} from '../scan-arrangements.ts';

/**
 * Display arrangements (native-apps design §9): the regions a staff device exposes, the role each
 * takes, and the bridge messages of the `displays` feature. Presets live as data in
 * `scan-arrangements.ts`; nothing here lists them by hand.
 */
export const DISPLAYS_FEATURE = 'displays';

const roleKeys = Object.keys(ROLES) as DisplayRole[];
const secondaryRoles = roleKeys.filter((r) => !ROLES[r].interactive) as SecondaryRole[];

/** Any role. `auto` (the width rule) is meaningful on `main` only. */
export const DisplayRoleSchema = z.enum(roleKeys as [DisplayRole, ...DisplayRole[]]);
/** Roles a secondary display (`outer`, `external`) takes in v1: none accepts input. */
export const SecondaryRoleSchema = z.enum(secondaryRoles as [SecondaryRole, ...SecondaryRole[]]);
export const DeviceKindSchema = z.enum(DEVICE_KINDS);
export const RegionIdSchema = z.enum(['main', 'outer', 'external']);
export const SecondaryRegionIdSchema = z.enum(['outer', 'external']);
export const RegionKindSchema = z.enum(['inner', 'cover', 'external', 'presentation', 'rearArea']);
export const RegionReasonSchema = z.enum(REGION_REASONS);

/** Preset keys a write accepts. Reads use `ArrangementKeyReadSchema` so a newer server's key still parses. */
export const ArrangementKeySchema = z.enum(ARRANGEMENT_KEYS);
export const ArrangementKeyReadSchema = z.string().min(1).max(40);
export const ArrangementSourceSchema = z.enum(['device', 'admin', 'setup', 'auto']);

export const DisplayRegionSchema = z.object({
  id: RegionIdSchema,
  kind: RegionKindSchema,
  /** CSS px. */
  width: z.number().min(0).max(32768),
  height: z.number().min(0).max(32768),
  available: z.boolean(),
  reason: RegionReasonSchema.optional(),
});
export type DisplayRegion = z.infer<typeof DisplayRegionSchema>;

/**
 * App to web, after `ready` and on change. Panes come from `layout`. `deviceKind` is the shell's call:
 * a phone with a cover display reports `foldable`.
 */
export const DisplaysEventSchema = z.object({
  event: z.literal('displays'),
  deviceKind: DeviceKindSchema,
  regions: z.array(DisplayRegionSchema).max(3),
});
export const DISPLAY_ERROR_CODES = [
  'UNSUPPORTED_ROLE',
  'REGION_UNAVAILABLE',
  'UNSUPPORTED',
] as const;
export const DisplayErrorCodeSchema = z.enum(DISPLAY_ERROR_CODES);
export const DisplaysResultEventSchema = z.object({
  event: z.literal('displaysResult'),
  id: z.string().min(1).max(100),
  ok: z.boolean(),
  code: DisplayErrorCodeSchema.optional(),
});

/** Web to app. Only read-only roles are expressible; the shell still answers `UNSUPPORTED_ROLE` to anything else. */
export const AssignDisplaysOpSchema = z.object({
  op: z.literal('assignDisplays'),
  id: z.string().min(1).max(100),
  assign: z.strictObject({
    outer: SecondaryRoleSchema.optional(),
    external: SecondaryRoleSchema.optional(),
  }),
});
export const DISPLAY_POST_MAX_BYTES = 8192;
const postBytes = (m: unknown) => new TextEncoder().encode(JSON.stringify(m) ?? '').length;
export const DisplayPostOpSchema = z.object({
  op: z.literal('displayPost'),
  region: SecondaryRegionIdSchema,
  /** JSON, at most 8 KB serialized; relayed verbatim to the secondary page. */
  message: z
    .unknown()
    .refine(
      (m) => m !== undefined && postBytes(m) <= DISPLAY_POST_MAX_BYTES,
      'message missing or too large',
    ),
});
export const DisplayOpSchema = z.discriminatedUnion('op', [
  AssignDisplaysOpSchema,
  DisplayPostOpSchema,
]);
export const DisplayEventSchema = z.discriminatedUnion('event', [
  DisplaysEventSchema,
  DisplaysResultEventSchema,
]);
export type DisplayOp = z.infer<typeof DisplayOpSchema>;
export type DisplayEvent = z.infer<typeof DisplayEventSchema>;

/** What a device report carries: kinds and sizes only. */
export const ReportedDisplaySchema = DisplayRegionSchema.pick({
  id: true,
  kind: true,
  width: true,
  height: true,
});
export const ReportedArrangementSchema = z.strictObject({
  key: ArrangementKeyReadSchema,
  source: ArrangementSourceSchema,
});
