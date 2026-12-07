import { parseColor, type Rgb } from '../../passkit/art/color.ts';
import {
  LIVE_CODE_THUMBNAIL,
  liveCodeCarrier,
  liveCodeGround,
  liveCodeInk,
} from '../../passkit/art/live-code-geometry.ts';
import {
  DEFAULT_LIVE_CODE_PLACEMENT,
  type LiveCodePlacementInput,
  liveCodeBox,
  liveCodePlacementSchema,
} from '../../passkit/art/placement.ts';
import { trueTagBadgeBoxes, trueTagBox, trueTagInk } from '../../passkit/art/true-tag-geometry.ts';
import type { PassJson } from '../../passkit/types.ts';
import { withLiveCodeFields } from '../live-code-fields.ts';
import { resolveColors } from './color.ts';
import { safeLocale } from './format.ts';
import { resolveImages } from './images.ts';
import { buildLayout, chooseStyle } from './layout.ts';
import { withStatusWord } from './status-field.ts';
import { localize } from './strings.ts';
import type { LayoutView, LiveCodeView, PassTarget, PassView, TrueTagView } from './types.ts';
import { upcomingEvents } from './upcoming.ts';
import { validityOf } from './validity.ts';

export interface NormalizeOptions {
  /** The pass rolls its code: draw the LiveCode mark where the compositor puts it. */
  liveCode?: {
    /** The template's `liveCode` block; absent is the default placement. */
    placement?: LiveCodePlacementInput | undefined;
    /** The art is a per-pass photo, not the template's own ground. */
    photo?: boolean;
  };
  /** The template takes only a TrueTag (`trueTagMarked`): draw the mark where the compositor puts it. */
  trueTag?: {
    /** The art is a per-pass photo, not the template's own ground. */
    photo?: boolean;
  };
  /** Asset file name (e.g. `logo@2x.png`, `en.lproj/strip.png`) → URL the browser can load. */
  assets: Record<string, string>;
  locale?: string;
  /** Parsed `pass.strings` for the locale; see `parsePassStrings`. */
  strings?: Record<string, string>;
  now?: Date;
  /** Which OS generation `layout` and `style` describe. Both are always in `layouts`. */
  target?: PassTarget;
  /** IANA zone for dates; defaults to the runtime's. */
  timeZone?: string;
  /** Name the zone after each time. */
  showZone?: boolean;
  /** The holder's state word ("Removed") when the record is ahead of the pass file. */
  stateWord?: string;
}

const text = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** The mark's placement and ink as the build would give them (`liveCodeArtOf`). */
function liveCodeOf(
  colors: ReturnType<typeof resolveColors>,
  option: NonNullable<NormalizeOptions['liveCode']>,
  assetNames: Iterable<string>,
): LiveCodeView {
  const parsed = liveCodePlacementSchema.safeParse(option.placement ?? {});
  const fg = parseColor(colors.foreground) ?? ([0, 0, 0] as Rgb);
  const bg = parseColor(colors.background) ?? ([255, 255, 255] as Rgb);
  const ground = liveCodeGround(bg, option.photo);
  const css = (c: Rgb) => `rgb(${c.map(Math.round).join(', ')})`;
  return {
    placement: parsed.success ? parsed.data : DEFAULT_LIVE_CODE_PLACEMENT,
    ink: css(liveCodeInk(fg, ground)),
    badgeInk: css(liveCodeInk(fg, 'dark')),
    carrier: liveCodeCarrier(Boolean(option.photo), assetNames),
  };
}

/** The TrueTag's carrier, box and ink as the build gives them (`posterTrueTagBox`, `trueTagArt`). */
function trueTagOf(
  colors: ReturnType<typeof resolveColors>,
  option: NonNullable<NormalizeOptions['trueTag']>,
  assetNames: Iterable<string>,
  liveCode: LiveCodeView | undefined,
): TrueTagView | undefined {
  const fg = parseColor(colors.foreground) ?? ([0, 0, 0] as Rgb);
  const bg = parseColor(colors.background) ?? ([255, 255, 255] as Rgb);
  const css = (c: Rgb) => `rgb(${c.map(Math.round).join(', ')})`;
  const carrier = liveCodeCarrier(Boolean(option.photo), assetNames);
  const ink = css(trueTagInk({ foreground: fg, background: bg }));
  if (carrier === 'lockup') {
    const lockup = liveCode?.carrier === 'lockup' ? liveCodeBox(liveCode.placement) : null;
    return { carrier, box: trueTagBox(lockup), ink, plate: css(bg) };
  }
  const boxes = trueTagBadgeBoxes(LIVE_CODE_THUMBNAIL);
  return boxes ? { carrier, box: boxes.plate, ink, plate: css(bg) } : undefined;
}

