import { z } from 'zod';
import { PlainLineSchema } from './common.ts';
import {
  ScanChipReadSchema,
  ScanChipSchema,
  ScanDisplayPanelReadSchema,
  ScanDisplayPanelSchema,
  ScanIconReadSchema,
  ScanIconSchema,
} from './scan-display.ts';
import { ScreenShaSchema } from './scan-screen.ts';

/** The verdict glyphs, in two families so a wrong pairing cannot be configured (05 §1.2). */
export const VERDICT_GLYPHS_GO = [
  'check',
  'check-circle',
  'arrow',
  'door-open',
  'walk',
  'ticket',
  'wave',
  'star',
  'sparkles',
  'gift',
  'none',
] as const;
export const VERDICT_GLYPHS_DESK = [
  'bell',
  'staff',
  'desk',
  'chat',
  'info',
  'hand-raised',
  'dots',
] as const;
/** The guest's walking instruction, in the guest's frame. `direction` already means in or out. */
export const ROUTES = [
  'ahead',
  'left',
  'right',
  'ahead-left',
  'ahead-right',
  'up',
  'down',
  'back',
] as const;
export const VerdictGlyphGoSchema = z.enum(VERDICT_GLYPHS_GO);
export const VerdictGlyphDeskSchema = z.enum(VERDICT_GLYPHS_DESK);
export const RouteSchema = z.enum(ROUTES);
export const LaneSchema = PlainLineSchema(10);

/** The wire version of the customer view body. Absent on a hello: 1. */
export const CUSTOMER_VIEW_LEVEL = 2;

const SCREENS = ['ready', 'review', 'ok', 'hold', 'see_desk'] as const;
const GlyphSchema = z.union([VerdictGlyphGoSchema, VerdictGlyphDeskSchema]);
const ProgressSchema = z
  .strictObject({
    n: z.number().int().min(0).max(20),
    goal: z.number().int().min(1).max(20),
  })
  .refine((p) => p.n <= p.goal, 'Progress cannot pass its goal.');

const baseShapeOf = (read: boolean) => ({
  v: z.literal(1),
  ref: z.string().min(1).max(64),
  at: z.number().int().nonnegative(),
  where: z.string().max(40),
  band: (read ? z.object : z.strictObject)({
    headline: z.string().max(40),
    sub: z.string().max(40).nullable(),
  }),
  /** The first name only, on ok, review and ready. */
  greet: z.string().max(24).nullable(),
  chips: z.array(read ? ScanChipReadSchema : ScanChipSchema).max(2),
  panel: (read ? ScanDisplayPanelReadSchema : ScanDisplayPanelSchema).nullable(),
  lines: z
    .array(
      (read ? z.object : z.strictObject)({
        icon: read ? ScanIconReadSchema : ScanIconSchema,
        text: z.string().max(40),
      }),
    )
    .max(2),
  milestone: z.enum(['count', 'all_in', 'reward']).nullable(),
  test: z.boolean(),
  /** The figure of a review body ("$12.00"), for the screen to set large under the headline. */
  figure: z.string().max(24).optional(),
  /** The session's own welcome line. Absent: the fixed copy. */
  welcome: z.string().max(40).optional(),
});
const baseShape = baseShapeOf(false);
const baseShapeRead = baseShapeOf(true);

/**
 * Level 2 (Marquee G13, every field optional, `v` stays 1). The server sends them only to a client
 * whose hello says `level >= 2`; `downgradeCustomerView` strips them for the rest.
 */
const level2Shape = {
  /** LiveCode verified live; only on ok, ready and review. Absent: no cue. */
  liveCode: z.literal(true).optional(),
  /** Amber ok (low balance, last visit). Only with screen `ok`. */
  partial: z.literal(true).optional(),
  /** A check-in or check-out row. Absent: neither. */
  direction: z.enum(['in', 'out']).optional(),
  /** Stamps toward a reward. On ok and review only. */
  progress: ProgressSchema.optional(),
  /** "Good until 1:07 PM", formatted server-side in the org zone. Never a duration. */
  until: z.string().max(24).optional(),
  /** The resolved verdict glyph. Absent: the state's default. */
  glyph: GlyphSchema.optional(),
  /** An org mask, by sha. The screen draws `glyph` until the mask is cached. */
  mark: ScreenShaSchema.optional(),
  /** The resolved walking instruction. The screen never sees the rules that chose it. */
  route: RouteSchema.optional(),
  lane: LaneSchema.optional(),
};

