import type { z } from 'zod';
import type {
  DeviceTypeBulkSwitch,
  DeviceTypeBulkSwitchResultSchema,
} from '../../../shared/contracts/scan-device-type-switch.ts';
import { columnsOf } from '../../../shared/scan-roles.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { classOf, type Prepared, prepareSwitch, type Refusal } from './device-type-prepare.ts';
import { resultOf } from './device-type-switch.ts';
import { kickScreen } from './live.ts';
import { type BulkDevicePlan, commitTypeSwitchBatch } from './repo-device-type-bulk.ts';
import { resolveSessionScope } from './scanning-session-dto.ts';
import { loadScanningSession } from './scanning-sessions.ts';

type BulkResult = z.infer<typeof DeviceTypeBulkSwitchResultSchema>;
const STATUS = {
  DEVICE_TYPE_UNSUPPORTED: 422,
  KIOSK_SETTINGS_REQUIRED: 422,
  KIOSK_SETTINGS_INVALID: 422,
  FEATURE_NOT_INCLUDED: 403,
  SCANNING_DEVICE_CHANGED: 409,
} as const;

/** A refused batch changes nothing and names every refused device (`DeviceTypeBulkProblemSchema`). */
export class DeviceTypeBulkRefused extends AppError {
  readonly devices: { id: string; code: Refusal['code'] }[];
  constructor(devices: { id: string; code: Refusal['code'] }[]) {
    const first = devices[0]?.code ?? 'DEVICE_TYPE_UNSUPPORTED';
    super(first, STATUS[first], `${devices.length} of the devices cannot take this type.`);
    this.devices = devices;
  }
}

/**
 * `POST /scanning-sessions/{id}/devices/type`: one type for up to 50 devices, all or nothing. Each device
 * passes the single switch's checks, so one refusal refuses the batch and names every refused device; a
 * dry run returns each device's own refusal and warnings with a 200. The write is one grant that fences
 * every device's epoch (last write wins: the body carries no per-device revision) and audits each device.
 * A missing device, or one of another org, is the same 404 without saying which.
 */
export async function switchDeviceTypes(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  input: DeviceTypeBulkSwitch,
  authority: TenantPassWrite,
): Promise<BulkResult> {
  const parent = await loadScanningSession(ctx, sessionId);
  const scope = await resolveSessionScope(ctx, parent);
  const dry = input.dryRun === true;
  const prepared: Prepared[] = [];
  for (const id of input.deviceIds)
    prepared.push(await prepareSwitch(ctx, parent, scope, id, input, { soft: true }));
  const refused = prepared.flatMap((p) =>
    p.refusal ? [{ id: p.device.scanner_id, code: p.refusal.code }] : [],
  );
  if (!dry && refused.length > 0) throw new DeviceTypeBulkRefused(refused);
  const read = async () => ({
    dryRun: dry,
    devices: await Promise.all(
      prepared.map((p) => resultOf(ctx, parent, p.device.scanner_id, p, dry ? p.refusal : null)),
    ),
  });
  const changing = prepared.filter((p) => !p.changesNothing);
  if (dry || changing.length === 0) return read();
  const now = ctx.clock.now();
  await commitTypeSwitchBatch(ctx, {
    userId,
    authority,
    orgId: parent.org_id,
    sessionId,
    sessionEpoch: parent.config_epoch,
    gates: [...new Set(changing.flatMap((p) => p.needs))],
    devices: changing.map((p) => planOf(ctx, p, sessionId, authority, userId, now)),
  });
  for (const p of changing) await kickScreen(ctx, parent.org_id, parent.mode, p.device.scanner_id);
  const out = await read();
  return authority.kind === 'api_key'
    ? { ...out, devices: out.devices.map((d) => ({ ...d, adminName: null })) }
    : out;
}

function planOf(
  ctx: ServiceContext,
  p: Prepared,
  sessionId: string,
  authority: TenantPassWrite,
  userId: string,
  now: number,
): BulkDevicePlan {
  const { device, scanner, from, to, wanted } = p;
  const overrides = { ...p.stored };
  delete overrides.display;
  if (wanted !== undefined && wanted !== 'auto') overrides.display = { arrangement: wanted };
  if (classOf(to) === 'scan') delete overrides.follows;
  return {
    was: {
      epoch: device.scanner_epoch,
      role: device.device_role,
      kind: device.kind,
      surface: device.surface,
      name: device.name,
    },
    arrangement: wanted ?? null,
    write: {
      scannerId: device.scanner_id,
      historyId: ctx.ids.id(),
      sessionId,
      from,
      to,
      record: from !== to,
      kind: device.kind,
      unbind: classOf(from) !== classOf(to),
      settings:
        !p.kioskGiven || to !== 'kiosk'
          ? undefined
          : JSON.stringify({ ...p.storedSettings, kiosk: p.kioskNext }),
      overrides,
      effectiveSurface: columnsOf(to).surface,
      epochBefore: scanner.configEpoch,
      contactBefore: scanner.lastSeenAt,
      actorUserId: authority.kind === 'api_key' ? null : userId,
      now,
    },
  };
}
