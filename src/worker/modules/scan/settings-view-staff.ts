import { layerOf } from '../../../shared/accepted-codes.ts';
import { ENTITLEMENT_PRESETS } from '../../../shared/contracts/entitlements/presets.ts';
import { entitledValue, entitlementDef } from '../../../shared/contracts/entitlements/registry.ts';
import { valuesInMode } from '../../../shared/contracts/entitlements/test-waivable.ts';
import type {
  EffectiveLine,
  GroupSpec,
  Level,
  ScreenGallery,
  ScreenPresetList,
  SettingsGroupView,
  SettingsPresetView,
  SettingsView,
} from '../../../shared/contracts/scan-settings-view.ts';
import { galleryIds } from '../../../shared/contracts/scan-settings-view.ts';
import { arrangementKeyOrAuto } from '../../../shared/scan-arrangements.ts';
import { staffPresetList } from '../../../shared/scan-device-presets.ts';
import { type StaffScreenKind, scanSettingsGroups } from '../../../shared/scan-settings-groups.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import { AppError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  getOrgSettings,
  getPlatformSettings,
  listSettings,
  settingsRevision,
} from '../settings/service.ts';
import { mergeAcceptedLayers } from './accepted.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { setupRevisionOf } from './repo-setups.ts';
import { loadScanner } from './scanner-views.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import type {
  ScreenSettingsActor,
  ScreenSettingsHandler,
  ScreenSettingsRead,
} from './settings-view-port.ts';
import {
  CHAIN,
  type LayerValues,
  parentChain,
  pick,
  valueAt,
} from './settings-view-staff-resolve.ts';

const unreadable = (ctx: ServiceContext, orgId: string, level: Level): never => {
  ctx.log.error('scan.settings_view_invalid', {
    orgId,
    code: 'SCREEN_VIEW_INVALID',
    path: `stored.${level}`,
  });
  throw new AppError('SCREEN_VIEW_INVALID', 500, 'The settings could not be read. Try again.');
};

/** A stored settings column as an object; unreadable JSON is refused with a logged code. */
function objectOf(ctx: ServiceContext, orgId: string, level: Level, raw: string): unknown {
  try {
    const value: unknown = JSON.parse(raw);
    if (value !== null && typeof value === 'object') return value;
  } catch {
    // Falls through to the one refusal below.
  }
  return unreadable(ctx, orgId, level);
}

/** The first plan on the ladder that includes the key (the `shared/scan-device-types.ts` rule). */
function includedFrom(key: Parameters<typeof entitlementDef>[0]) {
  const presets = entitlementDef(key).presets;
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer' || id === 'personal') continue;
    if (entitledValue(key, presets[id])) return id;
  }
  return null;
}

interface Stored {
  setup?: unknown;
  session?: unknown;
  device?: unknown;
  revision: number;
  capabilities: ReturnType<typeof readStoredCapabilities>;
}

/** Reads the stored rows the level resolves over, and the level's revision. */
async function storedFor(
  ctx: ServiceContext,
  actor: ScreenSettingsActor,
  query: ScreenSettingsRead,
): Promise<Stored> {
  const { orgId } = query;
  if (query.level === 'org') {
    const { configRevision } = await settingsRevision(ctx, `org:${orgId}`);
    return { revision: configRevision ?? 0, capabilities: null };
  }
  if (query.level === 'session' || query.level === 'device') {
    const session = await loadScanningSession(ctx, query.sessionId ?? '', actor.mode, orgId);
    const stored: Stored = {
      session: objectOf(ctx, orgId, 'session', session.settings),
      revision: session.updated_at,
      capabilities: null,
    };
    if (query.level === 'session') return stored;
    const deviceId = query.deviceId ?? '';
    const [scanner, device, revision] = await Promise.all([
      loadScanner(ctx, deviceId, actor.mode),
      scanningDeviceRow(ctx.env.DB, orgId, deviceId),
      setupRevisionOf(ctx.env.DB, orgId, deviceId),
    ]);
    return {
      ...stored,
      setup: objectOf(ctx, orgId, 'setup', scanner.settings),
      device: objectOf(ctx, orgId, 'device', device?.overrides ?? '{}'),
      revision: revision ?? 0,
      capabilities: readStoredCapabilities(device?.capabilities ?? null),
    };
  }
  const scanner = await loadScanner(ctx, query.deviceId ?? '', actor.mode);
  return {
    setup: objectOf(ctx, orgId, 'setup', scanner.settings),
    revision: (await setupRevisionOf(ctx.env.DB, orgId, scanner.id)) ?? 0,
    capabilities: null,
  };
}

