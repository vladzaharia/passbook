import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { CreateScanningDeviceSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { deriveContextFor } from './derive-input.ts';
import { planScanningDevice, scanningDeviceStatements } from './device-statements.ts';
import { deviceView } from './device-view.ts';
import { adminGrant } from './repo-admin-grant.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { refuseStaffFields } from './scanning-device-guards.ts';
import { projectedDeviceSettings } from './scanning-session-dto.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { newCapture, slotChecks } from './setup-capture.ts';
import { issuePairing, SETUP_CODES, setupConflict } from './setup-statements.ts';

export async function createScanningDevice(
  ctx: ServiceContext,
  userId: string,
  mode: Mode,
  sessionId: string,
  input: z.infer<typeof CreateScanningDeviceSchema>,
  origin: string,
  authority: TenantPassWrite,
  admin?: { userId: string; deviceKey: string },
  ip: string | null = null,
  /** Called right after the commit: what follows reads, and a failure there keeps a code's charge. */
  committed: () => void = () => {},
) {
  refuseStaffFields(input);
  const parent = await loadScanningSession(ctx, sessionId, mode, authority.orgId);
  const capture = newCapture({
    userId,
    authority,
    orgId: parent.org_id,
    mode: parent.mode,
    origin,
    ip,
  });
  // A key makes the code in the same batch (`scanning:admin` only); a write key makes none.
  const key = authority.kind === 'api_key';
  const pairNow = key && authority.scope === 'scanning:admin';
  const { plan, scope } = await planScanningDevice(ctx, parent, input, capture, admin, pairNow);
  const g = adminGrant(
    ctx,
    'org_mode.scan.setup.create',
    userId,
    authority,
    parent.org_id,
    [...slotChecks(capture), ...plan.checks],
    SETUP_CODES,
    plan.id,
  );
  const made = scanningDeviceStatements(g, ctx, plan, capture);
  try {
    await g.commit();
  } catch (error) {
    setupConflict(error);
  }
  committed();
  const pairing = key ? made.pairing : await issuePairing(ctx, capture, plan.input, made.id);
  const row = await scanningDeviceRow(ctx.env.DB, parent.org_id, made.id);
  if (!row) throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  const view = await deviceView(
    ctx,
    row,
    projectedDeviceSettings(
      parent,
      row,
      scope,
      await deriveContextFor(ctx, parent.org_id, parent.mode, row),
    ),
  );
  return { ...(key ? { ...view, adminName: null } : view), pairing };
}
