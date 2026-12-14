import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isKioskRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  UnauthenticatedError,
} from '../../platform/errors.ts';
import { safeEqualBytes } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { cancelAdmitOnAct } from '../kiosk/handles.ts';
import { captureCredentialKeyEnv } from '../passes/credential-keyset.ts';
import { type ScanActor, scanScannerCsrfProof, withRole } from './actor.ts';
import { captureScanEpochs } from './authority-checks.ts';
import { getScanner, type ScannerRow, scannerEpochsOf } from './repo-device.ts';
import { bindStaff, unbindStaff } from './repo-device-staff.ts';
import { staffSearchStmt } from './repo-session.ts';
import { getStaff } from './repo-staff.ts';
import { scanEpochsOf } from './scan-epochs.ts';
import { scannerRefusal } from './scanner-credential-lost.ts';
import { bindScanningSession } from './scanning-workspace.ts';
import { buildSession } from './session.ts';
import { boundStaff } from './staff-binding.ts';
import { checkPin } from './staff-pin.ts';
import { countNamedMiss, guardNamedDay } from './staff-pin-day.ts';
import { checkPinOnly } from './staff-pin-only.ts';
import { afterVerifiedPin } from './staff-pin-tag.ts';
import { checkSignInFence } from './staff-sign-in-fence.ts';
import { staffScope } from './staff-usable.ts';

/** Staff sign-in belongs to a paired scanner device; a terminal, a screen or an admin has none. */
function staffScanner(actor: ScanActor) {
  if (actor.principal !== 'scanner' || actor.terminal || !actor.scanner)
    throw new ForbiddenError(
      'Staff sign-in is only available on a paired scanner.',
      'STAFF_SIGN_IN_UNAVAILABLE',
    );
  return actor.scanner;
}

export function requireSignIn(actor: ScanActor) {
  const scanner = staffScanner(actor);
  if (!actor.settings.staffSignIn)
    throw new ForbiddenError(
      'Staff sign-in is not enabled on this scanner.',
      'STAFF_SIGN_IN_DISABLED',
    );
  return scanner;
}

/**
 * Re-read the binding after a mutation, in case another staff change won the race. The mutation has
 * committed, so a capture that lost a race to a later change is rebuilt from the rows as they are now.
 */
export async function staffSession(
  ctx: ServiceContext,
  actor: ScanActor,
  /** A sign-in this request just verified: its binding follows a role change that landed before the readback. */
  signedIn?: {
    staffId: string;
    pinHash: string;
    pinSetAt: number;
    authBump: number;
    session?: { id: string; configEpoch: number };
  },
): Promise<ScanSession> {
  const previous = staffScanner(actor);
  const keyEnv = captureCredentialKeyEnv(ctx.env);
  for (let attempt = 0; ; attempt++) {
    const scanner = await getScanner(ctx.env.DB, previous.id);
    if (
      !scanner ||
      scanner.orgId !== actor.orgId ||
      scanner.tokenHash !== previous.tokenHash ||
      scanner.revokedAt !== null
    )
      throw new UnauthenticatedError('Pair this scanner to continue.', 'SCANNER_UNAUTHENTICATED');
    if (scanner.mode !== actor.mode)
      throw new ConflictError('Configuration changed. Reload and retry.', 'SCAN_CONFIG_CHANGED');
    if (!isStaffDeviceRole(scanner.deviceRole) && !isKioskRole(scanner.deviceRole))
      throw new ForbiddenError('This device is a screen.', 'SCREEN_ONLY');
    if (!scanner.csrfSecret || !actor.scannerCsrfProof)
      throw new UnauthenticatedError('Pair this scanner to continue.', 'SCANNER_UNAUTHENTICATED');
    const proof = await scanScannerCsrfProof(keyEnv, scanner.id, scanner.csrfSecret);
    const encoder = new TextEncoder();
    if (!safeEqualBytes(encoder.encode(proof), encoder.encode(actor.scannerCsrfProof)))
      throw new UnauthenticatedError('Pair this scanner to continue.', 'SCANNER_UNAUTHENTICATED');
    scanner.csrfSecret = null;
    const staff = scanner.staffId
      ? await getStaff(ctx.env.DB, actor.orgId, scanner.staffId, actor.mode)
      : null;
    // Same person, same verified PIN (not reset), same badge state, still active: only a role or name
    // moved since the bind, so bind again at the committed epoch under the fence a first sign-in meets.
    if (
      signedIn &&
      attempt < 3 &&
      staff &&
      staff.authEpoch !== undefined &&
      staff.authEpoch !== scanner.staffAuthEpoch &&
      staff.id === signedIn.staffId &&
      staff.pinHash === signedIn.pinHash &&
      staff.pinSetAt === signedIn.pinSetAt &&
      staff.authBump === signedIn.authBump &&
      !staff.pinResetRequired &&
      staff.disabledAt === null
    ) {
      // A refused retry ends the stale binding now, so the next request does not audit its end.
      try {
        if (scannerEpochsOf(scanner).config !== scannerEpochsOf(previous).config)
          throw new ConflictError(
            'The scanner or staff member changed. Try again.',
            'SCAN_STAFF_CHANGED',
          );
        await checkSignInFence(ctx, scanner, staff);
      } catch (error) {
        // The refusal is the answer; a failed cleanup must not replace it.
        await unbindStaff(ctx, scanner).catch((unbindError: unknown) => {
          ctx.log.error('scan.staff_unbind_failed', {
            scannerId: scanner.id,
            code: unbindError instanceof AppError ? unbindError.code : 'SCAN_STAFF_UNBIND_FAILED',
          });
        });
        throw error;
      }
      await bindStaff(
        ctx,
        previous,
        { id: staff.id, authEpoch: staff.authEpoch },
        signedIn.session,
      ).catch(async (error: unknown) => {
        throw await scannerRefusal(ctx, actor, error);
      });
      continue;
    }
    actor.scanner = scanner;
    delete actor.scanningSession;
    await bindScanningSession(ctx, actor);
    withRole(actor, actor.settings.staffSignIn ? await boundStaff(ctx, scanner, staff) : null);
    try {
      // The sign-in changed who the actor is: capture the epochs of the new staff member and workspace.
      await captureScanEpochs(ctx.env.DB, actor, scannerEpochsOf(scanner), staff?.pinHash);
    } catch (error) {
      if (attempt < 3 && error instanceof ConflictError) continue;
      throw error;
    }
    return buildSession(ctx, actor);
  }
}

