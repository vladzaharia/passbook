import type { Mode } from '../../../shared/contracts/common.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import type { Principal } from '../../platform/authority-principal.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from '../scan/authority-checks.ts';
import { bindRights } from './program-relay.ts';

/**
 * Who writes a Basic tag, and what that lets them do. Built from a staff device; the service never reads a
 * request. The hold names `actor`: only that actor completes it.
 */
export interface WriteAuthority {
  orgId: string;
  mode: Mode;
  principal: Principal;
  /** Keeps the caller live: capability, and for a device the scanner and staff epochs. */
  checks: Check[];
  actor: { type: 'scanner' | 'api_key' | 'user'; id: string; staffId: string | null };
  scannerId: string | null;
  /** An admin on a managed device: an org admin or a platform admin. A Manager on a device may not (D4). */
  mayLockForever: boolean;
  /** A Desk or Manager on a device, an admin, an org admin: is handed the passwords an earlier attempt may have set. */
  mayOpenPasswords: boolean;
  /** What the actor may assign: to a pass, and to a person. */
  rights: { assign: boolean; assignAll: boolean };
  /** A key limited to templates: spare tags and pass-scope bindings only. */
  limited: boolean;
  source: 'scanner' | 'admin';
}

/** A staff device, or an admin on that device's managed setup. A terminal, a key and a bare session are refused. */
export function scannerWriteAuthority(ctx: ServiceContext, actor: ScanActor): WriteAuthority {
  const { scanner, orgId } = actor;
  if (actor.terminal || actor.apiKeyId || !scanner)
    throw new ForbiddenError('Write tags on a scanner.', 'TAG_SCANNER_ONLY');
  const admin = actor.principal === 'admin';
  if (!admin && !actor.staff)
    throw new ForbiddenError('Sign in on the scanner to write tags.', 'TAG_ASSIGN_FORBIDDEN');
  return {
    orgId,
    mode: actor.mode,
    principal: scanPrincipal(actor),
    checks: [...scanCapabilityChecks(actor), ...scanActorChecks(actor, { now: ctx.clock.now() })],
    actor: { type: 'scanner', id: scanner.id, staffId: actor.staff?.id ?? null },
    scannerId: scanner.id,
    mayLockForever: admin,
    mayOpenPasswords: admin || actor.role === 'manager' || actor.role === 'desk',
    rights: admin ? { assign: true, assignAll: true } : bindRights(actor),
    limited: false,
    source: 'scanner',
  };
}

const CODES = { lineage: 'TAG_HOLDER_CHANGED', stale: 'TAG_HOLDER_CHANGED' } as const;

/** The grant of every write: the caller's own checks first, then this call's. */
export function writeGrant(
  ctx: ServiceContext,
  a: WriteAuthority,
  checks: Check[] = [],
  tables: readonly string[] = ['nfc_tag_writes'],
): Grant {
  return grant(ctx, {
    purpose: 'org_mode.nfc.tag.write',
    principal: a.principal,
    checks: [...a.checks, ...checks],
    codes: CODES,
    tables: [...tables],
  });
}
