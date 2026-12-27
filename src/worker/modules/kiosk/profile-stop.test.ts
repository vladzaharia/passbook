import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { stopCaseOf } from '../people/repo-profile-stop.ts';
import { scannerActor, withRole } from '../scan/actor.ts';
import { getScanner } from '../scan/repo-device.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { deskSkipCheck, deskSkipOf } from '../scan/repo-profile-skip.ts';
import { scanAuthorizedStmt, scanReadAuthority } from '../scan/repo-read-authority.ts';
import { readScannerScope } from '../scan/repo-scope.ts';
import { bindScanningSession } from '../scan/scanning-workspace.ts';
import { boundStaff } from '../scan/staff-binding.ts';
import { proofedScanActor } from '../scan/test-kit.ts';
import { kioskDeskScenario } from './profile-desk-test-fixtures.ts';

it('authorizes only the exact current anonymous stop without creating a global refusal', async () => {
  const f = await kioskDeskScenario('anonymous');
  const scanner = await getScanner(f.db, f.kiosk.id);
  if (!scanner) throw new Error('Missing kiosk');
  const scope = await readScannerScope(f.db, scanner, scanner.staffId);
  const actor = scannerActor(f.ctx, scanner, scanner.mode, 'cookie', scope);
  const staff = await boundStaff(f.ctx, scanner, scope.staff);
  withRole(actor, staff);
  await bindScanningSession(f.ctx, actor);
  withRole(actor, staff);
  const proved = await proofedScanActor(f.ctx, actor);
  const now = f.ctx.clock.now();
  const stop = await stopCaseOf(f.db, proved, f.caseId, now);
  const row = await reviewOf(f.db, proved, f.passId);
  const skip = await deskSkipOf(f.db, proved, f.continuation);
  if (!stop || !row || !skip) throw new Error('Missing bounded stop');
  const allowed = async (candidate = stop) =>
    (
      await scanAuthorizedStmt(
        f.db,
        scanReadAuthority(proved, { now, extraChecks: [deskSkipCheck(row, skip, now, candidate)] }),
      ).first<{ authorized: number }>()
    )?.authorized;
  expect(await allowed()).toBe(1);
  expect(await allowed({ ...stop, caseId: f.ctx.ids.id() })).toBe(0);
  await run(f.db, 'UPDATE profile_requests SET revision=revision+1 WHERE id=?', [stop.requestId]);
  expect(await allowed()).toBe(0);
  expect(
    (
      await first<{ n: number }>(
        f.db,
        'SELECT count(*) AS n FROM profile_checks WHERE suppressed=1 AND subject_id=(SELECT subject_id FROM profile_relationships WHERE pass_id=?)',
        [f.passId],
      )
    )?.n,
  ).toBe(0);
});