/** The people this scanner's org lets sign in, matching a name. */
export async function searchStaff(ctx: ServiceContext, actor: ScanActor, q: string) {
  requireSignIn(actor);
  const rows = await staffSearchStmt(
    ctx.env.DB,
    actor.orgId,
    q,
    staffScope(actor.mode, actor.scanner?.id),
  ).all<{
    id: string;
    name: string;
  }>();
  return { items: rows.results, nextCursor: null };
}

/** A name and PIN: counted against the person's and the device's budgets, a miss included. */
export async function verifyNamedPin(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staff: Parameters<typeof checkPin>[1]['staff'],
  staffId: string,
  pin: string,
): Promise<void> {
  // Only a person who exists is counted, so unknown names cannot grow the counters.
  if (staff) await guardNamedDay(ctx, scanner.id, staffId, scanner.mode);
  await checkPin(ctx, { scannerId: scanner.id, orgId: scanner.orgId, staffId, staff, pin }).catch(
    async (error: unknown) => {
      if (staff)
        await countNamedMiss(
          ctx,
          { orgId: scanner.orgId, scannerId: scanner.id, staffId, mode: scanner.mode },
          error,
        );
      throw error;
    },
  );
}

/** Bind a staff member to the scanner after a PIN check; the session is read back as committed. */
export async function signInStaff(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { staffId?: string | undefined; pin: string },
): Promise<ScanSession> {
  const scanner = requireSignIn(actor);
  const { staffId, pin } = input;
  // A kiosk signs in by PIN alone; a name would route around its own counters.
  if (isKioskRole(scanner.deviceRole) && staffId)
    throw new BadRequestError('A kiosk signs in with a PIN only.');
  // With no name, the PIN picks the person among the org's active staff.
  const staff = staffId
    ? await getStaff(ctx.env.DB, actor.orgId, staffId, staffScope(actor.mode, scanner.id))
    : await checkPinOnly(ctx, scanner, pin);
  if (staffId) await verifyNamedPin(ctx, scanner, staff, staffId, pin);
  // An unattended screen never shows the new PIN the server sets: that is fetched on a staff device.
  if (
    isKioskRole(scanner.deviceRole) &&
    staff &&
    (await getStaff(ctx.env.DB, actor.orgId, staff.id, staffScope(actor.mode, scanner.id)))
      ?.pinResetRequired
  )
    throw new AppError(
      'KIOSK_PIN_RESET',
      409,
      'Set your PIN on a staff device, then sign in here.',
    );
  if (staff) await checkSignInFence(ctx, scanner, staff);
  const bound = actor.scanningSession;
  const sessionEpoch = scanEpochsOf(actor)?.session;
  if (!staff || staff.authEpoch === undefined || (bound && sessionEpoch?.id !== bound.id))
    throw new ConflictError(
      'The scanner or staff member changed. Try again.',
      'SCAN_STAFF_CHANGED',
    );
  await afterVerifiedPin(ctx, scanner, staff.id, pin);
  await bindStaff(
    ctx,
    scanner,
    { id: staff.id, authEpoch: staff.authEpoch },
    bound && sessionEpoch ? { id: bound.id, configEpoch: sessionEpoch.config } : undefined,
    // A Manager's PIN alone signs in at door authority; their PIN again raises it.
    !staffId && staff.role === 'manager',
  ).catch(async (error: unknown) => {
    throw await scannerRefusal(ctx, actor, error);
  });
  // Staff at the screen end a pending remote admit, so a late grant never greets the next guest (K-D18).
  if (isKioskRole(scanner.deviceRole)) await cancelAdmitOnAct(ctx, actor);
  return staffSession(ctx, actor, {
    staffId: staff.id,
    pinHash: staff.pinHash,
    pinSetAt: staff.pinSetAt ?? -1,
    authBump: staff.authBump ?? -1,
    ...(bound && sessionEpoch
      ? { session: { id: bound.id, configEpoch: sessionEpoch.config } }
      : {}),
  });
}

export async function signOutStaff(ctx: ServiceContext, actor: ScanActor): Promise<ScanSession> {
  await unbindStaff(ctx, staffScanner(actor));
  return staffSession(ctx, actor);
}
