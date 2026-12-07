import type { z } from 'zod';
import type {
  TagDeviceReportSchema,
  TagJobKind,
  TagWriteSource,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import { transportAllows } from '../../../shared/contracts/reader-bridge.ts';
import { grant } from '../../platform/authority.ts';
import { lte } from '../../platform/authority-expr.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from '../scan/authority-checks.ts';
import type { ScanActor } from '../scan/guard.ts';

/** A report older than this is stale: the device may have left (§2.3). */
export const TAG_CAPS_STALE_MS = 10 * 60_000;

/** A source's transport as a key transport: the built-in reader, or a reader over USB. Bluetooth keys nothing. */
export function keyTransportOf(s: Pick<TagWriteSource, 'source' | 'transport'>): string {
  return s.source === 'builtin' ? 'builtin' : s.transport;
}
const keysOver = (s: TagWriteSource): boolean => transportAllows('key', keyTransportOf(s));

type Lock = 'none' | 'password' | 'permanent';

/**
 * Whether a source can do a job: write and spares need the Basic or Link tier; a lock needs `lockable` and a
 * shell that verifies holds (`holdVerified: false` caps a source at lock `none`); `rekey` needs the relay and verified holds.
 */
export function sourceFits(
  s: TagWriteSource,
  kind: TagJobKind | undefined,
  lock: Lock | undefined,
): boolean {
  if (kind === 'rekey') return s.program && s.holdVerified;
  if (kind === 'key') return s.program && s.holdVerified && s.keying === true && keysOver(s);
  if (kind && !s.tiers.some((t) => t === 'basic' || t === 'link')) return false;
  if (lock && lock !== 'none') return s.lockable && s.holdVerified;
  return true;
}

/** The report of a device that writes, stored beside (never inside) the device's config revision. */
export async function reportTagDevice(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof TagDeviceReportSchema>,
): Promise<void> {
  if (actor.principal !== 'scanner' || !actor.scanner)
    throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.nfc.tag.device_caps',
    principal: scanPrincipal(actor),
    checks: [...scanCapabilityChecks(actor), ...scanActorChecks(actor, { now })],
    tables: ['nfc_tag_device_caps'],
  });
  g.upsert(
    'nfc_tag_device_caps',
    ['scanner_id', 'caps_json', 'reported_at'],
    [actor.scanner.id, JSON.stringify(body.tagWrite), now],
    { update: ['caps_json', 'reported_at'], where: { reported_at: lte(now) } },
  );
  await g.commit();
}
