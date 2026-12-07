import type { z } from 'zod';
import type { Json } from '../../../shared/contracts/common.ts';
import { ENTITLEMENT_PRESETS } from '../../../shared/contracts/entitlements/presets.ts';
import { entitledValue, entitlementDef } from '../../../shared/contracts/entitlements/registry.ts';
import { MARQUEE_PRESETS } from '../../../shared/contracts/scan-customer-display.ts';
import {
  ARRANGEMENT_IDS,
  type Level,
  type ScreenGallery,
  type ScreenKind,
  type ScreenPresetList,
  type ScreenSettingsQuery,
  type SettingsGateSchema,
  type SettingsGroupView,
  type SettingsView,
  SettingsViewSchema,
  type SheetLevel,
  type Source,
  VERDICT_STYLE_GALLERY,
} from '../../../shared/contracts/scan-settings-view.ts';
import { effectiveScenes } from '../../../shared/screen-scenes.ts';
import { type Entitlements, entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readOrgConfigRevision } from '../settings/repo.ts';
import { CUSTOMER_DEFAULTS, CUSTOMER_GROUPS } from './customer-settings-groups.ts';
import {
  deviceLayer,
  type Layer,
  orgLayer,
  sessionLayer,
  setupLayer,
} from './customer-settings-layers.ts';
import { kickScreen } from './live.ts';
import { liveCustomerScreens } from './repo-customer-screens.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';

type Gate = z.infer<typeof SettingsGateSchema>;
type Layers = Partial<Record<'org' | 'setup' | 'session' | 'device', Layer>>;

/** The levels a sheet reads, general to specific: the sheet's own level is the last. */
const CHAIN: Record<SheetLevel, readonly Level[]> = {
  org: ['org'],
  setup: ['org', 'setup'],
  session: ['org', 'session'],
  device: ['org', 'setup', 'session', 'device'],
};

export interface CustomerViewInput {
  level: SheetLevel;
  revision: number;
  layers: Layers;
  gate: Gate;
  /** No Buddy anywhere: the group is absent and scenes are off. */
  whiteLabel: boolean;
  /** The platform's scenes kill switch. */
  killed: boolean;
}

interface Resolved {
  value: Json;
  source: Source;
}

function resolve(
  key: string,
  levels: readonly Level[],
  chain: readonly Level[],
  layers: Layers,
): Resolved {
  for (const level of [...chain].reverse()) {
    if (!levels.includes(level)) continue;
    const value = layers[level as keyof Layers]?.[key];
    if (value !== undefined) return { value: value as Json, source: level };
  }
  return { value: CUSTOMER_DEFAULTS[key] ?? null, source: 'default' };
}

/**
 * The customer screen's groups for one sheet, merged Org, Setup, Session, Device with a source per
 * group. Pure: layers come parsed, so a value that did not read is already its stricter side.
 */
export function buildCustomerSettingsView(input: CustomerViewInput): SettingsView {
  const chain = CHAIN[input.level];
  const below = chain.slice(0, -1);
  const get = (key: string, from: readonly Level[]) => {
    const spec = CUSTOMER_GROUPS.find((group) => group.key === key);
    return resolve(key, spec?.levels ?? [], from, input.layers);
  };
  const buddy = input.whiteLabel ? false : get('buddy', chain).value !== false;
  const parentBuddy = input.whiteLabel ? false : get('buddy', below).value !== false;
  const groups: SettingsGroupView[] = [];
  for (const spec of CUSTOMER_GROUPS) {
    if (spec.key === 'buddy' && input.whiteLabel) continue;
    if (spec.key === 'scenes' && !buddy) continue;
    let here = get(spec.key, chain);
    let parent = get(spec.key, below);
    if (spec.key === 'scenes') {
      const scene = (r: Resolved, on: boolean): Resolved => ({
        ...r,
        value: effectiveScenes({
          level: r.value as 'off' | 'idle' | 'lively',
          buddy: on,
          whiteLabel: input.whiteLabel,
          killed: input.killed,
        }),
      });
      here = scene(here, buddy);
      parent = scene(parent, parentBuddy);
    }
    groups.push({
      key: spec.key,
      source: here.source,
      value: here.value,
      parentValue: parent.value,
      parentSource: parent.source,
      levels: [...spec.levels],
      gate: input.gate,
    });
  }
  const look = get('preset', chain);
  const presets: SettingsView['presets'] =
    input.level === 'setup' || input.level === 'device'
      ? [
          {
            gallery: 'look',
            id: MARQUEE_PRESETS.find((id) => id === look.value) ?? 'auto',
            source: look.source,
            edited: false,
          },
        ]
      : [];
  return SettingsViewSchema.parse({
    kind: 'customer',
    level: input.level,
    revision: input.revision,
    presets,
    groups,
  });
}