const isDeskScreen = (screen: (typeof SCREENS)[number]) =>
  screen === 'hold' || screen === 'see_desk';

/**
 * What a customer screen is sent. No reason, staff word, note, photo, pass or scan id, count or
 * other holder: the screen cannot correlate people. `ref` only orders and replaces bodies.
 */
export const ScanCustomerViewSchema = z
  .strictObject({ ...baseShape, screen: z.enum(SCREENS), ...level2Shape })
  .superRefine((view, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (view.partial && view.screen !== 'ok') issue('partial', 'Partial goes only with ok.');
    if (isDeskScreen(view.screen)) {
      for (const key of ['liveCode', 'partial', 'progress', 'until'] as const) {
        if (view[key] !== undefined) issue(key, `${key} is absent on hold and see_desk.`);
      }
    }
    if (view.progress && view.screen !== 'ok' && view.screen !== 'review') {
      issue('progress', 'Progress goes only on ok and review.');
    }
    if (view.glyph) {
      const deskGlyph = (VERDICT_GLYPHS_DESK as readonly string[]).includes(view.glyph);
      if ((view.screen === 'ok' && deskGlyph) || (isDeskScreen(view.screen) && !deskGlyph)) {
        issue('glyph', 'The glyph family must match the verdict.');
      }
    }
  });
export type ScanCustomerView = z.infer<typeof ScanCustomerViewSchema>;

/**
 * What a client parses with from level 2: unknown keys are stripped, an unknown `screen` reads as
 * `see_desk`, and an unreadable level-2 field reads as absent. Matrix rules are the writer's job.
 */
export const ScanCustomerViewReadSchema = z
  .object({
    ...baseShapeRead,
    screen: z.enum(SCREENS).catch('see_desk'),
    liveCode: level2Shape.liveCode.catch(undefined),
    partial: level2Shape.partial.catch(undefined),
    direction: level2Shape.direction.catch(undefined),
    progress: level2Shape.progress.catch(undefined),
    until: level2Shape.until.catch(undefined),
    glyph: level2Shape.glyph.catch(undefined),
    mark: level2Shape.mark.catch(undefined),
    route: level2Shape.route.catch(undefined),
    lane: level2Shape.lane.catch(undefined),
  })
  .transform((view) =>
    view.screen === 'hold' || view.screen === 'see_desk' ? { ...view, liveCode: undefined } : view,
  )
  .meta({
    // The OpenAPI generator cannot describe `.catch`; `ScanCustomerViewSchema` documents each field.
    type: 'object',
    description:
      'Same fields as the customer view. Unknown keys are dropped and an unreadable level-2 field is absent.',
  });

/**
 * The query of a customer or monitor socket's hello. `level` is the customer view level the
 * screen draws (`CUSTOMER_VIEW_LEVEL`); absent is 1, and the server downgrades the body to it.
 */
export const LiveHelloQuerySchema = z.object({
  level: z.coerce.number().int().min(1).max(9).optional().catch(undefined),
});

/**
 * The body for a client that said `level` in its hello (absent: 1). Below 2: `hold` reads as
 * `see_desk` and every level-2 key goes. The resolved headline word already sits in `band`.
 */
export function downgradeCustomerView(view: ScanCustomerView, level?: number): ScanCustomerView {
  if ((level ?? 1) >= CUSTOMER_VIEW_LEVEL) return view;
  const {
    liveCode: _liveCode,
    partial: _partial,
    direction: _direction,
    progress: _progress,
    until: _until,
    glyph: _glyph,
    mark: _mark,
    route: _route,
    lane: _lane,
    ...rest
  } = view;
  return { ...rest, screen: view.screen === 'hold' ? 'see_desk' : view.screen };
}
