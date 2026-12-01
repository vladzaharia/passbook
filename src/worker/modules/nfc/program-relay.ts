import { transportAllows } from '../../../shared/contracts/reader-bridge.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { AuthContext } from '../../platform/auth-types.ts';
import { type Check, rowIs } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from '../scan/authority-checks.ts';
import { notFound } from './program-hold.ts';
import { programError } from './program-recover.ts';
import type { ProgramRelay } from './program-seal.ts';
import { adminReportedDevice, reportedCapabilities } from './repo-program-device.ts';
import type { ProgramAuthority } from './repo-programs.ts';

/** A relay is allowed or it is not: the refusal never says which condition failed. */
const refused = () => programError('TAG_PROGRAM_RELAY');

/**
 * Who may program a Secure tag, and over what. The keys never reach a browser, a kiosk or a Screen:
 * the caller is a staff device whose last report is the iOS or Android app, on a reader transport that
 * `PROGRAM_TRANSPORTS` allows, with a Manager bound on it (or an admin acting through that device).
 * `transport` is null on a continuation: the hold's sealed state carries the one it started with.
 */
export async function scannerProgramAuthority(
  ctx: ServiceContext,
  actor: ScanActor,
  transport: string | null,
): Promise<ProgramAuthority> {
  if (actor.terminal || actor.apiKeyId) throw refused();
  if (transport !== null && !transportAllows('program', transport)) throw refused();
  const { scanner } = actor;
  let scannerId: string;
  let platform: ProgramRelay['platform'] | undefined;
  const extra: Check[] = [];
  if (actor.principal === 'admin') {
    // An admin has no device of its own on the request: it acts through the device it last reported from.
    const device = await adminReportedDevice(ctx.env.DB, actor.orgId, actor.mode, actor.actor.id);
    if (!device) throw refused();
    scannerId = device.scannerId;
    platform = device.capabilities?.native?.platform;
    extra.push(
      rowIs(
        'scanners',
        scannerId,
        { credential_epoch: device.credentialEpoch, revoked_at: null },
        'actor',
      ),
    );
  } else {
    if (!scanner || !isStaffDeviceRole(scanner.deviceRole)) throw refused();
    if (!actor.staff || actor.role !== 'manager') throw refused();
    scannerId = scanner.id;
    platform = (await reportedCapabilities(ctx.env.DB, actor.orgId, scannerId))?.native?.platform;
  }
  if (!platform) throw refused();
  return {
    orgId: actor.orgId,
    mode: actor.mode,
    principal: scanPrincipal(actor),
    checks: [
      ...scanCapabilityChecks(actor),
      ...scanActorChecks(actor, { now: ctx.clock.now() }),
      ...extra,
    ],
    actor: { type: 'scanner', id: scannerId, staffId: actor.staff?.id ?? null },
    relay: { platform, transport: transport ?? '' },
    manager: true,
    rights: { assign: true, assignAll: true },
  };
}

/**
 * A live `nfc:keys` key of the org drives the org's own reader. It continues only its own holds and never
 * assigns a tag to a pass or person. Another org's key, a test-mode key and a platform key find nothing.
 */
export async function keyProgramAuthority(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  transport: string | null,
): Promise<ProgramAuthority> {
  if (auth?.kind !== 'api_key') throw refused();
  if (!auth.orgId || auth.mode !== 'live') throw notFound();
  if (transport !== null && !transportAllows('program', transport)) throw refused();
  const authority = await tenantAuthorityOf(ctx, auth, auth.orgId, 'scanning:manage');
  const relay: ProgramRelay = { platform: 'api', transport: transport ?? '' };
  return {
    orgId: auth.orgId,
    mode: auth.mode,
    principal: tenantPrincipal(authority),
    checks: capabilityChecks(authority),
    actor: { type: 'api_key', id: auth.keyId, staffId: null },
    relay,
    manager: false,
    rights: { assign: false, assignAll: false },
  };
}
