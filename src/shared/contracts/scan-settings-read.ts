import { z } from 'zod';
import { JsonSchema, PlainLineSchema } from './common.ts';
import { ScanOutcomeSchema } from './scan.ts';
import { ScanCustomerViewReadSchema } from './scan-customer.ts';
import { KioskViewSchema } from './scan-kiosk.ts';
import { ScreenShaSchema } from './scan-screen.ts';
import {
  EFFECTIVE_RULES,
  GroupKeySchema,
  LevelSchema,
  ScreenKindSchema,
  ScreenPresetIdSchema,
  ScreenResolutionSchema,
  SettingsGateSchema,
  SheetLevelSchema,
  SourceSchema,
} from './scan-settings-base.ts';
import { galleryIds, ScreenGallerySchema } from './scan-settings-presets.ts';
import type { GroupSpec } from './scan-settings-spec.ts';

/**
 * What the Console parses responses with, so a newer Worker never blanks a cached sheet: unknown
 * keys are stripped, an unknown source, rule or warning code reads as `unknown`, an unknown hidden
 * reason as `capability`, and a group, line, field, preset or tile it cannot read is dropped.
 * There is no fixed tile count on read.
 */

/** Parses each entry on its own and keeps the ones that read; a non-array reads as empty. */
const each = <T extends z.ZodType>(item: T) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.flatMap((entry) => {
        const read = item.safeParse(entry);
        return read.success ? [read.data as z.output<T>] : [];
      }),
    );

const unknownOr = <T extends z.ZodType>(schema: T) =>
  z.union([schema, z.literal('unknown')]).catch('unknown');
const source = unknownOr(SourceSchema);

const LineReadSchema = z.object({
  label: PlainLineSchema(40),
  value: PlainLineSchema(120),
  sources: each(source),
  rule: unknownOr(z.enum(EFFECTIVE_RULES)),
});

const FieldReadSchema = z.object({
  key: GroupKeySchema,
  source,
  value: JsonSchema.catch(null),
  template: z
    .object({ name: PlainLineSchema(60) })
    .optional()
    .catch(undefined),
});

export const SettingsGroupViewReadSchema = z.object({
  key: GroupKeySchema,
  source,
  value: JsonSchema.catch(null),
  parentValue: JsonSchema.catch(null),
  parentSource: source,
  levels: each(LevelSchema),
  gate: z.object(SettingsGateSchema.shape).optional().catch(undefined),
  hidden: z.literal('capability').optional().catch('capability'),
  effective: each(LineReadSchema).optional(),
  warning: z
    .object({ code: unknownOr(z.literal('resolve_fallback')), from: source })
    .optional()
    .catch(undefined),
  fields: each(FieldReadSchema).optional(),
});
export type SettingsGroupViewRead = z.infer<typeof SettingsGroupViewReadSchema>;

const PresetViewReadSchema = z.object({
  gallery: ScreenGallerySchema,
  id: ScreenPresetIdSchema,
  source,
  edited: z.boolean().catch(false),
  auto: ScreenResolutionSchema.extend({ resolved: ScreenPresetIdSchema })
    .optional()
    .catch(undefined),
});

export const SettingsViewReadSchema = z
  .object({
    kind: ScreenKindSchema,
    level: SheetLevelSchema,
    revision: z.number().int().nonnegative(),
    presets: each(PresetViewReadSchema),
    groups: each(SettingsGroupViewReadSchema),
  })
  .transform((view) => ({
    ...view,
    presets: view.presets.filter((p) => galleryIds(view.kind, p.gallery)?.includes(p.id)),
  }))
  .meta({
    // The OpenAPI generator cannot describe `.catch`; `SettingsViewSchema` documents each field.
    type: 'object',
    description: 'Same fields as the settings view. What a client cannot read is dropped.',
  });
export type SettingsViewRead = z.infer<typeof SettingsViewReadSchema>;

/** Drops groups the client has no spec for, so a sheet renders only what it knows how to edit. */
export const knownGroups = <G extends { key: string }>(
  groups: readonly G[],
  specs: readonly GroupSpec[],
) => {
  const keys = new Set(specs.map((spec) => spec.key));
  return groups.filter((group) => keys.has(group.key));
};

const PresetReadSchema = z.object({
  id: ScreenPresetIdSchema,
  kind: ScreenKindSchema,
  gallery: ScreenGallerySchema,
  replaces: each(GroupKeySchema),
  semantics: unknownOr(z.enum(['live', 'stamped'])),
});

export const ScreenPresetListReadSchema = z
  .object({ kind: ScreenKindSchema, gallery: ScreenGallerySchema, items: each(PresetReadSchema) })
  .transform((list) => {
    const ids = galleryIds(list.kind, list.gallery) ?? [];
    const items = list.items.filter(
      (item) => item.kind === list.kind && item.gallery === list.gallery && ids.includes(item.id),
    );
    return { ...list, items };
  })
  .meta({
    type: 'object',
    description: 'Same fields as the preset list. Unknown presets are dropped.',
  });
export type ScreenPresetListRead = z.infer<typeof ScreenPresetListReadSchema>;

const marks = each(ScreenShaSchema);
const resolution = ScreenResolutionSchema.nullable().catch(null);
const staffRead = <K extends 'scanner' | 'operator'>(kind: K) =>
  z.object({
    kind: z.literal(kind),
    view: ScanOutcomeSchema.nullable().catch(null),
    marks,
    resolution,
  });

export const ScreenPreviewReadSchema = z
  .discriminatedUnion('kind', [
    staffRead('scanner'),
    staffRead('operator'),
    z.object({ kind: z.literal('customer'), view: ScanCustomerViewReadSchema, marks, resolution }),
    /** An unreadable kiosk view reads as null: the pane shows the client-only state. */
    z.object({
      kind: z.literal('kiosk'),
      view: KioskViewSchema.nullable().catch(null),
      marks,
      resolution,
    }),
  ])
  .meta({
    type: 'object',
    description: 'Same fields as the preview. What a client cannot read is dropped.',
  });
export type ScreenPreviewRead = z.infer<typeof ScreenPreviewReadSchema>;