function withLiveCode(source: PassJson): PassJson {
  const copy = structuredClone(source);
  withLiveCodeFields(copy as unknown as Record<string, unknown>);
  return copy;
}

export function normalize(source: PassJson, options: NormalizeOptions): PassView {
  const now = options.now ?? new Date();
  const ended = validityOf(source, now).status;
  const stated = withStatusWord(
    source,
    options.stateWord ?? (ended === 'voided' ? 'Voided' : ended === 'expired' ? 'Expired' : null),
  );
  // The wallet's explainer fields are part of a LiveCode pass, so the back shows them too.
  const pass = options.liveCode ? withLiveCode(stated) : stated;
  const { locale, bad } = safeLocale(options.locale);
  const warnings = new Set<string>(bad ? ['locale.invalid'] : []);
  const ctx = {
    locale,
    now,
    warnings,
    ...(options.strings ? { strings: options.strings } : {}),
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    ...(options.showZone ? { showZone: true } : {}),
  };
  const build = (target: PassTarget): LayoutView => {
    const choice = chooseStyle(pass, target) ?? {
      style: 'generic' as const,
      poster: false,
      degraded: false,
      fields: {},
    };
    return buildLayout(pass, target, choice, ctx);
  };
  const layouts = { ios27: build('ios27'), legacy: build('legacy') };
  const target = options.target ?? 'ios27';
  const layout = layouts[target];
  const { status, validUntil } = validityOf(pass, now);
  const voided = pass.voided === true;
  const expired = validUntil !== null && validUntil < now.getTime();
  const colors = resolveColors(pass);
  const assetNames = Object.keys(options.assets);
  const liveCode = options.liveCode ? liveCodeOf(colors, options.liveCode, assetNames) : undefined;
  const trueTag = options.trueTag
    ? trueTagOf(colors, options.trueTag, assetNames, liveCode)
    : undefined;
  const loc = (k: string) =>
    typeof pass[k] === 'string' ? localize(options.strings, pass[k]) : undefined;
  const logoText = loc('logoText');
  const eventLogoText = loc('eventLogoText');
  return {
    style: layout.style,
    target,
    layout,
    layouts,
    hasAlternate: facesDiffer({ layouts }),
    organizationName: localize(options.strings, text(pass.organizationName)),
    description: localize(options.strings, text(pass.description)),
    ...(logoText ? { logoText } : {}),
    ...(eventLogoText ? { eventLogoText } : {}),
    colors,
    ...(liveCode ? { liveCode } : {}),
    ...(trueTag ? { trueTag } : {}),
    images: resolveImages(options.assets, locale),
    upcoming: upcomingEvents(pass, ctx),
    voided,
    expired,
    invalid: status === 'active' ? null : status,
    suppressHeaderDarkening: pass.suppressHeaderDarkening === true,
    locations: (Array.isArray(pass.locations) ? pass.locations : []).flatMap((l) =>
      typeof l?.latitude === 'number' && typeof l.longitude === 'number'
        ? [
            {
              latitude: l.latitude,
              longitude: l.longitude,
              ...(l.relevantText ? { relevantText: l.relevantText } : {}),
            },
          ]
        : [],
    ),
    ...(typeof pass.relevantDate === 'string' ? { relevantDate: pass.relevantDate } : {}),
    locale,
    warnings: [...warnings],
  };
}

const shape = (l: LayoutView) =>
  JSON.stringify([
    l.style,
    l.poster,
    l.degraded,
    l.semantic?.kind,
    [l.header, l.primary, l.secondary, l.auxiliary.flat(), l.footer].map((r) =>
      r.map((f) => f.key),
    ),
    l.barcode?.format,
  ]);

/** True when iOS 27 and iOS 26 draw different faces: only then does the target toggle show. */
export function facesDiffer(view: Pick<PassView, 'layouts'>): boolean {
  return shape(view.layouts.ios27) !== shape(view.layouts.legacy);
}
