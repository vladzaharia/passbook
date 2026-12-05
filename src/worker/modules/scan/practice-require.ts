import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { PracticeRound } from '../../../shared/contracts/scan-practice.ts';
import { COACH_COPY } from '../../../shared/copy/scan-practice.ts';
import { isStaffDeviceRole, typeOf } from '../../../shared/scan-roles.ts';
import { first } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { ScannerRow } from './repo-device.ts';
import { requirePracticeOf } from './repo-practice-sam.ts';
import { getProgress } from './repo-training.ts';
import { neededRounds } from './training-progress.ts';

/** Which round a Staff device's layout asks for: a handheld the Scanner round, the Operator desk the Desk round. */
function roundFor(type: ReturnType<typeof typeOf>): PracticeRound | null {
  if (type === 'scanner') return 'scanner';
  if (type === 'operator') return 'desk';
  return null;
}

/**
 * Require practice (staff-training §6.2): a Live Staff device in a session that requires practice takes
 * only a person who has Practised the round for its layout. It never blocks a Test device, a Kiosk, a
 * screen or a round the person's role does not need; the Approval and Kiosk rounds and Signed off are never required.
 */
export async function requirePracticed(
  ctx: ServiceContext,
  scanner: ScannerRow,
  who: { id: string; role: ScanRole },
): Promise<void> {
  if (scanner.mode !== 'live' || !isStaffDeviceRole(scanner.deviceRole)) return;
  const db = ctx.env.DB;
  const placed = await first<{ session_id: string; surface: string }>(
    db,
    'SELECT session_id, surface FROM scanning_devices WHERE scanner_id = ? AND org_id = ? AND mode = ?',
    [scanner.id, scanner.orgId, scanner.mode],
  );
  if (!placed) return;
  const setting = await requirePracticeOf(db, scanner.orgId, placed.session_id);
  if (setting?.require_practice !== 'required') return;
  const round = roundFor(typeOf(scanner.deviceRole, placed.surface));
  if (!round || !neededRounds(who.role).includes(round)) return;
  const got = await getProgress(db, scanner.orgId, who.id, round);
  if (got?.progress.state === 'practised') return;
  await db.batch([
    auditStmt(db, ctx, {
      orgId: scanner.orgId,
      actorType: 'scanner',
      actorId: scanner.id,
      action: 'scanner.sign_in_practice_refused',
      targetType: 'scan_staff',
      targetId: who.id,
      detail: { round },
    }),
  ]);
  ctx.log.warn('scan.sign_in_refused', {
    orgId: scanner.orgId,
    scannerId: scanner.id,
    code: 'PRACTICE_REQUIRED',
  });
  throw new AppError('PRACTICE_REQUIRED', 403, COACH_COPY.practiceFirst);
}
