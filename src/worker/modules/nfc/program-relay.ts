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
import type { ProgramAuthority } from './repo-programs.ts';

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
 * Who may rekey a keyed Secure tag from a scanner credential: a staff device with a Manager bound on it, or an
 * admin signed in to that device's own managed setup, over any reader transport. A rekey authenticates under the
 * tag's stored K0, so the relay sees ciphertext only: no flag, report or transport is asked.
 * `blank` is never accepted here (`routes-programs.ts`, `refuseScannerBlank`): the factory K0 is public, so a
 * first keying hands every key to whatever carries it. `transport` is null on a continuation:
 * the hold's sealed state carries the one it started with.
 */
export async function scannerProgramAuthority(
  ctx: ServiceContext,
  actor: ScanActor,
  transport: string | null,
): Promise<ProgramAuthority> {
  const { scanner, orgId } = actor;
  if (actor.terminal || actor.apiKeyId) throw refuseRelay(ctx, orgId, 'principal');
  if (!scanner || !isStaffDeviceRole(scanner.deviceRole)) throw refuseRelay(ctx, orgId, 'device');
  const admin = actor.principal === 'admin';
  // An admin counts only through a managed setup (it carries the scanner); a bare admin session has no device.
  if (!admin && (!actor.staff || actor.role !== 'manager')) throw refuseRelay(ctx, orgId, 'staff');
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
    relay: { platform: 'device', transport: transport ?? '' },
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
