import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { helpError } from './help-raise-errors.ts';
import { requirePracticed } from './practice-require.ts';
import type { ScannerRow } from './repo-device.ts';
import { ROLE_RANK } from './rules.ts';

/**
 * A device's fences on who may sign in, checked once the person is identified (by name and PIN, or
 * by PIN alone): a Personal device takes only its owner, and no one above the ceiling signs in.
 * A Live device in a session that requires practice takes only a person who has practised its round.
 * A refusal writes an audit row with ids only.
 */
export async function checkSignInFence(
  ctx: ServiceContext,
  scanner: ScannerRow,
  who: { id: string; role: ScanRole },
): Promise<void> {
  const owner = scanner.ownership === 'personal' && who.id !== scanner.personalStaffId;
  const over = !owner && ROLE_RANK[who.role] > ROLE_RANK[scanner.signInCeiling];
  if (!owner && !over) {
    await requirePracticed(ctx, scanner, who);
    return;
  }
  const code = owner ? 'SIGN_IN_NOT_THIS_DEVICE' : 'SIGN_IN_ROLE_NOT_ALLOWED';
  await ctx.env.DB.batch([
    auditStmt(ctx.env.DB, ctx, {
      orgId: scanner.orgId,
      actorType: 'scanner',
      actorId: scanner.id,
      action: owner ? 'scanner.sign_in_owner_refused' : 'scanner.sign_in_role_refused',
      targetType: 'scan_staff',
      targetId: who.id,
    }),
  ]);
  ctx.log.warn('scan.sign_in_refused', { orgId: scanner.orgId, scannerId: scanner.id, code });
  throw helpError(
    code,
    owner ? 'This device belongs to someone else.' : 'Your role cannot sign in on this device.',
  );
}
