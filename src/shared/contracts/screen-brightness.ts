import { z } from 'zod';

/**
 * How bright a screen device (a Marquee customer screen today, a Lobby kiosk later) runs its
 * backlight (G15). A standalone object: `CustomerDisplaySettingsSchema`
 * carries it as `brightness`, and `KioskDeviceSettings` can import it as it is. Every field is
 * optional; an absent field means `BRIGHTNESS_DEFAULTS`. Console only: no screen writes it. The
 * resolver is `shared/screen-brightness.ts`. Levels are percent here and fractions on the wire.
 */

/** The one source of the validation messages; the Console copy reuses them. */
export const BRIGHTNESS_ERRORS = {
  idleAboveReady: 'Idle cannot be brighter than ready.',
  sleepSameTime: 'Start and end need different times.',
} as const;

export const BRIGHTNESS_MODES = ['auto', 'fixed', 'system'] as const;
export const BrightnessModeSchema = z.enum(BRIGHTNESS_MODES);
export type BrightnessMode = z.infer<typeof BrightnessModeSchema>;

/** What an absent field means. `sleep` has no default windows. */
export const BRIGHTNESS_DEFAULTS = {
  mode: 'auto',
  ready: 80,
  idle: 35,
  fixed: 70,
  idleAfterMin: 10,
} as const;

/** The lowest percent a level may be set to; the shell clamps to the same floor. */
export const BRIGHTNESS_MIN_PCT = 5;
export const MAX_SLEEP_WINDOWS = 7;

const Pct = z.number().int().min(BRIGHTNESS_MIN_PCT).max(100);
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');
/** ISO weekdays: 1 is Monday, 7 is Sunday. */
const Day = z.number().int().min(1).max(7);

const object = <T extends z.ZodRawShape>(write: boolean, shape: T) =>
  (write ? z.strictObject(shape) : z.object(shape)) as z.ZodObject<T, z.core.$strict>;

/** A window on the org's clock: it starts on each listed day, and `to` before `from` ends the next day. */
const sleepWindow = (write: boolean) =>
  object(write, { days: z.array(Day).min(1).max(7), from: HHMM, to: HHMM });
export const SleepWindowSchema = sleepWindow(true).superRefine((window, ctx) => {
  if (window.from === window.to) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: BRIGHTNESS_ERRORS.sleepSameTime });
  }
  if (new Set(window.days).size !== window.days.length) {
    ctx.addIssue({ code: 'custom', path: ['days'], message: 'Use each day once.' });
  }
});
export type SleepWindow = z.infer<typeof SleepWindowSchema>;

const brightnessOf = (write: boolean) =>
  object(write, {
    mode: BrightnessModeSchema,
    ready: Pct,
    idle: Pct,
    fixed: Pct,
    idleAfterMin: z.number().int().min(1).max(120),
    sleep: z.array(write ? SleepWindowSchema : sleepWindow(false)).max(MAX_SLEEP_WINDOWS),
  }).partial();

/** A write: strict, and the idle level may not exceed the ready level (an absent one counts as its default). */
export const BrightnessSettingsSchema = brightnessOf(true).superRefine((value, ctx) => {
  const ready = value.ready ?? BRIGHTNESS_DEFAULTS.ready;
  const idle = value.idle ?? BRIGHTNESS_DEFAULTS.idle;
  if (idle > ready) {
    ctx.addIssue({
      code: 'custom',
      path: ['idle'],
      message: BRIGHTNESS_ERRORS.idleAboveReady,
    });
  }
});
export type BrightnessSettings = z.infer<typeof BrightnessSettingsSchema>;

const readWindow = z.preprocess(
  (value) => (sleepWindow(false).safeParse(value).success ? value : null),
  sleepWindow(false).nullable(),
);
/**
 * What a client or a stored row reads: an unreadable field, or an unreadable sleep window, reads as
 * absent, and unknown keys are dropped, so a newer server never blanks an older screen. The
 * ordering rule is not checked on read; `resolveBrightness` clamps `idle` to `ready`.
 */
export const BrightnessSettingsReadSchema = z.object({
  mode: BrightnessModeSchema.optional().catch(undefined),
  ready: Pct.optional().catch(undefined),
  idle: Pct.optional().catch(undefined),
  fixed: Pct.optional().catch(undefined),
  idleAfterMin: z.number().int().min(1).max(120).optional().catch(undefined),
  sleep: z
    .array(readWindow)
    .max(MAX_SLEEP_WINDOWS)
    .transform((list) => list.filter((window) => window !== null))
    .optional()
    .catch(undefined),
});
export type BrightnessSettingsRead = z.infer<typeof BrightnessSettingsReadSchema>;
