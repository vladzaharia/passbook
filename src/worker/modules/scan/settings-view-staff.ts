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
  SettingsView,
} from '../../../shared/contracts/scan-settings-view.ts';
import { staffPresetList } from '../../../shared/scan-device-presets.ts';
import { type StaffScreenKind, scanSettingsGroups } from '../../../shared/scan-settings-groups.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import { AppError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  getOrgSettings,
  getPlatformSettings,
  listSettings,
  settingsRevision,
} from '../settings/service.ts';
import { mergeAcceptedLayers } from './accepted.ts';
import { staffPreview } from './preview-scan.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { setupRevisionOf } from './repo-setups.ts';
import { loadScanner } from './scanner-views.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { explainGroups } from './settings-view-explain.ts';
import type {
  ScreenSettingsActor,
  ScreenSettingsHandler,
  ScreenSettingsRead,
} from './settings-view-port.ts';
import { defaultFor } from './settings-view-staff-defaults.ts';
import { presetsFor } from './settings-view-staff-presets.ts';
import {
  CHAIN,
  type LayerValues,
  parentChain,
  pick,
  valueAt,
} from './settings-view-staff-resolve.ts';

type DeviceRole = Parameters<typeof defaultFor>[1];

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
  role: DeviceRole;
  capabilities: ReturnType<typeof readStoredCapabilities>;
}

const scannerNotFound = () => new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');

/** Reads the stored rows the level resolves over, and the level's revision (the one its own save checks). */
async function storedFor(
  ctx: ServiceContext,
  actor: ScreenSettingsActor,
  query: ScreenSettingsRead,
): Promise<Stored> {
  const { orgId } = query;
  if (query.level === 'org') {
    const { configRevision } = await settingsRevision(ctx, `org:${orgId}`);
    return { revision: configRevision ?? 0, role: 'scan', capabilities: null };
  }
  if (query.level === 'setup') {
    const scanner = await loadScanner(ctx, query.deviceId ?? '', actor.mode);
    if (scanner.orgId !== orgId) throw scannerNotFound();
    return {
      setup: objectOf(ctx, orgId, 'setup', scanner.settings),
      revision: (await setupRevisionOf(ctx.env.DB, orgId, scanner.id)) ?? 0,
      role: 'scan',
      capabilities: null,
    };
  }
  const session = await loadScanningSession(ctx, query.sessionId ?? '', actor.mode, orgId);
  const stored: Stored = {
    session: objectOf(ctx, orgId, 'session', session.settings),
    revision: session.updated_at,
    role: 'scan',
    capabilities: null,
  };
  if (query.level === 'session') return stored;
  const row = await scanningDeviceRow(ctx.env.DB, orgId, query.deviceId ?? '');
  if (!row || row.mode !== actor.mode || row.session_id !== session.id || row.revoked_at !== null)
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  return {
    ...stored,
    setup: objectOf(ctx, orgId, 'setup', row.settings),
    device: objectOf(ctx, orgId, 'device', row.overrides),
    revision: deviceConfigRevision(row),
    role: row.device_role,
    capabilities: readStoredCapabilities(row.capabilities),
  };
}

/** A device that reports it lacks what a group needs lists the group as "Not on this device". */
function lacks(spec: GroupSpec, caps: Stored['capabilities']): boolean {
  if (!caps || !spec.needs) return false;
  switch (spec.needs) {
    case 'camera':
      return caps.camera === 'unavailable';
    case 'keyboard':
      return !caps.keyboard;
    case 'touch':
      return !caps.touch;
    case 'nfc':
      return caps.native?.nfc.available === false && caps.nfcReader === undefined;
    case 'reader':
      return caps.nfcReader === undefined;
    default: {
      const unreachable: never = spec.needs;
      return unreachable;
    }
  }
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
    for (const spec of specs) {
      const readOnlyHere = spec.key === 'acceptedCodes' && query.level === 'device';
      if (!readOnlyHere && !(spec.levels as readonly Level[]).includes(query.level)) continue;
      const orgKey = (spec.pathsAt?.org ?? spec.paths)[0] ?? '';
      const org = spec.levels.includes('org') ? orgEntry.get(orgKey) : undefined;
      if (org?.blockedByPlatform) continue;
      if (spec.gate === 'nfc.tags' && !platform['nfc.tagsEnabled']) continue;
      const layers: LayerValues = {
        org: org?.source === 'org' ? org.value : undefined,
        setup: valueAt(stored.setup, spec.pathsAt?.setup ?? spec.paths),
        session: valueAt(stored.session, spec.pathsAt?.session ?? spec.paths),
        device: valueAt(stored.device, spec.pathsAt?.device ?? spec.paths),
      };
      const effectiveValue =
        (effective as Record<string, unknown>)[orgKey] ??
        (platform as Record<string, unknown>)[orgKey];
      const baseline = org?.value ?? effectiveValue ?? defaultFor(spec, stored.role);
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
      groups.push(group);
    }
    explainGroups(groups, query.level, {
      org: Object.fromEntries(
        entries.filter((entry) => entry.source === 'org').map((entry) => [entry.key, entry.value]),
      ),
      setup: stored.setup,
      session: stored.session,
      device: stored.device,
    });
    return {
      kind,
      level: query.level,
      revision: stored.revision,
      presets: presetsFor(kind, query.level, specs, groups),
      groups,
    };
  },
  preview: (request, view) => {
    if (request.kind !== 'scanner' && request.kind !== 'operator')
      throw new ValidationError('This preview is not for this screen.', [
        { path: 'kind', message: 'This preview is not for this screen.' },
      ]);
    return staffPreview(request, view);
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