/** A device that reports it lacks what a group needs lists the group as "Not on this device". */
function lacks(spec: GroupSpec, caps: Stored['capabilities']): boolean {
  if (!caps || !spec.needs) return false;
  if (spec.needs === 'camera') return caps.camera === 'unavailable';
  if (spec.needs === 'keyboard') return !caps.keyboard;
  if (spec.needs === 'touch') return !caps.touch;
  if (spec.needs === 'nfc')
    return caps.native?.nfc.available === false && caps.nfcReader === undefined;
  return false;
}

function acceptedLine(
  org: unknown,
  orgStored: boolean,
  door: { value: unknown; source: GroupSpec['levels'][number] } | null,
): EffectiveLine {
  const { kinds } = mergeAcceptedLayers({
    org: layerOf(org),
    scanner: door === null ? null : layerOf(door.value),
  });
  const source = door?.source ?? (orgStored ? 'org' : 'default');
  return {
    label: 'Accepted codes',
    value: kinds.length > 0 ? kinds.join(', ') : 'None',
    sources: [source],
    rule: 'most_specific',
  };
}

const staffHandler = (kind: StaffScreenKind): ScreenSettingsHandler => ({
  kind,
  async view(ctx, actor, query): Promise<SettingsView> {
    const specs = scanSettingsGroups(kind);
    const [stored, entries, effective, platform, entitlements] = await Promise.all([
      storedFor(ctx, actor, query),
      listSettings(ctx, `org:${query.orgId}`),
      getOrgSettings(ctx, query.orgId),
      getPlatformSettings(ctx),
      entitlementsOf(ctx, query.orgId),
    ]);
    const orgEntry = new Map(entries.map((entry) => [entry.key, entry]));
    const entitled = valuesInMode(entitlements, actor.mode);
    const chain = CHAIN[query.level];
    const groups: SettingsGroupView[] = [];
    let preset: SettingsPresetView | null = null;
    for (const spec of specs) {
      if (!(spec.levels as readonly Level[]).includes(query.level)) continue;
      const orgKey = (spec.pathsAt?.org ?? spec.paths)[0] ?? '';
      const org = spec.levels.includes('org') ? orgEntry.get(orgKey) : undefined;
      if (org?.blockedByPlatform) continue;
      const layers: LayerValues = {
        org: org?.source === 'org' ? org.value : undefined,
        setup: valueAt(stored.setup, spec.paths),
        session: valueAt(stored.session, spec.paths),
        device: valueAt(stored.device, spec.paths),
      };
      const effectiveValue =
        (effective as Record<string, unknown>)[orgKey] ??
        (platform as Record<string, unknown>)[orgKey];
      const baseline = org?.value ?? effectiveValue ?? (spec.key === 'arrangement' ? 'auto' : null);
      const own = pick(spec, chain, layers, baseline);
      const parent = pick(spec, parentChain(query.level), layers, baseline);
      const group: SettingsGroupView = {
        key: spec.key,
        source: own.source,
        value: own.value,
        parentValue: parent.value,
        parentSource: parent.source,
        levels: [...spec.levels],
      };
      if (spec.gate)
        group.gate = {
          key: spec.gate,
          included: entitledValue(spec.gate, entitled[spec.gate]),
          includedFrom: includedFrom(spec.gate),
        };
      if (query.level === 'device' && lacks(spec, stored.capabilities)) group.hidden = 'capability';
      if (spec.key === 'acceptedCodes') {
        const door = pick(
          spec,
          chain.filter((l) => l !== 'org'),
          layers,
          undefined,
        );
        group.effective = [
          acceptedLine(
            layers.org,
            layers.org !== undefined,
            door.source === 'default' ? null : { value: door.value, source: door.source as Level },
          ),
        ];
      }
      if (spec.key === 'arrangement') {
        const id = arrangementKeyOrAuto(own.value);
        if (galleryIds(kind, 'arrangement')?.includes(id))
          preset = { gallery: 'arrangement', id, source: own.source, edited: false };
      }
      groups.push(group);
    }
    return {
      kind,
      level: query.level,
      revision: stored.revision,
      presets: preset ? [preset] : [],
      groups,
    };
  },
  presets(gallery: ScreenGallery): ScreenPresetList {
    if (gallery !== 'look' && gallery !== 'arrangement')
      throw new ValidationError('This screen has no such gallery.', [
        { path: 'gallery', message: 'This screen has no such gallery.' },
      ]);
    return staffPresetList(kind, gallery);
  },
});

export const scannerSettingsHandler = staffHandler('scanner');
export const operatorSettingsHandler = staffHandler('operator');
