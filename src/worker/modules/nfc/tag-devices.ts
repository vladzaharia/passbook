import type { Mode } from '../../../shared/contracts/common.ts';
import type {
  TagDevice,
  TagJobKind,
  TagWriteSource,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanHub } from '../scan/live.ts';
import { type DeviceFacts, jobDevices } from './repo-tag-devices.ts';
import { sourceFits, TAG_CAPS_STALE_MS } from './tag-device-caps.ts';

type Lock = 'none' | 'password' | 'permanent';
type Unavailable = NonNullable<TagDevice['unavailable']>;

/** The first reason in §2.3 order a device cannot take the job; mode never differs, the list is one mode (D14). */
export function unavailableFor(
  d: DeviceFacts,
  online: boolean,
  now: number,
  kind?: TagJobKind,
  lock?: Lock,
): Unavailable | null {
  if (!d.takesJobs) return 'type';
  if (!online) return 'offline';
  if (!d.caps || d.reportedAt === null || d.reportedAt < now - TAG_CAPS_STALE_MS) return 'stale';
  if (!d.caps.sources.some((s) => sourceFits(s, kind, lock))) return 'no_write';
  if (d.assign === 'never') return 'requests_off';
  if (d.busy) return 'busy';
  return null;
}

async function onlineSet(ctx: ServiceContext, orgId: string, mode: Mode, ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  try {
    return new Set(await scanHub(ctx, orgId, mode).connected(ids));
  } catch {
    ctx.log.warn('tag.job.hub_failed', { orgId, code: 'TAG_JOB_HUB_FAILED' });
    return new Set<string>();
  }
}

/** The devices a creator can offer a job to, the ones that can take it first, by when the creator last used them. */
export async function listTagDevices(
  ctx: ServiceContext,
  input: { orgId: string; mode: Mode; creatorId: string; kind?: TagJobKind; lock?: Lock },
): Promise<TagDevice[]> {
  const now = ctx.clock.now();
  const devices = await jobDevices(ctx.env.DB, input.orgId, input.mode, input.creatorId, now);
  const online = await onlineSet(
    ctx,
    input.orgId,
    input.mode,
    devices.filter((d) => d.takesJobs).map((d) => d.id),
  );
  const views = devices.map((d) => {
    const sources: TagWriteSource[] = d.caps?.sources ?? [];
    return {
      id: d.id,
      name: d.name,
      sessionName: d.sessionName,
      mode: input.mode,
      role: d.role,
      atDoor: d.role === 'door' && !d.operator,
      online: online.has(d.id),
      unavailable: unavailableFor(d, online.has(d.id), now, input.kind, input.lock),
      sources,
      reportedAt: d.reportedAt,
      lastUsedAt: d.lastUsedAt,
    } satisfies TagDevice;
  });
  const rank = (v: TagDevice) => (v.unavailable === null ? 0 : 1);
  return views.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) ||
      a.name.localeCompare(b.name),
  );
}

/** One device as a job create sees it, or null when it is not in this org and mode. */
export async function tagDeviceFor(
  ctx: ServiceContext,
  input: {
    orgId: string;
    mode: Mode;
    creatorId: string;
    deviceId: string;
    kind: TagJobKind;
    lock: Lock;
  },
): Promise<{ device: TagDevice; sources: TagWriteSource[] } | null> {
  const list = await listTagDevices(ctx, input);
  const device = list.find((d) => d.id === input.deviceId);
  return device ? { device, sources: device.sources } : null;
}
