import type { z } from 'zod';
import { ENTITLEMENT_PRESETS } from '../../../shared/contracts/entitlements/presets.ts';
import { entitledValue, entitlementDef } from '../../../shared/contracts/entitlements/registry.ts';
import { MARQUEE_PRESETS } from '../../../shared/contracts/scan-customer-display.ts';
import {
  ARRANGEMENT_IDS,
  type Level,
  type ScreenGallery,
  type ScreenPresetList,
  type SettingsGateSchema,
  type SettingsGroupView,
  type SettingsView,
  SettingsViewSchema,
  type SheetLevel,
  VERDICT_STYLE_GALLERY,
} from '../../../shared/contracts/scan-settings-view.ts';
import { isKioskRole, isMonitorRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { effectiveScenes } from '../../../shared/screen-scenes.ts';
import { type Entitlements, entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readOrgConfigRevision } from '../settings/repo.ts';
import { isCustomerScreen } from './customer-screen-settings.ts';
import { CUSTOMER_GROUPS } from './customer-settings-groups.ts';
import { deviceLayer, orgLayer, sessionLayer, setupLayer } from './customer-settings-layers.ts';
import { chainFor, type Layers, type Resolved, resolveKey } from './customer-settings-resolve.ts';
import { parseSettings } from './dto-console.ts';
import { kickScreen } from './live.ts';
import { customerScreenRow, liveOrgScreens } from './repo-customer-screens.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import type {
  ScreenDevice,
  ScreenSettingsHandler,
  ScreenSettingsRead,
} from './settings-view-port.ts';

type Gate = z.infer<typeof SettingsGateSchema>;

/** No org flag or plan entitlement marks a white-label screen yet; see issue #1547. */
const ORG_WHITE_LABEL = false;

export interface CustomerViewInput {
  level: SheetLevel;
  revision: number;
  layers: Layers;
  /** A screen with no session: Org then its setup. */
  standalone?: boolean;
  gate: Gate;
  /** No Buddy anywhere: the group is absent and scenes are off. */
  whiteLabel: boolean;
  /** The platform's scenes kill switch. */
  killed: boolean;
}

/**
 * The customer screen's groups for one sheet, merged Org, Setup, Session, Device with a source per
 * group. Pure: layers come parsed, so a value that did not read is already its stricter side.
 */
export function buildCustomerSettingsView(input: CustomerViewInput): SettingsView {
  const chain = chainFor(input.level, input.standalone === true);
  const below = chain.slice(0, -1);
  const get = (key: string, from: readonly Level[]) => resolveKey(key, from, input.layers);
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

async function view(
  ctx: ServiceContext,
  actor: { orgId: string },
  query: ScreenSettingsRead,
): Promise<SettingsView> {
  const orgId = actor.orgId;
  const db = ctx.env.DB;
  const layers: Layers = { org: await orgLayer(ctx, orgId) };
  let revision = (await readOrgConfigRevision(db, orgId)) ?? 0;
  const needsDevice = query.level === 'setup' || query.level === 'device';
  const scanner =
    needsDevice && query.deviceId ? await customerScreenRow(db, orgId, query.deviceId) : null;
  // A screen is a customer screen by role or arrangement; any other non-scanner device a session lists (monitor, kiosk) is served at device level because the Console sheet opens it.
  const device = scanner ? await scanningDeviceRow(db, orgId, scanner.id) : null;
  const served =
    scanner &&
    (isCustomerScreen(scanner.device_role, parseSettings(scanner.settings)) ||
      (device !== null && !isStaffDeviceRole(scanner.device_role)));
  if (needsDevice && !served)
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  // A standalone screen has no session device row; it reads its own scanner row as the setup.
  const sessionId = device ? device.session_id : query.sessionId;
  const standalone = needsDevice && !device;
  // The Console saves a standalone screen through the setup route; the device write needs a session device row.
  if (query.level === 'device' && standalone)
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  if (query.level === 'session' || query.level === 'device') {
    const session = sessionId ? await scanningSessionRow(db, orgId, sessionId) : null;
    if (!session)
      throw new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
    layers.session = sessionLayer(ctx, orgId, session.settings);
    if (query.level === 'session') revision = session.updated_at;
  }
  if (scanner) {
    layers.setup = setupLayer(ctx, orgId, scanner.settings);
    // The setup write checks `scanners.setup_revision`, which only setup writes move; the sheet hands back the number it will check.
    revision = scanner.setup_revision;
  }
  if (device) {
    layers.device = deviceLayer(ctx, orgId, device.overrides);
    if (query.level === 'device') revision = deviceConfigRevision(device);
  }
  return buildCustomerSettingsView({
    level: query.level,
    revision,
    layers,
    standalone,
    gate: gateOf(await entitlementsOf(ctx, orgId)),
    whiteLabel: ORG_WHITE_LABEL,
    killed: ctx.env.SCREEN_SCENES_ENABLED === '0',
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
function presets(gallery: ScreenGallery): ScreenPresetList {
  const kind = 'customer';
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

/** A customer screen by role or arrangement, or a monitor or kiosk a session lists (the Console sheet opens those). Pure: a throw is a 500. */
function serves(device: ScreenDevice): boolean {
  return (
    isCustomerScreen(device.deviceRole, parseSettings(device.settings)) ||
    isMonitorRole(device.deviceRole) ||
    isKioskRole(device.deviceRole)
  );
}

export const customerSettingsHandler = {
  kind: 'customer',
  view,
  serves,
  presets,
} as const satisfies ScreenSettingsHandler;

/**
 * After an org `screen.customer.*` write: every live screen of the org re-reads its settings. A screen
 * can be a customer screen by arrangement whatever its device role, so none is skipped. A kick that
 * fails is logged with a code and never fails the committed write.
 */
export async function kickCustomerScreens(ctx: ServiceContext, orgId: string): Promise<void> {
  const rows = await liveOrgScreens(ctx.env.DB, orgId).catch((error: unknown) => {
    ctx.log.error('scan.customer_org_kick_failed', {
      orgId,
      code: 'SCAN_CUSTOMER_ORG_KICK_FAILED',
      errorClass: error instanceof Error ? error.name : typeof error,
    });
    return [];
  });
  const results = await Promise.allSettled(
    rows.map((row) => kickScreen(ctx, orgId, row.mode, row.id)),
  );
  const failed = results.filter((result) => result.status === 'rejected').length;
  if (failed > 0)
    ctx.log.error('scan.customer_org_kick_failed', {
      orgId,
      count: failed,
      code: 'SCAN_CUSTOMER_ORG_KICK_FAILED',
    });
  ctx.log.info('scan.customer_org_kicked', { orgId, count: rows.length - failed });
}
