import type { OrgCapability } from '../../../shared/contracts/org-membership.ts';
import { isKioskRole, isMonitorRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import {
  type Check,
  exactlyOne,
  orgRevision,
  rawCheck,
  rowIs,
} from '../../platform/authority-checks.ts';
import { gt } from '../../platform/authority-expr.ts';
import type { Principal } from '../../platform/authority-principal.ts';
import { capabilityChecks } from '../passes/repo-authority.ts';
import { epochsMissing } from './authority-capture.ts';

export { captureScanEpochs } from './authority-capture.ts';

import type { ScanActor } from './actor.ts';
import {
  apiKeyActsCheck,
  deviceAwakeCheck,
  eventsAtEpochsCheck,
  noScannerTemplatesCheck,
  noStaffBindingCheck,
  scannerTemplateCheck,
  sessionAcceptsTemplateCheck,
  sessionAdmitsTemplateCheck,
} from './repo-scan-checks.ts';
import type { ScanEventRow } from './repo-scope.ts';
import { bindingNotEnded } from './repo-staff-binding-check.ts';
import { scanEpochsOf } from './scan-epochs.ts';
import { staffLimitsOf } from './staff-limits.ts';

/** The principal a scan write or read is granted to. Throws `SCAN_EPOCHS_MISSING` when the guard did not capture epochs. */
export function scanPrincipal(actor: ScanActor): Principal {
  if (actor.principal === 'scanner') {
    const scanner = scanEpochsOf(actor)?.scanner;
    if (!scanner || scanner.id !== actor.actor.id) throw epochsMissing();
    return { kind: 'scanner', scannerId: scanner.id, credentialEpoch: scanner.credential };
  }
  const authority = actor.tenantAuthority;
  if (
    authority?.kind !== 'session' ||
    authority.orgId !== actor.orgId ||
    authority.userId !== actor.actor.id
  )
    throw epochsMissing();
  // `orgAccessRevision` is the org's access revision: a suspend and reactivate since capture refuses.
  return {
    kind: 'membership',
    via: 'session',
    membershipId: authority.membershipId,
    sessionIdHash: authority.sessionId,
    orgAccessRevision: authority.orgAccessRevision,
    mode: actor.mode,
  };
}

/**
 * An admin acts through its membership's roles: they must still grant the capability the guard admitted it
 * for, or `required` when the operation pins its own.
 */
export const scanCapabilityChecks = (actor: ScanActor, required?: OrgCapability): Check[] =>
  actor.principal === 'admin' && actor.tenantAuthority
    ? capabilityChecks(
        required ? { ...actor.tenantAuthority, capability: required } : actor.tenantAuthority,
      )
    : [];

export interface ScanChecksInput {
  now: number;
  /** A second event the operation depends on (for example the pass's event). */
  event?: ScanEventRow | null;
  /** The scanned pass's template; only this template's membership is checked, not every scoped one. */
  templateId?: string;
  /** Relaxations only a read may ask for; a write never passes them. */
  read?: ScanReadRelaxations;
}

/** What the session read fence allows beyond a write's checks (`scan/read-authority.ts`). */
export interface ScanReadRelaxations {
  /** A paused session compares its `config_epoch` only: its status is in the bump set. */
  pausedSession?: boolean;
  /** A monitor screen has no staff binding to check. */
  stafflessMonitor?: boolean;
  /** A scan-role device's control socket is bound to the device, not to whoever is signed in. */
  deviceSocket?: boolean;
  /** An invalid scanner scope is redacted by the caller, so no scope-derived check applies. */
  invalidScope?: boolean;
}

/**
 * Staleness and binding checks for the actor, as grant checks. Liveness of the credential, expiry
 * and org status come from the principal; these cover what the actor derived its scope from.
 * Config drift is `config` (409 `SCAN_CONFIG_CHANGED`, no unpair). Staff drift uses `staff` (409
 * `SCAN_STAFF_CHANGED`, no unpair; `actor` would unpair the device). An actor the
 * guard never captured throws `SCAN_EPOCHS_MISSING` (500).
 */
export function scanActorChecks(actor: ScanActor, input: ScanChecksInput): Check[] {
  const epochs = scanEpochsOf(actor);
  if (!epochs) throw epochsMissing();
  // A till's key acts through its terminal: the key must still be live, in this org and mode, at commit.
  // The SQL tenant is the principal's own org: it must be the org the JS actor (and the binds) name.
  const checks: Check[] = [{ reason: 'actor', ok: (b) => `a.org_id = ${b.bind(actor.orgId)}` }];
  if (actor.apiKeyId && actor.scanner) {
    if (actor.apiKeyOrgRevision === undefined) throw epochsMissing();
    checks.push(
      apiKeyActsCheck(actor.apiKeyId, actor.scanner.id, input.now),
      orgRevision(actor.apiKeyOrgRevision),
    );
    // The sandbox branch of the key check names no mode; this pins it (a developer org holds no Live key).
    if (actor.apiKeySandbox) checks.push(rawCheck('actor', "a.mode = 'test'"));
  }
  const read = input.read ?? {};
  const { scanner, scanningSession: session } = actor;
  if (scanner) {
    if (epochs.scanner?.id !== scanner.id) throw epochsMissing();
    checks.push(
      rowIs(
        'scanners',
        scanner.id,
        { config_epoch: epochs.scanner.config, revoked_at: null },
        'config',
      ),
    );
    // The scanner principal carries its credential epoch itself; an admin acting through a managed
    // scanner is refused when that device is re-paired.
    if (actor.principal === 'admin')
      checks.push(
        rowIs('scanners', scanner.id, { credential_epoch: epochs.scanner.credential }, 'actor'),
      );
    if (actor.principal === 'scanner' && !actor.terminal) {
      checks.push(deviceAwakeCheck(scanner.id, input.now));
      if (actor.staff) {
        if (epochs.staff?.id !== actor.staff.id) throw epochsMissing();
        checks.push(
          rowIs(
            'scan_staff',
            actor.staff.id,
            { auth_epoch: epochs.staff.auth, disabled_at: null },
            'staff',
          ),
        );
        // A one-act approver holds no binding on the device: its staff row is the whole check.
        if (!epochs.staff.oneAct)
          checks.push(
            exactlyOne(
              'scanners',
              {
                id: scanner.id,
                staff_id: actor.staff.id,
                staff_auth_epoch: epochs.staff.auth,
                staff_seen_at: gt(input.now - staffLimitsOf(scanner.deviceRole).idleMs - 1),
              },
              undefined,
              'staff',
            ),
            bindingNotEnded(scanner.id, input.now, scanner.deviceRole),
          );
      }
      // No staff was derived: the device must still have no valid binding (none, expired or disabled).
      // A kiosk is exempt (K-D4): its own acts run as the device (`kioskPrincipal`), whoever is signed
      // in, and read nothing from the binding; a person's act on it carries that person and is checked above.
      else if (isKioskRole(scanner.deviceRole)) {
        // A staff-null kiosk act runs as the guest device: no role yet, or the configured one, never a person's.
        if (actor.role !== null && actor.role !== actor.settings.roleWithoutSignIn)
          throw epochsMissing();
      } else if (
        !(
          (read.stafflessMonitor && isMonitorRole(scanner.deviceRole)) ||
          (read.deviceSocket && isStaffDeviceRole(scanner.deviceRole))
        )
      )
        checks.push(noStaffBindingCheck(scanner.id, input.now));
    }
  }
  if (session) {
    if (epochs.session?.id !== session.id) throw epochsMissing();
    const paused = read.pausedSession === true && session.status === 'paused';
    if (session.status !== 'active' && !paused) return [rawCheck('config', '0')];
    checks.push(
      rowIs(
        'scanning_sessions',
        session.id,
        paused
          ? { config_epoch: epochs.session.config }
          : { config_epoch: epochs.session.config, status: 'active' },
        'config',
      ),
    );
    if (scanner)
      checks.push(
        exactlyOne(
          'scanning_devices',
          { scanner_id: scanner.id, session_id: session.id },
          undefined,
          'config',
        ),
      );
  }
  if (actor.event) {
    const epoch = epochs.events[actor.event.id];
    if (epoch === undefined) throw epochsMissing();
    checks.push(
      rowIs('scan_events', actor.event.id, { config_epoch: epoch, archived_at: null }, 'config'),
    );
  } else if (actor.events) {
    const pairs = actor.events.map(({ event }): [string, number] => {
      const epoch = epochs.events[event.id];
      if (epoch === undefined) throw epochsMissing();
      return [event.id, epoch];
    });
    checks.push(eventsAtEpochsCheck(pairs));
  }
  // The operation's own event is usually not the actor's: its epoch was not captured at the guard,
  // so compare its configuration columns instead.
  const other = input.event;
  if (other && other.id !== actor.event?.id) {
    const epoch = epochs.events[other.id];
    checks.push(
      rowIs(
        'scan_events',
        other.id,
        epoch !== undefined
          ? { config_epoch: epoch, archived_at: null }
          : {
              archived_at: null,
              match_input: other.matchInput,
              match_values: other.matchValues,
              opens_at: other.opensAt,
              closes_at: other.closesAt,
              time_zone: other.timeZone,
              capacity: other.capacity,
              reentry: other.reentry,
            },
        'config',
      ),
    );
  }
  // An invalid scope is redacted by the caller: it must carry no scope at all.
  if (
    read.invalidScope &&
    actor.invalidScannerScope &&
    (actor.event || actor.templateIds.length > 0 || actor.settings.acceptAllTemplates === true)
  )
    return [rawCheck('config', '0')];
  const { templateId } = input;
  const scoped = !(read.invalidScope && actor.invalidScannerScope);
  if (templateId && scoped) {
    if (actor.event)
      checks.push(
        exactlyOne(
          'scan_event_templates',
          { event_id: actor.event.id, template_id: templateId },
          'event_id',
          'config',
        ),
      );
    else if (session && actor.events)
      checks.push(sessionAdmitsTemplateCheck(session.id, templateId));
    else if (session && actor.templateIds.length > 0)
      checks.push(sessionAcceptsTemplateCheck(session.id, templateId));
    else if (scanner && !session && actor.templateIds.length > 0)
      checks.push(scannerTemplateCheck(scanner.id, templateId));
  }
  // scanner_templates has no epoch: an unrestricted scanner must still have no template list.
  if (scoped && scanner && !session && !actor.event && actor.templateIds.length === 0)
    checks.push(noScannerTemplatesCheck(scanner.id));
  return checks;
}
