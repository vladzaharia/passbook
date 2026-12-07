import type { z } from 'zod';
import { CustomerDisplaySettingsReadSchema } from '../../../shared/contracts/scan-customer-display.ts';
import { ScreenScenesSchema } from '../../../shared/contracts/scan-settings-spec.ts';
import { OrgSettingsSchema } from '../../../shared/contracts/settings.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readScopeRows } from '../settings/repo.ts';
import { CUSTOMER_STRICTER } from './customer-settings-groups.ts';
import { parseCustomer } from './live-customer-settings.ts';

/** One level's values by group key; a key it does not set is absent. */
export type Layer = Record<string, unknown>;

const ORG_PREFIX = 'screen.customer.';
export const DISPLAY_KEYS = [
  'preset',
  'readerEdge',
  'dwell',
  'modules',
  'verdict',
  'brightness',
  'buddy',
  'scenes',
] as const;
const READ = CustomerDisplaySettingsReadSchema.shape;

/** The org's keys read tolerantly (an older stored word still reads); Buddy, scenes and the rest as written. */
const ORG_SHAPE: Record<string, z.ZodType> = {
  ...OrgSettingsSchema.shape,
  ...Object.fromEntries(DISPLAY_KEYS.map((key) => [`${ORG_PREFIX}${key}`, READ[key]])),
};

const unreadable = (ctx: ServiceContext, orgId: string, level: string) =>
  ctx.log.warn('scan.customer_layer_unreadable', {
    orgId,
    level,
    code: 'SCAN_CUSTOMER_LAYER_UNREADABLE',
  });

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

/** The org's `screen.customer.*` rows, read raw: a value that no longer parses reads stricter, not as unset. */
export async function orgLayer(ctx: ServiceContext, orgId: string): Promise<Layer> {
  const rows = await readScopeRows(ctx.env.DB, `org:${orgId}`);
  const layer: Layer = {};
  for (const row of rows) {
    if (!row.key.startsWith(ORG_PREFIX)) continue;
    const name = row.key.slice(ORG_PREFIX.length);
    const schema = ORG_SHAPE[row.key];
    if (!schema) continue;
    const parsed = schema.safeParse(parseJson(row.value));
    if (parsed.success && parsed.data !== undefined) layer[name] = parsed.data;
    else {
      unreadable(ctx, orgId, 'org');
      if (name in CUSTOMER_STRICTER) layer[name] = CUSTOMER_STRICTER[name];
    }
  }
  return layer;
}

/** `display.customer`, `sound` and `appearance` from a scanner row or a device override document. */
function screenFields(ctx: ServiceContext, orgId: string, level: string, raw: string): Layer {
  const doc = parseJson(raw) as {
    display?: { customer?: unknown };
    sound?: unknown;
    appearance?: unknown;
    screen?: { buddy?: unknown; scenes?: unknown };
  } | null;
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    unreadable(ctx, orgId, level);
    return { sound: false };
  }
  const layer: Layer = {};
  const customer = CustomerDisplaySettingsReadSchema.safeParse(doc.display?.customer ?? {});
  if (!customer.success) unreadable(ctx, orgId, level);
  else
    for (const key of DISPLAY_KEYS)
      if (customer.data[key as keyof typeof customer.data] !== undefined)
        layer[key] = customer.data[key as keyof typeof customer.data];
  if (typeof doc.sound === 'boolean') layer.sound = doc.sound;
  if (doc.appearance === 'system' || doc.appearance === 'light' || doc.appearance === 'dark')
    layer.appearance = doc.appearance;
  return { ...layer, ...screenLook(doc.screen) };
}

/** `screen.buddy` and `screen.scenes`: read here for the sheet; the wire has no field for them yet. */
function screenLook(screen: unknown): Layer {
  const layer: Layer = {};
  if (typeof screen !== 'object' || screen === null) return layer;
  const { buddy, scenes } = screen as { buddy?: unknown; scenes?: unknown };
  if (typeof buddy === 'boolean') layer.buddy = buddy;
  const parsed = ScreenScenesSchema.safeParse(scenes);
  if (parsed.success) layer.scenes = parsed.data;
  return layer;
}

/** A settings document the screen already runs on (the session's merged with a device's, or a scanner row). */
export const settingsLayer = (
  ctx: ServiceContext,
  orgId: string,
  level: string,
  raw: string,
): Layer => screenFields(ctx, orgId, level, raw);

/** The scanner row's own settings: the setup default. */
export const setupLayer = (ctx: ServiceContext, orgId: string, raw: string): Layer =>
  screenFields(ctx, orgId, 'setup', raw);

/** A device's overrides; `display` here replaces the setup's whole. */
export const deviceLayer = (ctx: ServiceContext, orgId: string, raw: string): Layer =>
  screenFields(ctx, orgId, 'device', raw);

/** The session's sound and appearance, and what the customer block says; unreadable reads closed. */
export function sessionLayer(ctx: ServiceContext, orgId: string, raw: string): Layer {
  const customer = parseCustomer(ctx, orgId, raw);
  const doc = parseJson(raw) as
    | {
        sound?: unknown;
        appearance?: unknown;
        screen?: unknown;
      }
    | null
    | undefined;
  const layer: Layer = {};
  if (typeof doc !== 'object' || doc === null) layer.sound = false;
  else {
    if (typeof doc.sound === 'boolean') layer.sound = doc.sound;
    if (doc.appearance === 'system' || doc.appearance === 'light' || doc.appearance === 'dark')
      layer.appearance = doc.appearance;
    Object.assign(layer, screenLook(doc.screen));
  }
  for (const key of ['greet', 'showReady', 'showDraft'] as const)
    if (customer[key] !== undefined) layer[key] = customer[key];
  return layer;
}
