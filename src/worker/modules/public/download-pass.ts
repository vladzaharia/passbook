import type { Context } from 'hono';
import { writeEvent } from '../../platform/analytics.ts';
import type { AppBindings } from '../../platform/context.ts';
import { openPersonalizationWindow } from '../apple/repo-personalize-window.ts';
import { recordCopy } from '../channels/gate.ts';
import { recordPassEvent } from '../events/record.ts';
import { svc } from '../passes/http.ts';
import { spendLinkUse } from '../passes/linked-delivery.ts';
import type { Pass } from '../passes/repo-map.ts';
import { serveCurrentPassFile } from '../passes/timed-variant.ts';
import { assertPassSnapshot, capturePassSnapshot } from './snapshot.ts';

/** The pass file, with the link's use spent for a staff badge pass. */
export async function downloadPass(c: Context<AppBindings>, pass: Pass): Promise<Response> {
  const ctx = svc(c);
  // A staff badge pass downloads once per link; a download that delivers nothing gives the use back.
  const giveBack = await spendLinkUse(ctx, pass, 'download');
  const snapshot = await capturePassSnapshot(ctx, pass).catch(async (error) => {
    await giveBack();
    throw error;
  });
  const response = await serveCurrentPassFile(ctx, pass, c.req.raw).catch(async (error) => {
    await giveBack();
    throw error;
  });
  try {
    await assertPassSnapshot(ctx, snapshot);
  } catch (error) {
    await response.body?.cancel();
    await giveBack();
    throw error;
  }
  if (response.status !== 200) await giveBack();
  if (response.status === 200) {
    await recordCopy(ctx, pass, 'apple');
    await openPersonalizationWindow(ctx, pass);
    writeEvent(c.env, {
      event: 'pass.downloaded',
      orgId: pass.orgId,
      templateId: pass.templateId,
      identityId: pass.identityId,
      mode: pass.mode,
    });
    await recordPassEvent(svc(c), {
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      kind: 'pass.downloaded',
      actor: { type: 'holder', id: null },
    });
  }
  try {
    await assertPassSnapshot(ctx, snapshot);
  } catch (error) {
    await response.body?.cancel();
    await giveBack();
    throw error;
  }
  return response;
}
