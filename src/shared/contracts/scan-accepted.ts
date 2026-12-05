import { z } from 'zod';
import type { PaperContent } from '../../passkit/template/paper-content-static.ts';
import type { PaperDesign } from '../../passkit/template/paper-schema.ts';
import type { PassJson } from '../../passkit/types.ts';
import type { PassView } from '../pass-view/types.ts';
import { IdSchema, ModeSchema } from './common.ts';
import { BrandMarkSchema } from './orgs.ts';
import { ADMITS_TEMPLATE_CAP } from './scanners.ts';

/**
 * `GET /scan/accepted-passes`: the templates this session accepts, drawn from each template's own
 * sample data, in the shape the Accepted passes sheet feeds its five forms (SK13 `FormsData`): the
 * server builds `passJson`, `view` and the Card and Paper tickets, so the device only draws.
 *
 * Never a holder and never a live code. Every code is a fixed preview value that no pass holds and the
 * door answers Not found: barcode messages carry the preview scan code, and a ticket's printed code is
 * the demo print code. No field carries a pass's own scan code.
 *
 * Staff devices only (Test and Live); customer screens, monitors, kiosks, API-key tills and console
 * sessions are refused. Consumers: the handheld and tablet Accepted passes sheet and the Desk wallet
 * stack (SK13, SK14).
 *
 * Images: every URL in `view` and in a ticket's `assets` is
 * `/api/v1/scan/accepted-passes/{template id}/assets/{name}?v=...`, so no field repeats the base. A
 * browser device sends its cookie; a bearer terminal must fetch with its Authorization header (an
 * `<img>` cannot send one).
 *
 * Opaque shapes (`view`, `passJson`, a ticket's `content`, `design` and `drawing`) cross the wire as
 * records and are typed here as what they are, because OpenAPI cannot describe them.
 */

const opaque = <T>() => z.record(z.string(), z.unknown()).transform((v) => v as unknown as T);

/** SK13 `TicketProps` for one print form, minus what the device adds itself. */
export const AcceptedTicketSchema = z.strictObject({
  content: opaque<PaperContent>(),
  design: opaque<PaperDesign>(),
  /** The demo print code, never a real one. */
  code: z.string(),
  /** The code drawn for `design.barcode` (a `PaperDrawing`); absent when it cannot be drawn. */
  drawing: z.record(z.string(), z.unknown()).optional(),
  mark: BrandMarkSchema,
  /** URLs of the template's logo and the art slot `content.art` names. */
  assets: z.strictObject({ logo: z.string().optional(), art: z.string().optional() }).optional(),
});
export type AcceptedTicket = z.infer<typeof AcceptedTicketSchema>;

export const AcceptedTemplateSchema = z.strictObject({
  id: IdSchema,
  /** The template's name: "Day pass". */
  name: z.string(),
  /** The sample pass.json without `authenticationToken`, `webServiceURL` or `serialNumber`. */
  passJson: opaque<PassJson>(),
  /** `normalize(passJson)`: what the wallet form draws. */
  view: opaque<PassView>(),
  /** Present only when the template has a Card print design. */
  card: AcceptedTicketSchema.optional(),
  /** Present only when the template has a Paper print design. */
  paper: AcceptedTicketSchema.optional(),
});
export type AcceptedTemplate = z.infer<typeof AcceptedTemplateSchema>;

export const AcceptedPassesSchema = z.strictObject({
  mode: ModeSchema,
  org: z.strictObject({
    name: z.string(),
    /** The brand colour; empty when the org has none. */
    color: z.string(),
  }),
  /** A stand-in name for the sample holder. */
  holder: z.string(),
  /** The org's zone, never UTC. */
  timeZone: z.string(),
  /** The clock the forms' dates are drawn at, ISO 8601. */
  now: z.string(),
  templates: z.array(AcceptedTemplateSchema).max(ADMITS_TEMPLATE_CAP),
});
export type AcceptedPasses = z.infer<typeof AcceptedPassesSchema>;
