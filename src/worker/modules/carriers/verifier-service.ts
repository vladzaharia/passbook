import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import { PresentationOperationSchema } from '../../../shared/contracts/scan-credentials.ts';
import { SharedPresentationSchema } from '../../../shared/contracts/shared-sun-presentation.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scannerActor, withRole } from '../scan/actor.ts';
import { captureScanEpochs } from '../scan/authority-capture.ts';
import { getScanner, scannerEpochsOf } from '../scan/repo-device.ts';
import { readScannerScope } from '../scan/repo-scope.ts';
import { getStaff } from '../scan/repo-staff.ts';
import { bindScanningSession } from '../scan/scanning-workspace.ts';
import { boundStaff } from '../scan/staff-binding.ts';
import { issuedVerdict, verdictOf } from './repo-verdicts.ts';
import { type IssuerVerifier, verifySharedTap } from './verify-presentation.ts';

const inputSchema = z.strictObject({
  orgId: IdSchema,
  scannerId: IdSchema,
  sessionId: IdSchema,
  actorDigest: z.string().regex(/^[0-9a-f]{64}$/),
  input: z.union([SharedPresentationSchema, PresentationOperationSchema]),
});

/** A private worker gets only a signed intent, a scoped device identity and a reader envelope. */
export async function verifyRpc(ctx: ServiceContext, verifier: IssuerVerifier, input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new ForbiddenError();
  const { orgId, scannerId, sessionId, actorDigest, input: sealed } = parsed.data;
  const row = await getScanner(ctx.env.DB, scannerId);
  if (
    !row ||
    row.orgId !== orgId ||
    row.mode !== 'test' ||
    verifier.authority.actorDigest !== actorDigest
  )
    throw new ForbiddenError();
  const scope = await readScannerScope(ctx.env.DB, row, row.staffId);
  const actor = scannerActor(ctx, row, 'test', 'cookie', scope);
  await bindScanningSession(ctx, actor);
  if (actor.scanningSession?.id !== sessionId || actor.invalidScannerScope)
    throw new ForbiddenError();
  const staff = row.staffId ? await getStaff(ctx.env.DB, orgId, row.staffId) : null;
  withRole(actor, actor.settings.staffSignIn ? await boundStaff(ctx, row, staff, false) : null);
  if (actor.staff?.pinResetRequired) throw new ForbiddenError();
  await captureScanEpochs(ctx.env.DB, actor, scannerEpochsOf(row), staff?.pinHash);
  if ('intent' in sealed) return verifySharedTap(ctx, actor, verifier, sealed);
  const receipt = await verdictOf(ctx, actor, sealed.idempotencyKey);
  if (!receipt || receipt.actorDigest !== actorDigest) throw new ForbiddenError();
  return issuedVerdict(ctx, receipt, verifier.signingKey);
}
