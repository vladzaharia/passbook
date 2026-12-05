import { z } from 'zod';
import type { PassView } from '../pass-view/types.ts';
import { IdSchema, ModeSchema } from './common.ts';
import { ADMITS_TEMPLATE_CAP } from './scanners.ts';

/**
 * `GET /scan/accepted-passes`: the templates this session accepts and the forms each comes in, drawn
 * from the template's own sample data. Never a holder, never a live code. Staff devices only (Test and
 * Live); customer screens, monitors, kiosks and console sessions are refused. Consumers: the handheld
 * and tablet Accepted passes sheet, and the Desk wallet stack (SK13, SK14).
 */

export const AcceptedPrintKindSchema = z.enum(['card', 'paper']);
export type AcceptedPrintKind = z.infer<typeof AcceptedPrintKindSchema>;

/** A print design the template has: the registry design id and the size it prints at. */
export const AcceptedPrintSchema = z.strictObject({
  kind: AcceptedPrintKindSchema,
  designId: z.string().min(1).max(100),
  size: z.string().min(1).max(40),
});

export const AcceptedColorsSchema = z.strictObject({
  background: z.string(),
  foreground: z.string(),
  label: z.string(),
});

export const AcceptedTemplateSchema = z.strictObject({
  id: IdSchema,
  name: z.string(),
  style: z.string(),
  colors: AcceptedColorsSchema,
  /** A pass-view of the sample pass, for the existing PassCard; its image URLs sit under `assetBase`. */
  view: z.record(z.string(), z.unknown()).transform((v) => v as unknown as PassView),
  /** The device route that serves the view's images, with no trailing name. */
  assetBase: z.string(),
  /** Card and Paper appear only when the template has that print design. */
  prints: z.array(AcceptedPrintSchema).max(2),
});
export type AcceptedTemplate = z.infer<typeof AcceptedTemplateSchema>;

export const AcceptedPassesSchema = z.strictObject({
  mode: ModeSchema,
  templates: z.array(AcceptedTemplateSchema).max(ADMITS_TEMPLATE_CAP),
});
export type AcceptedPasses = z.infer<typeof AcceptedPassesSchema>;
