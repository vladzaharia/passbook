import type { Mode } from '../../../shared/contracts/common.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import type { Principal } from '../../platform/authority-principal.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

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
  /**
   * Retained seals of other jobs (§4.1), decided by the job and its creator, never by the staff on the device:
   * `foreign` is the creator's right, `passId` the job's target pass (null for spares), `cap` the foreign tags it may open.
   */
  passwords?: { foreign: boolean; passId: string | null; cap: number };
  /** What the actor may assign: to a pass, and to a person. */
  rights: { assign: boolean; assignAll: boolean };
  /** A key limited to templates: spare tags and pass-scope bindings only. */
  limited: boolean;
  source: 'scanner' | 'admin';
  /** The tag job this write runs under: its actor key is `job:<jobId>:scanner:<id>`. */
  jobId?: string;
  /** The job's creator: the audit principal of a job's events, the device riding in the detail. */
  creator?: { type: 'user' | 'api_key'; id: string };
}

/** Who the audit names: the job's creator when there is one (the device and job ride in the detail), else the actor. */
export function auditWho(a: {
  actor: { type: string; id: string };
  creator?: { type: 'user' | 'api_key'; id: string };
  jobId?: string;
}): { type: string; id: string; detail: Record<string, unknown> } {
  return a.creator
    ? {
        type: a.creator.type,
        id: a.creator.id,
        detail: { scannerId: a.actor.id, ...(a.jobId ? { jobId: a.jobId } : {}) },
      }
    : { type: a.actor.type, id: a.actor.id, detail: {} };
}

const CODES = { lineage: 'TAG_HOLDER_CHANGED', stale: 'TAG_HOLDER_CHANGED' } as const;

/** The grant of every write: the caller's own checks first, then this call's. */
export function writeGrant(
  ctx: ServiceContext,
  a: WriteAuthority,
  checks: Check[] = [],
  tables: readonly string[] = ['nfc_tag_writes'],
  codes: Record<string, string> = CODES,
): Grant {
  return grant(ctx, {
    purpose: 'org_mode.nfc.tag.write',
    principal: a.principal,
    checks: [...a.checks, ...checks],
    codes,
    tables: [...tables],
  });
}
