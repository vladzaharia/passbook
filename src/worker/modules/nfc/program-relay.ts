import { transportAllows } from '../../../shared/contracts/reader-bridge.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { AuthContext } from '../../platform/auth-types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { keysetOf } from '../api-keys/repo-family.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from '../scan/authority-checks.ts';
import { tagRights } from '../scan/tags-inspect.ts';
import { programError } from './program-recover.ts';
import type { ProgramRelay } from './program-seal.ts';
import { reportedCapabilities } from './repo-program-device.ts';
import type { ProgramAuthority } from './repo-programs.ts';

/** On unless "0" (the kill switch). "Native" is the device's own report until the attested relay vouches for it. */
export const programRelayEnabled = (env: { DEVICE_PROGRAM_RELAY_ENABLED?: string }): boolean =>
  env.DEVICE_PROGRAM_RELAY_ENABLED !== '0';

/**
 * A relay is allowed or it is not: the refusal never says which condition failed. The log keeps the reason
 * under a stable code, never the tag, the transcript or a key.
 */
export function refuseRelay(ctx: ServiceContext, orgId: string | null, reason: string) {
  ctx.log.warn('nfc.program.relay_refused', { orgId, code: 'TAG_PROGRAM_RELAY', reason });
  return programError('TAG_PROGRAM_RELAY');
}

/** What the scanner's own tag settings let this device bind; `never` and an admin principal bind nothing. */
export function bindRights(actor: ScanActor): { assign: boolean; assignAll: boolean } {
  try {
    const rights = tagRights(actor);
    return { assign: rights.assign !== 'never', assignAll: rights.assignAll !== 'never' };
  } catch {
    // tagRights refuses an admin, a role below Desk and `never`: each means no binding here.
    return { assign: false, assignAll: false };
  }
}

/**
 * Who may program a Secure tag, and over what. The keys never reach a browser, a kiosk or a Screen:
 * the caller is a staff device whose fresh report is the iOS or Android app, on a reader transport that
 * `PROGRAM_TRANSPORTS` allows, with a Manager bound on it, or an admin signed in to that device's own managed
 * setup. `transport` is null on a continuation: the hold's sealed state carries the one it started with.
 * The device path is off (`DEVICE_PROGRAM_RELAY_ENABLED`) until the attested relay can vouch for "native".
 */
export async function scannerProgramAuthority(
  ctx: ServiceContext,
  actor: ScanActor,
  transport: string | null,
): Promise<ProgramAuthority> {
  const { scanner, orgId } = actor;
  if (!programRelayEnabled(ctx.env)) throw refuseRelay(ctx, orgId, 'flag_off');
  if (actor.terminal || actor.apiKeyId) throw refuseRelay(ctx, orgId, 'principal');
  if (transport !== null && !transportAllows('program', transport))
    throw refuseRelay(ctx, orgId, 'transport');
  if (!scanner || !isStaffDeviceRole(scanner.deviceRole)) throw refuseRelay(ctx, orgId, 'device');
  const admin = actor.principal === 'admin';
  // An admin counts only through a managed setup (it carries the scanner); a bare admin session has no device.
  if (!admin && (!actor.staff || actor.role !== 'manager')) throw refuseRelay(ctx, orgId, 'staff');
  const report = await reportedCapabilities(
    ctx.env.DB,
    orgId,
    scanner.id,
    actor.mode,
    ctx.clock.now(),
  );
  const platform = report?.native?.platform;
  if (!platform) throw refuseRelay(ctx, orgId, 'report');
  return {
    orgId,
    mode: actor.mode,
    principal: scanPrincipal(actor),
    checks: [...scanCapabilityChecks(actor), ...scanActorChecks(actor, { now: ctx.clock.now() })],
    actor: {
      type: 'scanner',
      id: scanner.id,
      staffId: actor.staff?.id ?? null,
      userId: admin ? actor.actor.id : null,
    },
    relay: { platform, transport: transport ?? '' },
    manager: !admin && actor.role === 'manager',
    rights: bindRights(actor),
  };
}

/**
 * A live `nfc:keys` or `nfc:program` key of the org drives the org's own reader; an `nfc:program` station key reaches only its keyset. It continues only its own holds and never
 * assigns a tag to a pass or person. Another org's key, a test-mode key and a platform key are refused alike.
 */
export async function keyProgramAuthority(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  transport: string | null,
): Promise<ProgramAuthority> {
  if (auth?.kind !== 'api_key') throw refuseRelay(ctx, null, 'principal');
  if (!auth.orgId || auth.mode !== 'live') throw refuseRelay(ctx, auth.orgId ?? null, 'key');
  if (transport !== null && !transportAllows('program', transport))
    throw refuseRelay(ctx, auth.orgId, 'transport');
  if (!auth.scopes.some((s) => s === 'nfc:keys' || s === 'nfc:program'))
    throw refuseRelay(ctx, auth.orgId, 'key');
  // A station key (`nfc:program` alone) is bound to one keyset at mint; without the binding it is refused.
  const bound = auth.scopes.includes('nfc:keys') ? null : await keysetOf(ctx.env.DB, auth.keyId);
  if (!auth.scopes.includes('nfc:keys') && bound === null)
    throw refuseRelay(ctx, auth.orgId, 'key');
  const authority = await tenantAuthorityOf(ctx, auth, auth.orgId, 'scanning:manage');
  const relay: ProgramRelay = { platform: 'api', transport: transport ?? '' };
  return {
    ...(bound ? { keysetId: bound } : {}),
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