/** The first plan on the ladder that includes the key, for "Included from <plan>". */
function gateOf(entitlements: Entitlements): Gate {
  const key = 'scanning.display';
  const from = ENTITLEMENT_PRESETS.find(
    (id) =>
      !['legacy', 'developer', 'personal'].includes(id) &&
      entitledValue(key, entitlementDef(key).presets[id]),
  );
  return { key, included: isEntitled(entitlements, key), includedFrom: from ?? null };
}

/** Mirrors `settings-view-port.ts` (V1a); replace with that type when it lands. */
export interface ScreenSettingsHandler {
  view(
    ctx: ServiceContext,
    actor: { orgId: string },
    query: ScreenSettingsQuery,
  ): Promise<SettingsView>;
  presets(kind: ScreenKind, gallery?: ScreenGallery): ScreenPresetList;
}

async function view(
  ctx: ServiceContext,
  actor: { orgId: string },
  query: ScreenSettingsQuery,
): Promise<SettingsView> {
  const orgId = actor.orgId;
  const db = ctx.env.DB;
  const layers: Layers = { org: await orgLayer(ctx, orgId) };
  let revision = (await readOrgConfigRevision(db, orgId)) ?? 0;
  const needsDevice = query.level === 'setup' || query.level === 'device';
  const device =
    needsDevice && query.deviceId ? await scanningDeviceRow(db, orgId, query.deviceId) : null;
  if (needsDevice && device?.device_role !== 'customer')
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const sessionId = device ? device.session_id : query.sessionId;
  if (query.level === 'session' || query.level === 'device') {
    const session = sessionId ? await scanningSessionRow(db, orgId, sessionId) : null;
    if (!session)
      throw new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
    layers.session = sessionLayer(ctx, orgId, session.settings);
    if (query.level === 'session') revision = session.config_epoch;
  }
  if (device) {
    layers.setup = setupLayer(ctx, orgId, device.settings);
    layers.device = deviceLayer(ctx, orgId, device.overrides);
    revision = deviceConfigRevision(device);
  }
  return buildCustomerSettingsView({
    level: query.level,
    revision,
    layers,
    gate: gateOf(await entitlementsOf(ctx, orgId)),
    // No org or plan flag marks a white-label screen yet; Buddy stays on until one exists.
    whiteLabel: false,
    // The SCREEN_SCENES_ENABLED kill switch has no binding yet; SS1a declares it and passes it here.
    killed: false,
  });
}

const REPLACES: Record<ScreenGallery, readonly string[]> = {
  look: ['readerEdge', 'modules', 'verdict'],
  verdict_style: ['verdict'],
  arrangement: [],
};
const GALLERY: Record<ScreenGallery, readonly string[]> = {
  look: MARQUEE_PRESETS,
  verdict_style: VERDICT_STYLE_GALLERY,
  arrangement: ARRANGEMENT_IDS,
};

/** A customer gallery: every id once. Names come from copy; Automatic fills nothing. */
function presets(kind: ScreenKind, gallery: ScreenGallery = 'look'): ScreenPresetList {
  return {
    kind,
    gallery,
    items: GALLERY[gallery].map((id) => ({
      id,
      kind,
      gallery,
      replaces: id === 'auto' ? [] : [...REPLACES[gallery]],
      semantics: gallery === 'arrangement' ? 'stamped' : 'live',
    })),
  };
}

export const customerSettingsHandler: ScreenSettingsHandler = { view, presets };

/** After an org `screen.customer.*` write: every live customer screen of the org re-reads its settings. */
export async function kickCustomerScreens(ctx: ServiceContext, orgId: string): Promise<void> {
  const rows = await liveCustomerScreens(ctx.env.DB, orgId);
  for (const row of rows) await kickScreen(ctx, orgId, row.mode, row.id);
  ctx.log.info('scan.customer_org_kicked', { orgId, count: rows.length });
}
